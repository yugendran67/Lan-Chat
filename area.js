// ===============================
// LAN Chat - Master Level JavaScript
// ===============================

// Global state
const state = {
  socket: null,
  username: localStorage.getItem('lan_username') || '',
  avatar: parseInt(localStorage.getItem('lan_avatar')) || 0,
  isConnected: false,
  isDarkMode: localStorage.getItem('theme') === 'dark',
  users: new Map(),
  currentFile: null,
  reconnectAttempts: 0,
  maxReconnectAttempts: 10,
  reconnectDelay: 2000,
  pingInterval: null,
  lastPingTime: 0,
  // Voice recording state
  isRecording: false,
  mediaRecorder: null,
  audioChunks: [],
  voiceAudioBlob: null
};

// Avatar configuration
const avatars = [
  { id: 0, name: 'Default', color: '#6366f1' },
  { id: 1, name: 'Nature', color: '#10b981' },
  { id: 2, name: 'Professional', color: '#f59e0b' },
  { id: 3, name: 'Traveler', color: '#ec4899' },
  { id: 4, name: 'Creative', color: '#ef4444' },
  { id: 5, name: 'Magic', color: '#8b5cf6' }
];

// DOM Elements
const elements = {
  messagesContainer: document.getElementById('messagesContainer'),
  messagesList: document.getElementById('messagesList'),
  messageInput: document.getElementById('messageInput'),
  sendBtn: document.getElementById('sendBtn'),
  fileInput: document.getElementById('fileInput'),
  filePreview: document.getElementById('filePreview'),
  fileName: document.getElementById('fileName'),
  fileSize: document.getElementById('fileSize'),
  usersList: document.getElementById('usersList'),
  userCount: document.getElementById('userCount'),
  headerUserCount: document.getElementById('headerUserCount'),
  currentUserName: document.getElementById('currentUserName'),
  currentUserAvatar: document.getElementById('currentUserAvatar'),
  connectionStatus: document.getElementById('connectionStatus'),
  themeLabel: document.getElementById('themeLabel'),
  sidebar: document.getElementById('sidebar'),
  settingsPanel: document.getElementById('settingsPanel'),
  welcomeMessage: document.getElementById('welcomeMessage'),
  toastContainer: document.getElementById('toastContainer')
};

// ===============================
// Initialization
// =============================== 

function init() {
  // Check authentication
  if (!state.username) {
    window.location.href = 'login.html';
    return;
  }

  // Apply saved theme
  if (state.isDarkMode) {
    document.body.classList.add('dark');
    elements.themeLabel.textContent = 'Dark';
  }

  // Update UI with user info
  updateUserInfo();

  // Initialize WebSocket connection
  connectWebSocket();

  // Setup event listeners
  setupEventListeners();

  // Register service worker
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('service-worker.js').catch(() => {});
  }
  
  // Handle visibility change for mobile (reconnect when app becomes visible)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !state.isConnected) {
      console.log('Page visible, attempting to reconnect...');
      state.reconnectAttempts = 0;
      connectWebSocket();
    }
  });
  
  // Handle online/offline events
  window.addEventListener('online', () => {
    if (!state.isConnected) {
      console.log('Network online, reconnecting...');
      state.reconnectAttempts = 0;
      connectWebSocket();
    }
  });
}

// ===============================
// WebSocket Connection
// ===============================

