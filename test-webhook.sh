#!/bin/bash

BASE_URL="http://localhost:8080"

echo "🧪 Testing ClinicFlow Webhook"
echo "=============================="

# Test 1: Check Availability
echo ""
echo "1️⃣ Testing check_availability..."
curl -X POST $BASE_URL \
  -H "Content-Type: application/json" \
  -d '{
    "action": "check_availability",
    "parameters": {"visit_type": "follow_up"},
    "call_id": "test-001"
  }' | jq .

# Test 2: Verify Patient
echo ""
echo "2️⃣ Testing verify_patient..."
curl -X POST $BASE_URL \
  -H "Content-Type: application/json" \
  -d '{
    "action": "verify_patient",
    "parameters": {
      "phone_number": "+15555550101",
      "date_of_birth": "1980-05-15"
    },
    "call_id": "test-001"
  }' | jq .

# Test 3: Get Patient Info
echo ""
echo "3️⃣ Testing get_patient_info..."
curl -X POST $BASE_URL \
  -H "Content-Type: application/json" \
  -d '{
    "action": "get_patient_info",
    "parameters": {
      "patient_id": "PAT_001",
      "info_type": "upcoming_appointments"
    },
    "call_id": "test-001"
  }' | jq .

echo ""
echo "✅ Tests complete!"
