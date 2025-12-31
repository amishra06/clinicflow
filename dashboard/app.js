// dashboard/app.js
// Real-time dashboard logic with Firestore listeners

// Firebase configuration
const firebaseConfig = {
  apiKey: "YOUR_API_KEY",
  authDomain: "YOUR_PROJECT.firebaseapp.com",
  projectId: "YOUR_PROJECT_ID",
  storageBucket: "YOUR_PROJECT.appspot.com",
  messagingSenderId: "YOUR_SENDER_ID",
  appId: "YOUR_APP_ID"
};

// Initialize Firebase
firebase.initializeApp(firebaseConfig);
const db = firebase.firestore();

// State
let activeCalls = new Map();
let recentCalls = [];
let todayMetrics = {
  totalCalls: 0,
  appointmentsBooked: 0,
  avgDuration: 0
};

// Initialize dashboard
document.addEventListener('DOMContentLoaded', () => {
  console.log('🚀 ClinicFlow Dashboard initialized');
  setupRealtimeListeners();
  updateClock();
  setInterval(updateClock, 1000);
});

/**
 * Setup real-time Firestore listeners
 */
function setupRealtimeListeners() {
  // Listen to active call sessions
  db.collection('callSessions')
    .where('status', '==', 'active')
    .onSnapshot((snapshot) => {
      snapshot.docChanges().forEach((change) => {
        const callData = { id: change.doc.id, ...change.doc.data() };
        
        if (change.type === 'added') {
          activeCalls.set(callData.id, callData);
          console.log('📞 New call:', callData.phoneNumber);
        } else if (change.type === 'modified') {
          activeCalls.set(callData.id, callData);
        } else if (change.type === 'removed') {
          activeCalls.delete(callData.id);
          console.log('✅ Call ended:', callData.phoneNumber);
        }
      });

      renderActiveCalls();
      updateMetrics();
    }, (error) => {
      console.error('❌ Error listening to active calls:', error);
    });

  // Listen to completed calls (for recent calls table)
  db.collection('callSessions')
    .where('status', '==', 'completed')
    .orderBy('startTime', 'desc')
    .limit(20)
    .onSnapshot((snapshot) => {
      recentCalls = snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      }));
      renderRecentCalls();
      updateMetrics();
    });
}

/**
 * Render active calls grid
 */
function renderActiveCalls() {
  const grid = document.getElementById('activeCallsGrid');
  
  if (activeCalls.size === 0) {
    grid.innerHTML = `
      <div class="text-center py-12">
        <svg class="mx-auto h-12 w-12 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z"/>
        </svg>
        <p class="mt-2 text-sm text-gray-500">No active calls</p>
      </div>
    `;
    return;
  }

  grid.innerHTML = `
    <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
      ${Array.from(activeCalls.values()).map(call => renderCallCard(call)).join('')}
    </div>
  `;
}

/**
 * Render individual call card
 */
function renderCallCard(call) {
  const duration = calculateDuration(call.startTime);
  const latestTool = call.toolExecutions?.[call.toolExecutions.length - 1];
  const patientDisplay = call.patientName || formatPhone(call.phoneNumber);
  
  return `
    <div class="border border-gray-200 rounded-lg p-4 hover:shadow-md transition-shadow">
      <!-- Header -->
      <div class="flex items-center justify-between mb-3">
        <div class="flex items-center space-x-2">
          <div class="h-10 w-10 bg-blue-100 rounded-full flex items-center justify-center">
            <svg class="h-5 w-5 text-blue-600" fill="currentColor" viewBox="0 0 20 20">
              <path d="M10 9a3 3 0 100-6 3 3 0 000 6zm-7 9a7 7 0 1114 0H3z"/>
            </svg>
          </div>
          <div>
            <div class="font-semibold text-gray-900">${patientDisplay}</div>
            <div class="text-xs text-gray-500">${call.phoneNumber}</div>
          </div>
        </div>
        <div class="flex items-center space-x-1">
          <span class="pulse-dot h-2 w-2 bg-green-500 rounded-full"></span>
          <span class="text-xs text-gray-600">${duration}</span>
        </div>
      </div>

      <!-- Status -->
      ${call.verified ? `
        <div class="mb-2">
          <span class="inline-flex items-center px-2 py-1 rounded text-xs font-medium bg-green-100 text-green-800">
            ✓ Verified
          </span>
        </div>
      ` : `
        <div class="mb-2">
          <span class="inline-flex items-center px-2 py-1 rounded text-xs font-medium bg-yellow-100 text-yellow-800">
            Identifying...
          </span>
        </div>
      `}

      <!-- Latest Activity -->
      ${latestTool ? `
        <div class="bg-gray-50 rounded p-2 mb-3">
          <div class="text-xs text-gray-500">Latest action:</div>
          <div class="text-sm font-medium text-gray-700">${formatToolName(latestTool.tool)}</div>
          <div class="text-xs text-gray-600 mt-1">${latestTool.result || ''}</div>
        </div>
      ` : ''}

      <!-- Conversation Preview -->
      ${call.conversationHistory && call.conversationHistory.length > 0 ? `
        <div class="bg-blue-50 rounded p-2 mb-3 transcript-scroll max-h-32 overflow-y-auto">
          ${call.conversationHistory.slice(-3).map(turn => `
            <div class="text-xs mb-1">
              <span class="font-semibold ${turn.speaker === 'patient' ? 'text-blue-700' : 'text-gray-700'}">
                ${turn.speaker === 'patient' ? '👤' : '🤖'}
              </span>
              <span class="text-gray-600">${turn.text}</span>
            </div>
          `).join('')}
        </div>
      ` : ''}

      <!-- Actions -->
      <div class="flex space-x-2">
        <button onclick="viewCallDetails('${call.id}')" 
                class="flex-1 px-3 py-2 bg-blue-600 text-white text-xs font-medium rounded hover:bg-blue-700">
          View Details
        </button>
        <button onclick="transferCall('${call.id}')" 
                class="flex-1 px-3 py-2 bg-gray-600 text-white text-xs font-medium rounded hover:bg-gray-700">
          Transfer
        </button>
      </div>
    </div>
  `;
}