function connectWebSocket() {
  const serverIP = location.hostname || 'localhost';
  const wsUrl = `ws://${serverIP}:8001`;

  updateConnectionStatus('connecting');
  
  // Clear any existing ping interval
  if (state.pingInterval) {
    clearInterval(state.pingInterval);
  }

  state.socket = new WebSocket(wsUrl);

  state.socket.onopen = () => {
    state.isConnected = true;
    state.reconnectAttempts = 0;
    state.reconnectDelay = 2000;
    updateConnectionStatus('connected');
    sendJoinNotification();
    showToast('Connected to chat server', 'success');
    
    // Start ping keepalive for mobile
    startPingKeepalive();
  };

  state.socket.onclose = (event) => {
    state.isConnected = false;
    updateConnectionStatus('disconnected');
    
    // Clear ping interval
    if (state.pingInterval) {
      clearInterval(state.pingInterval);
      state.pingInterval = null;
    }
    
    // Exponential backoff for mobile reconnection
    if (state.reconnectAttempts < state.maxReconnectAttempts) {
      state.reconnectAttempts++;
      // Increase delay for mobile (up to 10 seconds)
      const delay = Math.min(state.reconnectDelay * Math.pow(1.5, state.reconnectAttempts - 1), 10000);
      showToast(`Reconnecting... (${state.reconnectAttempts}/${state.maxReconnectAttempts})`, 'info');
      setTimeout(connectWebSocket, delay);
    } else {
      showToast('Unable to connect. Please refresh the page.', 'error');
    }
  };

  state.socket.onerror = (error) => {
    console.error('WebSocket error:', error);
    updateConnectionStatus('disconnected');
  };

  state.socket.onmessage = (event) => {
    handleMessage(JSON.parse(event.data));
  };
}

// Ping keepalive for mobile connections
function startPingKeepalive() {
  // Send ping every 25 seconds to keep connection alive on mobile
  state.pingInterval = setInterval(() => {
    if (state.socket && state.isConnected && state.socket.readyState === WebSocket.OPEN) {
      try {
        state.socket.send(JSON.stringify({ type: 'ping' }));
      } catch (e) {
        console.log('Ping failed, reconnecting...');
        state.socket.close();
      }
    }
  }, 25000);
}

function updateConnectionStatus(status) {
  const statusEl = elements.connectionStatus;
  statusEl.className = 'connection-status';
  
  switch (status) {
    case 'connected':
      statusEl.classList.add('connected');
      statusEl.innerHTML = '<span class="status-dot"></span>Connected';
      break;
    case 'disconnected':
      statusEl.classList.add('disconnected');
      statusEl.innerHTML = '<span class="status-dot"></span>Disconnected';
      break;
    default:
      statusEl.innerHTML = '<span class="status-dot"></span>Connecting...';
  }
}

// ===============================
// Message Handling
// ===============================

function handleMessage(data) {
  switch (data.type) {
    case 'text':
      addMessage(data.username, data.message, 'received', data.avatar);
      break;
    case 'file':
      handleFileReceived(data);
      break;
    case 'voice':
      handleVoiceReceived(data);
      break;
    case 'user_joined':
      handleUserJoined(data);
      break;
    case 'user_left':
      handleUserLeft(data);
      break;
    case 'users_list':
      handleUsersList(data);
      break;
    case 'name_changed':
      handleNameChanged(data);
      break;
    case 'ping':
      // Respond to keep-alive ping
      sendSocketMessage({ type: 'pong', username: state.username });
      break;
    default:
      console.log('Unknown message type:', data.type);
  }
}

// ===============================
// Message/File Sending
// ===============================

function sendMessageOrFile() {
  if (state.currentFile) {
    sendFile();
  } else {
    sendMessage();
  }
}

function sendMessage() {
  const message = elements.messageInput.value.trim();
  
  if (!message || !state.isConnected) {
    if (!state.isConnected) {
      showToast('Not connected to server', 'error');
    }
    return;
  }

  // Hide welcome message
  elements.welcomeMessage.classList.add('hidden');

  // Send message
  sendSocketMessage({
    type: 'text',
    username: state.username,
    message: message,
    avatar: state.avatar
  });

  // Add to own messages
  addMessage(state.username, message, 'sent', state.avatar);

  // Clear input
  elements.messageInput.value = '';
  autoResize(elements.messageInput);
}

