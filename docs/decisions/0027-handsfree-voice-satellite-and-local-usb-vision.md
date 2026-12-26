# ADR-0027: Satélite de voz manos libres (`openWakeWord` + PipeWire AEC) y visión USB local bajo demanda

- Estado: Propuesta
- Fecha: 2026-12-26

## Contexto
JARVIS ya cuenta con STT/TTS local vía Wyoming (`faster-whisper` GPU y `piper` CPU, [ADR-0008](./0008-voice-pipeline-wyoming.md)) y push-to-talk en el navegador. El objetivo de la Etapa 3 es habilitar:
1. **Conversación manos libres estilo Alexa** diciendo *"Hey Jarvis"* desde la webcam USB **Logitech 720p** (micrófono integrado) y escuchando la respuesta en **parlantes Bluetooth A2DP**.
2. **Visión puntual bajo demanda** con la misma webcam USB, sin transmisión continua, sin Frigate y con garantía estricta de que ninguna imagen ni audio salga a proveedores cloud.
3. **Convivencia limpia con Gaming Mode ([ADR-0017](./0017-gaming-mode-and-tv-output.md))**, donde la RTX 2060 (12 GB VRAM) y la CPU (Ryzen 5 1500X, 4C/8T) se reservan para el juego.

## Decisión

### 1. Wake word local: `wyoming-openwakeword`
- Agregar el servicio `openwakeword` a `infra/compose/ai/compose.yaml` con imagen fijada `rhasspy/wyoming-openwakeword:2.1.0` (nunca `latest`).
- Perfiles: `[voice, wakeword]`. Publicado solo en `127.0.0.1:10400:10400` y conectado a `jarvis-ai`.
- Modelo precargado `hey_jarvis`, `mem_limit: 256m`, `cpus: 1`, `cap_drop: [ALL]`, `no-new-privileges:true`.
- Agregar `openwakeword` (`jarvis-ai-openwakeword-1`) a la allowlist de reinicios (`RESTARTABLE_SERVICE_IDS`, `RESTARTABLE_SERVICES`, `agent_restartable_containers`).

### 2. Satélite de voz en el host (`jarvis-voice-satellite.service`)
- Usuario dedicado sin privilegios `jarvis-voice` (grupos exactos `[audio, video]`, sin shell, contraseña bloqueada, `loginctl enable-linger` para PipeWire/WirePlumber).
- Cancelación de eco en PipeWire (`libpipewire-module-echo-cancel`, `aec.method = webrtc`) emparejando el micrófono USB Logitech con los parlantes Bluetooth, exponiendo la fuente virtual `jarvis-aec-source` para evitar que la voz de Piper dispare el wake word o contamine la transcripción.
- Script en Python 3 stdlib (sin dependencias `pip`):
  - Escucha `pw-record` (16 kHz, 16-bit mono) y envía tramas Wyoming a `openwakeword`.
  - Al detectar `hey_jarvis`, reproduce un chime corto y captura la frase usando VAD por energía RMS (`silence_ms`, `max_utterance_seconds`).
  - Envía el WAV en base64 a `POST /api/v1/voice/satellite/turn` (solo loopback, bloqueado en Caddy con `404` igual que `/api/v1/webhooks/*`), autenticado con `X-Voice-Satellite-Secret` (comparación en tiempo constante, fail-closed `503` si no está configurado).
  - Lee respuesta **NDJSON** en streaming: `transcript`, chunks `audio` (una oración sintetizada por Piper a la vez, reproducidos en cola en paralelo con la síntesis de la siguiente) y `done`.
  - Mantiene una ventana de seguimiento configurable (`followup_seconds`) para continuar la conversación sin repetir la palabra clave; vuelve a espera ante silencio o frase de cierre (`gracias`, `eso es todo`, `nada más`, `chau`, `detener`).

