/**
 * C.A.I.O AI Service
 * Handles communication with NVIDIA NIM API for LLM inference
 * Supports multimodal inputs: images and video frames
 * Uses fetch API for compatibility across processes
 */

import { SYSTEM_PROMPT } from '../system-prompt.js';

export const config = {
  apiKey: process.env.NVIDIA_API_KEY || '',
  model: process.env.NVIDIA_MODEL || 'nvidia/nemotron-3.5-super-vl-120b-a12b',
  baseURL: process.env.NVIDIA_BASE_URL || 'https://integrate.api.nvidia.com/v1',
};

export function validateConfig() {
  const errors = [];

  if (!config.apiKey || config.apiKey === 'your_api_key_here') {
    errors.push('NVIDIA_API_KEY não configurada no arquivo .env');
  }

  if (!config.model) {
    errors.push('NVIDIA_MODEL não configurado');
  }

  if (!config.baseURL) {
    errors.push('NVIDIA_BASE_URL não configurado');
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

class AIService {
  constructor() {
    this.webContents = null;
    this.controller = null;
  }

  setWebContents(webContents) {
    this.webContents = webContents;
  }

  /**
   * Send a multimodal message to the NVIDIA API
   * @param {string} userMessage - The user's message
   * @param {File[]} imageFiles - Optional array of image files
   * @param {File|null} videoFile - Optional video file for frame extraction
   * @returns {Promise<{response: string, error: string | null, success: boolean}>}
   */
  async sendMultimodalMessage(userMessage, imageFiles = [], videoFile = null) {
    const webContents = this.webContents;
    const emit = (channel, payload) => {
      if (webContents) {
        try {
          webContents.send(channel, payload);
        } catch (err) {
          console.error(`Erro ao emitir evento ${channel}:`, err);
        }
      }
    };

    // Normalize imageFiles para array (aceita File único ou data URL string)
    const imageFilesArray = Array.isArray(imageFiles) ? imageFiles : imageFiles ? [imageFiles] : [];
    console.log('[CAIO:ai-service] sendMultimodalMessage start message=%o images=%d video=%s', userMessage, imageFilesArray.length, videoFile ? videoFile.name : null);

    // Check if API key is configured
    if (!config.apiKey || config.apiKey === 'your_api_key_here') {
      const error = 'API key não configurada. Configure NVIDIA_API_KEY no arquivo .env';
      emit('ai:error', error);
      return { error, success: false };
    }

    if (config.model === 'meta/llama-3.1-70b-instruct' || !config.model) {
      const error = 'Modelo não configurado corretamente. Verifique NVIDIA_MODEL no .env';
      emit('ai:error', error);
      return { error, success: false };
    }

    // Abort controller para permitir cancelamento da requisição em andamento
    this.controller = new AbortController();

    // Build the multimodal content
    const userContent = [];

    // Add text message if provided and non-empty
    if (userMessage && userMessage.trim()) {
      userContent.push({ type: 'text', text: userMessage });
    }

    // Add selected images (convert to data URLs)
    for (const imageFile of imageFilesArray) {
      try {
        let dataUrl;
        if (typeof imageFile === 'string') {
          // Já é uma data URL
          dataUrl = imageFile;
        } else {
          dataUrl = await fileToDataURL(imageFile);
        }
        userContent.push({
          type: 'image_url',
          image_url: { url: dataUrl },
        });
      } catch (err) {
        const name = typeof imageFile === 'string' ? 'data url' : imageFile.name;
        console.error(`Erro ao processar imagem ${name}:`, err);
      }
    }

    // Add video frames if video file provided
    if (videoFile) {
      try {
        const videoFrames = await extractVideoFrames(videoFile);
        for (const frame of videoFrames) {
          userContent.push({
            type: 'image_url',
            image_url: { url: frame.dataUrl },
          });
          // Add timestamp text context
          userContent.push({
            type: 'text',
            text: `Frame captured at ${frame.timestamp}s`,
          });
        }
      } catch (err) {
        console.error('Erro ao extrair frames do vídeo:', err);
      }
    }

    if (userContent.length === 0) {
      return { error: 'Nenhum conteúdo para enviar', success: false };
    }

    // Prepare the API request
    const payload = {
      model: config.model,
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

    try {
      const response = await fetch(`${config.baseURL}/chat/completions`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${config.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: this.controller.signal,
      });

      if (!response.ok) {
        const errorText = await response.text();
        console.error('API Error response:', errorText);
        return { error: `Erro ${response.status}: ${errorText.substring(0, 200)}`, success: false };
      }

      // Parse streaming response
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
              console.log('[CAIO:ai-service] stream [DONE] len=%d', fullResponse.length);
              emit('ai:complete', fullResponse);
              return { response: fullResponse, success: true };
            }
            try {
              const parsed = JSON.parse(data);
              const content = parsed.choices[0]?.delta?.content || '';
              if (content) {
                fullResponse += content;
                emit('ai:chunk', content);
              }
            } catch (e) {
              // Ignore malformed JSON lines
            }
          }
        }
      }

      console.log('[CAIO:ai-service] stream end len=%d', fullResponse.length);
      emit('ai:complete', fullResponse);
      return { response: fullResponse || '', success: true };
    } catch (error) {
      console.error('[CAIO:ai-service] request error', error);
      if (error.name === 'AbortError') {
        console.log('[CAIO:ai-service] request aborted');
        return { error: 'Solicitação cancelada', success: false, aborted: true };
      }
      const errorMessage = error.message || 'Erro desconhecido ao comunicar com a API';
      emit('ai:error', errorMessage);
      return { error: errorMessage, success: false };
    }
  }

  cancel() {
    if (this.controller) {
      this.controller.abort();
      this.controller = null;
    }
  }

  clearHistory() {
    // History management would be done in the renderer process
  }

  getHistory() {
    return [];
  }

  getIsProcessing() {
    return false;
  }

  updateConfig(newConfig) {
    Object.assign(config, newConfig);
  }
}