function addMessage(sender, content, type, avatar) {
  const messageDiv = document.createElement('div');
  messageDiv.className = `message ${type}`;

  const isOwn = type === 'sent';
  const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  const avatarColor = avatars[avatar]?.color || avatars[0].color;

  messageDiv.innerHTML = `
    ${!isOwn ? `
      <div class="message-sender" style="color: ${avatarColor}">
        ${escapeHtml(sender)}
      </div>
    ` : ''}
    <div class="message-bubble">
      <div class="message-content">${escapeHtml(content)}</div>
      <div class="message-time">${time}</div>
    </div>
  `;

  elements.messagesList.appendChild(messageDiv);
  scrollToBottom();
}

// ===============================
// File Handling
// ===============================

function handleFileSelect(event) {
  const file = event.target.files[0];
  if (!file) return;

  // Check file size (max 50MB)
  if (file.size > 50 * 1024 * 1024) {
    showToast('File too large. Maximum size is 50MB.', 'error');
    return;
  }

  state.currentFile = file;
  
  elements.fileName.textContent = file.name;
  elements.fileSize.textContent = formatFileSize(file.size);
  elements.filePreview.classList.add('active');
}

function sendFile() {
  if (!state.currentFile || !state.isConnected) {
    if (!state.isConnected) {
      showToast('Not connected to server', 'error');
    }
    return;
  }

  const file = state.currentFile;
  
  // Hide welcome message
  elements.welcomeMessage.classList.add('hidden');

  // Upload file via HTTP
  const formData = new FormData();
  formData.append('file', file);
  
  const serverIP = location.hostname || 'localhost';
  const uploadUrl = `http://${serverIP}:8000/upload`;
  
  showToast('Uploading file...', 'info');
  
  fetch(uploadUrl, {
    method: 'POST',
    body: formData
  })
  .then(response => {
    if (!response.ok) {
      throw new Error(`Upload failed: HTTP ${response.status}`);
    }
    return response.json();
  })
  .then(data => {
    if (data.success) {
      // Broadcast file info to others via WebSocket
      sendSocketMessage({
        type: 'file_info',
        filename: file.name,
        size: file.size,
        url: data.url,
        username: state.username,
        avatar: state.avatar
      });

      // Add file message to own chat
      addFileMessage(state.username, file.name, file.size, 'sent', data.url);
      clearFile();
      showToast('File sent successfully', 'success');
    } else {
      throw new Error(data.error || 'Upload failed');
    }
  })
  .catch(error => {
    console.error('Upload error:', error);
    showToast('Error uploading file: ' + error.message, 'error');
  });
}

function handleFileReceived(data) {
  addFileMessage(data.username, data.filename, data.size, 'received', data.url);
}

function addFileMessage(sender, filename, size, type, url = null) {
  const messageDiv = document.createElement('div');
  messageDiv.className = `message ${type}`;

  const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  messageDiv.innerHTML = `
    <div class="message-bubble">
      ${type === 'received' ? `<div class="message-sender">${escapeHtml(sender)}</div>` : ''}
      <div class="file-message">
        <div class="file-icon">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
            <polyline points="14 2 14 8 20 8"></polyline>
          </svg>
        </div>
        <div class="file-details">
          <span class="file-name">${escapeHtml(filename)}</span>
          <span class="file-meta">${formatFileSize(size)}</span>
        </div>
        ${url ? `
          <a href="${url}" target="_blank" class="file-download" download>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
              <polyline points="7 10 12 15 17 10"></polyline>
              <line x1="12" y1="15" x2="12" y2="3"></line>
            </svg>
            Download
          </a>
        ` : ''}
      </div>
      <div class="message-time">${time}</div>
    </div>
  `;

  elements.messagesList.appendChild(messageDiv);
  scrollToBottom();
}

function clearFile() {
  state.currentFile = null;
  elements.filePreview.classList.remove('active');
  elements.fileInput.value = '';
}

function downloadFile(filename) {
  showToast('Click the download button to save the file', 'info');
}

// ===============================
// Voice Message Handling
// ===============================

