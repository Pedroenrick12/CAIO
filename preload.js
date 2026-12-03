/**
 * C.A.I.O Preload Script
 * Secure IPC bridge between main and renderer processes
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('caio', {
  // App control
  quit: () => ipcRenderer.send('app:quit'),

  // System monitoring
  getCpu: () => ipcRenderer.invoke('system:cpu'),
  getRam: () => ipcRenderer.invoke('system:ram'),
  getDisk: () => ipcRenderer.invoke('system:disk'),

  // AI Service
  ai: {
    sendMessage: (message, imageFile) => ipcRenderer.invoke('ai:send', message, imageFile),
    sendMultimodal: (message, imageFiles, videoFile) =>
      ipcRenderer.invoke('ai:send', message, imageFiles, videoFile),
    cancel: () => ipcRenderer.invoke('ai:cancel'),
    clearHistory: () => ipcRenderer.invoke('ai:clear-history'),
    getHistory: () => ipcRenderer.invoke('ai:get-history'),
    isProcessing: () => ipcRenderer.invoke('ai:is-processing'),
    getConfig: () => ipcRenderer.invoke('ai:config'),

    // Encaminhar logs do renderer para o terminal do processo principal
    log: (message) => ipcRenderer.send('renderer:log', message),

    // TTS (voz)
    tts: {
      speak: (text) => ipcRenderer.invoke('tts:speak', text),
      stop: () => ipcRenderer.invoke('tts:stop'),
      setEnabled: (enabled) => ipcRenderer.invoke('tts:set-enabled', enabled),
      isEnabled: () => ipcRenderer.invoke('tts:is-enabled'),
      onState: (callback) => {
        const handler = (_event, state) => callback(state);
        ipcRenderer.on('tts:state', handler);
        return () => ipcRenderer.off('tts:state', handler);
      },
      onError: (callback) => {
        const handler = (_event, error) => callback(error);
        ipcRenderer.on('tts:error', handler);
        return () => ipcRenderer.off('tts:error', handler);
      },
      onStop: (callback) => {
        const handler = () => callback();
        ipcRenderer.on('tts:stop', handler);
        return () => ipcRenderer.off('tts:stop', handler);
      },
    },

    // Event listeners for streaming
    onChunk: (callback) => {
      const handler = (_event, chunk) => callback(chunk);
      ipcRenderer.on('ai:chunk', handler);
      return () => ipcRenderer.off('ai:chunk', handler);
    },
    onComplete: (callback) => {
      const handler = (_event, response) => callback(response);
      ipcRenderer.on('ai:complete', handler);
      return () => ipcRenderer.off('ai:complete', handler);
    },
    onError: (callback) => {
      const handler = (_event, error) => callback(error);
      ipcRenderer.on('ai:error', handler);
      return () => ipcRenderer.off('ai:error', handler);
    },
  },
});
