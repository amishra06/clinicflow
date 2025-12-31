// functions/webhooks/appointment-tools.js
// Tool implementations for appointment booking

const db = require('../lib/database');
const logger = require('../lib/logger');

/**
 * Check available appointment slots
 */
async function checkAvailability(parameters, context) {
  try {
    const {
      visit_type = 'follow_up',
      preferred_date,
      provider_id,
      specialty
    } = parameters;

    logger.info('Checking availability', { visit_type, preferred_date });

    // Parse preferred date (could be "this week", "next Monday", etc.)
    const dateRange = parseDateRange(preferred_date);

    // Build query
    let query = `
      SELECT 
        s.id as slot_id,
        s.slot_datetime,
        s.duration_minutes,
        p.id as provider_id,
        p.name as provider_name,
        p.specialty
      FROM appointment_slots s
      JOIN providers p ON s.provider_id = p.id
      WHERE s.is_available = true
        AND s.slot_datetime >= $1
        AND s.slot_datetime <= $2
        AND p.is_active = true
    `;

    const queryParams = [dateRange.start, dateRange.end];

    // Add optional filters
    if (provider_id) {
      query += ` AND p.id = $${queryParams.length + 1}`;
      queryParams.push(provider_id);
    }

    if (specialty) {
      query += ` AND LOWER(p.specialty) = LOWER($${queryParams.length + 1})`;
      queryParams.push(specialty);
    }

    query += ` ORDER BY s.slot_datetime LIMIT 5`;

    const result = await db.query(query, queryParams);

    if (result.rows.length === 0) {
      return {
        success: true,
        slots_available: false,
        message: `I don't see any ${visit_type} appointments available ${preferred_date}. Would you like me to check a different time, or should I transfer you to our scheduling team?`
      };
    }

    // Format slots for agent response
    const slots = result.rows.map(row => ({
      slot_id: row.slot_id,
      datetime: row.slot_datetime,
      provider: {
        id: row.provider_id,
        name: row.provider_name,
        specialty: row.specialty
      },
      formatted: formatSlotTime(row.slot_datetime)
    }));

    // Generate natural response
    const topSlots = slots.slice(0, 3);
    const options = topSlots.map((s, i) => 
      `${i === 0 ? '' : i === topSlots.length - 1 ? ' or ' : ', '}${s.formatted} with ${s.provider.name}`
    ).join('');

    return {
      success: true,
      slots_available: true,
      slots: slots,
      message: `I have several openings for your ${visit_type.replace('_', ' ')}. We have ${options}. Which time works best for you?`,
      data: { slots: topSlots }
    };

  } catch (error) {
    logger.error('Error checking availability', { error: error.message });
    return {
      success: false,
      message: "I'm having trouble checking our schedule. Let me transfer you to our scheduling team."
    };
  }
}

/**
 * Book an appointment
 */
