const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('tracker', {
  getState: () => ipcRenderer.invoke('tracker:get-state'),
  login: (credentials) => ipcRenderer.invoke('tracker:login', credentials),
  start: () => ipcRenderer.invoke('tracker:start'),
  stop: () => ipcRenderer.invoke('tracker:stop'),
  logout: () => ipcRenderer.invoke('tracker:logout'),
  onStateChange(callback) {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('tracker:state', listener);
    return () => ipcRenderer.removeListener('tracker:state', listener);
  },
});

contextBridge.exposeInMainWorld('zkBridge', {
  getStatus: () => ipcRenderer.invoke('zk-bridge:get-status'),
  syncNow: () => ipcRenderer.invoke('zk-bridge:sync-now'),
  onStatusChange(callback) {
    const listener = (_event, status) => callback(status);
    ipcRenderer.on('zk-bridge:status', listener);
    return () => ipcRenderer.removeListener('zk-bridge:status', listener);
  },
  onPunchesSynced(callback) {
    const listener = (_event, punches) => callback(punches);
    ipcRenderer.on('zk-bridge:punches-synced', listener);
    return () => ipcRenderer.removeListener('zk-bridge:punches-synced', listener);
  },
});
