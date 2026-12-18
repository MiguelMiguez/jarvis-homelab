# ADR-0015: Cámaras por fases con Frigate

- Estado: Propuesta
- Fecha: 2026-12-18

## Contexto
Objetivo 5 incluye cámaras, pero todavía no hay cámaras definidas. Las cámaras son
dispositivos de alto riesgo de privacidad y compiten por VRAM y disco.

## Decisión
- **Fase 10**, después de HA y voz.
- Requisitos de compra: RTSP/ONVIF, funcionamiento 100 % local, sin cuenta cloud obligatoria,
  substream de baja resolución para detección.
- **Frigate** en stack `media`: decodificación por NVDEC, detector en GPU, grabaciones en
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