/**
 * Render recent calls table
 */
function renderRecentCalls() {
  const tbody = document.getElementById('recentCallsTable');
  
  if (recentCalls.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="5" class="px-6 py-12 text-center text-sm text-gray-500">
          No recent calls
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = recentCalls.map(call => {
    const duration = Math.floor((call.endTime?.toMillis() - call.startTime?.toMillis()) / 1000);
    const outcome = call.contextData?.appointmentId ? 'Appointment Booked' : 'Info Provided';
    const outcomeColor = call.contextData?.appointmentId ? 'green' : 'blue';
    
    return `
      <tr class="hover:bg-gray-50">
        <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
          ${formatTime(call.startTime)}
        </td>
        <td class="px-6 py-4 whitespace-nowrap text-sm">
          <div class="font-medium text-gray-900">${call.patientName || 'Unknown'}</div>
          <div class="text-gray-500">${call.phoneNumber}</div>
        </td>
        <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
          ${formatDuration(duration)}
        </td>
        <td class="px-6 py-4 whitespace-nowrap">
          <span class="inline-flex px-2 py-1 text-xs font-medium rounded-full bg-${outcomeColor}-100 text-${outcomeColor}-800">
            ${outcome}
          </span>
        </td>
        <td class="px-6 py-4 whitespace-nowrap text-sm">
          <button onclick="viewCallDetails('${call.id}')" 
                  class="text-blue-600 hover:text-blue-900 font-medium">
            View
          </button>
        </td>
      </tr>
    `;
  }).join('');
}

/**
 * Update metrics display
 */
function updateMetrics() {
  // Active calls count
  document.getElementById('activeCallsCount').textContent = activeCalls.size;

  // Calculate today's metrics from recent calls
  const today = new Date().toDateString();
  const todayCalls = recentCalls.filter(call => 
    new Date(call.startTime?.toMillis()).toDateString() === today
  );

  const bookedToday = todayCalls.filter(call => call.contextData?.appointmentId).length;
  const successRate = todayCalls.length > 0 
    ? Math.round((bookedToday / todayCalls.length) * 100) 
    : 0;

  const totalDuration = todayCalls.reduce((sum, call) => {
    if (call.endTime && call.startTime) {
      return sum + (call.endTime.toMillis() - call.startTime.toMillis());
    }
    return sum;
  }, 0);

  const avgDuration = todayCalls.length > 0 
    ? Math.floor(totalDuration / todayCalls.length / 1000) 
    : 0;

  document.getElementById('todayCallsCount').textContent = `${todayCalls.length} calls today`;
  document.getElementById('bookedTodayCount').textContent = bookedToday;
  document.getElementById('successRate').textContent = `${successRate}%`;
  document.getElementById('avgDuration').textContent = formatDuration(avgDuration);
}

/**
 * Utility functions
 */
function calculateDuration(startTime) {
  if (!startTime) return '0:00';
  const seconds = Math.floor((Date.now() - startTime.toMillis()) / 1000);
  return formatDuration(seconds);
}

function formatDuration(seconds) {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function formatPhone(phone) {
  const cleaned = phone.replace(/\D/g, '');
  const match = cleaned.match(/^(\d{1})(\d{3})(\d{3})(\d{4})$/);
  if (match) {
    return `+${match[1]} (${match[2]}) ${match[3]}-${match[4]}`;
  }
  return phone;
}

function formatTime(timestamp) {
  if (!timestamp) return '';
  const date = new Date(timestamp.toMillis());
  return date.toLocaleTimeString('en-US', { 
    hour: 'numeric', 
    minute: '2-digit' 
  });
}

function formatToolName(tool) {
  return tool.replace(/_/g, ' ')
    .split(' ')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function updateClock() {
  const now = new Date();
  document.getElementById('currentTime').textContent = now.toLocaleString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit'
  });
}

/**
 * Action handlers
 */
function viewCallDetails(callId) {
  alert(`View details for call: ${callId}\n\n(Full modal would show transcript, tools used, etc.)`);
}

function transferCall(callId) {
  if (confirm('Transfer this call to a staff member?')) {
    // In real implementation, this would trigger a Twilio API call
    alert('Call transfer initiated');
  }
}
