const API_PROTOCOL = window.location.protocol === 'https:' ? 'https:' : 'http:';
const API_HOST = window.location.hostname || '127.0.0.1';
function resolveApiOrigin() {
  const page = new URL(window.location.href);
  const configured = page.searchParams.get('server');
  if (configured) {
    try {
      const candidate = new URL(configured);
      const expectedPort = page.protocol === 'https:' ? '4443' : '4000';
      if (candidate.hostname === page.hostname && candidate.protocol === page.protocol && candidate.port === expectedPort) return candidate.origin;
    } catch {}
  }
  if (page.protocol === 'https:' && page.port === '3301') return `https://${API_HOST}:4443`;
  if (page.protocol === 'http:' && page.port === '3300') return `http://${API_HOST}:4000`;
  if (!page.port) return page.origin;
  return `${API_PROTOCOL}//${API_HOST}:${page.protocol === 'https:' ? '4443' : '4000'}`;
}
const API_ORIGIN = resolveApiOrigin();
const API_URL = window.YOUR_PC_API_BASE || `${API_ORIGIN}/api`;
const WS_URL = window.YOUR_PC_WS_URL || API_ORIGIN.replace(/^http/, 'ws');

let authToken = localStorage.getItem('your_pc_token') || sessionStorage.getItem('your_pc_token') || null;
let currentUser = null;
try { currentUser = JSON.parse(localStorage.getItem('your_pc_user') || sessionStorage.getItem('your_pc_user') || 'null'); } catch { currentUser = null; }
let pairedDevices = [];
let activeDevice = null;
let ws = null;
let currentShell = 'cmd';
let doctorTimeout = null;
let fileManagerReadOnly = true;
let privateWorkspaceRoot = null;
let permittedRootPaths = new Set();

// Initialize
window.addEventListener('DOMContentLoaded', () => {
  const rememberCheckbox = document.getElementById('rememberMe');
  if (rememberCheckbox) rememberCheckbox.checked = Boolean(localStorage.getItem('your_pc_token'));
  if ('serviceWorker' in navigator && window.location.protocol === 'https:') navigator.serviceWorker.register('/service-worker.js').catch(() => {});
  if (authToken && currentUser) {
    showApp();
  } else {
    showAuth();
  }
  setupTrackpad();
  bindStaticEventListeners();
});

