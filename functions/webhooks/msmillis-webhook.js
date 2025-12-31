// functions/webhooks/msmillis-webhook.js
const { Firestore } = require('@google-cloud/firestore');
const db = require('../lib/database');
const logger = require('../lib/logger');

const firestore = new Firestore();

/**
 * Map provider names to IDs
 */

function getProviderId(nameOrId) {
  const mapping = {
    'sarah martinez': 'DOC_001',
    'dr. sarah martinez': 'DOC_001',
    'dr sarah martinez': 'DOC_001',
    'martinez': 'DOC_001',
    '1': 'DOC_001',
    
    'james chen': 'DOC_002',
    'dr. james chen': 'DOC_002',
    'dr james chen': 'DOC_002',
    'chen': 'DOC_002',
    '2': 'DOC_002',
    
    'emily williams': 'DOC_003',
    'dr. emily williams': 'DOC_003',
    'dr emily williams': 'DOC_003',
    'williams': 'DOC_003',
    '3': 'DOC_003',
  };
  
  const key = String(nameOrId).toLowerCase().trim();
  return mapping[key] || nameOrId; // Return as-is if not found
}

/**
 * Main webhook handler for MS Millis callbacks
 */

async function handler(req, res) {
  // CORS headers
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.set('Access-Control-Allow-Headers', 'Content-Type');
  
  if (req.method === 'OPTIONS') {
    return res.status(204).send('');
  }

  // Log EVERYTHING for debugging MS Millis format
  logger.info('FULL REQUEST DEBUG', { 
    headers: req.headers,
    body: req.body,
    method: req.method,
    url: req.url
  });

  const startTime = Date.now();

  try {
    // MS Millis might send the function/action name in different fields
    let action = req.body.action || 
                 req.body.function || 
                 req.body.tool || 
                 req.body.function_name ||
                 req.body.tool_name;
    
    const callId = req.body.call_id || 
                   req.body.callId || 
                   req.body.session_id ||
                   req.body.conversation_id ||
                   'unknown';

    logger.info('MS Millis webhook received', { 
      action,
      callId,
      bodyKeys: Object.keys(req.body)
    });

    // MS Millis sends parameters directly in body (not nested)
    // Extract all fields except meta fields
    const parameters = { ...req.body };
    delete parameters.action;
    delete parameters.call_id;
    delete parameters.session_id;
    delete parameters.function;
    delete parameters.tool;
    delete parameters.function_name;
    delete parameters.tool_name;
    delete parameters.callId;
    delete parameters.conversation_id;

    // Auto-detect action if not provided
    if (!action) {
      const paramKeys = Object.keys(parameters);
      
      if (paramKeys.includes('provider_id') && paramKeys.includes('date')) {
        action = 'check_availability';
      } else if (paramKeys.includes('phone') && !paramKeys.includes('patient_id')) {
        action = 'verify_patient';
      } else if (paramKeys.includes('phone') && paramKeys.includes('first_name') && paramKeys.includes('last_name')) {
        action = 'register_patient';
      } else if (paramKeys.includes('patient_id') && paramKeys.includes('slot_id')) {
        action = 'book_appointment';
      } else if (paramKeys.includes('patient_id') && !paramKeys.includes('slot_id')) {
        action = 'get_patient_appointments';
      }
    }

    logger.info('Extracted parameters', { 
      action,
      parameters,
      callId 
    });

    // If no action found, return error with debug info
    if (!action) {
      logger.error('No action found in request', { 
        body: req.body,
        bodyKeys: Object.keys(req.body)
      });
      return res.status(400).json({
        success: false,
        error: 'No action/function specified',
        received_keys: Object.keys(req.body),
        hint: 'Expected one of: action, function, tool, function_name, tool_name'
      });
    }

    let result;

    // Route to appropriate handler
    switch(action.toLowerCase()) {
      case 'check_availability':
        result = await checkAvailability(parameters);
        break;
      
      case 'verify_patient':
        result = await verifyPatient(parameters);
        break;
      
      case 'book_appointment':
        result = await bookAppointment(parameters);
        break;
      
      case 'get_patient_appointments':
        result = await getPatientAppointments(parameters);
        break;

      case 'register_patient':
        result = await registerPatient(parameters);
        break;
      
      default:
        logger.error('Unknown action', { action });
        return res.status(400).json({
          success: false,
          error: `Unknown action: ${action}`,
          available_actions: [
            'check_availability',
            'verify_patient', 
            'book_appointment',
            'get_patient_appointments'
          ]
        });
    }

    // Store interaction in Firestore
    try {
      await firestore.collection('call_logs').add({
        callId,
        action,
        parameters,
        result,
        timestamp: new Date(),
        success: result.success
      });
    } catch (firestoreError) {
      logger.error('Failed to log to Firestore', { 
        error: firestoreError.message 
      });
      // Don't fail the request if logging fails
    }

    const duration = Date.now() - startTime;
    logger.info('Webhook processed', { 
      action, 
      duration, 
      success: result.success 
    });

    return res.status(200).json(result);

  } catch (error) {
    const duration = Date.now() - startTime;
    logger.error('Webhook error', { 
      error: error.message, 
      stack: error.stack,
      duration 
    });

    return res.status(500).json({
      success: false,
      error: 'Internal server error',
      message: error.message
    });
  }
}

