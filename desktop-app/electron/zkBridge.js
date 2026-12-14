const fs = require('node:fs');
const path = require('node:path');
const axios = require('axios');

const DEFAULT_DEVICE_IP = '192.168.1.18';
const DEFAULT_DEVICE_PORT = 4370;
const DEFAULT_SYNC_INTERVAL_MS = 60_000;
const OVERLAP_WINDOW_MS = 24 * 60 * 60 * 1000;
const SYNC_BATCH_SIZE = 500;
const REQUEST_TIMEOUT_MS = 15_000;

let userDataDir;
let stateFile;
let onStatusChange = () => {};
let onPunchesSynced = () => {};
let intervalTimer;
let initialSyncTimer;
let activeClient = null;
let isSyncing = false;
let syncPromise = null;
let isStopping = false;
let state = {
  lastSyncedTimestamp: null,
  lastSyncedAt: null,
  lastSyncedCount: 0,
  lastError: '',
  status: 'offline',
  deviceIp: DEFAULT_DEVICE_IP,
};

function getConfigPath() {
  return userDataDir ? path.join(userDataDir, 'zk-bridge-config.json') : null;
}

function readUserConfig() {
  const configPath = getConfigPath();
  if (!configPath || !fs.existsSync(configPath)) return {};
  try {
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    return config && typeof config === 'object' && !Array.isArray(config) ? config : {};
  } catch (error) {
    console.warn('[ZK Bridge] Could not read user config:', error.message);
    return {};
  }
}

function resolveConfig() {
  const userConfig = readUserConfig();
  const apiBase = (process.env.API_BASE_URL || 'https://api.codexsolutions.pro/api').trim().replace(/\/+$/, '');
  const defaultSyncUrl = `${apiBase.endsWith('/api') ? apiBase : `${apiBase}/api`}/attendance/biometric-sync`;
  const portCandidate = Number(process.env.ZK_DEVICE_PORT || userConfig.ZK_DEVICE_PORT || DEFAULT_DEVICE_PORT);
  const commKeyCandidate = Number(process.env.ZK_COMM_KEY ?? userConfig.ZK_COMM_KEY ?? 0);
  const intervalCandidate = Number(process.env.SYNC_INTERVAL_MS || userConfig.SYNC_INTERVAL_MS || DEFAULT_SYNC_INTERVAL_MS);
  return {
    deviceIp: String(process.env.ZK_DEVICE_IP || userConfig.ZK_DEVICE_IP || DEFAULT_DEVICE_IP).trim(),
    devicePort: Number.isInteger(portCandidate) && portCandidate > 0 && portCandidate <= 65535
      ? portCandidate
      : DEFAULT_DEVICE_PORT,
    commKey: Number.isInteger(commKeyCandidate) && commKeyCandidate >= 0 && commKeyCandidate <= 999999
      ? commKeyCandidate
      : 0,
    syncUrl: String(process.env.CRM_SYNC_URL || userConfig.CRM_SYNC_URL || defaultSyncUrl).trim(),
    bridgeSecret: String(process.env.BIOMETRIC_BRIDGE_SECRET || userConfig.BIOMETRIC_BRIDGE_SECRET || ''),
    syncIntervalMs: Number.isInteger(intervalCandidate) && intervalCandidate >= 5_000
      ? intervalCandidate
      : DEFAULT_SYNC_INTERVAL_MS,
  };
}

function persistState() {
  if (!stateFile) return;
  const persisted = {
    lastSyncedTimestamp: state.lastSyncedTimestamp,
    lastSyncedAt: state.lastSyncedAt,
    lastSyncedCount: state.lastSyncedCount,
    lastError: state.lastError,
  };
  try {
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    const tempFile = `${stateFile}.tmp`;
    fs.writeFileSync(tempFile, JSON.stringify(persisted, null, 2), { mode: 0o600 });
    fs.renameSync(tempFile, stateFile);
  } catch (error) {
    console.warn('[ZK Bridge] Could not persist sync state:', error.message);
  }
}

function restoreState() {
  if (!stateFile || !fs.existsSync(stateFile)) return;
  try {
    const saved = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    state = {
      ...state,
      lastSyncedTimestamp: typeof saved.lastSyncedTimestamp === 'string' ? saved.lastSyncedTimestamp : null,
      lastSyncedAt: typeof saved.lastSyncedAt === 'string' ? saved.lastSyncedAt : null,
      lastSyncedCount: Number.isFinite(saved.lastSyncedCount) ? saved.lastSyncedCount : 0,
      lastError: typeof saved.lastError === 'string' ? saved.lastError : '',
    };
  } catch (error) {
    console.warn('[ZK Bridge] Could not restore sync state:', error.message);
  }
}

function getStatus() {
  const config = resolveConfig();
  return {
    lastSyncedTimestamp: state.lastSyncedTimestamp,
    lastSyncedAt: state.lastSyncedAt,
    lastSyncedCount: state.lastSyncedCount,
    lastError: state.lastError,
    status: state.status,
    deviceIp: config.deviceIp,
    syncing: isSyncing,
  };
}