function bindStaticEventListeners() {
  // Auth tabs
  document.getElementById('tabLogin')?.addEventListener('click', () => switchAuthTab('login'));
  document.getElementById('tabRegister')?.addEventListener('click', () => switchAuthTab('register'));
  document.getElementById('tabForgot')?.addEventListener('click', () => switchAuthTab('forgot'));

  // Auth forms
  document.getElementById('loginForm')?.addEventListener('submit', handleLogin);
  document.getElementById('registerForm')?.addEventListener('submit', handleRegister);
  document.getElementById('forgotForm')?.addEventListener('submit', handleForgotPassword);

  // Mobile sidebar toggle
  const sidebar = document.getElementById('appSidebar');
  const overlay = document.getElementById('sidebarOverlay');
  const toggleBtn = document.getElementById('btnToggleSidebar');
  const closeSidebarBtn = document.getElementById('btnCloseSidebar');

  function openSidebar() {
    sidebar?.classList.add('mobile-open');
    overlay?.classList.remove('hidden');
    document.body.classList.add('sidebar-open');
    toggleBtn?.setAttribute('aria-expanded', 'true');
  }

  function closeSidebar() {
    sidebar?.classList.remove('mobile-open');
    overlay?.classList.add('hidden');
    document.body.classList.remove('sidebar-open');
    toggleBtn?.setAttribute('aria-expanded', 'false');
  }

  toggleBtn?.addEventListener('click', () => {
    if (sidebar?.classList.contains('mobile-open')) closeSidebar();
    else openSidebar();
  });

  closeSidebarBtn?.addEventListener('click', closeSidebar);
  overlay?.addEventListener('click', closeSidebar);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && sidebar?.classList.contains('mobile-open')) {
      closeSidebar();
    }
  });

  // Device controls
  document.getElementById('pcSelector')?.addEventListener('change', (e) => onSelectDevice(e.target.value));
  document.getElementById('btnPairNew')?.addEventListener('click', showPairModal);
  document.getElementById('btnRevokeDevice')?.addEventListener('click', revokeCurrentDevice);
  document.getElementById('btnLogout')?.addEventListener('click', logout);

  // Navigation
  document.querySelectorAll('#navMenu .nav-item').forEach(item => {
    item.addEventListener('click', (e) => {
      e.preventDefault();
      const sec = item.getAttribute('data-section');
      if (sec) {
        navigate(sec, item);
        closeSidebar();
      }
    });
  });

  // Dashboard actions and section shortcuts
  document.getElementById('btnDashboardFind')?.addEventListener('click', loadDevices);
  document.getElementById('btnDashboardPair')?.addEventListener('click', showPairModal);
  document.getElementById('btnDashboardConnect')?.addEventListener('click', () => {
    initWebsocket();
    if (document.getElementById('pcSelector')?.value) onSelectDevice(document.getElementById('pcSelector').value);
  });
  document.querySelectorAll('[data-dashboard-nav]').forEach(button => {
    button.addEventListener('click', () => {
      const section = button.getAttribute('data-dashboard-nav');
      const item = document.querySelector(`#navMenu .nav-item[data-section="${section}"]`);
      if (section) navigate(section, item);
    });
  });

  // Quick launch
  document.getElementById('launchCalc')?.addEventListener('click', () => quickLaunch('calc'));
  document.getElementById('launchTaskmgr')?.addEventListener('click', () => quickLaunch('taskmgr'));
  document.getElementById('launchChrome')?.addEventListener('click', () => quickLaunch('chrome'));
  document.getElementById('launchNotepad')?.addEventListener('click', () => quickLaunch('notepad'));

  // Mouse buttons
  document.getElementById('btnClickLeft')?.addEventListener('click', () => sendClick('left'));
  document.getElementById('btnClickRight')?.addEventListener('click', () => sendClick('right'));
  document.getElementById('btnClickDouble')?.addEventListener('click', () => sendClick('left', true));
  document.getElementById('btnScrollDown')?.addEventListener('click', () => sendScroll(-120));
  document.getElementById('btnScrollUp')?.addEventListener('click', () => sendScroll(120));

  // Keyboard
  document.getElementById('btnSendText')?.addEventListener('click', sendText);
  document.querySelectorAll('#keyButtons button').forEach(btn => {
    btn.addEventListener('click', () => {
      const key = btn.getAttribute('data-key');
      if (key) sendKey(key);
    });
  });

  // Terminal
  document.getElementById('tabCmd')?.addEventListener('click', () => switchShell('cmd'));
  document.getElementById('tabPs')?.addEventListener('click', () => switchShell('powershell'));
  document.getElementById('shellForm')?.addEventListener('submit', executeTerminal);

  // Task manager refresh
  document.getElementById('btnRefreshTasks')?.addEventListener('click', fetchProcesses);

  // File explorer navigation
  document.getElementById('btnLoadDir')?.addEventListener('click', loadDirectory);
  document.getElementById('btnNewFolder')?.addEventListener('click', createFolder);
  document.getElementById('btnUploadFile')?.addEventListener('click', () => document.getElementById('fileUploadInput')?.click());
  document.getElementById('fileUploadInput')?.addEventListener('change', uploadSelectedFile);
  document.getElementById('btnParentDir')?.addEventListener('click', () => {
    const input = document.getElementById('filePathInput');
    const current = input.value.trim();
    if (!current || current === 'yourpc://pc' || current === 'This PC') return;
    if (current === privateWorkspaceRoot || current === 'yourpc://workspace' || permittedRootPaths.has(current)) input.value = 'This PC';
    else {
      const trimmed = current.replace(/[\\/]+$/, '');
      const index = Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/'));
      input.value = index < 0 || trimmed.length <= 2 ? 'This PC' : index <= 2 ? 'This PC' : trimmed.slice(0, index);
    }
    loadDirectory();
  });

  // Browser control
  document.getElementById('btnLaunchChrome')?.addEventListener('click', () => quickLaunch('chrome'));
  document.getElementById('btnCloseChrome')?.addEventListener('click', () => closeApp('chrome'));
  document.getElementById('btnRefreshBrowser')?.addEventListener('click', refreshBrowserInfo);
  const sendYoutubeControl = (prompt) => {
    const status = document.getElementById('youtubeControlStatus');
    if (!activeDevice || !ws || ws.readyState !== WebSocket.OPEN) {
      if (status) status.textContent = 'Connect to your paired Windows PC first.';
      return;
    }
    if (status) status.textContent = 'Sending command to Chrome…';
    sendToPc('AI_AGENT_REQUEST', { prompt });
  };
  document.getElementById('btnYoutubePrevious')?.addEventListener('click', () => sendYoutubeControl('previous video on Google Chrome'));
  document.getElementById('btnYoutubePlay')?.addEventListener('click', () => sendYoutubeControl('toggle YouTube playback'));
  document.getElementById('btnYoutubeNext')?.addEventListener('click', () => sendYoutubeControl('next video on Google Chrome'));
  document.getElementById('btnYoutubeRewind')?.addEventListener('click', () => sendYoutubeControl('rewind YouTube video 10 seconds'));
  document.getElementById('btnYoutubeForward')?.addEventListener('click', () => sendYoutubeControl('forward YouTube video 10 seconds'));
  document.getElementById('btnYoutubeMute')?.addEventListener('click', () => sendYoutubeControl('mute YouTube video'));
  document.getElementById('btnYoutubeVolumeDown')?.addEventListener('click', () => sendYoutubeControl('decrease YouTube volume'));
  document.getElementById('btnYoutubeVolumeUp')?.addEventListener('click', () => sendYoutubeControl('increase YouTube volume'));
  document.getElementById('btnYoutubeFullscreen')?.addEventListener('click', () => sendYoutubeControl('toggle YouTube fullscreen'));

  const sendBrowserControl = (prompt) => {
    const status = document.getElementById('browserNavigationStatus');
    if (!activeDevice || !ws || ws.readyState !== WebSocket.OPEN) {
      if (status) status.textContent = 'Connect to your paired Windows PC first.';
      return;
    }
    if (status) status.textContent = 'Sending command to Chrome…';
    sendToPc('AI_AGENT_REQUEST', { prompt });
  };
  const browserCommands = {
    btnBrowserBack: 'go back in Chrome',
    btnBrowserForward: 'go forward in Chrome',
    btnBrowserRefresh: 'refresh Chrome page',
    btnBrowserStop: 'stop Chrome page loading',
    btnBrowserNewTab: 'open a new Chrome tab',
    btnBrowserNextTab: 'switch to next Chrome tab',
    btnBrowserPreviousTab: 'switch to previous Chrome tab',
    btnBrowserReopenTab: 'reopen the last closed Chrome tab',
    btnBrowserCloseTab: 'close the current Chrome tab'
  };
  Object.entries(browserCommands).forEach(([id, prompt]) => {
    document.getElementById(id)?.addEventListener('click', () => sendBrowserControl(prompt));
  });
  document.getElementById('browserAddressForm')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const input = document.getElementById('browserAddressInput');
    const value = input?.value.trim();
    if (!value) return;
    sendBrowserControl('go to ' + value);
  });

  // Power actions
  document.getElementById('btnLockPc')?.addEventListener('click', () => sendPowerAction('lock'));
  document.getElementById('btnRestartPc')?.addEventListener('click', () => confirmPowerAction('restart'));
  document.getElementById('btnShutdownPc')?.addEventListener('click', () => confirmPowerAction('shutdown'));

  // Connection Doctor
  document.getElementById('btnRunDoctor')?.addEventListener('click', runDoctor);

  // Your PC AI assistant
  document.getElementById('assistantForm')?.addEventListener('submit', sendAssistantPrompt);
  document.getElementById('assistantVoiceBtn')?.addEventListener('click', startAssistantVoice);
  document.getElementById('assistantPrevVideo')?.addEventListener('click', () => sendAssistantPrompt(null, 'previous video on Google Chrome'));
  document.getElementById('assistantNextVideo')?.addEventListener('click', () => sendAssistantPrompt(null, 'next video on Google Chrome'));

  // Pair modal
  document.getElementById('btnCancelPair')?.addEventListener('click', closePairModal);
  document.getElementById('btnSubmitPair')?.addEventListener('click', submitPairing);
}