async function bookAppointment(parameters, context) {
  const client = await db.pool.connect();

  try {
    const { slot_id, patient_id, chief_complaint } = parameters;

    if (!patient_id) {
      return {
        success: false,
        message: "I need to verify your identity before booking. Can you provide your date of birth?"
      };
    }

    logger.info('Booking appointment', { slot_id, patient_id });

    await client.query('BEGIN');

    // Lock and verify slot
    const slotQuery = `
      SELECT 
        s.id, s.provider_id, s.slot_datetime, s.duration_minutes, s.slot_type,
        s.is_available, p.name as provider_name, p.specialty
      FROM appointment_slots s
      JOIN providers p ON s.provider_id = p.id
      WHERE s.id = $1
      FOR UPDATE
    `;

    const slotResult = await client.query(slotQuery, [slot_id]);

    if (slotResult.rows.length === 0 || !slotResult.rows[0].is_available) {
      await client.query('ROLLBACK');
      return {
        success: false,
        message: "I'm sorry, that time slot was just booked. Let me find you another option."
      };
    }

    const slot = slotResult.rows[0];

    // Create appointment
    const appointmentQuery = `
      INSERT INTO appointments (
        patient_id, provider_id, appointment_datetime, duration_minutes,
        visit_type, status, booking_method, booked_by, chief_complaint
      ) VALUES ($1, $2, $3, $4, $5, 'scheduled', 'voice_ai', 'ClinicFlow MS Millis', $6)
      RETURNING id, appointment_datetime
    `;

    const appointmentResult = await client.query(appointmentQuery, [
      patient_id,
      slot.provider_id,
      slot.slot_datetime,
      slot.duration_minutes,
      slot.slot_type,
      chief_complaint
    ]);

    // Mark slot unavailable
    await client.query(
      'UPDATE appointment_slots SET is_available = false WHERE id = $1',
      [slot_id]
    );

    await client.query('COMMIT');

    const appointment = appointmentResult.rows[0];
    const formattedTime = formatSlotTime(slot.slot_datetime);

    return {
      success: true,
      appointment_booked: true,
      data: {
        appointment_id: appointment.id,
        datetime: appointment.appointment_datetime,
        provider: slot.provider_name,
        specialty: slot.specialty
      },
      message: `Perfect! I've scheduled your ${slot.slot_type.replace('_', ' ')} with ${slot.provider_name} for ${formattedTime}. You'll receive a confirmation text shortly. Is there anything else I can help with?`,
      next_action: 'send_confirmation'
    };

  } catch (error) {
    await client.query('ROLLBACK');
    logger.error('Error booking appointment', { error: error.message });
    return {
      success: false,
      message: "I encountered an issue while booking. Let me transfer you to our team."
    };
  } finally {
    client.release();
  }
}

/**
 * Verify patient identity
 */
async function verifyPatient(parameters, context) {
  try {
    const { phone_number, date_of_birth, name } = parameters;

    const query = `
      SELECT 
        id, first_name, last_name, date_of_birth, phone_number,
        insurance_provider, primary_doctor_id
      FROM patients
      WHERE phone_number = $1
    `;

    const result = await db.query(query, [phone_number]);

    if (result.rows.length === 0) {
      return {
        success: false,
        patient_found: false,
        message: "I don't have a record for this phone number. Are you a new patient?"
      };
    }

    const patient = result.rows[0];

    // Verify DOB if provided
    if (date_of_birth) {
      const providedDOB = new Date(date_of_birth).toISOString().split('T')[0];
      const storedDOB = new Date(patient.date_of_birth).toISOString().split('T')[0];

      if (providedDOB !== storedDOB) {
        return {
          success: false,
          patient_found: false,
          message: "The date of birth doesn't match our records. Please verify."
        };
      }
    }

    return {
      success: true,
      patient_found: true,
      data: {
        patient_id: patient.id,
        name: `${patient.first_name} ${patient.last_name}`,
        has_insurance: !!patient.insurance_provider,
        has_primary_doctor: !!patient.primary_doctor_id
      },
      message: `Welcome back, ${patient.first_name}! How can I help you today?`
    };

  } catch (error) {
    logger.error('Error verifying patient', { error: error.message });
    return {
      success: false,
      message: "I'm having trouble accessing patient records."
    };
  }
}

/**
 * Get patient information
 */
async function getPatientInfo(parameters, context) {
  try {
    const { patient_id, info_type } = parameters;

    if (!patient_id) {
      return {
        success: false,
        message: "I need to verify your identity first."
      };
    }

    let query, result;

    switch (info_type) {
      case 'upcoming_appointments':
        query = `
          SELECT a.appointment_datetime, p.name as provider_name, a.visit_type
          FROM appointments a
          JOIN providers p ON a.provider_id = p.id
          WHERE a.patient_id = $1 
            AND a.appointment_datetime > CURRENT_TIMESTAMP
            AND a.status = 'scheduled'
          ORDER BY a.appointment_datetime
          LIMIT 3
        `;
        result = await db.query(query, [patient_id]);
        
        if (result.rows.length === 0) {
          return {
            success: true,
            data: { appointments: [] },
            message: "You don't have any upcoming appointments scheduled."
          };
        }

        const nextAppt = result.rows[0];
        return {
          success: true,
          data: { appointments: result.rows },
          message: `Your next appointment is ${formatSlotTime(nextAppt.appointment_datetime)} with ${nextAppt.provider_name} for your ${nextAppt.visit_type.replace('_', ' ')}.`
        };

      case 'primary_doctor':
        query = `
          SELECT p.name, p.specialty
          FROM patients pt
          JOIN providers p ON pt.primary_doctor_id = p.id
          WHERE pt.id = $1
        `;
        result = await db.query(query, [patient_id]);
        
        if (result.rows.length === 0) {
          return {
            success: true,
            message: "You don't have a primary care provider assigned yet."
          };
        }

        const doctor = result.rows[0];
        return {
          success: true,
          data: { doctor },
          message: `Your primary care provider is ${doctor.name}, our ${doctor.specialty} specialist.`
        };

      default:
        return {
          success: false,
          message: "I'm not sure what information you're looking for."
        };
    }

  } catch (error) {
    logger.error('Error getting patient info', { error: error.message });
    return {
      success: false,
      message: "I'm having trouble accessing your information."
    };
  }
}

