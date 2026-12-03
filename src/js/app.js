/**
 * C.A.I.O Main Application
 * Handles UI initialization and chat functionality
 * Multimodal support: images and videos
 */

import { SYSTEM_PROMPT } from '../system-prompt.js';
import { start as startParticles, stop as stopParticles, setState as setParticlesState } from './particles.js';
import { start as startClock, stop as stopClock } from './clock.js';
const inputField = document.getElementById('inputField');
const inputSend = document.getElementById('inputSend');
const caiosPhrase = document.getElementById('caiosPhrase');
const imageInput = document.getElementById('imageInput');

let imageIndicator = null;
let selectedImages = []; // Array of selected image Files
let selectedVideo = null; // Single selected video File

let isWaitingForResponse = false;
let abortCleanup = null;

// TTS (voz do C.A.I.O. — fala automaticamente, sem botão de ligar/desligar)
let ttsEnabled = true;

// Tempo máximo (ms) para a requisição à API não ficar presa para sempre
const FETCH_TIMEOUT_MS = 60000;

// Response management
function finishResponse() {
  isWaitingForResponse = false;
  setInputEnabled(true);
  setParticlesStateForAI('idle');
  inputField.focus();
}

function cancelResponse() {
  if (isWaitingForResponse) {
    const client = getCaioClient();
    if (client && client.ai && client.ai.cancel) {
      client.ai.cancel();
    }
    stopTts();
    try { window.caio.ai.tts.stop(); } catch {}
    if (abortCleanup) {
      abortCleanup();
      abortCleanup = null;
    }
    finishResponse();
  }
}

// --- TTS (voz) — fala a frase inteira de uma vez, sem fragmentação ---

function stopTts() {
  log('[CAIO:tts] stop');
  try { window.caio.ai.tts.stop(); } catch {}
}

// --- TTS: indicador visual e erros ---

let ttsSpeaking = false;

function setTtsSpeaking(speaking) {
  if (ttsSpeaking === speaking) return;
  ttsSpeaking = speaking;
  if (!inputSend) return;
  if (speaking) {
    inputSend.classList.add('tts-speaking');
  } else {
    inputSend.classList.remove('tts-speaking');
  }
}

function initTtsAudio() {
  if (!window.caio?.ai?.tts) {
    log('[CAIO:tts] caio.ai.tts nao disponível no preload');
    return;
  }
  log('[CAIO:tts] listeners registrados');

  window.caio.ai.tts.onState((state) => {
    setTtsSpeaking(!!state.speaking);
    log('[CAIO:tts] state:', state);
    if (!state.enabled && state.voice) {
      log('[CAIO:tts] voz desativada');
    }
  });

  window.caio.ai.tts.onError((error) => {
    log('[CAIO:tts] erro', error);
  });
}