/**
 * Check availability for a provider on a specific date
 */
async function checkAvailability(params) {
  try {

       let { provider_id, date } = params;

    // Convert provider_id if needed
    provider_id = getProviderId(provider_id);

    logger.info('Checking availability', { provider_id, date });

    if (!provider_id || !date) {
      return {
        success: false,
        error: 'Missing required parameters',
        required: ['provider_id', 'date'],
        received: params
      };
    }

    // Query available slots - CORRECTED COLUMN NAMES
    const query = `
      SELECT 
        s.id as slot_id,
        s.slot_datetime,
        p.name as provider_name,
        p.specialty
      FROM appointment_slots s
      JOIN providers p ON s.provider_id = p.id
      WHERE s.provider_id = $1 
        AND DATE(s.slot_datetime) = $2
        AND s.is_available = true
      ORDER BY s.slot_datetime
      LIMIT 5
    `;

    const result = await db.query(query, [provider_id, date]);

    if (result.rows.length === 0) {
      return {
        success: true,
        slots_available: false,
        message: `No available slots found for that provider on ${date}. Would you like to try a different date?`
      };
    }

    // Format slots for the agent
    const slots = result.rows.map(row => {
      const datetime = new Date(row.slot_datetime);
      const today = new Date();
      const isToday = datetime.toDateString() === today.toDateString();
      
      const timeStr = datetime.toLocaleTimeString('en-US', { 
        hour: 'numeric', 
        minute: '2-digit',
        hour12: true 
      });
      
      const dateStr = isToday ? 'today' : datetime.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric'
      });

      return {
        slot_id: row.slot_id,
        datetime: row.slot_datetime,
        provider: row.provider_name,
        formatted: `${dateStr} at ${timeStr}`
      };
    });

    // Create natural language message
    const slotDescriptions = slots.map((s, i) => {
      if (i === slots.length - 1 && slots.length > 1) {
        return `or ${s.formatted} with ${s.provider}`;
      }
      return `${s.formatted} with ${s.provider}`;
    }).join(', ');

    return {
      success: true,
      slots_available: true,
      slots,
      message: `I have several openings. We have ${slotDescriptions}. Which works best for you?`
    };

  } catch (error) {
    logger.error('Error checking availability', { 
      error: error.message,
      params 
    });
    return {
      success: false,
      error: 'Failed to check availability',
      message: 'I\'m having trouble checking our schedule right now. Could you try again?'
    };
  }
}

/**
 * Verify patient by phone number
 */