function isSecureContext() {
  return window.isSecureContext || 
         location.hostname === 'localhost' || 
         location.hostname === '127.0.0.1' ||
         location.protocol === 'https:';
}

async function toggleVoiceRecording() {
  const voiceBtn = document.getElementById('voiceBtn');
  const micIcon = document.getElementById('micIcon');
  const stopIcon = document.getElementById('stopIcon');
  
  console.log('API CHECK - mediaDevices:', !!navigator.mediaDevices, 'getUserMedia:', !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia), 'MediaRecorder:', !!MediaRecorder);
  
  // Check for newer API first, then fall back to older API
  const getUserMedia = (navigator.mediaDevices && navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)) || 
                       (navigator.getUserMedia && navigator.getUserMedia.bind(navigator));
  
  console.log('getUserMedia function:', !!getUserMedia);
  
  if (!getUserMedia) {
    // More specific detection and helpful message
    const isSecureContext = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    
    let message = 'Microphone not available. ';
    if (!isSecureContext) {
      message += 'Use HTTPS or localhost. ';
    }
    if (isMobile) {
      message += 'On mobile: chrome://flags → add your server URL to "Insecure origins". ';
    }
    message += 'Check browser settings or use Chrome.';
    
    showToast(message, 'error', 8000);
    return;
  }
  
  if (!MediaRecorder) {
    showToast('Recording not supported. Use Chrome, Edge, or Firefox.', 'error');
    return;
  }
  
  // If currently recording, stop it
  if (state.isRecording) {
    // Stop recording
    if (state.mediaRecorder && state.mediaRecorder.state !== 'inactive') {
      state.mediaRecorder.stop();
    }
    state.isRecording = false;
    voiceBtn.classList.remove('recording');
    // Show mic icon, hide stop icon
    if (micIcon) micIcon.style.display = 'block';
    if (stopIcon) stopIcon.style.display = 'none';
    showToast('Recording sent!', 'success');
    return;
  }
  
  // Start recording
  let stream = null;
  try {
    console.log('Requesting microphone access...');
    const isHttps = location.protocol === 'https:';
    const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    console.log('Host:', location.hostname, 'HTTPS:', isHttps, 'Mobile:', isMobile);
    
    // Check if mediaDevices is supported
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showToast('Your browser does not support audio recording', 'error');
      return;
    }
    
    // IMPORTANT: First call getUserMedia to trigger permission dialog
    // enumerateDevices returns empty list BEFORE permission is granted
    console.log('Step 1: Requesting microphone permission (this shows popup)...');
    stream = await getUserMedia({
      audio: true
    });
    
    console.log('Step 2: Permission granted! Stream:', stream);
    console.log('Stream active:', stream.active);
    console.log('Tracks:', stream.getTracks().map(t => t.label));
    
    // Now enumerate devices
    const devices = await navigator.mediaDevices.enumerateDevices();
    const audioInputs = devices.filter(d => d.kind === 'audioinput');
    console.log('Found audio devices:', audioInputs.length);
    
    if (audioInputs.length === 0) {
      showToast('Warning: No audio input devices found, but recording started', 'info');
    }
    
    // Determine mime type
    let mimeType = 'audio/webm';
    if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) {
      mimeType = 'audio/webm;codecs=opus';
    } else if (MediaRecorder.isTypeSupported('audio/webm')) {
      mimeType = 'audio/webm';
    } else if (MediaRecorder.isTypeSupported('audio/mp4')) {
      mimeType = 'audio/mp4';
    }
    
    console.log('Using mimeType:', mimeType);
    
    state.mediaRecorder = new MediaRecorder(stream, { mimeType: mimeType });
    state.audioChunks = [];
    
    state.mediaRecorder.ondataavailable = (event) => {
      if (event.data.size > 0) {
        state.audioChunks.push(event.data);
      }
    };
    
    state.mediaRecorder.onstop = async () => {
      console.log('Recording stopped, processing audio...');
      
      // Stop all tracks
      if (stream && stream.getTracks) stream.getTracks().forEach(track => track.stop());
      
      // Reset UI icons
      if (micIcon) micIcon.style.display = 'block';
      if (stopIcon) stopIcon.style.display = 'none';
      voiceBtn.classList.remove('recording');
      state.isRecording = false;
      
      if (state.audioChunks.length === 0) {
        showToast('No audio recorded', 'error');
        return;
      }
      
      const audioBlob = new Blob(state.audioChunks, { type: mimeType });
      console.log('Audio blob created, size:', audioBlob.size);
      
      // Send the voice message
      await sendVoiceMessage(audioBlob);
      showToast('Voice message sent!', 'success');
    };
    
    state.mediaRecorder.onerror = (error) => {
      console.error('MediaRecorder error:', error);
      if (stream && stream.getTracks) stream.getTracks().forEach(track => track.stop());
      state.isRecording = false;
      voiceBtn.classList.remove('recording');
      if (micIcon) micIcon.style.display = 'block';
      if (stopIcon) stopIcon.style.display = 'none';
      showToast('Recording error', 'error');
    };
    
    // Start recording
    state.mediaRecorder.start(100);
    state.isRecording = true;
    voiceBtn.classList.add('recording');
    // Show stop icon, hide mic icon
    if (micIcon) micIcon.style.display = 'none';
    if (stopIcon) stopIcon.style.display = 'block';
    showToast('Recording... Click button to stop and send', 'info');
    
  } catch (error) {
    console.error('Error accessing microphone:', error);
    console.error('Error name:', error.name);
    console.error('Error message:', error.message);
    
    // Stop any streams that were created
    if (stream && stream.getTracks) {
      stream.getTracks().forEach(track => track.stop());
    }
    
    // Always reset recording state on error
    state.isRecording = false;
    voiceBtn.classList.remove('recording');
    if (micIcon) micIcon.style.display = 'block';
    if (stopIcon) stopIcon.style.display = 'none';
    
    // Provide more specific error messages
    if (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError') {
      const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
      let message = 'Microphone access denied! ';
      if (isMobile) {
        message += 'Go to chrome://flags → "Insecure origins" → add: http://' + location.hostname + ' ';
      }
      message += 'Allow microphone in browser settings and reload.';
      showToast(message, 'error', 10000);
    } else if (error.name === 'NotFoundError' || error.name === 'DevicesNotFoundError') {
      showToast('No microphone found. Connect a microphone and grant permission.', 'error');
    } else if (error.name === 'NotReadableError' || error.name === 'TrackStartError') {
      showToast('Microphone in use by another app. Close other apps using mic.', 'error');
    } else {
      showToast('Mic error: ' + error.name + '. Try using localhost instead of IP address.', 'error');
    }
  }
}

