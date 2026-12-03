/**
 * C.A.I.O TTS Service
 * Síntese de voz com edge-tts (voz pt-BR AntonioNeural) e reprodução
 * via ffplay no processo principal. Duas filas (síntese e reprodução)
 * preservam a ordem do texto durante o streaming. Arquivos temporários
 * são apagados após tocar.
 */

import { execFile, spawn } from 'child_process';
import { tmpdir } from 'os';
import { join } from 'path';
import { accessSync, constants } from 'fs';
import { unlink } from 'fs/promises';
import { randomUUID } from 'crypto';

const CANDIDATE_TTS = [
  process.env.EDGE_TTS_PATH,
  '/home/pedro/.local/bin/edge-tts',
  'edge-tts',
].filter(Boolean);

const CANDIDATE_PLAYER = ['/usr/bin/ffplay', '/usr/local/bin/ffplay', 'ffplay'];

const TTS_VOICE = process.env.TTS_VOICE || 'pt-BR-AntonioNeural';
const TTS_RATE = process.env.TTS_RATE || '+0%';
const TTS_PITCH = process.env.TTS_PITCH || '+0Hz';

export const ttsConfig = {
  voice: TTS_VOICE,
  rate: TTS_RATE,
  pitch: TTS_PITCH,
};

let edgeTtsBin = null;
let playerBin = null;

function resolveBin(bin, candidates) {
  if (bin) return bin;
  for (const candidate of candidates) {
    try {
      accessSync(candidate, constants.X_OK);
      console.log(`[CAIO:tts] binario encontrado: ${candidate}`);
      return candidate;
    } catch {
      // tenta o próximo
    }
  }
  console.error(`[CAIO:tts] binario nao encontrado: ${candidates.join(', ')}`);
  return candidates[candidates.length - 1];
}

function ttsBin() {
  return resolveBin(edgeTtsBin, CANDIDATE_TTS);
}

function playerBinPath() {
  return resolveBin(playerBin, CANDIDATE_PLAYER);
}

export const ttsReady = ttsAvailable() && playerAvailable();