/**
 * Send appointment confirmation
 */
async function sendConfirmation(parameters, context) {
  // Note: MS Millis can handle SMS natively
  // This function returns instructions for MS Millis to send the SMS
  
  const { appointment_id, patient_phone } = parameters;

  try {
    const query = `
      SELECT 
        a.appointment_datetime, a.visit_type,
        p.name as provider_name,
        pt.first_name
      FROM appointments a
      JOIN providers p ON a.provider_id = p.id
      JOIN patients pt ON a.patient_id = pt.id
      WHERE a.id = $1
    `;

    const result = await db.query(query, [appointment_id]);

    if (result.rows.length === 0) {
      return { success: false, message: "Appointment not found" };
    }

    const appt = result.rows[0];
    const datetime = new Date(appt.appointment_datetime);
    const dateStr = datetime.toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'long',
      day: 'numeric'
    });
    const timeStr = datetime.toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit'
    });

    const smsMessage = `✅ Appointment Confirmed

Hi ${appt.first_name}!

Date: ${dateStr}
Time: ${timeStr}
Provider: ${appt.provider_name}
Type: ${appt.visit_type.replace('_', ' ')}

Reply CONFIRM or call us if you have questions.

- HealthFirst Medical Center`;

    // Update database
    await db.query(
      'UPDATE appointments SET confirmation_sent_at = CURRENT_TIMESTAMP WHERE id = $1',
      [appointment_id]
    );

    return {
      success: true,
      send_sms: true,
      sms_to: patient_phone,
      sms_message: smsMessage,
      message: "Confirmation sent!"
    };

  } catch (error) {
    logger.error('Error sending confirmation', { error: error.message });
    return {
      success: false,
      message: "Couldn't send confirmation, but your appointment is booked."
    };
  }
}

/**
 * Utility: Parse natural language date into range
 */
function parseDateRange(naturalDate) {
  const now = new Date();
  let start = new Date(now);
  let end = new Date(now);

  if (!naturalDate || naturalDate.toLowerCase().includes('week')) {
    // Default: this week
    end.setDate(end.getDate() + 7);
  } else if (naturalDate.toLowerCase().includes('tomorrow')) {
    start.setDate(start.getDate() + 1);
    end.setDate(end.getDate() + 1);
  } else if (naturalDate.toLowerCase().includes('today')) {
    // Today only
  } else {
    // Default: next 7 days
    end.setDate(end.getDate() + 7);
  }

  return {
    start: start.toISOString(),
    end: end.toISOString()
  };
}

/**
 * Utility: Format datetime for conversation
 */
function formatSlotTime(datetime) {
  const date = new Date(datetime);
  const now = new Date();
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);

  let dayText;
  if (date.toDateString() === now.toDateString()) {
    dayText = 'today';
  } else if (date.toDateString() === tomorrow.toDateString()) {
    dayText = 'tomorrow';
  } else {
    dayText = date.toLocaleDateString('en-US', { 
      weekday: 'long', 
      month: 'long', 
      day: 'numeric' 
    });
  }

  const timeText = date.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: date.getMinutes() === 0 ? undefined : '2-digit'
  }).toLowerCase();

  return `${dayText} at ${timeText}`;
}

module.exports = {
  checkAvailability,
  bookAppointment,
  verifyPatient,
  getPatientInfo,
  sendConfirmation
};
