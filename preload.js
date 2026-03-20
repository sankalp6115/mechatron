const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mechatron', {
    // Returns Promise<Array<{ id, name }>>
    getSoundPacks:     ()   => ipcRenderer.invoke('get-sound-packs'),
    onGlobalKeydown:   (cb) => ipcRenderer.on('global-keydown', (_e, d) => cb(d)),
    onHookStatus:      (cb) => ipcRenderer.on('hook-status',    (_e, d) => cb(d)),
});