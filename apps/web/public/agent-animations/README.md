# Animaciones del agente (`/voice`)

Guardá acá tus animaciones locales para el fondo de la página **Charla** (`/voice`).
Se sirven como archivos estáticos bajo `/agent-animations/<archivo>` (compatibles con la CSP
estricta `default-src 'self'; media-src 'self' blob:; img-src 'self' data: blob:`).

## Formatos recomendados

- **Video liviano en bucle (recomendado):** `.webm` (VP9, sin pista de audio) o `.mp4` (H.264, sin audio).
- **Imagen animada / estática:** `.webp` animado, `.gif` o `.svg`.

## Estados disponibles

Configurá el campo `asset` de cada estado en [`apps/web/src/pages/voice/agentAnimations.ts`](../../src/pages/voice/agentAnimations.ts):

| Estado | Cuándo se activa | Archivo sugerido |
|---|---|---|
| `idle` | En espera (micrófono muteado, sin actividad) | `idle.webm` |
| `listening` | Micrófono habilitado escuchando al usuario | `listening.webm` |
| `transcribing` | Transcribiendo el audio con Whisper local | `transcribing.webm` |
| `thinking` | JARVIS generando/razonando la respuesta | `thinking.webm` |
| `searching` | Ejecutando búsqueda o lectura (`web.search`, `knowledge.*`, `homelab.*`, `home.calendar_events`, `git.*`) | `searching.webm` |
| `working` | Ejecutando acciones u otras herramientas | `working.webm` |
| `speaking` | Reproduciendo la respuesta con Piper TTS | `speaking.webm` |
| `error` | Error de micrófono, transcripción o respuesta | `error.webm` |

## Ejemplo de configuración

```ts
thinking: {
  state: 'thinking',
  label: 'Pensando',
  hint: 'Analizando tu consulta…',
  badgeVariant: 'accent',
  asset: { kind: 'video', src: '/agent-animations/thinking.webm', loop: true },
},
```

Mientras `asset` sea `null` (o si el archivo falla al cargar), se muestra la animación ambiental
por defecto basada en CSS sin bloquear la página.
