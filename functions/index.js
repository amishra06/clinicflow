// functions/index.js
const express = require('express');
const webhook = require('./webhooks/msmillis-webhook');

const app = express();
app.use(express.json());

// Health check endpoint
app.get('/', (req, res) => {
  res.status(200).send('ClinicFlow Webhook Service Running');
});

// Separate endpoints for each function
app.post('/check_availability', (req, res) => {
  req.body.action = 'check_availability';
  req.body.call_id = req.body.session_id;
  webhook.handler(req, res);
});

app.post('/verify_patient', (req, res) => {
  req.body.action = 'verify_patient';
  req.body.call_id = req.body.session_id;
  webhook.handler(req, res);
});

app.post('/book_appointment', (req, res) => {
  req.body.action = 'book_appointment';
  req.body.call_id = req.body.session_id;
  webhook.handler(req, res);
});

app.post('/get_patient_appointments', (req, res) => {
  req.body.action = 'get_patient_appointments';
  req.body.call_id = req.body.session_id;
  webhook.handler(req, res);
});

// Generic webhook endpoint (auto-detect based on parameters)
app.post('/webhook', (req, res) => {
  // Auto-detect action based on parameters
  const params = Object.keys(req.body);
  
  if (params.includes('provider_id') && params.includes('date')) {
    req.body.action = 'check_availability';
  } else if (params.includes('phone') && !params.includes('patient_id')) {
    req.body.action = 'verify_patient';
  } else if (params.includes('patient_id') && params.includes('slot_id')) {
    req.body.action = 'book_appointment';
  } else if (params.includes('patient_id') && !params.includes('slot_id')) {
    req.body.action = 'get_patient_appointments';
  }
  
  req.body.call_id = req.body.session_id;
  webhook.handler(req, res);
});

// Start server
const PORT = process.env.PORT || 8080;
app.listen(PORT, () => {
  console.log(`Server listening on port ${PORT}`);
});

// Export for Cloud Functions compatibility
exports.msMillisWebhook = webhook.handler;