// Auth Handlers
function switchAuthTab(tab) {
  document.getElementById('tabLogin').classList.toggle('active', tab === 'login');
  document.getElementById('tabRegister').classList.toggle('active', tab === 'register');
  document.getElementById('tabForgot').classList.toggle('active', tab === 'forgot');

  document.getElementById('loginForm').classList.toggle('hidden', tab !== 'login');
  document.getElementById('registerForm').classList.toggle('hidden', tab !== 'register');
  document.getElementById('forgotForm').classList.toggle('hidden', tab !== 'forgot');
  hideAuthMsg();
}

function showAuthMsg(msg, isError = false) {
  const el = document.getElementById('authMsg');
  el.textContent = msg;
  el.className = 'status-banner ' + (isError ? 'banner-error' : 'banner-success');
  el.classList.remove('hidden');
}

function hideAuthMsg() {
  document.getElementById('authMsg').classList.add('hidden');
}

async function handleLogin(e) {
  e.preventDefault();
  const email = document.getElementById('loginEmail').value;
  const password = document.getElementById('loginPassword').value;
  const rememberMe = document.getElementById('rememberMe')?.checked === true;
  try {
    const res = await fetch(API_URL + '/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, rememberMe })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Login failed');
    authToken = data.token;
    currentUser = data.user;
    persistAuthSession(authToken, currentUser, rememberMe);
    showApp();
  } catch (err) { showAuthMsg(err.message, true); }
}