function publishStatus() {
  state.deviceIp = resolveConfig().deviceIp;
  const publicStatus = getStatus();
  try {
    onStatusChange(publicStatus);
  } catch (error) {
    console.warn('[ZK Bridge] Status listener failed:', error.message);
  }
}

function setStatus(status, lastError = state.lastError) {
  state.status = status;
  state.lastError = lastError;
  persistState();
  publishStatus();
}

function normalizeLog(log) {
  const deviceUserId = String((log && (log.userId || log.deviceUserId)) || '').trim();
  const rawRecordTime = log && (log.attTime || log.recordTime);
  const recordTime = rawRecordTime instanceof Date
    ? rawRecordTime.toISOString()
    : typeof rawRecordTime === 'string'
      ? rawRecordTime
      : '';
  if (!deviceUserId || !recordTime || Number.isNaN(new Date(recordTime).getTime())) return null;
  return { deviceUserId, recordTime };
}

function parseDeviceTimestamp(value) {
  if (typeof value !== 'string') return NaN;
  const raw = value.trim();
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)) return Date.parse(raw);
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(raw);
  if (!match) return Date.parse(raw);
  const [, yearText, monthText, dayText, hourText, minuteText, secondText = '0', millisecondText = '0'] = match;
  const [year, month, day, hour, minute, second] = [yearText, monthText, dayText, hourText, minuteText, secondText].map(Number);
  const millisecond = Number(millisecondText.padEnd(3, '0'));
  const wallTime = Date.UTC(year, month - 1, day, hour, minute, second, millisecond);
  const check = new Date(wallTime);
  if (
    check.getUTCFullYear() !== year || check.getUTCMonth() + 1 !== month || check.getUTCDate() !== day ||
    check.getUTCHours() !== hour || check.getUTCMinutes() !== minute || check.getUTCSeconds() !== second
  ) return NaN;
  return wallTime - 5 * 60 * 60 * 1000;
}

function getUnderlyingError(error) {
  if (!error) return null;
  if (typeof error.getNormalizedError === 'function') {
    try {
      return error.getNormalizedError();
    } catch (_) {}
  }
  return error.err || error.cause || error;
}

function getErrorMessage(error) {
  const underlyingError = getUnderlyingError(error);
  return underlyingError?.message || error?.message || (typeof underlyingError === 'string' ? underlyingError : 'Biometric sync failed.');
}

function isNetworkUnavailable(error) {
  const underlyingError = getUnderlyingError(error);
  const code = underlyingError && (underlyingError.code || (underlyingError.cause && underlyingError.cause.code));
  return ['EHOSTUNREACH', 'ETIMEDOUT', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTDOWN', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNABORTED'].includes(code);
}

async function disconnectClient(client) {
  if (!client || activeClient !== client) return;
  activeClient = null;
  try {
    await client.disconnect();
  } catch (error) {
    // Disconnect can report a closed socket when the device dropped Wi-Fi.
    if (!isNetworkUnavailable(error)) console.warn('[ZK Bridge] Device disconnect warning:', error.message);
  }
}