async function verifyPatient(params) {
  try {
    const { phone } = params;

    logger.info('Verifying patient', { phone });

    if (!phone) {
      return {
        success: false,
        error: 'Phone number is required',
        received: params
      };
    }

    // Clean phone number (remove spaces, dashes, etc)
    const cleanPhone = phone.replace(/[\s\-\(\)]/g, '');

    // CORRECTED COLUMN NAMES
    const query = `
      SELECT 
        id as patient_id,
        first_name,
        last_name,
        date_of_birth,
        phone_number
      FROM patients
      WHERE phone_number LIKE $1
      LIMIT 1
    `;

    const result = await db.query(query, [`%${cleanPhone}%`]);

    if (result.rows.length === 0) {
      return {
        success: true,
        patient_found: false,
        message: `I don't see that phone number in our system. Are you a new patient, or would you like to verify your number?`
      };
    }

    const patient = result.rows[0];

    return {
      success: true,
      patient_found: true,
      patient_id: patient.patient_id,
      patient_name: `${patient.first_name} ${patient.last_name}`,
      date_of_birth: patient.date_of_birth,
      message: `Great! I have you in our system, ${patient.first_name}. How can I help you today?`
    };

  } catch (error) {
    logger.error('Error verifying patient', { 
      error: error.message,
      params 
    });
    return {
      success: false,
      error: 'Failed to verify patient',
      message: 'I\'m having trouble looking up your information. Could you repeat your phone number?'
    };
  }
}

/**
 * Book an appointment
 */
async function bookAppointment(params) {
  try {
    const { patient_id, slot_id } = params;

    logger.info('Booking appointment', { patient_id, slot_id });

    if (!patient_id || !slot_id) {
      return {
        success: false,
        error: 'Missing required parameters',
        required: ['patient_id', 'slot_id'],
        received: params
      };
    }

    // Start transaction
    const client = await db.pool.connect();
    
    try {
      await client.query('BEGIN');

      // Get slot details and lock the row - CORRECTED COLUMN NAMES
      const slotQuery = `
        SELECT 
          s.id as slot_id,
          s.slot_datetime,
          s.provider_id,
          s.is_available,
          p.name as provider_name
        FROM appointment_slots s
        JOIN providers p ON s.provider_id = p.id
        WHERE s.id = $1
        FOR UPDATE
      `;
      
      const slotResult = await client.query(slotQuery, [slot_id]);

      if (slotResult.rows.length === 0) {
        await client.query('ROLLBACK');
        return {
          success: false,
          error: 'Slot not found',
          message: 'That time slot is no longer available. Would you like to see other options?'
        };
      }

      const slot = slotResult.rows[0];

      if (!slot.is_available) {
        await client.query('ROLLBACK');
        return {
          success: false,
          error: 'Slot no longer available',
          message: 'That time slot was just booked. Let me show you other available times.'
        };
      }

      // Create appointment - CORRECTED COLUMN NAMES
      const appointmentQuery = `
        INSERT INTO appointments (
          patient_id,
          provider_id,
          appointment_datetime,
          status,
          visit_type,
          created_at
        ) VALUES ($1, $2, $3, $4, $5, NOW())
        RETURNING id as appointment_id, appointment_datetime
      `;

      const appointmentResult = await client.query(appointmentQuery, [
        patient_id,
        slot.provider_id,
        slot.slot_datetime,
        'scheduled',
        'general'
      ]);

      // Mark slot as unavailable - CORRECTED COLUMN NAME
      await client.query(
        'UPDATE appointment_slots SET is_available = false WHERE id = $1',
        [slot_id]
      );

      await client.query('COMMIT');

      const appointment = appointmentResult.rows[0];
      const datetime = new Date(appointment.appointment_datetime);
      
      const dateStr = datetime.toLocaleDateString('en-US', {
        weekday: 'long',
        month: 'long',
        day: 'numeric'
      });
      
      const timeStr = datetime.toLocaleTimeString('en-US', {
        hour: 'numeric',
        minute: '2-digit',
        hour12: true
      });

      return {
        success: true,
        appointment_id: appointment.appointment_id,
        confirmation: {
          provider: slot.provider_name,
          date: dateStr,
          time: timeStr
        },
        message: `Perfect! I've booked your appointment with ${slot.provider_name} on ${dateStr} at ${timeStr}. You'll receive a text confirmation shortly.`
      };

    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }

  } catch (error) {
    logger.error('Error booking appointment', { 
      error: error.message,
      params 
    });
    return {
      success: false,
      error: 'Failed to book appointment',
      message: 'I\'m having trouble completing that booking. Let me try again.'
    };
  }
}

