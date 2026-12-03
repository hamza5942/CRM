const fs = require('fs');
const path = require('path');
const axios = require('axios');
let ZKLib;
try {
  ZKLib = require('node-zklib');
} catch (e) {
  console.warn('[K50 Sync] node-zklib module not found:', e.message);
}

class K50SyncManager {
  constructor() {
    this.zk = null;
    this.isConnected = false;
    this.isConnecting = false;
    this.retryTimer = null;
    this.catchupTimer = null;
    this.lastPunchCache = new Map(); // deduplicate rapid double scans
    this.apiBaseUrl = 'https://api.codexsolutions.pro/api';
    this.appDataDir = '';
    this.k50Ip = process.env.K50_IP || '192.168.1.201';
    this.k50Port = Number.parseInt(process.env.K50_PORT, 10) || 4370;
    this.secretKey = process.env.BIOMETRIC_SYNC_SECRET || 'crm_biometric_sync_secret_2026';
    this.enabled = process.env.K50_ENABLED !== 'false';
    this.onStatusChange = () => {};
    this.onPunch = () => {};
    this.stateFilePath = '';
    this.lastSyncTimestamp = 0;
  }

  init({ apiBaseUrl, appDataDir, onStatusChange, onPunch }) {
    if (!this.enabled || !ZKLib) {
      console.log('[K50 Sync] Service disabled or library not available.');
      return;
    }

    if (apiBaseUrl) this.apiBaseUrl = apiBaseUrl;
    if (appDataDir) {
      this.appDataDir = appDataDir;
      this.stateFilePath = path.join(appDataDir, 'k50_sync_state.json');
      this.loadState();
    }
    if (onStatusChange) this.onStatusChange = onStatusChange;
    if (onPunch) this.onPunch = onPunch;

    console.log(`[K50 Sync] Initializing for device at ${this.k50Ip}:${this.k50Port}`);
    this.connect();
  }

  loadState() {
    try {
      if (this.stateFilePath && fs.existsSync(this.stateFilePath)) {
        const data = JSON.parse(fs.readFileSync(this.stateFilePath, 'utf8'));
        this.lastSyncTimestamp = data.lastSyncTimestamp || 0;
      }
    } catch (_) {}
  }

  saveState() {
    try {
      if (this.stateFilePath) {
        fs.writeFileSync(this.stateFilePath, JSON.stringify({ lastSyncTimestamp: this.lastSyncTimestamp }), 'utf8');
      }
    } catch (_) {}
  }

  async connect() {
    if (this.isConnected || this.isConnecting) return;
    this.isConnecting = true;

    try {
      if (this.zk) {
        try {
          await this.zk.disconnect();
        } catch (_) {}
        this.zk = null;
      }

      console.log(`[K50 Sync] Attempting connection to ZKTeco K50 at ${this.k50Ip}:${this.k50Port}...`);
      this.zk = new ZKLib(this.k50Ip, this.k50Port, 6000, 4000);

      await this.zk.createSocket();
      this.isConnected = true;
      this.isConnecting = false;
      console.log(`[K50 Sync] ✅ Successfully connected to K50 machine at ${this.k50Ip}!`);

      this.onStatusChange({ connected: true, ip: this.k50Ip, port: this.k50Port });

      // Start listening for real-time live scans
      this.setupRealtimeListener();

      // Catch-up any punches that happened while app was offline
      this.catchUpLogs();

      // Periodic check for catch-up logs every 5 minutes
      if (!this.catchupTimer) {
        this.catchupTimer = setInterval(() => {
          if (this.isConnected) {
            void this.catchUpLogs();
          }
        }, 5 * 60 * 1000);
      }

    } catch (err) {
      this.isConnected = false;
      this.isConnecting = false;
      console.warn(`[K50 Sync] Could not reach K50 at ${this.k50Ip} (${err.message}). Retrying in 30s...`);
      this.onStatusChange({ connected: false, ip: this.k50Ip, error: err.message });
      this.scheduleReconnect(30_000);
    }
  }

