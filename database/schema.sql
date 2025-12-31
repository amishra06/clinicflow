-- Essential tables for hackathon

CREATE TABLE IF NOT EXISTS providers (
    id VARCHAR(50) PRIMARY KEY DEFAULT ('DOC_' || gen_random_uuid()),
    name VARCHAR(200) NOT NULL,
    specialty VARCHAR(100),
    phone_extension VARCHAR(10),
    is_active BOOLEAN DEFAULT true,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS patients (
    id VARCHAR(50) PRIMARY KEY DEFAULT ('PAT_' || gen_random_uuid()),
    phone_number VARCHAR(20) UNIQUE NOT NULL,
    first_name VARCHAR(100) NOT NULL,
    last_name VARCHAR(100) NOT NULL,
    date_of_birth DATE,
    insurance_provider VARCHAR(100),
    insurance_member_id VARCHAR(50),
    primary_doctor_id VARCHAR(50),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS appointment_slots (
    id VARCHAR(50) PRIMARY KEY DEFAULT ('SLOT_' || gen_random_uuid()),
    provider_id VARCHAR(50) REFERENCES providers(id),
    slot_datetime TIMESTAMP NOT NULL,
    duration_minutes INT DEFAULT 30,
    slot_type VARCHAR(50) DEFAULT 'follow_up',
    is_available BOOLEAN DEFAULT true,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS appointments (
    id VARCHAR(50) PRIMARY KEY DEFAULT ('APT_' || gen_random_uuid()),
    patient_id VARCHAR(50) REFERENCES patients(id),
    provider_id VARCHAR(50) REFERENCES providers(id),
    appointment_datetime TIMESTAMP NOT NULL,
    duration_minutes INT DEFAULT 30,
    visit_type VARCHAR(50) NOT NULL,
    status VARCHAR(20) DEFAULT 'scheduled',
    booking_method VARCHAR(20) DEFAULT 'voice_ai',
    chief_complaint TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS call_logs (
    id VARCHAR(50) PRIMARY KEY DEFAULT ('CALL_' || gen_random_uuid()),
    call_id VARCHAR(100) UNIQUE NOT NULL,
    phone_number VARCHAR(20) NOT NULL,
    patient_id VARCHAR(50) REFERENCES patients(id),
    start_time TIMESTAMP,
    end_time TIMESTAMP,
    call_outcome VARCHAR(50),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_patients_phone ON patients(phone_number);
CREATE INDEX idx_appointments_datetime ON appointments(appointment_datetime);
CREATE INDEX idx_slots_available ON appointment_slots(is_available, slot_datetime);
