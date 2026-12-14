const loginView = document.getElementById('login-view');
const statusView = document.getElementById('status-view');
const loginForm = document.getElementById('login-form');
const message = document.getElementById('message');
const trackingButton = document.getElementById('tracking-button');
const logoutButton = document.getElementById('logout-button');
const zkBridgeLabel = document.getElementById('zk-bridge-label');
const zkBridgeDot = document.getElementById('zk-bridge-dot');
const zkBridgeError = document.getElementById('zk-bridge-error');
const zkSyncButton = document.getElementById('zk-sync-button');
const zkSyncSpinner = document.getElementById('zk-sync-spinner');

function renderZkBridge(status = {}) {
  const connected = status.status === 'connected';
  const deviceIp = status.deviceIp || '192.168.1.18';
  const lastSyncTime = status.lastSyncedAt
    ? new Date(status.lastSyncedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : '';
  zkBridgeLabel.textContent = connected
    ? `ZKTeco (${deviceIp}): Synced${lastSyncTime ? ` · ${lastSyncTime}` : ''}`
    : `ZKTeco (${deviceIp}): ${status.status === 'error' ? 'Error' : 'Offline'}`;
  zkBridgeLabel.title = status.lastError || '';
  zkBridgeError.textContent = status.lastError || '';
  zkBridgeError.hidden = !status.lastError;
  zkSyncButton.title = status.lastError || 'Sync attendance logs from the ZKTeco device.';
  zkBridgeDot.className = `zk-bridge-dot ${connected ? 'connected' : ''}`;
  const syncing = Boolean(status.syncing);
  zkSyncButton.disabled = syncing;
  zkSyncSpinner.hidden = !syncing;
  zkSyncButton.classList.toggle('is-syncing', syncing);
}

function showPunchAlert(punches) {
  if (!window.Swal || !Array.isArray(punches) || punches.length === 0) return;

  const actionLabel = (action) => action === 'check-in'
    ? 'Check-in'
    : action === 'check-out'
      ? 'Check-out'
      : 'Punch';
  const lines = punches.slice(0, 6).map((punch) => {
    const time = punch.recordTime
      ? new Date(punch.recordTime).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
      : '';
    return `${punch.employeeName || 'Employee'} — ${actionLabel(punch.action)}${time ? ` at ${time}` : ''}`;
  });
  if (punches.length > lines.length) lines.push(`And ${punches.length - lines.length} more punch(es).`);

  const title = punches.length === 1
    ? `Fingerprint ${actionLabel(punches[0].action).toLowerCase()} saved`
    : `${punches.length} fingerprint punches synced`;
  window.Swal.fire({
    icon: 'success',
    title,
    text: lines.join('\n'),
    confirmButtonText: 'Got it',
    allowOutsideClick: true,
  });
}

function formatDuration(mins) {
  const m = Math.max(0, Math.floor(mins || 0));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return h > 0 ? `${h}h ${rem}m` : `${rem}m`;
}

function render(state) {
  loginView.hidden = state.authenticated;
  statusView.hidden = !state.authenticated;
  message.textContent = state.lastError || '';

  if (!state.authenticated) return;
  document.getElementById('employee-name').textContent = state.user.fullName || 'Employee';
  document.getElementById('employee-email').textContent = state.user.email || '';

  const status = state.tracking ? state.status : 'offline';
  document.getElementById('current-status').textContent = status;
  document.getElementById('status-pill').textContent = state.tracking
    ? status
    : 'Not tracking';
  document.getElementById('status-pill').className = `status-pill ${state.tracking ? status : ''}`;
  document.querySelector('.status-dot').className = `status-dot ${state.tracking ? status : ''}`;

  let detail = 'Waiting for Clock In on CRM website (or click Start tracking below).';
  if (state.tracking) {
    if (status === 'idle') {
      const idleMins = Math.floor((state.currentIdleSeconds || 0) / 60);
      detail = idleMins >= 1
        ? `No mouse or keyboard activity for ${idleMins} minute${idleMins === 1 ? '' : 's'}.`
        : 'Inactivity detected (system idle).';
    } else if (status === 'offline') {
      detail = 'The computer is locked, asleep, or disconnected.';
    } else {
      detail = 'System activity detected (Mouse & keyboard active).';
    }
  }
  document.getElementById('status-detail').textContent = detail;

  if (state.todayStats) {
    const activeEl = document.getElementById('today-active');
    const idleEl = document.getElementById('today-idle');
    if (activeEl) activeEl.textContent = formatDuration(state.todayStats.activeMinutes);
    if (idleEl) idleEl.textContent = formatDuration(state.todayStats.idleMinutes);
  }

  trackingButton.textContent = state.tracking ? 'End tracking' : 'Start tracking';
  trackingButton.className = `button ${state.tracking ? 'secondary' : 'primary'}`;
}

function showError(error) {
  message.textContent = error.message || 'Something went wrong.';
}

loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submitButton = loginForm.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  message.textContent = '';
  try {
    const form = new FormData(loginForm);
    const email = (form.get('email') || '').toString().trim();
    const password = (form.get('password') || '').toString();
    const state = await window.tracker.login({
      email,
      password,
    });
    loginForm.reset();
    render(state);
  } catch (error) {
    showError(error);
  } finally {
    submitButton.disabled = false;
  }
});

trackingButton.addEventListener('click', async () => {
  trackingButton.disabled = true;
  message.textContent = '';
  try {
    render(
      trackingButton.textContent === 'End tracking'
        ? await window.tracker.stop()
        : await window.tracker.start()
    );
  } catch (error) {
    showError(error);
  } finally {
    trackingButton.disabled = false;
  }
});

logoutButton.addEventListener('click', async () => {
  logoutButton.disabled = true;
  try {
    render(await window.tracker.logout());
  } catch (error) {
    showError(error);
  } finally {
    logoutButton.disabled = false;
  }
});

zkSyncButton.addEventListener('click', async () => {
  zkSyncButton.disabled = true;
  zkSyncSpinner.hidden = false;
  zkSyncButton.classList.add('is-syncing');
  try {
    renderZkBridge(await window.zkBridge.syncNow());
  } catch (_) {
    // Sync failures are represented by the offline status; they never interrupt the employee UI.
    renderZkBridge(await window.zkBridge.getStatus().catch(() => ({ status: 'offline' })));
  }
});

window.tracker.onStateChange(render);
window.tracker.getState().then(render).catch(showError);
window.zkBridge.onStatusChange(renderZkBridge);
window.zkBridge.onPunchesSynced(showPunchAlert);
window.zkBridge.getStatus().then(renderZkBridge).catch(() => renderZkBridge({ status: 'offline' }));