function createNVIDIAClient() {
  const cfg = window.NVIDIA_CONFIG || {};
  let chunkCallback = null;
  let completeCallback = null;
  let errorCallback = null;
  let controller = null;

  return {
    ai: {
      onChunk(cb) { chunkCallback = cb; return () => { chunkCallback = null; }; },
      onComplete(cb) { completeCallback = cb; return () => { completeCallback = null; }; },
      onError(cb) { errorCallback = cb; return () => { errorCallback = null; }; },
      async sendMessage(message, imageFile) {
        // Fallback single-image send for backwards compatibility
        const userContent = [];
        if (message) userContent.push({ type: 'text', text: message });
        if (imageFile) {
          if (typeof imageFile === 'string' && imageFile.startsWith('data:')) {
            userContent.push({ type: 'image_url', image_url: { url: imageFile } });
          }
        }

        const messages = [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: userContent },
        ];

        try {
          const response = await fetch(`${cfg.baseURL || 'https://integrate.api.nvidia.com/v1'}/chat/completions`, {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${cfg.apiKey || ''}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              model: cfg.model || 'nvidia/nemotron-3.5-bolt-e4b',
              messages,
              temperature: 0.7,
              max_tokens: 2048,
              stream: true,
            }),
            signal: controller?.signal,
          });

          if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText}`);

          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          let fullResponse = '';

          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() || '';
            for (const line of lines) {
              const trimmed = line.trim();
              if (trimmed.startsWith('data: ')) {
                const data = trimmed.slice(6);
                if (data === '[DONE]') {
                  if (completeCallback) completeCallback(fullResponse);
                  return;
                }
                try {
                  const parsed = JSON.parse(data);
                  const content = parsed.choices[0]?.delta?.content || '';
                  if (content) {
                    fullResponse += content;
                    if (chunkCallback) chunkCallback(content);
                  }
                } catch {}
              }
            }
          }

          if (completeCallback) completeCallback(fullResponse);
        } catch (error) {
          if (error.name === 'AbortError') {
            if (errorCallback) errorCallback(new Error('Solicitação cancelada'));
          } else {
            if (errorCallback) errorCallback(error);
          }
        }
      },
      cancel() { if (controller) controller.abort(); },
    },
    quit: () => window.close(),
  };
}


function setParticlesStateForAI(state) {
  setParticlesState(state);
}

// Helper: convert File to data URL
async function fileToDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = () => resolve(reader.result);
    reader.onerror = (error) => reject(error);
  });
}

// Helper: extract video frames at regular intervals
async function extractVideoFrames(videoFile, intervalSeconds = 2) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const video = document.createElement('video');
      video.preload = 'metadata';
      video.src = e.target.result;

      video.onloadedmetadata = () => {
        const frames = [];
        const duration = video.duration;
        const totalFrames = Math.max(1, Math.floor(duration / intervalSeconds));
        let framesLoaded = 0;

        const frameInterval = setInterval(async () => {
          if (framesLoaded >= totalFrames || video.currentTime >= duration) {
            clearInterval(frameInterval);
            const sortedFrames = frames.sort((a, b) => a.timestamp - b.timestamp);
            resolve(sortedFrames);
            return;
          }

          const timestamp = (framesLoaded + 1) * intervalSeconds;
          if (timestamp >= duration) {
            clearInterval(frameInterval);
            const sortedFrames = frames.sort((a, b) => a.timestamp - b.timestamp);
            resolve(sortedFrames);
            return;
          }

          video.currentTime = timestamp;

          const seekInterval = setInterval(() => {
            if (video.seeking) return;
            clearInterval(seekInterval);

            try {
              const canvas = document.createElement('canvas');
              const ctx = canvas.getContext('2d');
              const maxWidth = 800;
              const width = Math.min(video.videoWidth, maxWidth);
              const height = (video.videoHeight / video.videoWidth) * width;
              canvas.width = width;
              canvas.height = height;
              ctx.drawImage(video, 0, 0, width, height);
              const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
              frames.push({ dataUrl, timestamp: Number(timestamp.toFixed(1)) });
            } catch (err) {
              console.error(`Erro ao extrair frame em ${timestamp}s:`, err);
            }

            framesLoaded++;
          }, 50);
        }, 1000);
      };
    };
    reader.onerror = (error) => reject(error);
    reader.readAsDataURL(videoFile);
  });
}

function updateImageIndicator() {
  const inputBar = document.getElementById('inputBar');
  if (!inputBar) return;

  // Remove indicador existente
  if (imageIndicator) {
    imageIndicator.remove();
    imageIndicator = null;
  }

  if (selectedImages.length === 0 && !selectedVideo) return;

  imageIndicator = document.createElement('div');
  imageIndicator.className = 'image-selected-indicator';

  // Build indicator content
  const items = [];

  // Images
  if (selectedImages && selectedImages.length > 0) {
    selectedImages.forEach((img, idx) => {
      const sizeKB = Math.round(img.size / 1024);
      items.push(`${idx + 1}. ${img.name || 'imagem'} (${sizeKB} KB)`);
    });
  }

  // Video
  if (selectedVideo) {
    const sizeMB = (selectedVideo.size / (1024 * 1024)).toFixed(1);
    items.push(`🎬 Vídeo: ${selectedVideo.name || 'arquivo'} (${sizeMB} MB)`);
  }

  imageIndicator.innerHTML = `
    <span>📎 ${items.join(' | ')}</span>
    <button class="remove-all-indicator" title="Remover todos os anexos">×</button>
  `;

  const removeBtn = imageIndicator.querySelector('.remove-all-indicator');
  removeBtn.onclick = (e) => {
    e.stopPropagation();
    selectedImages = [];
    selectedVideo = null;
    imageInput.value = '';
    updateImageIndicator();
    inputField.focus();
  };

  // Inserir antes do inputField
  inputBar.insertBefore(imageIndicator, inputField);
}

function setInputEnabled(enabled) {
  inputField.disabled = !enabled;
  inputSend.disabled = !enabled;
  inputSend.style.opacity = enabled ? '' : '0.4';
  inputSend.style.pointerEvents = enabled ? '' : 'none';
}

function clearInput() {
  inputField.value = '';
  selectedImages = [];
  selectedVideo = null;
  updateImageIndicator();
  inputField.focus();
}

// Envia logs para o terminal do Electron (via IPC no main) e para o DevTools
function log(...args) {
  const message = args
    .map((a) => (typeof a === 'object' ? JSON.stringify(a) : String(a)))
    .join(' ');
  console.log('[CAIO:render]', message);
  try {
    window.caio?.log?.(message);
  } catch {}
  // noop
}

/**
 * Send a multimodal message with images and/or video.
 * O fetch é feito direto do renderer: o processo principal do Electron é
 * Node.js e não tem FileReader/document/canvas, então não processa mídia.
 */
async function sendMultimodalMessage(userMessage) {
  if (isWaitingForResponse) return;

  isWaitingForResponse = true;
  stopTts();
  setInputEnabled(false);
  setParticlesStateForAI('processing');

  log('[CAIO:send] sendMultimodalMessage start', {
    message: userMessage,
    images: selectedImages.length,
    video: selectedVideo ? selectedVideo.name : null,
  });

  // Converter imagens selecionadas em data URL
  const imageDataUrls = [];
  for (const img of selectedImages) {
    try {
      imageDataUrls.push(await fileToDataURL(img));
    } catch (err) {
      log('[CAIO:send] erro ao preparar imagem', err);
    }
  }

  // Converter vídeo selecionado em data URL
  let videoDataUrl = null;
  if (selectedVideo) {
    try {
      videoDataUrl = await fileToDataURL(selectedVideo);
    } catch (err) {
      log('[CAIO:send] erro ao preparar vídeo', err);
    }
  }

  // Montar conteúdo multimodal
  const userContent = [];
  if (userMessage && userMessage.trim()) {
    userContent.push({ type: 'text', text: userMessage });
  }
  imageDataUrls.forEach((url) => {
    userContent.push({ type: 'image_url', image_url: { url } });
  });

  // Extrair frames de vídeo, se houver
  if (selectedVideo) {
    try {
      const videoFrames = await extractVideoFrames(selectedVideo);
      for (const frame of videoFrames) {
        userContent.push({ type: 'image_url', image_url: { url: frame.dataUrl } });
        userContent.push({ type: 'text', text: `Frame captured at ${frame.timestamp}s` });
      }
    } catch (err) {
      log('[CAIO:send] erro ao extrair frames do vídeo', err);
    }
  }

  if (userContent.length === 0) {
    log('[CAIO:send] nenhum conteúdo para enviar');
    finishResponse();
    return;
  }

  const apiKey = window.NVIDIA_CONFIG?.apiKey || '';
  const baseURL = window.NVIDIA_CONFIG?.baseURL || 'https://integrate.api.nvidia.com/v1';
  const model = window.NVIDIA_CONFIG?.model || 'nvidia/nemotron-3.5-super-vl-120b-a12b';

  if (!apiKey || apiKey === 'your_api_key_here') {
    log('[CAIO:send] API key não configurada');
    finishResponse();
    return;
  }

  const payload = {
    model,
    messages: [
      {
        role: 'system',
        content: SYSTEM_PROMPT,
      },
      {
        role: 'user',
        content: userContent,
      },
    ],
    temperature: 0.7,
    max_tokens: 2048,
    stream: true,
  };

  let fullResponse = '';
  let controller = null;
  let timeoutId = null;

  abortCleanup = () => {
    if (controller) {
      controller.abort();
      controller = null;
    }
    if (timeoutId) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }
    finishResponse();
  };

  try {
    controller = new AbortController();
    timeoutId = setTimeout(() => {
      log('[CAIO:send] timeout após', FETCH_TIMEOUT_MS, 'ms');
      controller.abort();
    }, FETCH_TIMEOUT_MS);
    const response = await fetch(`${baseURL}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!response.ok) {
      const errorText = await response.text();
      log('[CAIO:send] API error', { status: response.status, body: errorText.substring(0, 200) });
      finishResponse();
      return;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data: ')) continue;
        const data = trimmed.slice(6);
        if (data === '[DONE]') break;
        try {
          const parsed = JSON.parse(data);
          const content = parsed.choices[0]?.delta?.content || '';
          if (content) {
            fullResponse += content;
          }
        } catch (e) {
          // Ignore malformed JSON lines
        }
      }
    }

    // Stream encerrado - falar a frase inteira de uma vez
    if (caiosPhrase) {
      caiosPhrase.textContent = fullResponse;
    }
    await window.caio.ai.tts.speak(fullResponse).catch((err) => {
      log('[CAIO:tts] speak full response falhou', err);
    });
    log('[CAIO:send] stream complete', { len: fullResponse.length });
  } catch (error) {
    log('[CAIO:send] error', error);
    if (error.name === 'AbortError') {
      log('[CAIO:send] requisição cancelada');
    } else {
      log('[CAIO:send] erro ao comunicar com a API: ' + error.message);
    }
  } finally {
    if (timeoutId) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }
    controller = null;
    abortCleanup = null;
    clearInput();
    finishResponse();
  }
}