// Log browser info for debugging
console.log('Browser info:', {
  userAgent: navigator.userAgent,
  isSecureContext: isSecureContext(),
  location: location.href,
  protocol: location.protocol,
  hostname: location.hostname
});

async function sendVoiceMessage(audioBlob) {
  if (!state.isConnected) {
    showToast('Not connected to server', 'error');
    return;
  }
  
  // Hide welcome message
  elements.welcomeMessage.classList.add('hidden');
  
  // Create filename with timestamp
  const filename = `voice_${Date.now()}.webm`;
  
  // Upload voice file
  const formData = new FormData();
  formData.append('file', audioBlob, filename);
  
  const serverIP = location.hostname || 'localhost';
  const uploadUrl = `http://${serverIP}:8000/upload`;
  
  showToast('Sending voice message...', 'info');
  
  try {
    const response = await fetch(uploadUrl, {
      method: 'POST',
      body: formData
    });
    
    if (!response.ok) {
      throw new Error('Upload failed');
    }
    
    const data = await response.json();
    
    if (data.success) {
      // Send voice message via WebSocket
      sendSocketMessage({
        type: 'voice',
        filename: filename,
        url: data.url,
        duration: state.audioChunks.length, // Approximate duration
        username: state.username,
        avatar: state.avatar
      });
      
      // Add voice message to own chat
      addVoiceMessage(state.username, data.url, 'sent', state.avatar);
      showToast('Voice message sent', 'success');
    }
  } catch (error) {
    console.error('Voice upload error:', error);
    showToast('Failed to send voice message', 'error');
  }
}