### 3. Integración con Gaming Mode
- `jarvis-gaming-prepare` detiene `jarvis-ai-openwakeword-1` (sumado a `gaming_stop_containers` y `GAMING_MODE_PAUSED_CONTAINERS`) y las unidades en `gaming_stop_host_units` (`jarvis-voice-satellite.service`), registrando cada una en `/var/lib/jarvis-gaming/stopped-units` antes de detenerla.
- `jarvis-gaming-restore` (y `jarvis-gaming-recover` tras corte de luz) vuelve a levantar exactamente las unidades y contenedores detenidos. **No** desconecta parlantes Bluetooth (solo gamepads según el patrón existente).

### 4. Visión puntual local bajo demanda (`vision.analyze_snapshot`)
- Helper en el host `jarvis-webcam-snapshot.service` (Python 3 stdlib, escuchando solo en `127.0.0.1:8099`, protegido con `X-Vision-Snapshot-Secret` fail-closed `503`). Ejecuta un único frame con `ffmpeg -f v4l2 -frames:v 1` bajo un `threading.Lock`, cerrando la webcam inmediatamente para que el LED permanezca apagado en reposo.
- Cliente `VisionClient` en `apps/api`: obtiene el frame JPEG (validando `content-type: image/*`, máximo 5 MB y host privado/loopback en `env.validation.ts`) y lo envía únicamente a Ollama local (`VISION_OLLAMA_MODEL`, `keep_alive: "60s"`).
- Tool `vision.analyze_snapshot` (L0, `admin`, **`personal: true`**): nunca se expone a proveedores cloud y falla limpiamente si Gaming Mode está activo.

### 5. Streaming de TTS por oraciones en `apps/web`
- Sin dependencias nuevas: `useVoiceIO.speak()` divide respuestas largas en oraciones, pre-sintetiza la siguiente mientras reproduce la actual reutilizando el mismo elemento `<audio>` desbloqueado.
- Toggle opcional **Modo voz** en el header de `/chat` (desactivado por defecto) que lee automáticamente cada respuesta completa y envía el dictado sin pasar manualmente por el borrador.

## Alternativas consideradas
| Alternativa | Por qué no |
|---|---|
| `openWakeWord` en el navegador | Exige pestaña abierta y despierta; no sirve como asistente de habitación |
| Streaming continuo RTSP + Frigate para la webcam USB | Consumo permanente de CPU/GPU/disco innecesario para uso puntual y deja el LED encendido |
| API cloud de visión (Gemini/OpenAI) | Prohibido por política de privacidad: imágenes de cámara nunca salen del homelab |
| `porcupine` / Picovoice | Requiere clave propietaria externa y cuenta cloud |

## Ventajas
- 100 % local, sin claves cloud, sin dependencias `pip` ni nuevos paquetes npm.
- Latencia percibida menor gracias a síntesis y reproducción oración por oración.
- Cámara apagada en reposo y VRAM liberada en Gaming Mode y tras `keep_alive: 60s`.

## Desventajas / riesgos
- Los parlantes Bluetooth A2DP agregan ~100–250 ms de latencia; la calibración de `aec` y `vad_rms_threshold` requiere prueba real en `jarvis`.
- `qwen2.5vl:7b` y `qwen3:8b` compiten por los 12 GB de VRAM (`OLLAMA_MAX_LOADED_MODELS=1`): analizar una imagen descarga momentáneamente el LLM de texto hasta la siguiente consulta.
- La palabra `hey_jarvis` funciona bien en inglés/español neutro, pero podría requerir ajustar `OPENWAKEWORD_THRESHOLD` en el ambiente real.

## Consecuencias
- Se agrega el rol Ansible `voice_satellite`, el playbook `voice-satellite.yml` y el procedimiento `infra/ansible/docs/procedures/voice-satellite.md`.
- Se mantienen las pruebas de paridad entre Ansible, `apps/agent` y `apps/api`.
- Ningún despliegue se ejecuta hasta completar todos los hitos pendientes.