async function performSync() {
  const config = resolveConfig();
  state.deviceIp = config.deviceIp;
  if (isStopping) return getStatus();
  if (!config.bridgeSecret) {
    setStatus('offline', 'BIOMETRIC_BRIDGE_SECRET is not configured.');
    return getStatus();
  }
  let client;
  try {
    const { ZKTecoClient } = await import('@graphland/zkteco');
    client = new ZKTecoClient({
      ip: config.deviceIp,
      port: config.devicePort,
      timeout: 10_000,
      udpPort: 4_000,
      commKey: config.commKey,
    });
    activeClient = client;
    await client.connect();

    // Some K50 firmware responds to an attendance read with a short ACK when
    // the log buffer is empty. The SDK waits for a data packet in that case
    // and eventually reports TIMEOUT_ON_RECEIVING_REQUEST_DATA. Check the
    // device's record count first so an intentionally cleared log does not
    // become a sync error.
    const deviceInfo = await client.getInfo();
    const result = deviceInfo.logCounts > 0 ? await client.getAttendances() : [];
    const deviceLogs = Array.isArray(result) ? result : Array.isArray(result && result.data) ? result.data : [];
    const normalizedLogs = deviceLogs.map(normalizeLog).filter(Boolean);
    const previousTimestamp = state.lastSyncedTimestamp ? Date.parse(state.lastSyncedTimestamp) : NaN;
    const overlapCutoff = Number.isFinite(previousTimestamp) ? previousTimestamp - OVERLAP_WINDOW_MS : -Infinity;
    const filteredLogs = normalizedLogs.filter((log) => parseDeviceTimestamp(log.recordTime) > overlapCutoff);

    const batches = filteredLogs.length
      ? Array.from({ length: Math.ceil(filteredLogs.length / SYNC_BATCH_SIZE) }, (_, index) =>
          filteredLogs.slice(index * SYNC_BATCH_SIZE, (index + 1) * SYNC_BATCH_SIZE))
      : [[]];
    let syncedCount = 0;
    const syncedPunches = [];
    for (const logs of batches) {
      const response = await axios.post(
        config.syncUrl,
        { deviceIp: config.deviceIp, logs },
        {
          timeout: REQUEST_TIMEOUT_MS,
          headers: {
            'Content-Type': 'application/json',
            'x-bridge-secret': config.bridgeSecret,
          },
        }
      );
      if (response.status !== 200) {
        throw new Error(`CRM biometric sync returned HTTP ${response.status}.`);
      }
      syncedCount += Number(response.data && response.data.syncedCount) || 0;
      if (Array.isArray(response.data && response.data.punches)) {
        syncedPunches.push(...response.data.punches);
      }
    }

    // On a first install the device may send its entire history. Only alert
    // for punches recorded recently so old logs do not produce a misleading popup.
    const recentPunches = syncedPunches.filter((punch) => {
      const timestamp = Date.parse(punch && punch.recordTime);
      return Number.isFinite(timestamp) && Date.now() - timestamp <= 10 * 60 * 1000;
    });
    if (recentPunches.length) {
      try {
        onPunchesSynced(recentPunches);
      } catch (error) {
        console.warn('[ZK Bridge] Punch alert listener failed:', error.message);
      }
    }

    const newestTimestamp = normalizedLogs.reduce((latest, log) => {
      const timestamp = parseDeviceTimestamp(log.recordTime);
      return Number.isFinite(timestamp) && timestamp > latest ? timestamp : latest;
    }, Number.isFinite(previousTimestamp) ? previousTimestamp : 0);
    state.lastSyncedTimestamp = newestTimestamp ? new Date(newestTimestamp).toISOString() : state.lastSyncedTimestamp;
    state.lastSyncedAt = new Date().toISOString();
    state.lastSyncedCount = syncedCount;
    setStatus('connected', '');
    return getStatus();
  } catch (error) {
    const detail = getErrorMessage(error);
    if (isNetworkUnavailable(error)) {
      setStatus('offline', detail || 'Device or CRM is unreachable.');
    } else {
      const httpStatus = error.response && error.response.status;
      const errorMessage = httpStatus
        ? `CRM biometric sync returned HTTP ${httpStatus}.`
        : detail;
      setStatus('error', errorMessage);
    }
    const underlyingError = getUnderlyingError(error);
    console.error('[ZK Bridge] Biometric sync failed:', {
      message: detail,
      code: underlyingError && underlyingError.code,
      command: error && error.command,
      deviceIp: error && error.ip,
    });
    return getStatus();
  } finally {
    await disconnectClient(client);
  }
}

function syncAttendanceLogs() {
  if (isSyncing) return syncPromise || Promise.resolve(getStatus());
  if (isStopping) return Promise.resolve(getStatus());
  isSyncing = true;
  publishStatus();
  syncPromise = performSync()
    .catch((error) => {
      // Keep timer and IPC callers safe from unexpected SDK errors.
      setStatus(isNetworkUnavailable(error) ? 'offline' : 'error', getErrorMessage(error));
      return getStatus();
    })
    .finally(() => {
      isSyncing = false;
      syncPromise = null;
      publishStatus();
    })
    .then(() => getStatus());
  return syncPromise;
}

function start(options = {}) {
  if (options.userDataDir) {
    userDataDir = options.userDataDir;
    stateFile = path.join(userDataDir, 'zk-sync-state.json');
  }
  if (typeof options.onStatusChange === 'function') onStatusChange = options.onStatusChange;
  if (typeof options.onPunchesSynced === 'function') onPunchesSynced = options.onPunchesSynced;
  if (!stateFile && userDataDir) stateFile = path.join(userDataDir, 'zk-sync-state.json');
  restoreState();
  isStopping = false;
  publishStatus();

  if (intervalTimer) clearInterval(intervalTimer);
  if (initialSyncTimer) clearTimeout(initialSyncTimer);
  const interval = resolveConfig().syncIntervalMs;
  intervalTimer = setInterval(() => {
    void syncAttendanceLogs();
  }, interval);
  initialSyncTimer = setTimeout(() => {
    initialSyncTimer = null;
    void syncAttendanceLogs();
  }, 5_000);
}

async function stop() {
  isStopping = true;
  if (intervalTimer) clearInterval(intervalTimer);
  if (initialSyncTimer) clearTimeout(initialSyncTimer);
  intervalTimer = null;
  initialSyncTimer = null;
  const client = activeClient;
  if (client) await disconnectClient(client);
  if (syncPromise) await syncPromise;
  publishStatus();
}

module.exports = {
  start,
  stop,
  getStatus,
  syncAttendanceLogs,
};