function addVoiceMessage(sender, url, type, avatar) {
  const messageDiv = document.createElement('div');
  messageDiv.className = `message ${type}`;
  
  const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const isOwn = type === 'sent';
  const avatarColor = avatars[avatar]?.color || avatars[0].color;
  
  messageDiv.innerHTML = `
    ${!isOwn ? `<div class="message-sender" style="color: ${avatarColor}">${escapeHtml(sender)}</div>` : ''}
    <div class="message-bubble">
      <div class="voice-message">
        <button class="play-voice-btn" onclick="playVoiceMessage(this, '${url}')">
          <svg viewBox="0 0 24 24" fill="currentColor">
            <path d="M8 5v14l11-7z"></path>
          </svg>
        </button>
        <div class="voice-wave">
          <span></span><span></span><span></span><span></span><span></span>
        </div>
        <span class="voice-duration">Voice</span>
      </div>
      <div class="message-time">${time}</div>
    </div>
  `;
  
  elements.messagesList.appendChild(messageDiv);
  scrollToBottom();
}

function playVoiceMessage(btn, url) {
  const audio = new Audio(url);
  const icon = btn.querySelector('svg');
  
  if (btn.classList.contains('playing')) {
    audio.pause();
    audio.currentTime = 0;
    btn.classList.remove('playing');
    icon.innerHTML = '<path d="M8 5v14l11-7z"></path>';
  } else {
    // Stop any other playing audio
    document.querySelectorAll('.play-voice-btn.playing').forEach(b => {
      b.classList.remove('playing');
      b.querySelector('svg').innerHTML = '<path d="M8 5v14l11-7z"></path>';
    });
    
    audio.play();
    btn.classList.add('playing');
    icon.innerHTML = '<rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect>';
    
    audio.onended = () => {
      btn.classList.remove('playing');
      icon.innerHTML = '<path d="M8 5v14l11-7z"></path>';
    };
  }
}

function handleVoiceReceived(data) {
  addVoiceMessage(data.username, data.url, 'received', data.avatar);
}

// ===============================
// User Management
// ===============================

function handleUserJoined(data) {
  state.users.set(data.username, {
    avatar: data.avatar,
    joinedAt: Date.now()
  });
  updateUsersList();
  addSystemMessage(`${escapeHtml(data.username)} joined the chat`);
  showToast(`${escapeHtml(data.username)} joined`, 'info');
}

function handleUserLeft(data) {
  state.users.delete(data.username);
  updateUsersList();
  addSystemMessage(`${escapeHtml(data.username)} left the chat`);
}

function handleUsersList(data) {
  state.users.clear();
  data.users.forEach(user => {
    state.users.set(user.username, {
      avatar: user.avatar,
      joinedAt: user.joinedAt
    });
  });
  updateUsersList();
}

function handleNameChanged(data) {
  // Update username in our map if it was us
  if (data.oldUsername === state.username) {
    state.username = data.newUsername;
    localStorage.setItem('lan_username', state.username);
    updateUserInfo();
  }

  // Update user in our map
  const userData = state.users.get(data.oldUsername);
  if (userData) {
    state.users.delete(data.oldUsername);
    state.users.set(data.newUsername, userData);
  }

  updateUsersList();
  addSystemMessage(`${escapeHtml(data.oldUsername)} is now ${escapeHtml(data.newUsername)}`);
}

