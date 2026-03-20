const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mechatron', {
    getSoundPacks:    ()   => ipcRenderer.invoke('get-sound-packs'),
    getAudioBasePath: ()   => ipcRenderer.invoke('get-audio-base-path'),
    onGlobalKeydown:  (cb) => ipcRenderer.on('global-keydown', (_e, d) => cb(d)),
    onHookStatus:     (cb) => ipcRenderer.on('hook-status',    (_e, d) => cb(d)),
});