# ADR-0015: Cámaras por fases con Frigate

- Estado: Propuesta
- Fecha: 2026-12-18

## Contexto
Se cuenta con una **webcam Logitech 720p USB** disponible desde el inicio, y a futuro se
sumarán cámaras IP. Las cámaras son dispositivos de alto riesgo de privacidad y compiten
por VRAM y disco.

## Decisión
- **Fase 6/7 (opcional liviano):** captura bajo demanda / detección básica desde la **Logitech 720p USB** (`/dev/video*` vía `go2rtc` local) con análisis de visión **100 % local** (modelo de visión en Ollama, nunca cloud).
- **Fase 10 (NVR completo):** Frigate con múltiples cámaras IP RTSP/ONVIF.
- Requisitos de compra: RTSP/ONVIF, funcionamiento 100 % local, sin cuenta cloud obligatoria,
  substream de baja resolución para detección.
- **Frigate** en stack propio `cameras` (separado de `media` para poder detenerlo de forma
  independiente): decodificación por NVDEC, detector en GPU, grabaciones en
  `/srv/data/frigate` con retención acotada, integración con HA.
- Imágenes de cámaras **nunca** a proveedores cloud; visión con modelos locales (futuro).
- Bloquear salida a Internet de las cámaras (router actual si lo permite; VLAN futura).

## Alternativas consideradas
| Alternativa | Por qué no |
|---|---|
| Solo integración genérica de HA | Sin grabación ni detección; válido como paso intermedio |
| NVR comercial / nube del fabricante | Privacidad; dependencia externa |
| Shinobi / ZoneMinder | Integración con HA y detección menos directas |
| Google Coral | Hardware extra; la GPU ya existe |

## Ventajas
- Detección local acelerada; integración nativa con HA.

## Desventajas / riesgos
- VRAM: Frigate + LLM + Whisper pueden no convivir con modelos > 8B.
- Grabación continua desgasta el HDD de datos y consume espacio (no tiene backup).
- 2–4 cámaras como máximo razonable con esta CPU (a medir).

## Consecuencias
Antes de habilitar, medir VRAM y CPU con el stack `ai` activo.
