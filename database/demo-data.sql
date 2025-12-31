-- Demo providers
INSERT INTO providers (id, name, specialty, phone_extension) VALUES
('DOC_001', 'Dr. Sarah Martinez', 'Endocrinology', '101'),
('DOC_002', 'Dr. James Chen', 'Cardiology', '102'),
('DOC_003', 'Dr. Emily Williams', 'Family Medicine', '103');

-- Demo patients
INSERT INTO patients (id, phone_number, first_name, last_name, date_of_birth, insurance_provider, insurance_member_id, primary_doctor_id) VALUES
('PAT_001', '+15555550101', 'John', 'Doe', '1980-05-15', 'Blue Cross', 'BC123456', 'DOC_001'),
('PAT_002', '+15555550102', 'Jane', 'Smith', '1975-08-22', 'Aetna', 'AE789012', 'DOC_002');

-- Demo appointment slots (next 7 days)
INSERT INTO appointment_slots (provider_id, slot_datetime, slot_type, is_available)
SELECT 
    p.id,
    CURRENT_TIMESTAMP + (d || ' days')::interval + (h || ' hours')::interval,
    'follow_up',
    true
FROM providers p,
     generate_series(1, 7) d,
     generate_series(9, 16) h
WHERE h NOT IN (12, 13);  -- Skip lunch hour