function getCaioClient() {
  // Return a valid AI client, creating one if needed
  if (window.caio && window.caio.ai) {
    return window.caio;
  }
  return createNVIDIAClient();
}

async function sendMessage() {
  const message = inputField.value.trim();

  // Check if we have text, images, or video
  if (!message && selectedImages.length === 0 && !selectedVideo) return;
  if (isWaitingForResponse) return;

  // Use multimodal sending if we have images or video.
  // sendMultimodalMessage manages its own in-flight state (setInputEnabled /
  // finishResponse in its finally block), so we must NOT set
  // isWaitingForResponse here — doing so makes it hit its early-return guard
  // and leave the input permanently disabled.
  if (selectedImages.length > 0 || selectedVideo) {
    try {
      await sendMultimodalMessage(message);
    } catch (error) {
      log('[CAIO:send] sendMultimodalMessage threw', error);
      finishResponse();
    }
    return;
  }

  // No attachments, just send text
  isWaitingForResponse = true;
  stopTts();
  setInputEnabled(false);
  clearInput();
  setParticlesStateForAI('processing');

  try {
    const caio = getCaioClient();
    if (!caio || !caio.ai) {
      log('[CAIO:send] C.A.I.O. não está disponível');
      finishResponse();
      return;
    }

    let fullResponse = '';

    const cleanupChunk = caio.ai.onChunk((chunk) => {
      fullResponse += chunk;
    });

    const cleanupComplete = caio.ai.onComplete(async (response) => {
      fullResponse = response;
      if (caiosPhrase) {
        caiosPhrase.textContent = fullResponse;
      }
      await window.caio.ai.tts.speak(fullResponse).catch((err) => {
        log('[CAIO:tts] speak full response falhou', err);
      });
      finishResponse();
    });

    const cleanupError = caio.ai.onError((error) => {
      log('[CAIO:send] erro: ' + error);
      finishResponse();
    });

    abortCleanup = () => {
      cleanupChunk();
      cleanupComplete();
      cleanupError();
    };

    // Send message to AI
    await caio.ai.sendMessage(message);

  } catch (error) {
    log('[CAIO:send] erro ao enviar mensagem: ' + error.message);
    finishResponse();
  }
}