function persistAuthSession(token, user, rememberMe = false) {
  // Store only the expiring, revocable token; never store the account password.
  sessionStorage.removeItem('your_pc_token');
  sessionStorage.removeItem('your_pc_user');
  localStorage.removeItem('your_pc_token');
  localStorage.removeItem('your_pc_user');
  const storage = rememberMe ? localStorage : sessionStorage;
  storage.setItem('your_pc_token', token);
  storage.setItem('your_pc_user', JSON.stringify(user));
}
async function handleRegister(e) {
  e.preventDefault();
  const email = document.getElementById('regEmail').value;
  const password = document.getElementById('regPassword').value;

  try {
    const res = await fetch(`${API_URL}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Registration failed');

    authToken = data.token;
    currentUser = data.user;
    sessionStorage.setItem('your_pc_token', authToken);
    sessionStorage.setItem('your_pc_user', JSON.stringify(currentUser));
    showApp();
  } catch (err) {
    showAuthMsg(err.message, true);
  }
}

async function handleForgotPassword(e) {
  e.preventDefault();
  const email = document.getElementById('forgotEmail').value;
  try {
    const res = await fetch(`${API_URL}/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Password recovery request failed');
    showAuthMsg(data.message || 'Check email for reset instructions');
  } catch (err) {
    showAuthMsg(err.message, true);
  }
}

async function logout() {
  const token = authToken;
  if (token) {
    try {
      await fetch(`${API_URL}/auth/logout`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
    } catch {}
  }
  sessionStorage.removeItem('your_pc_token');
  sessionStorage.removeItem('your_pc_user');
  localStorage.removeItem('your_pc_token');
  localStorage.removeItem('your_pc_user');
  authToken = null;
  currentUser = null;
  if (ws) ws.close();
  showAuth();
}

function showAuth() {
  document.getElementById('authView').classList.remove('hidden');
  document.getElementById('appView').classList.add('hidden');
}

function showApp() {
  document.getElementById('authView').classList.add('hidden');
  document.getElementById('appView').classList.remove('hidden');
  document.getElementById('userBadge').textContent = currentUser.email;
  initWebsocket();
  loadDevices();
}

// WebSocket Relay for Client
function initWebsocket() {
  if (!authToken) return;
  if (ws) ws.close();
  ws = new WebSocket(`${WS_URL}?role=client`);

  ws.onopen = () => {
    ws.send(JSON.stringify({ id: 'auth_' + Date.now(), type: 'CLIENT_AUTH', timestamp: Date.now(), payload: { token: authToken } }));
  };

  ws.onmessage = (event) => {
    try {
      const msg = JSON.parse(event.data);
      handleIncomingMessage(msg);
    } catch (e) {
      console.error('Error parsing incoming message:', e);
    }
  };

  ws.onclose = (event) => {
    if (event.code === 1008) { logout(); return; }
    if (authToken) setTimeout(initWebsocket, 3000);
  };
}

function handleIncomingMessage(msg) {
  const { type, payload } = msg;

  if (type === 'AI_AGENT_RESPONSE') {
    appendAssistantMessage(payload?.text || 'The assistant returned no response.', 'ai');
    const youtubeStatus = document.getElementById('youtubeControlStatus');
    if (youtubeStatus && payload?.action === 'youtube-control') youtubeStatus.textContent = payload?.success === false ? (payload.text || 'YouTube command failed.') : (payload.text || 'Command sent to Chrome.');
    const browserStatus = document.getElementById('browserNavigationStatus');
    if (browserStatus && payload?.action === 'browser-control') browserStatus.textContent = payload?.success === false ? (payload.text || 'Chrome command failed.') : (payload.text || 'Command sent to Chrome.');
    if (payload?.requiresConfirmation && payload?.confirmationPrompt) {
      const chat = document.getElementById('assistantChat');
      const row = document.createElement('div');
      row.className = 'assistant-confirm-row';
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'warning-btn';
      button.textContent = 'Confirm ' + payload.confirmationPrompt.replace('confirm ', '');
      button.addEventListener('click', () => { row.remove(); sendAssistantPrompt(null, payload.confirmationPrompt); });
      row.appendChild(button);
      chat?.appendChild(row);
      if (chat) chat.scrollTop = chat.scrollHeight;
    }
    const status = document.getElementById('assistantStatus');
    if (status) status.textContent = payload?.success === false ? 'The action did not complete.' : 'Ready.';
  } else if (type === 'SYSTEM_METRICS_REPORT') {
    updateMetrics(payload);
  } else if (type === 'CMD_RESPONSE' || type === 'POWERSHELL_RESPONSE') {
    appendTerminalOutput(payload.stdout || payload.stderr || '[Command returned empty]');
  } else if (type === 'PROCESS_LIST_RESPONSE') {
    const processes = payload.processes || [];
    renderProcesses(processes);
    const taskStatus = document.getElementById('taskStatus');
    if (taskStatus) {
      const protectedCount = processes.filter(process => process.protected).length;
      const appCount = processes.filter(process => process.canCloseApp || (process.hasWindow && !process.protected)).length;
      taskStatus.textContent = `Showing ${processes.length} processes | ${protectedCount} protected | ${appCount} app window(s) can be closed`;
    }
  } else if (type === 'PROCESS_KILL_RESPONSE') {
    const taskStatus = document.getElementById('taskStatus');
    if (taskStatus) {
      if (payload?.verified && payload.scope === 'application') {
        taskStatus.textContent = `Closed ${payload.processName || 'application'} (${payload.affectedCount || 1} process(es)); Windows verified it stopped.`;
      } else if (payload?.verified) {
        taskStatus.textContent = `Ended ${payload.processName || 'process'} PID ${payload.pid}; Windows verified it stopped.`;
      } else {
        taskStatus.textContent = 'Windows did not confirm that the selected process stopped.';
      }
    }
    fetchProcesses();
  } else if (type === 'POWER_RESPONSE') {
    const status = document.getElementById('powerStatus');
    if (status) {
      if (payload?.success) {
        const action = String(payload.action || 'POWER').toUpperCase();
        status.textContent = action === 'SHUTDOWN' || action === 'RESTART'
          ? `Windows accepted the ${action.toLowerCase()} request. The PC is scheduled to ${action.toLowerCase()} in 10 seconds.`
          : action === 'LOCK' ? 'Windows workstation lock was requested.' : `${action} request accepted by Windows.`;
      } else {
        status.textContent = payload?.message || payload?.error || 'Windows did not confirm the power action.';
      }
    }
  } else if (type === 'FILE_LIST_RESPONSE') {
    if (payload.currentPath) document.getElementById('filePathInput').value = payload.currentPath === 'yourpc://pc' ? 'This PC' : payload.currentPath;
    if (payload.currentPath === 'yourpc://pc') permittedRootPaths = new Set((payload.items || []).map(item => item.path).filter(Boolean));
    if (payload.workspaceRoot) privateWorkspaceRoot = payload.workspaceRoot;
    fileManagerReadOnly = payload.readOnly !== false;
    const newFolderButton = document.getElementById('btnNewFolder');
    const uploadButton = document.getElementById('btnUploadFile');
    if (newFolderButton) newFolderButton.disabled = fileManagerReadOnly;
    if (uploadButton) uploadButton.disabled = fileManagerReadOnly;
    renderFiles(payload.items || [], fileManagerReadOnly);
    const status = document.getElementById('fileStatus');
    const locationLabel = payload.currentPath === 'yourpc://pc' ? 'This PC' : (payload.currentPath || 'folder');
    if (status) status.textContent = `${(payload.items || []).length} items in ${locationLabel}${fileManagerReadOnly ? ' — PC browsing is read-only; use Your PC Private Workspace for file changes.' : ' — private workspace'}`;
  } else if (type === 'FILE_READ_RESPONSE') {
    const panel = document.getElementById('filePreviewPanel');
    const title = document.getElementById('filePreviewTitle');
    const preview = document.getElementById('filePreview');
    if (panel && title && preview) {
      title.textContent = payload.path || 'File preview';
      preview.textContent = payload.content || '';
      panel.hidden = false;
    }
  } else if (['FILE_MKDIR_RESPONSE', 'FILE_WRITE_RESPONSE', 'FILE_RENAME_RESPONSE', 'FILE_COPY_RESPONSE', 'FILE_DELETE_RESPONSE'].includes(type)) {
    const status = document.getElementById('fileStatus');
    if (payload?.success) { if (status) status.textContent = 'Completed successfully.'; loadDirectory(); }
    else if (status) status.textContent = payload?.message || 'File operation was not confirmed.';
  } else if (type === 'PROTOCOL_ERROR') {
    const message = String(payload?.error || 'The PC could not complete that request');
    const status = document.getElementById('fileStatus');
    if (status) status.textContent = message;
    const taskStatus = document.getElementById('taskStatus');
    if (taskStatus) taskStatus.textContent = 'Task Manager error: ' + message;
    if (doctorTimeout) {
      clearTimeout(doctorTimeout);
      doctorTimeout = null;
      const doctorButton = document.getElementById('btnRunDoctor');
      if (doctorButton) { doctorButton.disabled = false; doctorButton.textContent = 'Run All Tests'; }
      const doctorResults = document.getElementById('doctorResults');
      if (doctorResults) doctorResults.textContent = 'Connection Doctor could not complete: ' + message;
    }
    appendTerminalOutput('[Your PC error] ' + message);
  } else if (type === 'BROWSER_INFO_RESPONSE') {
    const el = document.getElementById('browserInfo');
    if (el) el.textContent = payload?.open ? (payload.windows || []).map(w => String(w.title || 'Chrome') + ' (PID ' + w.pid + ')').join(' | ') : (payload?.error || 'No active Chrome windows were found.');
  } else if (type === 'DOCTOR_REPORT') {
    if (doctorTimeout) clearTimeout(doctorTimeout);
    doctorTimeout = null;
    const button = document.getElementById('btnRunDoctor');
    if (button) { button.disabled = false; button.textContent = 'Run All Tests'; }
    const results = Array.isArray(payload?.results) ? payload.results : [];
    renderDoctorReport(results);
  }
}

// Device Management
async function loadDevices() {
  try {
    const res = await fetch(`${API_URL}/devices`, {
      headers: { 'Authorization': `Bearer ${authToken}` }
    });
    if (res.status === 401) { logout(); return; }
    if (!res.ok) throw new Error('Unable to load paired devices');
    const data = await res.json();
    pairedDevices = data.devices || [];

    const sel = document.getElementById('pcSelector');
    sel.innerHTML = '<option value="">Select Connected PC...</option>';
    pairedDevices.forEach(d => {
      const opt = document.createElement('option');
      opt.value = d.id;
      opt.textContent = `${d.name} (${d.status})`;
      sel.appendChild(opt);
    });

    if (pairedDevices.length > 0 && !activeDevice) {
      onSelectDevice(pairedDevices[0].id);
      sel.value = pairedDevices[0].id;
    }
  } catch (err) {
    console.error('Failed to load devices:', err);
  }
}

function onSelectDevice(deviceId) {
  activeDevice = pairedDevices.find(d => d.id === deviceId) || null;
  const badge = document.getElementById('connBadge');
  const pcLabel = document.getElementById('targetPcName');

  if (activeDevice) {
    pcLabel.textContent = activeDevice.name;
    const isOnline = activeDevice.status === 'ONLINE';
    badge.textContent = isOnline ? 'Online' : 'Offline';
    badge.className = 'badge ' + (isOnline ? 'badge-online' : 'badge-offline');
  } else {
    pcLabel.textContent = 'No PC Selected';
    badge.textContent = 'Offline';
    badge.className = 'badge badge-offline';
  }
}

function showPairModal() {
  document.getElementById('pairModal').classList.remove('hidden');
}

function closePairModal() {
  document.getElementById('pairModal').classList.add('hidden');
}

async function submitPairing() {
  const code = document.getElementById('pairCodeInput').value.trim();
  if (!code) return alert('Enter pairing code');

  try {
    const res = await fetch(`${API_URL}/devices/pair`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${authToken}`
      },
      body: JSON.stringify({ pairingCode: code })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Pairing failed');

    closePairModal();
    loadDevices();
    alert('PC successfully paired!');
  } catch (err) {
    alert(err.message);
  }
}

async function revokeCurrentDevice() {
  if (!activeDevice) return alert('Select a device first');
  if (!confirm(`Are you sure you want to revoke and disconnect ${activeDevice.name}?`)) return;

  try {
    const res = await fetch(`${API_URL}/devices/${activeDevice.id}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${authToken}` }
    });
    if (!res.ok) throw new Error('Revocation failed');
    activeDevice = null;
    loadDevices();
  } catch (err) {
    alert(err.message);
  }
}

// Navigation
function navigate(sectionId, triggeringElement = null) {
  document.querySelectorAll('.view-section').forEach(s => s.classList.add('hidden'));
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));

  const targetSec = document.getElementById(`sec-${sectionId}`);
  if (targetSec) targetSec.classList.remove('hidden');

  const navItem = triggeringElement || document.querySelector(`.nav-item[data-section="${sectionId}"]`);
  if (navItem) {
    navItem.classList.add('active');
    document.getElementById('viewTitle').textContent = navItem.textContent.trim();
  }

  if (sectionId === 'tasks') fetchProcesses();
  if (sectionId === 'files') loadDirectory();
}

// Dispatch to PC
function sendToPc(type, payload = {}) {
  if (!activeDevice) {
    alert('Please select an active paired PC first');
    return;
  }
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    alert('Relay server connection not ready');
    return;
  }
  const envelope = {
    id: 'req_' + Date.now().toString(36),
    type,
    timestamp: Date.now(),
    targetDeviceId: activeDevice.id,
    payload
  };
  ws.send(JSON.stringify(envelope));
}

// Your PC AI assistant: text chat, Android native speech bridge, and browser speech fallback.
function appendAssistantMessage(text, role) {
  const chat = document.getElementById('assistantChat');
  if (!chat) return;
  const item = document.createElement('div');
  item.className = 'assistant-message ' + (role === 'user' ? 'assistant-message-user' : 'assistant-message-ai');
  const label = document.createElement('strong');
  label.textContent = role === 'user' ? 'You' : 'Your PC Assistant';
  const body = document.createElement('p');
  body.textContent = String(text || '');
  item.append(label, body);
  chat.appendChild(item);
  chat.scrollTop = chat.scrollHeight;
}

function sendAssistantPrompt(event, overridePrompt) {
  if (event?.preventDefault) event.preventDefault();
  const input = document.getElementById('assistantInput');
  const prompt = String(overridePrompt || input?.value || '').trim();
  if (!prompt) return;
  if (!activeDevice || !ws || ws.readyState !== WebSocket.OPEN) {
    appendAssistantMessage('Connect to your paired Windows PC before using the assistant.', 'ai');
    return;
  }
  if (!overridePrompt) appendAssistantMessage(prompt, 'user');
  if (input && !overridePrompt) input.value = '';
  const status = document.getElementById('assistantStatus');
  if (status) status.textContent = 'Thinking…';
  sendToPc('AI_AGENT_REQUEST', { prompt });
}

let assistantRecognition = null;
function startAssistantVoice() {
  const status = document.getElementById('assistantStatus');
  if (window.YourPCVoice?.startListening) {
    if (status) status.textContent = 'Listening… speak your instruction.';
    window.YourPCVoice.startListening();
    return;
  }
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    if (status) status.textContent = 'Voice input is not supported by this browser. Use the text box instead.';
    return;
  }
  assistantRecognition = new SpeechRecognition();
  assistantRecognition.lang = 'en-US';
  assistantRecognition.interimResults = false;
  assistantRecognition.maxAlternatives = 1;
  assistantRecognition.onresult = event => {
    const text = event.results?.[0]?.[0]?.transcript || '';
    document.getElementById('assistantInput').value = text;
    sendAssistantPrompt(null, text);
  };
  assistantRecognition.onerror = event => { if (status) status.textContent = 'Voice input error: ' + event.error; };
  assistantRecognition.onend = () => { if (status && status.textContent.startsWith('Listening')) status.textContent = 'Ready.'; };
  if (status) status.textContent = 'Listening… speak your instruction.';
  assistantRecognition.start();
}

window.onNativeVoiceResult = text => {
  document.getElementById('assistantInput').value = String(text || '');
  sendAssistantPrompt(null, String(text || ''));
};
window.onNativeVoiceError = message => {
  const status = document.getElementById('assistantStatus');
  if (status) status.textContent = 'Voice input: ' + String(message || 'Could not recognize speech.');
};

// Telemetry Rendering
function updateMetrics(metrics) {
  if (!metrics) return;
  const cpuPercent = Math.max(0, Math.min(100, Number(metrics.cpu?.usagePercent) || 0));
  const ramPercent = Math.max(0, Math.min(100, Number(metrics.memory?.usagePercent) || 0));
  const cpuBar = document.getElementById('dashboardCpuBar');
  const ramBar = document.getElementById('dashboardRamBar');
  if (cpuBar) cpuBar.style.width = cpuPercent + '%';
  if (ramBar) ramBar.style.width = ramPercent + '%';
  const cpuRing = document.getElementById('dashboardCpuRing');
  const ramRing = document.getElementById('dashboardRamRing');
  if (cpuRing) cpuRing.textContent = cpuPercent + '%';
  if (ramRing) ramRing.textContent = ramPercent + '%';
  document.getElementById('valCpu').textContent = (metrics.cpu?.usagePercent || 0) + '%';
  document.getElementById('subCpu').textContent = `${metrics.cpu?.cores || '--'} Cores`;

  document.getElementById('valRam').textContent = (metrics.memory?.usagePercent || 0) + '%';
  const usedGb = Math.round((metrics.memory?.usedBytes || 0) / (1024 * 1024 * 1024));
  const totalGb = Math.round((metrics.memory?.totalBytes || 0) / (1024 * 1024 * 1024));
  document.getElementById('subRam').textContent = `${usedGb} / ${totalGb} GB`;

  if (metrics.disks && metrics.disks.length > 0) {
    const disk = metrics.disks[0];
    const diskPercent = Math.max(0, Math.min(100, Number(disk.usedPercent) || 0));
    const diskBar = document.getElementById('dashboardDiskBar');
    if (diskBar) diskBar.style.width = diskPercent + '%';
    const diskName = document.getElementById('dashboardDiskName');
    if (diskName) diskName.textContent = 'Local Disk (' + String(disk.drive || 'Primary') + ')';
    const diskBadge = document.getElementById('dashboardDiskBadge');
    if (diskBadge) {
      diskBadge.textContent = diskPercent >= 90 ? 'Storage warning' : 'Healthy';
      diskBadge.classList.toggle('is-warning', diskPercent >= 90);
    }
    const diskWarning = document.getElementById('dashboardDiskWarning');
    if (diskWarning) diskWarning.textContent = diskPercent >= 90 ? '⚠ ' + diskPercent + '% used — free up disk space.' : diskPercent >= 80 ? 'Storage is getting low.' : 'Disk usage is within a normal range.';
    document.getElementById('valDisk').textContent = metrics.disks[0].usedPercent + '%';
    document.getElementById('subDisk').textContent = `${metrics.disks[0].freeGB} GB Free (${metrics.disks[0].drive})`;
  }

  if (metrics.battery) {
    if (!metrics.battery.hasBattery) {
      document.getElementById('valBat').textContent = '100%';
      document.getElementById('subBat').textContent = 'AC Power (Desktop)';
    } else {
      document.getElementById('valBat').textContent = (metrics.battery.percentage || 100) + '%';
      document.getElementById('subBat').textContent = metrics.battery.charging ? 'Charging (AC)' : 'Battery';
    }
  }

  const details = document.getElementById('systemDetailsBox');
  if (details) {
    details.textContent = JSON.stringify(metrics, null, 2);
  }
}

// Input & Trackpad
function setupTrackpad() {
  const pad = document.getElementById('virtualTrackpad');
  if (!pad) return;
  let lastX = 0, lastY = 0, activePointer = null;
  let lastSentAt = 0;

  pad.style.touchAction = 'none';
  pad.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    activePointer = event.pointerId;
    lastX = event.clientX;
    lastY = event.clientY;
    try { pad.setPointerCapture(event.pointerId); } catch {}
  });
  pad.addEventListener('pointermove', (event) => {
    if (activePointer !== event.pointerId) return;
    event.preventDefault();
    const dx = event.clientX - lastX;
    const dy = event.clientY - lastY;
    lastX = event.clientX;
    lastY = event.clientY;
    if (!dx && !dy) return;
    const now = performance.now();
    if (now - lastSentAt < 12) return;
    lastSentAt = now;
    sendToPc('INPUT_MOUSE_MOVE', { dx: Math.round(dx * 2), dy: Math.round(dy * 2), absolute: false });
  });
  const endPointer = (event) => {
    if (activePointer !== event.pointerId) return;
    activePointer = null;
    try { if (pad.hasPointerCapture(event.pointerId)) pad.releasePointerCapture(event.pointerId); } catch {}
  };
  pad.addEventListener('pointerup', endPointer);
  pad.addEventListener('pointercancel', endPointer);
  pad.addEventListener('lostpointercapture', () => { activePointer = null; });
}

function sendClick(button, doubleClick = false) {
  sendToPc('INPUT_MOUSE_CLICK', { button, doubleClick });
}

function sendScroll(delta) {
  sendToPc('INPUT_MOUSE_SCROLL', { delta });
}

function sendText() {
  const input = document.getElementById('typeTextInput');
  if (input.value) {
    sendToPc('INPUT_KEYBOARD_TYPE', { text: input.value });
    input.value = '';
  }
}

function sendKey(key) {
  sendToPc('INPUT_KEYBOARD_KEY', { key });
}

// Quick Launch
function quickLaunch(app) {
  sendToPc('APP_LAUNCH', { app });
}

function refreshBrowserInfo() {
  sendToPc("BROWSER_INFO_REQUEST", {});
}

function closeApp(app) {
  sendToPc('APP_CLOSE', { app });
}

// Terminal
function switchShell(shell) {
  currentShell = shell;
  document.getElementById('tabCmd').classList.toggle('active', shell === 'cmd');
  document.getElementById('tabPs').classList.toggle('active', shell === 'powershell');
}

function executeTerminal(e) {
  e.preventDefault();
  const input = document.getElementById('shellInput');
  const cmd = input.value.trim();
  if (!cmd) return;

  appendTerminalOutput(`\n> ${cmd}`);
  const msgType = currentShell === 'cmd' ? 'CMD_EXECUTE' : 'POWERSHELL_EXECUTE';
  if (!window.confirm(`Run this ${currentShell.toUpperCase()} command on your PC?\n\n${cmd}\n\nOnly approve commands you understand.`)) return;
  sendToPc(msgType, { command: cmd, confirmed: true });
  input.value = '';
}

function appendTerminalOutput(text) {
  const out = document.getElementById('terminalOutput');
  out.textContent += '\n' + text;
  out.scrollTop = out.scrollHeight;
}

// Tasks
function fetchProcesses() {
  sendToPc('PROCESS_LIST_REQUEST', {});
}

function renderProcesses(processes) {
  const tbody = document.getElementById('processTableBody');
  tbody.replaceChildren();
  if (!processes || processes.length === 0) {
    const emptyTr = document.createElement('tr');
    emptyTr.className = 'task-empty-row';
    const emptyTd = document.createElement('td');
    emptyTd.colSpan = 5;
    emptyTd.textContent = 'No running processes reported.';
    emptyTr.appendChild(emptyTd);
    tbody.appendChild(emptyTr);
    return;
  }
  for (const process of processes) {
    const tr = document.createElement('tr');
    const nameCell = document.createElement('div');
    nameCell.className = 'task-name-wrap';
    const strong = document.createElement('strong');
    strong.textContent = String(process.name || 'Unknown');
    nameCell.appendChild(strong);
    if (process.windowTitle) {
      const title = document.createElement('div');
      title.className = 'muted';
      title.textContent = String(process.windowTitle);
      nameCell.appendChild(title);
    }
    const columns = [
      { className: 'task-col-pid', label: 'PID', value: String(process.pid ?? '') },
      { className: 'task-col-name', label: 'Process', value: nameCell },
      { className: 'task-col-cpu', label: 'CPU', value: String(process.cpu ?? 0) + 's' },
      { className: 'task-col-ram', label: 'RAM', value: String(process.memoryMB ?? 0) + ' MB' }
    ];
    for (const col of columns) {
      const td = document.createElement('td');
      td.className = col.className;
      td.setAttribute('data-label', col.label);
      if (col.value instanceof Node) td.appendChild(col.value);
      else td.textContent = col.value;
      tr.appendChild(td);
    }

    const actionCell = document.createElement('td');
    actionCell.className = 'task-col-actions';
    actionCell.setAttribute('data-label', 'Action');
    const actionWrap = document.createElement('div');
    actionWrap.className = 'task-actions';

    const endButton = document.createElement('button');
    endButton.type = 'button';
    endButton.className = 'danger-btn-sm';
    endButton.textContent = process.protected ? 'Protected' : 'End PID';
    endButton.disabled = process.protected === true;
    endButton.title = process.protected
      ? 'Protected Windows process'
      : 'End only this selected process';
    if (!process.protected) {
      endButton.addEventListener('click', () => killPid(Number(process.pid), 'process', process.name));
    }
    actionWrap.appendChild(endButton);

    if (process.hasWindow && !process.protected) {
      const appButton = document.createElement('button');
      appButton.type = 'button';
      appButton.className = 'danger-btn-sm';
      appButton.textContent = 'Close App';
      appButton.title = 'Close every window and background process for this application';
      appButton.addEventListener('click', () => killPid(Number(process.pid), 'application', process.name));
      actionWrap.appendChild(appButton);
    }
    actionCell.appendChild(actionWrap);
    tr.appendChild(actionCell);
    tbody.appendChild(tr);
  }
}

function killPid(pid, scope = 'process', processName = 'application') {
  if (!Number.isSafeInteger(pid) || pid <= 4) return;
  const applicationScope = scope === 'application';
  const question = applicationScope
    ? `Close ALL ${processName} windows and background processes? Unsaved work in that application may be lost.`
    : `End only process PID ${pid} (${processName})? Windows will verify that this PID exits.`;
  if (!confirm(question)) return;

  const status = document.getElementById('taskStatus');
  if (status) status.textContent = applicationScope
    ? `Requesting Windows to close all ${processName} processes...`
    : `Requesting Windows to end PID ${pid}...`;
  sendToPc('PROCESS_KILL_REQUEST', { pid, scope });
}

// Files
function loadDirectory() {
  const input = document.getElementById('filePathInput');
  const enteredPath = input.value.trim();
  const dirPath = !enteredPath || enteredPath === 'This PC' ? 'yourpc://pc' : enteredPath;
  if (!enteredPath || enteredPath === 'This PC') input.value = 'This PC';
  sendToPc('FILE_LIST_REQUEST', { path: dirPath });
}

function renderFiles(items, readOnly = fileManagerReadOnly) {
  const ul = document.getElementById("fileList");
  if (!ul) return;
  ul.replaceChildren();
  const panel = document.getElementById("filePreviewPanel");
  if (panel) panel.hidden = true;
  for (const item of items) {
    const li = document.createElement("li");
    const row = document.createElement("div");
    row.className = "file-row";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "file-entry";
    button.textContent = `${item.isDirectory ? "📁" : "📄"} ${item.name}${item.isDirectory ? "" : ` (${Math.round((item.size || 0) / 1024)} KB)`}`;
    button.disabled = item.isSymbolicLink === true;
    button.addEventListener("click", () => {
      if (item.isDirectory) { document.getElementById("filePathInput").value = item.path; loadDirectory(); }
      else { const status = document.getElementById("fileStatus"); if (status) status.textContent = "Opening file preview…"; sendToPc("FILE_READ_REQUEST", { path: item.path }); }
    });
    row.appendChild(button);
    if (item.isSymbolicLink) { const note = document.createElement("span"); note.textContent = "Symbolic link blocked"; row.appendChild(note); }
    else if (!readOnly && item.readOnly !== true && item.path !== 'yourpc://workspace') {
      const rename = document.createElement("button"); rename.type = "button"; rename.className = "secondary-btn-sm"; rename.textContent = "Rename"; rename.addEventListener("click", () => renameFile(item)); row.appendChild(rename);
      if (!item.isDirectory) { const copy = document.createElement("button"); copy.type = "button"; copy.className = "secondary-btn-sm"; copy.textContent = "Copy"; copy.addEventListener("click", () => copyFile(item)); row.appendChild(copy); }
      const remove = document.createElement("button"); remove.type = "button"; remove.className = "danger-btn-sm"; remove.textContent = "Delete"; remove.addEventListener("click", () => deleteFile(item)); row.appendChild(remove);
    }
    li.appendChild(row); ul.appendChild(li);
  }
}

function joinChildPath(name) {
  const input = document.getElementById("filePathInput");
  const base = (input?.value || "").trim();
  const separator = base.includes("\\\\") ? "\\\\" : "/";
  return base ? base.replace(/[\\\\/]+$/, "") + separator + name : name;
}

function validChildName(name) {
  return typeof name === "string" && name.trim().length > 0 && name.trim().length <= 120 && ![".", ".."].includes(name.trim()) && !/[\\\\/:*?"<>|]/.test(name.trim());
}

function createFolder() {
  if (fileManagerReadOnly) return alert('PC drive browsing is read-only. Open Your PC Private Workspace to create folders safely.');
  const name = prompt("New folder name:"); if (name === null) return;
  if (!validChildName(name)) return alert("Enter a valid folder name without path separators or reserved characters.");
  sendToPc("FILE_MKDIR_REQUEST", { path: joinChildPath(name.trim()) });
}

function uploadSelectedFile(event) {
  if (fileManagerReadOnly) { event.target.value = ''; return alert('PC drive browsing is read-only. Open Your PC Private Workspace to upload files safely.'); }
  const file = event.target.files?.[0]; event.target.value = ""; if (!file) return;
  if (file.size > 4 * 1024 * 1024) return alert("Files must be 4 MB or smaller.");
  if (!validChildName(file.name)) return alert("This file name is not supported.");
  const reader = new FileReader();
  reader.onload = () => { const dataUrl = String(reader.result || ""); const base64 = dataUrl.split(",")[1] || ""; sendToPc("FILE_WRITE_REQUEST", { path: joinChildPath(file.name), contentBase64: base64 }); };
  reader.onerror = () => alert("Could not read the selected file.");
  reader.readAsDataURL(file);
}

function renameFile(item) {
  const name = prompt("Enter the new name:", item.name); if (name === null || name.trim() === item.name) return;
  if (!validChildName(name)) return alert("Enter a valid name.");
  const parent = item.path.replace(/[\\\\/][^\\\\/]+$/, "");
  const separator = item.path.includes("\\\\") ? "\\\\" : "/";
  sendToPc("FILE_RENAME_REQUEST", { oldPath: item.path, newPath: parent + separator + name.trim() });
}

function copyFile(item) {
  const name = prompt("Copy as:", item.name + ".copy"); if (name === null) return;
  if (!validChildName(name)) return alert("Enter a valid file name.");
  const parent = item.path.replace(/[\\\\/][^\\\\/]+$/, "");
  const separator = item.path.includes("\\\\") ? "\\\\" : "/";
  sendToPc("FILE_COPY_REQUEST", { sourcePath: item.path, targetPath: parent + separator + name.trim() });
}

function deleteFile(item) {
  const what = item.isDirectory ? "empty folder" : "file";
  if (!confirm(`Permanently delete this ${what}?\\n\\n${item.path}`)) return;
  sendToPc("FILE_DELETE_REQUEST", { path: item.path, confirmed: true });
}

// Power
function sendPowerAction(action) {
  if (action === 'lock') {
    const status = document.getElementById('powerStatus');
    if (status) status.textContent = 'Sending workstation lock request…';
    sendToPc('POWER_LOCK', {});
  }
}

function confirmPowerAction(action) {
  if (confirm(`CRITICAL: Are you sure you want to ${action.toUpperCase()} the PC?`)) {
    const status = document.getElementById('powerStatus');
    if (status) status.textContent = `Sending ${action} request to Windows…`;
    const type = action === 'restart' ? 'POWER_RESTART' : 'POWER_SHUTDOWN';
    sendToPc(type, { confirmed: true });
  }
}

// Doctor
function runDoctor() {
  const container = document.getElementById('doctorResults');
  const button = document.getElementById('btnRunDoctor');
  if (!container) return;
  if (!activeDevice) {
    container.textContent = 'Select an active paired PC before running diagnostics.';
    return;
  }
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    container.textContent = 'The relay connection is not ready. Reconnect and try again.';
    return;
  }
  if (doctorTimeout) clearTimeout(doctorTimeout);
  container.textContent = 'Running Connection Doctor diagnostics on your Windows PC...';
  if (button) { button.disabled = true; button.textContent = 'Testing...'; }
  sendToPc('DOCTOR_RUN_TESTS', { isPaired: !!activeDevice });
  doctorTimeout = setTimeout(() => {
    doctorTimeout = null;
    if (button) { button.disabled = false; button.textContent = 'Run All Tests'; }
    container.textContent = 'Connection Doctor timed out waiting for the Windows agent. Check that the Your PC agent is running and connected, then try again.';
  }, 20000);
}

function renderDoctorReport(results) {
  const container = document.getElementById('doctorResults');
  container.replaceChildren();
  for (const test of results) {
    const item = document.createElement('div');
    const status = ['PASS', 'FAIL', 'WARNING', 'NOT_TESTED'].includes(test.status) ? test.status : 'NOT_TESTED';
    item.className = 'doctor-item ' + status;
    const heading = document.createElement('div');
    heading.style.cssText = 'display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;';
    const title = document.createElement('strong');
    title.textContent = String(test.title || 'Diagnostic');
    const badge = document.createElement('span');
    badge.className = 'badge ' + (status === 'PASS' ? 'badge-online' : 'badge-offline');
    badge.textContent = status;
    heading.append(title, badge);
    const message = document.createElement('p');
    message.style.cssText = 'font-size:13px;margin-top:4px;color:#cbd5e1;';
    message.textContent = String(test.message || '');
    item.append(heading, message);
    if (test.recommendedRepair) {
      const repair = document.createElement('p');
      repair.style.cssText = 'font-size:12px;color:#f59e0b;margin-top:2px;';
      repair.textContent = 'Repair: ' + String(test.recommendedRepair);
      item.appendChild(repair);
    }
    container.appendChild(item);
  }
}