// Singleton instance for main process
export const aiService = new AIService();

/**
 * Convert a File to base64 data URL
 * @param {File} file - The file to convert
 * @returns {Promise<string>} Base64 data URL
 */
function fileToDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = () => resolve(reader.result);
    reader.onerror = (error) => reject(error);
  });
}

/**
 * Extract frames from a video file at regular intervals
 * @param {File} videoFile - The video file
 * @param {number} intervalSeconds - Seconds between frames (default 2s)
 * @returns {Promise<Array>} Array of { dataUrl, timestamp }
 */
async function extractVideoFrames(videoFile, intervalSeconds = 2) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const video = document.createElement('video');
      video.preload = 'metadata';
      video.src = e.target.result;

      // Wait for metadata to load
      video.onloadedmetadata = () => {
        const frames = [];
        const duration = video.duration;
        const totalFrames = Math.max(1, Math.floor(duration / intervalSeconds));

        let framesLoaded = 0;
        const frameIntervalId = setInterval(async () => {
          if (framesLoaded >= totalFrames || video.currentTime >= duration) {
            clearInterval(frameIntervalId);
            // Sort frames by timestamp and resolve
            const sortedFrames = frames.sort((a, b) => a.timestamp - b.timestamp);
            resolve(sortedFrames);
            return;
          }

          const timestamp = (framesLoaded + 1) * intervalSeconds;
          if (timestamp >= duration) {
            clearInterval(frameIntervalId);
            const sortedFrames = frames.sort((a, b) => a.timestamp - b.timestamp);
            resolve(sortedFrames);
            return;
          }

          video.currentTime = timestamp;

          // Wait for seek to complete
          const seekInterval = setInterval(() => {
            if (video.seeking) return;
            clearInterval(seekInterval);

            try {
              const canvas = document.createElement('canvas');
              const ctx = canvas.getContext('2d');

              // Set canvas size - limit width to 800px maintain aspect ratio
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

// Export helper functions for use in renderer process
export { fileToDataURL, extractVideoFrames };