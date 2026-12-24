# ADR-0025: Generación de respuestas del chat en segundo plano, persistida y reanudable

- Estado: Propuesta
- Fecha: 2026-12-24

## Contexto
Hasta ahora la respuesta del asistente se generaba **dentro** del pedido HTTP SSE
(`POST /api/v1/conversations/:id/messages`): el controlador abortaba la generación cuando se cerraba
la respuesta (`res.on('close')`) y el mensaje del asistente se guardaba solo al terminar. Cambiar de
conversación, recargar o cerrar la pestaña perdía la respuesta (y el trabajo de GPU ya hecho).

Restricciones: una sola instancia de API, sin Redis ni colas de mensajes (CLAUDE.md: requieren ADR
propio), una GPU (`OLLAMA_MAX_CONCURRENCY=1`) y compatibilidad con el contrato SSE que consume
`apps/web`.

## Decisión
- **Trabajo del servidor, no del pedido.** Al aceptar un mensaje, la generación pasa a ser un
  trabajo en memoria (`ChatGenerationRegistry`, clave = conversación) que **no depende de la
  conexión**: desconectarse solo deja de mirar. La cancelación es explícita:
  `POST /api/v1/conversations/:id/generation/cancel` aborta la llamada al proveedor (libera la GPU).
- **Límites.** Una generación activa por conversación (`409 generation_in_progress`) y como máximo
  `CHAT_MAX_ACTIVE_GENERATIONS_PER_USER` (defecto 3, rango 1–10) por usuario
  (`429 too_many_generations`). El semáforo por proveedor, el límite por minuto, el presupuesto
  cloud y Gaming Mode no cambian.
- **Persistencia.** Columna `messages.status` (`pending | streaming | complete | error | cancelled`)
  + `error_code`/`error_message` (migración `20261224000000_message_generation_status`). La fila del
  asistente se crea (`pending`) junto con la del usuario cuando el proveedor acepta el pedido; el
  texto parcial se guarda con *throttling* (≤ 1 escritura/s o cada 2000 caracteres, serializadas, y
  antes de ejecutar una herramienta) y el estado final una vez (`complete`, `error` con el código de
  `LlmError`, `cancelled` con el texto parcial).
- **Recuperación.** Al arrancar, las filas `pending`/`streaming` creadas antes del arranque pasan a
  `error` con código `interrupted` ("Respuesta interrumpida por reinicio de la API"), en segundo
  plano (una base caída no impide arrancar). Además, al leer, una fila en curso que ningún trabajo
  vivo posee se informa como `interrupted`.
- **Reanudación.** `GET /api/v1/conversations/:id/generation/stream` (SSE) reenvía lo acumulado
  (`user_message`, `start`, el texto como `delta` —deltas consecutivos fusionados— y la actividad de
  herramientas en orden) y sigue en vivo hasta `done`/`error`. Sin generación activa: `204`.
  Los mismos nombres y formas de eventos que el envío; `start` suma `messageId` (campo aditivo).
- **Estado visible.** `MessageDto` suma `status`, `errorCode`, `errorMessage`; las conversaciones
  suman `activeGeneration: { messageId, status } | null` y, en el listado, `lastAssistantStatus`.
- **Contexto del modelo.** Solo se reenvían al modelo los mensajes `complete`; las respuestas con
  error, canceladas o interrumpidas se muestran pero no forman parte del historial.

## Alternativas consideradas
| Alternativa | Por qué no |
|---|---|
| Mantener el abort al desconectar y guardar el parcial | Sigue perdiendo la respuesta al cambiar de conversación; no permite reanudar |
| Cola persistente (Redis/BullMQ, `pg-boss`) | Tecnología nueva fuera del stack aprobado; innecesaria con una sola instancia y una GPU |
| WebSocket para multiplexar conversaciones | Cambia el transporte (ADR-0006 prefiere SSE) sin resolver la persistencia |
| Guardar cada delta en la base | Una escritura por token: carga inútil sobre PostgreSQL; el *throttling* acota la pérdida a ~1 s |

## Ventajas
- Cerrar la pestaña o cambiar de conversación no pierde respuestas ni desperdicia GPU.
- Varias pestañas pueden mirar la misma generación; la UI puede mostrar el estado por conversación.
- Sin dependencias nuevas; el contrato SSE existente sigue funcionando para el envío.

## Desventajas / riesgos
- Estado en memoria: **una sola instancia de API**. Un reinicio corta las generaciones en curso
  (quedan como `interrupted`, con el texto guardado hasta ~1 s antes).
- Una generación sin nadie mirando sigue ocupando la GPU hasta terminar (acotado por
  `AI_TOTAL_TIMEOUT_MS` y por el límite por usuario); la UI debe ofrecer "detener".
- La reanudación reenvía la actividad de herramientas solo desde memoria: tras terminar, lo
  persistido es el texto (las invocaciones siguen en `tool_invocations`).
- La cancelación no interrumpe una herramienta ya en ejecución: el bucle se detiene antes de la
  siguiente (`POST …/cancel` espera hasta 3 s y devuelve el estado en ese momento).

## Consecuencias
- Implementado en `apps/api/src/chat` (`ChatGeneration`, `ChatGenerationRegistry`,
  `AssistantMessageWriter`, `ChatGenerationRecovery`, `streamGenerationOverSse`) con tests unitarios;
  `test/chat.int-spec.ts` actualizado (desconexión sin abort, reanudación, cancelación, `204`,
  aislamiento entre usuarios). **Pendiente de verificar**: tests de integración con PostgreSQL
  efímero (requieren Docker), aplicar la migración en el host y el comportamiento a través de Caddy.
- `apps/web` debe adoptar el contrato: no abortar el `fetch` como "detener" (usar `…/cancel`),
  reanudar con `…/generation/stream` al abrir una conversación con `activeGeneration`, y mostrar
  `status`/`errorCode` de los mensajes.
