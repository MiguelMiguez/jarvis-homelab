# ADR-0008: Voz con Wyoming (faster-whisper + Piper)

- Estado: Propuesta
- Fecha: 2026-12-18

## Contexto
JARVIS debe tener voz. Home Assistant también necesita STT/TTS para Assist. CPU limitada.

## Decisión
- Contenedores `wyoming-faster-whisper` (GPU, modelo `small`/`medium` int8 en español) y
  `wyoming-piper` (CPU, voz en español) en el stack `ai`, compartidos por HA y JARVIS.
- JARVIS: **push-to-talk** en el navegador (MediaRecorder sobre HTTPS) → módulo `voice` → Wyoming.
- Wake word (openWakeWord) y satélites por habitación: **futuro**, vía HA Assist.

## Alternativas consideradas
| Alternativa | Por qué no |
|---|---|
| STT/TTS cloud | Audio del hogar sale de casa; costo; dependencia de Internet |
| Web Speech API del navegador | Depende del navegador y muchas veces envía audio a la nube |
| whisper.cpp propio | Funciona, pero Wyoming ya integra con HA |
| Coqui/XTTS | Más VRAM y mantenimiento; Piper es liviano |

## Ventajas
- Una sola instalación de STT/TTS para dos consumidores.
- 100 % local.

## Desventajas / riesgos
- Whisper en GPU compite con el LLM por VRAM (~1–2 GB).
- Latencia total (STT + LLM + TTS) a medir; puede no sentirse "instantánea".
- El protocolo Wyoming requiere un cliente en NestJS (protocolo simple sobre TCP; a implementar).

## Consecuencias
Medir latencia de extremo a extremo en Fase 6 antes de planificar satélites.