function initInput() {
  inputSend.addEventListener('click', sendMessage);

  inputField.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      if (event.shiftKey) {
        // Allow newline with Shift+Enter
        return;
      }
      event.preventDefault();
      sendMessage();
    }
    // Ctrl+V para colar imagem ou vídeo
    if (event.key === 'v' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      const clipboardData = event.clipboardData || window.clipboardData;
      if (clipboardData && clipboardData.items) {
        for (let i = 0; i < clipboardData.items.length; i++) {
          const item = clipboardData.items[i];
          if (item.type.indexOf('image') === 0) {
            const file = item.getAsFile();
            if (file) {
              if (file.type.indexOf('image') === 0) {
                selectedImages.push(file);
              } else {
                selectedVideo = file;
              }
              updateImageIndicator();
              inputField.focus();
              return;
            }
          }
        }
      }
    }
  });

  inputField.addEventListener('focus', () => {
    inputField.placeholder = '';
  });

  inputField.addEventListener('blur', () => {
    if (!inputField.value) {
      inputField.placeholder = 'Como posso ajudar, senhor?';
    }
  });

  // Botão de anexar arquivos
  const attachBtn = document.querySelector('.file-attach');
  if (attachBtn) {
    attachBtn.addEventListener('click', () => {
      imageInput.click();
    });
  }

  // Selecionar arquivos de imagem e vídeo
  if (imageInput) {
    imageInput.addEventListener('change', (event) => {
      const files = event.target.files;
      if (files && files.length > 0) {
        for (const file of files) {
          // Check if image
          if (file.type && file.type.startsWith('image/')) {
            selectedImages.push(file);
          }
          // Check if video
          else if (file.type && file.type.startsWith('video/')) {
            // If there's already a video, add the new one or replace
            selectedVideo = file;
          }
          // Check by extension for files without type
          else {
            const ext = file.name.split('.').pop().toLowerCase();
            if (ext === 'png' || ext === 'jpg' || ext === 'jpeg' || ext === 'webp') {
              selectedImages.push(file);
            } else if (ext === 'mp4' || ext === 'mov' || ext === 'avi' || ext === 'webm') {
              selectedVideo = file;
            }
          }
        }
        updateImageIndicator();
      }
    });
  }

  // Drag and drop sobre o chat
  const chatContainer = document.getElementById('chatContainer');
  if (chatContainer) {
    chatContainer.addEventListener('dragover', (event) => {
      event.preventDefault();
    });
    chatContainer.addEventListener('drop', (event) => {
      event.preventDefault();
      const files = event.dataTransfer.files;
      if (files && files.length > 0) {
        for (const file of files) {
          if (file.type && file.type.startsWith('image/')) {
            selectedImages.push(file);
          } else if (file.type && file.type.startsWith('video/')) {
            selectedVideo = file;
          } else {
            const ext = file.name.split('.').pop().toLowerCase();
            if (ext === 'png' || ext === 'jpg' || ext === 'jpeg' || ext === 'webp') {
              selectedImages.push(file);
            } else if (ext === 'mp4' || ext === 'mov' || ext === 'avi' || ext === 'webm') {
              selectedVideo = file;
            }
          }
        }
        updateImageIndicator();
        inputField.focus();
      }
    });
  }

  // Auto-focus no input ao iniciar
  setTimeout(() => {
    inputField.focus();
  }, 100);

  // Escape key to cancel
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isWaitingForResponse) {
      cancelResponse();
    }
    // Ctrl+T: teste manual de voz (independente da IA)
    if (event.ctrlKey && event.key === 't') {
      event.preventDefault();
      log('[CAIO:tts] teste manual acionado');
      if (window.caio?.ai?.tts) {
        window.caio.ai.tts.speak('Olá senhor, este é um teste de voz do C.A.I.O.').then((result) => {
          log('[CAIO:tts] teste resultado', result);
        }).catch((err) => {
          log('[CAIO:tts] teste falhou', err);
        });
      } else {
        log('[CAIO:tts] caio.ai.tts não disponível');
      }
    }
  });
}

function initWindowControls() {
  // sem botao de fechar na janela
}

function start() {
  log('[CAIO:start] inicializando app');
  startParticles();
  startClock();
  initInput();
  initTtsAudio();
  initWindowControls();
}

function stop() {
  stopParticles();
  stopClock();
}

window.addEventListener('DOMContentLoaded', start);
window.addEventListener('beforeunload', stop);

export { start, stop };