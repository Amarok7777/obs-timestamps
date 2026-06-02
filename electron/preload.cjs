const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electron', {
  onHotkeyTimestamp: (cb) => {
    ipcRenderer.on('hotkey-timestamp', (_, data) => cb(data));
    return () => ipcRenderer.removeAllListeners('hotkey-timestamp');
  },
  saveFile:          (opts) => ipcRenderer.invoke('save-file', opts),
  getVersion:        ()     => ipcRenderer.invoke('get-version'),
  getHotkeys:        ()     => ipcRenderer.invoke('get-hotkeys'),
  setHotkeys:        (hk)   => ipcRenderer.invoke('set-hotkeys', hk),
  updateMarkerCount: (n)    => ipcRenderer.send('update-marker-count', n),
  onCloseRequest:    (cb)   => ipcRenderer.on('close-request', () => cb()),
  offCloseRequest:   ()     => ipcRenderer.removeAllListeners('close-request'),
  sendCloseResponse: (action) => ipcRenderer.send('close-response', action),
});