  setupRealtimeListener() {
    if (!this.zk) return;

    try {
      this.zk.getRealTimeLogs(async (record) => {
        try {
          if (!record) return;
          const biometricId = Number.parseInt(record.userId || record.enrollNumber, 10);
          const punchTime = record.attTime ? new Date(record.attTime) : new Date();

          if (!Number.isNaN(biometricId)) {
            await this.forwardPunch(biometricId, punchTime, 'live');
          }
        } catch (eventErr) {
          console.error('[K50 Sync] Error processing real-time log event:', eventErr.message);
        }
      });
      console.log('[K50 Sync] 👂 Real-time attendance listener is active.');
    } catch (listenerErr) {
      console.warn('[K50 Sync] Could not register real-time listener:', listenerErr.message);
    }
  }

  async catchUpLogs() {
    if (!this.zk || !this.isConnected) return;
    try {
      console.log('[K50 Sync] Checking for offline/stored punches...');
      const logs = await this.zk.getAttendances();
      if (!logs || !Array.isArray(logs.data)) return;

      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);

      // Filter for today's logs newer than our last synced punch
      const pendingPunches = logs.data.filter((log) => {
        const time = new Date(log.recordTime);
        return time >= todayStart && time.getTime() > this.lastSyncTimestamp;
      });

      // Sort chronologically
      pendingPunches.sort((a, b) => new Date(a.recordTime) - new Date(b.recordTime));

      for (const log of pendingPunches) {
        const biometricId = Number.parseInt(log.deviceUserId, 10);
        const punchTime = new Date(log.recordTime);
        if (!Number.isNaN(biometricId)) {
          await this.forwardPunch(biometricId, punchTime, 'catchup');
          if (punchTime.getTime() > this.lastSyncTimestamp) {
            this.lastSyncTimestamp = punchTime.getTime();
            this.saveState();
          }
        }
      }
    } catch (catchErr) {
      console.warn('[K50 Sync] Catch-up sync warning:', catchErr.message);
    }
  }

  async forwardPunch(biometricId, punchTime, mode = 'live') {
    // Deduplication check: ignore identical user punch within 15 seconds
    const cacheKey = `${biometricId}`;
    const now = Date.now();
    const lastPunch = this.lastPunchCache.get(cacheKey);

    if (lastPunch && now - lastPunch < 15_000) {
      console.log(`[K50 Sync] Suppressed duplicate punch for Biometric ID #${biometricId}`);
      return;
    }
    this.lastPunchCache.set(cacheKey, now);

    try {
      const url = `${this.apiBaseUrl.replace(/\/+$/, '')}/attendance/biometric-punch`;
      console.log(`[K50 Sync] Forwarding punch -> ${url} (User #${biometricId} at ${punchTime.toISOString()})`);

      const res = await axios.post(
        url,
        {
          biometricId,
          punchTime: punchTime.toISOString(),
          secretKey: this.secretKey,
        },
        { timeout: 8000 }
      );

      console.log(`[K50 Sync] Server response:`, res.data?.message || res.statusText);
      this.onPunch({
        biometricId,
        punchTime,
        mode,
        serverResult: res.data,
      });

      if (punchTime.getTime() > this.lastSyncTimestamp) {
        this.lastSyncTimestamp = punchTime.getTime();
        this.saveState();
      }
    } catch (apiErr) {
      const errMsg = apiErr.response?.data?.error || apiErr.response?.data?.message || apiErr.message;
      console.warn(`[K50 Sync] Failed to post punch to CRM:`, errMsg);
    }
  }

  scheduleReconnect(delayMs = 30_000) {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      this.connect();
    }, delayMs);
  }

  async stop() {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.catchupTimer) clearInterval(this.catchupTimer);
    if (this.zk) {
      try {
        await this.zk.disconnect();
      } catch (_) {}
      this.zk = null;
    }
    this.isConnected = false;
    this.isConnecting = false;
  }
}

module.exports = new K50SyncManager();
