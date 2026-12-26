# Satélite de voz manos libres y visión USB local (`ADR-0027`)

Guía operativa para activar *"Hey Jarvis"* con la webcam USB **Logitech 720p** (micrófono + cámara) y **parlantes Bluetooth** en el host `jarvis`, más visión puntual bajo demanda con `vision.analyze_snapshot`.

> **Importante:** Este procedimiento se ejecuta una sola vez cuando se realice el despliegue unificado. No corre en contenedores privilegiados ni expone puertos fuera de loopback.

## 1. Requisitos y secretos (Ansible Vault)
Generar dos secretos aleatorios de ≥ 32 caracteres:

```bash
openssl rand -hex 32   # vault_voice_satellite_secret  -> VOICE_SATELLITE_SECRET
openssl rand -hex 32   # vault_vision_snapshot_secret  -> VISION_SNAPSHOT_SECRET
```

Definir en Vault / `.env` de `core`:
- `WYOMING_WAKEWORD_HOST=openwakeword`
- `WYOMING_WAKEWORD_PORT=10400`
- `VOICE_SATELLITE_SECRET=<secreto 1>`
- `VOICE_SATELLITE_USER=miguel` (usuario activo en `apps/api`)
- `VISION_SNAPSHOT_URL=http://host.docker.internal:8099/snapshot`
- `VISION_SNAPSHOT_SECRET=<secreto 2>`
- `VISION_OLLAMA_MODEL=qwen2.5vl:7b`

## 2. Identificar la webcam Logitech 720p
Conectar la webcam USB y obtener su ruta estable por ID (evita cambios `/dev/video0` ↔ `/dev/video1`):

```bash
ls -l /dev/v4l/by-id/
```

Configurar `voice_satellite_webcam_device` con la ruta `...-video-index0` en el inventario.

## 3. Respuesta solo texto (sin parlantes) o parlantes Bluetooth (A2DP)

- **Modo texto (`voice_satellite_reply_mode: text`):** no requiere parlantes ni PipeWire AEC.
  Podés usar captura directa ALSA (`voice_satellite_audio_source: "alsa:plughw:CARD=C525,DEV=0"`,
  `voice_satellite_aec_enabled: false`) y JARVIS saltea Piper TTS, persistiendo y mostrando cada
  turno en texto en el hilo **"Voz manos libres"** del Chat web y en
  `journalctl -u jarvis-voice-satellite -f` (`[Vos] ...` / `[JARVIS] ...`).
- **Modo audio (`voice_satellite_reply_mode: audio`, por defecto del rol):** emparejar parlantes Bluetooth:
```bash
sudo bluetoothctl
scan on
pair <MAC_PARLANTES>
trust <MAC_PARLANTES>
connect <MAC_PARLANTES>
exit
```

Luego verificar el sink en la sesión PipeWire de `jarvis-voice`:
```bash
sudo -u jarvis-voice XDG_RUNTIME_DIR=/run/user/$(id -u jarvis-voice) wpctl status
```

Opcional: fijar `voice_satellite_audio_sink` con el nombre exacto del sink Bluetooth.

## 4. Levantar `openwakeword` y aplicar el rol Ansible
```bash
# En el stack ai (agregar "wakeword" o mantener "voice" en COMPOSE_PROFILES)
docker compose --profile voice up -d openwakeword

# Descargar modelo de visión local en Ollama (opcional, ~6 GB)
docker exec jarvis-ai-ollama-1 ollama pull qwen2.5vl:7b

- Si `api` en Docker debe alcanzar el helper de visión del host (`http://host.docker.internal:8099/snapshot`),
  fijar `voice_satellite_vision_bind: 0.0.0.0` y permitir el puerto `8099` únicamente desde la red bridge
  de Docker (`172.22.0.0/16`) en `firewall_extra_tcp_rules` (`playbooks/base.yml`).
- Aplicar rol Ansible (siempre primero `--check --diff`):
ansible-playbook -i inventories/prod/hosts.yml playbooks/voice-satellite.yml --check --diff
ansible-playbook -i inventories/prod/hosts.yml playbooks/voice-satellite.yml
```

## 5. Verificación
1. `docker ps` muestra `jarvis-ai-openwakeword-1` saludable en `127.0.0.1:10400`.
2. `curl -sf http://127.0.0.1:8099/health` responde `{"status": "ok", "configured": true}`.
3. `systemctl status jarvis-voice-satellite.service jarvis-webcam-snapshot.service`.
4. Decir **"Hey Jarvis, ¿qué hora es?"** cerca de la webcam; el LED de la webcam se enciende
   mientras escucha y se apaga al terminar tu frase (liberando `/dev/video0` antes de responder o
   usar `vision.analyze_snapshot`; configurable con `voice_satellite_led_indicator_enabled`). En modo
   `audio` suena el chime y responde por los parlantes Bluetooth; en modo `text` aparece el turno en
   el hilo **"Voz manos libres"** del Chat web y en `journalctl -u jarvis-voice-satellite -f`.
5. Activar y salir de **Gaming Mode**: confirmar que `jarvis-voice-satellite.service` y `jarvis-ai-openwakeword-1` se detienen al iniciar y vuelven al cerrar.
6. Confirmar que `https://<tu-ts-net>/api/v1/voice/satellite/turn` devuelve `404` desde Caddy.

## 6. Calibración rápida
- **Idioma / acento español:** `voice_satellite_wakeword_mode: whisper` usa `faster-whisper` local en GPU (`127.0.0.1:10300`) y detecta `jarvis`, `hey jarvis`, `che jarvis`, `charvis`, etc. (`voice_satellite_wake_aliases`). Acepta tanto **2 tiempos** (*"Jarvis"* → se enciende el LED → pregunta → se apaga el LED) como **1 frase directa** (*"Jarvis, ¿qué hora es?"* → parpadea el LED y responde directo). Nunca registra conversaciones que no incluyan la palabra de activación.
- Con `voice_satellite_wakeword_mode: openwakeword`: si se dispara demasiado o muy poco, ajustar `OPENWAKEWORD_THRESHOLD` (por defecto `0.5`, subir a `0.65` reduce falsos positivos).
- Si corta frases antes de tiempo o nunca cierra: ajustar `voice_satellite_vad_rms_threshold` (`450`, o `650` para webcam USB con ganancia alta) y `voice_satellite_silence_ms` (`1200`).
