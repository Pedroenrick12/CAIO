# C.A.I.O.

Computerized Artificial Intelligence Operator — núcleo visual Electron.

Assistente de IA pessoal com chat multimodal (texto, imagem e vídeo), síntese de voz em português e monitor de sistema. Roda como desktop app com Electron.

---

## O que ele faz

- Chat com streaming em tempo real via NVIDIA NIM (nemotron-3.5-super-vl-120b-a12b)
- Envio de imagens e anexo de vídeo com extração de frames
- TTS em português (pt-BR) com edge-tts e ffplay
- Monitor de CPU, RAM e disco via IPC
- Interface visual: relógio, partículas em canvas, tema escuro, janela sem borda
- Cancelamento de requisição com a tecla Escape

---

## Pré-requisitos

- Node.js
- Electron (via `npm install`)
- edge-tts: `pip install edge-tts`
- ffplay (parte do ffmpeg)
- Chave de API da NVIDIA NIM

---

## Instalação

```bash
npm install
```

## Execução

```bash
npm start
```

Em desenvolvimento o DevTools abre automaticamente.

---

## Configuração (.env)

Crie um arquivo `.env` na raiz do projeto. Ele não é versionado (está no `.gitignore`).

```env
NVIDIA_API_KEY=sua_chave_aqui
NVIDIA_MODEL=nvidia/nemotron-3.5-super-vl-120b-a12b
NVIDIA_BASE_URL=https://integrate.api.nvidia.com/v1
TTS_VOICE=pt-BR-AntonioNeural
TTS_RATE=+0%
TTS_PITCH=+0Hz
TTS_ENABLED=true
```

---

## Estrutura do projeto

```
main.js                 # processo principal Electron (IPC, serviços de IA e TTS)
preload.js              # ponte contextBridge entre main e renderer (window.caio)
index.html              # interface visual
src/js/app.js           # renderer: chat, anexos, multimodal, TTS
src/main/ai-service.js  # serviço de IA (NVIDIA NIM, streaming)
src/main/tts-service.js # síntese e reprodução de voz
src/main/config.js      # configuração do .env
src/system-prompt.js    # persona do C.A.I.O.
src/css/*.css           # estilos e animações
src/js/*.js             # partículas, relógio, monitor de sistema
.env                    # variáveis de ambiente (não versionado)
```

---

## Scripts

| Script | O que faz |
|--------|-----------|
| `npm start` | Inicia o Electron |
| `npm test` | Sem testes configurados |

---

## Comunicação (IPC)

Canais expostos pelo preload em `window.caio`:

| Canal | Descrição |
|-------|-----------|
| `ai.sendMessage(message, imageFile)` | Envia mensagem (texto opcional + imagem) |
| `ai.sendMultimodal(message, imageFiles, videoFile)` | Envia multimodal (texto + imagens + vídeo) |
| `ai.cancel()` | Cancela requisição em andamento |
| `ai.clearHistory()` | Limpa histórico |
| `ai.getHistory()` | Obtém histórico |
| `ai.isProcessing()` | Verifica se está processando |
| `ai.getConfig()` | Obtém configuração |
| `ai.onChunk(cb)` | Recebe chunks de streaming |
| `ai.onComplete(cb)` | Recebe resposta completa |
| `ai.onError(cb)` | Recebe erros |
| `tts.speak(text)` | Fala um texto |
| `tts.stop()` | Para a fala |
| `tts.setEnabled(enabled)` | Ativa/desativa TTS |
| `tts.isEnabled()` | Verifica se TTS está ativo |
| `tts.onState(cb)` | Estado do TTS |
| `tts.onError(cb)` | Erros do TTS |
| `tts.onStop(cb)` | Evento de parada |
| `getCpu()` | Uso de CPU |
| `getRam()` | Uso de RAM |
| `getDisk()` | Uso de disco |
| `quit()` | Encerra o app |

---

## Licença

MIT

---

C.A.I.O. trata o usuário como "senhor". Sem emojis, sem gírias, respostas diretas.