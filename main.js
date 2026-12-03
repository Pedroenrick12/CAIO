/**
 * C.A.I.O Main Process
 * Electron main process with AI service integration
 */

import { app, BrowserWindow, ipcMain } from 'electron';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { aiService } from './src/main/ai-service.js';
import { ttsService, ttsConfig } from './src/main/tts-service.js';
import os from 'os';

import dotenv from 'dotenv';
dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const NODE_ENV = process.env.NODE_ENV || 'production';

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 720,
    minWidth: 800,
    minHeight: 450,
    frame: false,
    backgroundColor: '#020409',
    resizable: true,
    alwaysOnTop: false,
    fullscreenable: false,
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.loadFile(join(__dirname, 'index.html'));

  if (NODE_ENV === 'development') {
    win.webContents.openDevTools();
  }

  // Connect AI service to this window's webContents for streaming events
  aiService.setWebContents(win.webContents);
  ttsService.setWebContents(win.webContents);

  return win;
}

let mainWindow;

app.whenReady().then(() => {
  lastCpuSample = sampleCpu();

  mainWindow = createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// App control
ipcMain.on('app:quit', () => {
  app.quit();
});

// System monitoring
let lastCpuSample = null;

function sampleCpu() {
  let idle = 0;
  let total = 0;
  for (const cpu of os.cpus()) {
    const t = cpu.times;
    idle += t.idle;
    total += t.idle + t.user + t.nice + t.sys + t.irq;
  }
  return { idle, total };
}

ipcMain.handle('system:cpu', async () => {
  const sample = sampleCpu();
  if (!lastCpuSample) {
    lastCpuSample = sample;
    return null;
  }
  const dTotal = sample.total - lastCpuSample.total;
  const dIdle = sample.idle - lastCpuSample.idle;
  lastCpuSample = sample;
  if (dTotal <= 0) return null;
  return Math.round((1 - dIdle / dTotal) * 100);
});

ipcMain.handle('system:ram', async () => {
  const total = os.totalmem();
  const free = os.freemem();
  const used = total - free;
  return Math.round((used / total) * 100);
});

ipcMain.handle('system:disk', async () => {
  try {
    const { execSync } = await import('child_process');
    const output = execSync('df -k / | tail -1', { encoding: 'utf8' });
    const parts = output.trim().split(/\s+/);
    const total = parseInt(parts[1], 10);
    const used = parseInt(parts[2], 10);
    if (!total || !used) return null;
    return Math.round((used / total) * 100);
  } catch (err) {
    return null;
  }
});

// AI Service IPC handlers
ipcMain.handle('ai:send', async (_event, message, imageFiles, videoFile) => {
  if (!message || typeof message !== 'string') {
    return { success: false, error: 'Mensagem inválida' };
  }

  // Start streaming - the actual response comes via events
  // imageFiles can be array of File objects or strings (data URLs)
  // videoFile is a single File object for frame extraction
  const files = Array.isArray(imageFiles) ? imageFiles : imageFiles ? [imageFiles] : [];
  console.log('[CAIO:main] ai:send message=%o imageFiles=%d videoFile=%o', message.trim(), files.length, videoFile ? videoFile.name : null);

  const result = await aiService.sendMultimodalMessage(message.trim(), files, videoFile || null);
  console.log('[CAIO:main] ai:send done success=%s aborted=%s', result.success, result.aborted);
  return { success: result.success, error: result.error, response: result.response, aborted: result.aborted };
});

ipcMain.handle('ai:cancel', async () => {
  aiService.cancel();
  return { success: true };
});

ipcMain.handle('ai:clear-history', async () => {
  aiService.clearHistory();
  return { success: true };
});

ipcMain.handle('ai:get-history', async () => {
  return aiService.getHistory();
});

ipcMain.handle('ai:is-processing', async () => {
  return aiService.getIsProcessing();
});

ipcMain.handle('ai:config', async () => {
  const { getConfig } = await import('./src/main/config.js');
  return getConfig();
});

// TTS (voz do C.A.I.O. via edge-tts)
ipcMain.handle('tts:speak', async (_event, text) => {
  return ttsService.speak(text);
});
ipcMain.handle('tts:stop', async () => {
  ttsService.stop();
  return { success: true };
});
ipcMain.handle('tts:set-enabled', async (_event, enabled) => {
  return ttsService.setEnabled(Boolean(enabled));
});
ipcMain.handle('tts:is-enabled', async () => {
  return { enabled: ttsService.isEnabled(), voice: ttsConfig.voice };
});

// Recebe logs encaminhados pelo renderer e imprime no terminal do Electron
ipcMain.on('renderer:log', (event, message) => {
  console.log('[CAIO:render]', message);
});