function updateUsersList() {
  elements.userCount.textContent = state.users.size;
  elements.headerUserCount.textContent = state.users.size;

  const listHtml = [];
  
  // Add current user first
  listHtml.push(`
    <div class="user-item current">
      <div class="user-avatar-small" style="background: linear-gradient(135deg, ${avatars[state.avatar].color}, ${avatars[state.avatar].color}99)">
        <svg viewBox="0 0 24 24" fill="currentColor">
          <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 3c1.66 0 3 1.34 3 3s-1.34 3-3 3-3-1.34-3-3 1.34-3 3-3zm0 14.2c-2.5 0-4.71-1.28-6-3.22.03-1.99 4-3.08 6-3.08 1.99 0 5.97 1.09 6 3.08-1.29 1.94-3.5 3.22-6 3.22z"></path>
        </svg>
      </div>
      <div class="user-item-info">
        <span class="user-item-name">${escapeHtml(state.username)} (You)</span>
        <span class="user-item-status"><span class="status-dot-small"></span>Online</span>
      </div>
    </div>
  `);

  // Add other users
  state.users.forEach((userData, username) => {
    if (username !== state.username) {
      const avatarColor = avatars[userData.avatar]?.color || avatars[0].color;
      listHtml.push(`
        <div class="user-item">
          <div class="user-avatar-small" style="background: linear-gradient(135deg, ${avatarColor}, ${avatarColor}99)">
            <svg viewBox="0 0 24 24" fill="currentColor">
              <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 3c1.66 0 3 1.34 3 3s-1.34 3-3 3-3-1.34-3-3 1.34-3 3-3zm0 14.2c-2.5 0-4.71-1.28-6-3.22.03-1.99 4-3.08 6-3.08 1.99 0 5.97 1.09 6 3.08-1.29 1.94-3.5 3.22-6 3.22z"></path>
            </svg>
          </div>
          <div class="user-item-info">
            <span class="user-item-name">${escapeHtml(username)}</span>
            <span class="user-item-status"><span class="status-dot-small"></span>Online</span>
          </div>
        </div>
      `);
    }
  });

  if (listHtml.length === 1) {
    elements.usersList.innerHTML = `
      <div class="loading-users">
        <span>No other users online yet</span>
      </div>
    `;
  } else {
    elements.usersList.innerHTML = listHtml.join('');
  }
}

function addSystemMessage(text) {
  const messageDiv = document.createElement('div');
  messageDiv.className = 'system-message';
  messageDiv.textContent = text;
  elements.messagesList.appendChild(messageDiv);
  scrollToBottom();
}

// ===============================
// Settings & Actions
// ===============================

function toggleTheme() {
  state.isDarkMode = !state.isDarkMode;
  document.body.classList.toggle('dark', state.isDarkMode);
  localStorage.setItem('theme', state.isDarkMode ? 'dark' : 'light');
  elements.themeLabel.textContent = state.isDarkMode ? 'Dark' : 'Light';
  showToast(`${state.isDarkMode ? 'Dark' : 'Light'} mode enabled`, 'info');
}

function showEditName() {
  document.getElementById('editNameModal').classList.add('active');
  document.getElementById('newNameInput').value = state.username;
  document.getElementById('newNameInput').focus();
}

function updateName() {
  const newName = document.getElementById('newNameInput').value.trim();
  
  if (!newName || newName.length < 2) {
    showToast('Name must be at least 2 characters', 'error');
    return;
  }

  if (newName === state.username) {
    closeModal('editNameModal');
    return;
  }

  // Notify server
  sendSocketMessage({
    type: 'name_change',
    oldUsername: state.username,
    newUsername: newName,
    avatar: state.avatar
  });

  closeModal('editNameModal');
  showToast('Name updated successfully', 'success');
}