/**
 * Get patient's upcoming appointments
 */
async function getPatientAppointments(params) {
  try {
    const { patient_id } = params;

    logger.info('Getting patient appointments', { patient_id });

    if (!patient_id) {
      return {
        success: false,
        error: 'Patient ID is required',
        received: params
      };
    }

    // CORRECTED COLUMN NAMES
    const query = `
      SELECT 
        a.id as appointment_id,
        a.appointment_datetime,
        a.status,
        a.visit_type,
        p.name as provider_name,
        p.specialty
      FROM appointments a
      JOIN providers p ON a.provider_id = p.id
      WHERE a.patient_id = $1 
        AND a.appointment_datetime >= NOW()
        AND a.status != 'cancelled'
      ORDER BY a.appointment_datetime
      LIMIT 10
    `;

    const result = await db.query(query, [patient_id]);

    if (result.rows.length === 0) {
      return {
        success: true,
        has_appointments: false,
        message: 'You don\'t have any upcoming appointments scheduled. Would you like to book one?'
      };
    }

    const appointments = result.rows.map(row => {
      const datetime = new Date(row.appointment_datetime);
      const dateStr = datetime.toLocaleDateString('en-US', {
        weekday: 'long',
        month: 'long',
        day: 'numeric'
      });
      const timeStr = datetime.toLocaleTimeString('en-US', {
        hour: 'numeric',
        minute: '2-digit',
        hour12: true
      });

      return {
        appointment_id: row.appointment_id,
        provider: row.provider_name,
        date: dateStr,
        time: timeStr,
        type: row.visit_type
      };
    });

    const appointmentList = appointments.map((a, i) => 
      `${i + 1}. ${a.date} at ${a.time} with ${a.provider}`
    ).join(', ');

    return {
      success: true,
      has_appointments: true,
      appointments,
      message: `You have ${appointments.length} upcoming appointment${appointments.length > 1 ? 's' : ''}: ${appointmentList}`
    };

  } catch (error) {
    logger.error('Error getting appointments', { 
      error: error.message,
      params 
    });
    return {
      success: false,
      error: 'Failed to retrieve appointments',
      message: 'I\'m having trouble accessing your appointments right now. Could you try again?'
    };
  }
}

/**
 * Register a new patient
 */
async function registerPatient(params) {
  try {
    const { phone, first_name, last_name, date_of_birth } = params;

    logger.info('Registering new patient', { phone, first_name, last_name });

    if (!phone || !first_name || !last_name) {
      return {
        success: false,
        error: 'Missing required parameters',
        required: ['phone', 'first_name', 'last_name'],
        received: params
      };
    }

    // Check if patient already exists
    const checkQuery = `
      SELECT id FROM patients WHERE phone_number LIKE $1 LIMIT 1
    `;
    const cleanPhone = phone.replace(/[\s\-\(\)]/g, '');
    const existing = await db.query(checkQuery, [`%${cleanPhone}%`]);

    if (existing.rows.length > 0) {
      return {
        success: false,
        error: 'Patient already exists',
        message: 'It looks like you already have an account with us. Let me look up your information.'
      };
    }

    // Insert new patient
    const insertQuery = `
      INSERT INTO patients (
        phone_number,
        first_name,
        last_name,
        date_of_birth,
        created_at
      ) VALUES ($1, $2, $3, $4, NOW())
      RETURNING id as patient_id, first_name, last_name
    `;

    const result = await db.query(insertQuery, [
      cleanPhone,
      first_name,
      last_name,
      date_of_birth || null
    ]);

    const patient = result.rows[0];

    return {
      success: true,
      patient_registered: true,
      patient_id: patient.patient_id,
      patient_name: `${patient.first_name} ${patient.last_name}`,
      message: `Welcome to ClinicFlow, ${patient.first_name}! I've registered you in our system. Now, let's get you scheduled for an appointment.`
    };

  } catch (error) {
    logger.error('Error registering patient', { 
      error: error.message,
      params 
    });
    return {
      success: false,
      error: 'Failed to register patient',
      message: 'I\'m having trouble creating your account. Could you try again?'
    };
  }
}


module.exports = { handler };
