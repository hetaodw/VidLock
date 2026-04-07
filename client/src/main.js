import { MSEPlayer } from './player/mse-player.js';

let authToken = null;
let currentVideoId = null;
let player = null;

const elements = {
  videoSelect: document.getElementById('video-select'),
  accessKey: document.getElementById('access-key'),
  authBtn: document.getElementById('auth-btn'),
  authStatus: document.getElementById('auth-status'),
  authSection: document.getElementById('auth-section'),
  playerSection: document.getElementById('player-section'),
  videoPlayer: document.getElementById('video-player'),
  bufferProgress: document.getElementById('buffer-progress'),
  chunkCount: document.getElementById('chunk-count'),
  decryptSpeed: document.getElementById('decrypt-speed'),
  errorModal: document.getElementById('error-modal'),
  errorMessage: document.getElementById('error-message')
};

async function loadVideoList() {
  try {
    const response = await fetch('/api/videos');
    if (response.ok) {
      const data = await response.json();
      elements.videoSelect.innerHTML = '<option value="">Select a video</option>';
      
      if (data.videos.length === 0) {
        elements.videoSelect.innerHTML = '<option value="">No videos available</option>';
        showStatus('No encrypted videos found. Add .enc files to server/videos/', 'error');
      } else {
        data.videos.forEach(video => {
          const option = document.createElement('option');
          option.value = video.id;
          option.textContent = `${video.name} (${formatSize(video.size)})`;
          elements.videoSelect.appendChild(option);
        });
      }
    }
    elements.videoSelect.disabled = false;
  } catch (error) {
    console.error('Failed to load video list:', error);
    elements.videoSelect.innerHTML = '<option value="">Server unavailable</option>';
  }
}

function formatSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  return (bytes / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
}

function showStatus(message, type = '') {
  elements.authStatus.textContent = message;
  elements.authStatus.className = `status ${type}`;
}

function showError(message) {
  elements.errorMessage.textContent = message;
  elements.errorModal.classList.remove('hidden');
}

window.closeErrorModal = function() {
  elements.errorModal.classList.add('hidden');
};

async function authenticate() {
  const videoId = elements.videoSelect.value;
  const key = elements.accessKey.value.trim();
  
  if (!videoId) {
    showStatus('Please select a video', 'error');
    return;
  }
  
  if (!key) {
    showStatus('Please enter the access key', 'error');
    return;
  }
  
  elements.authBtn.disabled = true;
  elements.authBtn.textContent = 'Authenticating...';
  showStatus('Verifying key...', '');
  
  try {
    const response = await fetch('/api/auth/verify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ key, videoId })
    });
    
    const data = await response.json();
    
    if (response.ok && data.success) {
      authToken = data.token;
      currentVideoId = videoId;
      showStatus('Authentication successful!', 'success');
      
      setTimeout(() => {
        elements.authSection.classList.add('hidden');
        elements.playerSection.classList.remove('hidden');
        startPlayer();
      }, 500);
    } else {
      showStatus(data.error || 'Authentication failed', 'error');
    }
  } catch (error) {
    console.error('Auth error:', error);
    showStatus('Connection error. Is the server running?', 'error');
  } finally {
    elements.authBtn.disabled = false;
    elements.authBtn.textContent = 'Authenticate';
  }
}

async function startPlayer() {
  try {
    player = new MSEPlayer(elements.videoPlayer);
    
    player.onProgress = (current, total) => {
      const percent = Math.round((current / total) * 100);
      elements.bufferProgress.style.width = `${percent}%`;
      elements.chunkCount.textContent = `${current} / ${total}`;
    };
    
    player.onSpeedUpdate = (speedKBps) => {
      elements.decryptSpeed.textContent = `${speedKBps} KB/s`;
    };
    
    await player.init(currentVideoId, authToken);
    
    elements.videoPlayer.addEventListener('loadedmetadata', () => {
      console.log('Video metadata loaded');
    });
    
    elements.videoPlayer.addEventListener('canplay', () => {
      console.log('Video can play');
    });
    
    elements.videoPlayer.addEventListener('seeking', async () => {
      if (player) {
        await player.seek(elements.videoPlayer.currentTime);
      }
    });
    
    await player.startBuffering(0);
    
  } catch (error) {
    console.error('Player init error:', error);
    showError(`Failed to initialize player: ${error.message}`);
  }
}

function init() {
  loadVideoList();
  
  elements.authBtn.addEventListener('click', authenticate);
  
  elements.accessKey.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') {
      authenticate();
    }
  });
  
  elements.videoSelect.addEventListener('change', () => {
    elements.authStatus.textContent = '';
    elements.authStatus.className = 'status';
  });
}

init();