function showAvatarPicker() {
  const grid = document.getElementById('avatarPickerGrid');
  grid.innerHTML = avatars.map((avatar, index) => `
    <button class="avatar-picker-option ${index === state.avatar ? 'selected' : ''}" 
            onclick="changeAvatar(${index})">
      <svg viewBox="0 0 24 24" fill="currentColor">
        <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 3c1.66 0 3 1.34 3 3s-1.34 3-3 3-3-1.34-3-3 1.34-3 3-3zm0 14.2c-2.5 0-4.71-1.28-6-3.22.03-1.99 4-3.08 6-3.08 1.99 0 5.97 1.09 6 3.08-1.29 1.94-3.5 3.22-6 3.22z"></path>
      </svg>
    </button>
  `).join('');

  document.getElementById('avatarModal').classList.add('active');
}

function changeAvatar(index) {
  state.avatar = index;
  localStorage.setItem('lan_avatar', index);
  updateUserInfo();
  closeModal('avatarModal');
  showToast('Avatar updated', 'success');
}

function leaveChat() {
  if (confirm('Are you sure you want to leave the chat?')) {
    // Notify server
    if (state.socket && state.isConnected) {
      sendSocketMessage({
        type: 'leave',
        username: state.username
      });
      state.socket.close();
    }

    // Clear local storage
    localStorage.removeItem('lan_username');
    localStorage.removeItem('lan_avatar');

    // Redirect to login
    window.location.href = 'login.html';
  }
}

// ===============================
// UI Helpers
// ===============================

function updateUserInfo() {
  elements.currentUserName.textContent = state.username;
  const avatarColor = avatars[state.avatar].color;
  elements.currentUserAvatar.style.background = `linear-gradient(135deg, ${avatarColor}, ${avatarColor}99)`;
}

function toggleSettings() {
  elements.settingsPanel.classList.toggle('open');
  document.querySelector('.user-info').classList.toggle('active');
}

function toggleSidebar() {
  elements.sidebar.classList.toggle('open');
  sidebar.classList.toggle("hidden");
}

function showUserList() {
  elements.sidebar.classList.add('open');
}

function closeModal(modalId) {
  document.getElementById(modalId).classList.remove('active');
}

function scrollToBottom() {
  elements.messagesContainer.scrollTop = elements.messagesContainer.scrollHeight;
}

function sendSocketMessage(message) {
  if (state.socket && state.isConnected) {
    state.socket.send(JSON.stringify(message));
  }
}

function sendJoinNotification() {
  sendSocketMessage({
    type: 'join',
    username: state.username,
    avatar: state.avatar
  });
}

function showToast(message, type = 'info', duration = 3000) {
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  
  const icons = {
    success: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>',
    error: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>',
    info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>'
  };

  toast.innerHTML = `${icons[type]}<span class="toast-message">${escapeHtml(message)}</span>`;
  elements.toastContainer.appendChild(toast);

  setTimeout(() => {
    toast.classList.add('hiding');
    setTimeout(() => toast.remove(), 300);
  }, duration);
}

function formatFileSize(bytes) {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function autoResize(textarea) {
  textarea.style.height = 'auto';
  textarea.style.height = Math.min(textarea.scrollHeight, 120) + 'px';
}

function handleKeyDown(event) {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    sendMessageOrFile();
  }
}

// ===============================
// Event Listeners
// ===============================

function setupEventListeners() {
  // Send message on Enter
  elements.messageInput.addEventListener('keydown', handleKeyDown);

  // Send message or file button
  document.getElementById('sendBtn').onclick = sendMessageOrFile;

  // Close modals on backdrop click
  document.querySelectorAll('.modal').forEach(modal => {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) {
        modal.classList.remove('active');
      }
    });
  });

  // Close sidebar on escape key
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      elements.sidebar.classList.remove('open');
      document.querySelectorAll('.modal').forEach(m => m.classList.remove('active'));
    }
  });

  // Online/offline detection
  window.addEventListener('online', () => {
    showToast('Back online - reconnecting...', 'success');
    connectWebSocket();
  });

  window.addEventListener('offline', () => {
    showToast('You are offline', 'error');
    updateConnectionStatus('disconnected');
  });
}

// ===============================
// Initialize App
// ===============================

document.addEventListener('DOMContentLoaded', init);