export function ttsAvailable() {
  try {
    accessSync(ttsBin(), constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function playerAvailable() {
  try {
    accessSync(playerBinPath(), constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

console.log(
  `[CAIO:tts] inicializado: edge-tts=${ttsAvailable()}, player=${playerAvailable()}, voz=${TTS_VOICE}`
);

class TTSService {
  constructor() {
    this.webContents = null;
    this.enabled = process.env.TTS_ENABLED !== 'false';
    this.speaking = false;
    this.ttsProc = null;
    this.player = null;
    this.currentFile = null;
    this.genQueue = [];  // aguardando síntese edge-tts (ordem do texto)
    this.playQueue = []; // aguardando reprodução ffplay (ordem do texto)
    this.ttsProcs = [];  // processos edge-tts ativos (síntese paralela)
    this.MAX_TTS_PARALLEL = 2; // max sínteses simultâneas
  }

  setWebContents(webContents) {
    this.webContents = webContents;
  }

  emit(channel, payload) {
    if (!this.webContents) return;
    try {
      this.webContents.send(channel, payload);
    } catch (err) {
      console.error(`[CAIO:tts] erro ao emitir ${channel}:`, err);
    }
  }

  isEnabled() {
    return this.enabled;
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    if (!this.enabled) this.stop();
    this.emit('tts:state', {
      speaking: this.speaking,
      enabled: this.enabled,
      voice: ttsConfig.voice,
    });
    return { success: true };
  }

  /**
   * Enfileira um texto para síntese com edge-tts e posterior reprodução.
   * A ordem de chamada é preservada pelas filas.
   */
  speak(text) {
    if (!text || !text.trim()) {
      return Promise.resolve({ spoken: false, reason: 'texto vazio' });
    }
    if (!this.enabled) {
      return Promise.resolve({ spoken: false, reason: 'desativado' });
    }
    if (!ttsAvailable()) {
      const error = 'edge-tts não encontrado. Instale com: pip install edge-tts';
      console.error('[CAIO:tts]', error);
      this.emit('tts:error', error);
      return Promise.resolve({ spoken: false, reason: error });
    }
    if (!playerAvailable()) {
      const error = 'ffplay não encontrado para reproduzir áudio';
      console.error('[CAIO:tts]', error);
      this.emit('tts:error', error);
      return Promise.resolve({ spoken: false, reason: error });
    }

    const file = join(tmpdir(), `caio-tts-${randomUUID()}.mp3`);
    this.genQueue.push({ file, text: text.trim() });
    this.maybeGenerateNext();
    return Promise.resolve({ spoken: true, path: file });
  }

  maybeGenerateNext() {
    while (
      this.genQueue.length > 0 &&
      this.ttsProcs.length < this.MAX_TTS_PARALLEL
    ) {
      const item = this.genQueue.shift();
      const proc = execFile(
        ttsBin(),
        [
          '--voice', ttsConfig.voice,
          '--rate', ttsConfig.rate,
          '--pitch', ttsConfig.pitch,
          '--write-media', item.file,
          '--text', item.text,
        ],
        (err) => {
          this.ttsProcs = this.ttsProcs.filter((p) => p !== proc);
          if (err) {
            console.error('[CAIO:tts] edge-tts falhou', err);
            unlink(item.file).catch(() => {});
            this.emit('tts:error', err.message || 'Falha ao sintetizar voz');
          } else {
            this.playQueue.push(item.file);
            this.playNext();
          }
          this.maybeGenerateNext();
        }
      );
      this.ttsProcs.push(proc);
    }
  }

  playNext() {
    if (this.player) return;
    const file = this.playQueue.shift();
    if (!file) {
      this.speaking = false;
      this.currentFile = null;
      this.emit('tts:state', {
        speaking: false,
        enabled: this.enabled,
        voice: ttsConfig.voice,
      });
      return;
    }

    this.currentFile = file;
    this.player = spawn(playerBinPath(), [
      '-nodisp', '-autoexit', '-loglevel', 'error', file,
    ], {
      stdio: ['ignore', 'ignore', 'pipe'],
    });

    let ffplayErr = '';
    this.player.stderr.on('data', (data) => {
      ffplayErr += data.toString();
    });

    this.player.on('exit', (code) => {
      this.player = null;
      if (this.currentFile === file) this.currentFile = null;
      unlink(file).catch(() => {});
      if (code !== 0 && ffplayErr.trim()) {
        console.error('[CAIO:tts] ffplay falhou:', ffplayErr.trim());
        this.emit('tts:error', 'Falha de áudio (ffplay): ' + ffplayErr.trim().slice(0, 200));
      }
      this.playNext();
    });

    this.player.on('error', (err) => {
      console.error('[CAIO:tts] erro do player', err);
      this.player = null;
      unlink(file).catch(() => {});
      this.emit('tts:error', 'Falha ao reproduzir áudio: ' + err.message);
      this.playNext();
    });

    this.speaking = true;
    this.emit('tts:state', {
      speaking: true,
      enabled: this.enabled,
      voice: ttsConfig.voice,
    });
  }

  stop() {
    this.ttsProcs.forEach((p) => {
      try { p.kill(); } catch {}
    });
    this.ttsProcs = [];
    if (this.player) {
      try { this.player.kill(); } catch {}
      this.player = null;
    }
    this.genQueue = [];
    this.playQueue.forEach((file) => unlink(file).catch(() => {}));
    this.playQueue = [];
    if (this.currentFile) {
      unlink(this.currentFile).catch(() => {});
      this.currentFile = null;
    }
    this.speaking = false;
    this.emit('tts:stop');
    this.emit('tts:state', {
      speaking: false,
      enabled: this.enabled,
      voice: ttsConfig.voice,
    });
  }
}

export const ttsService = new TTSService();
