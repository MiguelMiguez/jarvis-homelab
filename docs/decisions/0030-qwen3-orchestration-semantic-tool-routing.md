# ADR-0030: Orquestación optimizada para `qwen3:8b` (enrutamiento semántico, descubrimiento dinámico, muestreo adaptativo y estado estructurado)

- Estado: Propuesta
- Fecha: 2026-12-29

## Contexto

JARVIS cuenta actualmente con 94 herramientas registradas en `apps/api/src/tools/builtin/`, ejecutándose sobre un único host físico (Ryzen 5 1500X, 16 GB RAM, **RTX 2060 12 GB VRAM**) con **`qwen3:8b`** como modelo local principal en Ollama.

Restricciones técnicas confirmadas del entorno y del modelo:

- **Límite de esquemas simultáneos:** en modelos de 8B parámetros como `qwen3:8b`, la precisión de *tool-calling* se degrada bruscamente al exponer más de ~12–14 definiciones de herramientas a la vez. Nunca se deben volcar las 94 herramientas en un único prompt.
- **Razonamiento híbrido nativo:** `qwen3:8b` soporta `think: true` / `think: false`. Sin embargo, la decodificación *greedy* (`temperature: 0`) con `think: true` induce bucles de razonamiento, y el pensamiento ilimitado penaliza latencia y presupuesto de tokens en turnos triviales o de voz.
- **Residencia 100 % en VRAM (sin *offload* a CPU):** se mantiene `OLLAMA_NUM_CTX=16384` como valor por defecto para asegurar que el modelo y la caché KV quepan íntegramente en los 12 GB de VRAM. El uso opcional de `24576` tokens queda documentado **únicamente** si se habilitan `OLLAMA_FLASH_ATTENTION=1` y `OLLAMA_KV_CACHE_TYPE=q8_0` y se verifica residencia total en GPU mediante `GET /api/ps` (`size_vram == size`).

Causas raíz detectadas en el código antes de este cambio:

1. `AgentRegistry` (`apps/api/src/agents/agent-registry.ts`) depende solo de reglas léxicas estáticas (`HEURISTIC_RULES`) y ante frases indirectas o sinónimos cae a `ORCHESTRATOR_AUTO_TOOL_PREFIXES` (solo 7 herramientas), ocultando 87 herramientas sin mecanismo de descubrimiento durante el turno. Además, `assertValidAgents()` limita `maxSteps` a 8 (y varios especialistas quedan en 5, dejando solo 4 pasos con herramientas habilitadas porque el último desactiva herramientas).
2. `execution-planner.ts` y `chat.service.ts` resuelven cada etapa en aislamiento (perdiendo el dominio del preámbulo o de la etapa anterior), pasan solo líneas de texto con pérdida (`ledgerLines`) entre etapas (perdiendo IDs verificados), ejecutan lecturas independientes en serie y marcan las escrituras diferidas (barrera lectura-antes-de-escritura) como `failed`.
3. `OllamaProvider.parseOllamaToolCalls()` convierte argumentos JSON malformados en `{}` en silencio en lugar de devolver un error estructurado para autocorrección, y el proveedor no envía `top_p` ni `top_k`.
4. `chat-context.ts` tiene instrucciones verbosas y duplicadas entre `SYSTEM_PROMPT`, `TOOL_DISCIPLINE` y `agent.systemInstructions`, sin presupuesto dinámico del historial frente al tamaño de los esquemas de herramientas dentro de `16384` tokens.
5. `EmbeddingService` (`apps/api/src/profile/embedding.service.ts`) ya provee embeddings 100 % locales opcionales (ADR-0026), reutilizables para recuperación semántica de herramientas sin egreso a la nube.

## Decisión

Adoptar una arquitectura de orquestación en cinco pilares, respetando sin excepción los invariantes existentes (L0–L3, `personal: true` solo local según ADR-0007, RBAC, Gaming Mode según ADR-0017, `docker-socket-proxy` solo lectura y almacenamiento no destructivo):

1. **Enrutamiento híbrido de herramientas con tope de 10–14 (`SemanticToolRetriever`):**
   - Mantener `HEURISTIC_RULES` como *fast-path* determinista de costo cero.
   - Incorporar `SemanticToolRetriever` en `ToolsModule` (reutilizando `EmbeddingService` con caché en memoria precargada al inicio y respaldo léxico BM25 + similitud de trigramas cuando los embeddings no están configurados o fallan).
   - Seleccionar entre 10 y 14 herramientas relevantes por turno (por defecto 12, tope duro 14), **siempre** sobre candidatos previamente filtrados por rol, localidad (`!t.personal` para proveedores cloud) e `isAvailable()`.
   - Incluir automáticamente prerrequisitos de lectura esenciales cuando se selecciona una herramienta de escritura (p. ej. `reminder.list` junto a `reminder.update/complete/delete`, `home.list_entities` junto a `home.call_service/run_script`, `media.status` junto a `media.cancel_download`).

2. **Descubrimiento dinámico en medio del turno (`tools.discover`):**
   - Agregar la meta-herramienta segura L0 de solo lectura `tools.discover` (`personal: false`, roles `admin` y `member`), siempre incluida en turnos con herramientas habilitadas.
   - Ante una consulta de capacidad/dominio, busca exclusivamente dentro de las herramientas permitidas para el rol y localidad del proveedor (`context.source === 'user'` o `context.providerLocality === 'local'`, *fail-closed* para LLM).
   - `ChatService.runStageLoop` desbloquea las herramientas encontradas dentro de `stage.toolSpecs` (validadas estrictamente contra `allRoleAndLocalityTools`, hasta 6 por consulta y tope total de 18 por etapa) y registra tanto `semanticToolCandidates` como `unlockedTools` en `MessageExecutionTrace`.

3. **Ejecución paralela de lecturas, recuperación de errores y *loop-breaker*:**
   - Corregir `parseOllamaToolCalls()` para preservar errores de parseo JSON y metadatos `rawArguments`, devolviéndolos al modelo como `invalid_arguments` estructurado junto al resumen de `expectedParameters`.
   - Soportar `top_p` y `top_k` en `ChatRequest`, `AiChatInput`, `AiService` y `OllamaProvider`.
   - Ejecutar herramientas `read` independientes dentro del mismo paso en paralelo (`Promise.allSettled`), deduplicando llamadas idénticas del mismo paso y preservando el orden determinista en trazas y mensajes.
   - Mantener la barrera lectura-antes-de-escritura, registrando las escrituras diferidas con estado explícito `deferred` (sin contaminar `failedTools`).
   - Elevar el techo de `assertValidAgents()` a `maxSteps = 10` (especialistas en `6–10`) e incorporar un *loop-breaker* por etapa que frena llamadas fallidas idénticas repetidas (`errorCode: 'loop_detected'`) e incrementa `guardInterventions`.
   - Agregar coaching conciso ante `tool_not_found`, `invalid_arguments` o búsquedas vacías.

4. **Estado estructurado entre etapas y presupuesto dinámico de contexto:**
   - Propagar el preámbulo y las cláusulas de etapas previas al resolver el especialista de etapas aguas abajo en `execution-planner.ts`.
   - Reemplazar `ledgerLines` por un *handoff* JSON compacto y estructurado (`StageHandoffEntry` / `StageVerifiedEntity`) con IDs reales, títulos, URLs y estados verificados.
   - Presupuestar dinámicamente `HISTORY_MAX_CHARS` en función de `OLLAMA_NUM_CTX=16384` y del tamaño real de los esquemas de herramientas ofrecidos.
   - Eliminar bloques `<think>...</think>` históricos de mensajes previos y de `workingMessages` en ejecuciones multipaso y multiturno.

5. **Pensamiento adaptativo, presets de muestreo para `qwen3:8b` y compresión de prompts:**
   - Política pura (`resolveSamplingPolicy`) que respeta anulaciones explícitas `dto.think` y `dto.temperature`:
     - Modo razonamiento (`think: true`): turnos multipaso, multidominio, mutaciones, diagnóstico/código/homelab o investigación compleja → `temperature: 0.6`, `top_p: 0.95`, `top_k: 20`, `maxOutputTokens: 2048`.
     - Modo rápido (`think: false`): modo voz, saludos, consultas de lectura simple y síntesis final multi-etapa → `temperature: 0.3`, `top_p: 0.8`, `top_k: 20`, `maxOutputTokens: 400` (voz) / `1536` (texto).
   - Comprimir y deduplicar `SYSTEM_PROMPT`, `TOOL_DISCIPLINE` y `systemInstructions` de especialistas con el protocolo explícito: *Verificar herramientas disponibles → usar `tools.discover` si falta capacidad → agrupar lecturas en paralelo → verificar IDs reales → ejecutar escrituras → reportar solo resultados verificados*.

## Alternativas consideradas

- **Volcar las 94 herramientas en cada turno:** descartado; satura la ventana de 16k tokens y degrada severamente la selección de herramientas en `qwen3:8b`.
- **Usar un segundo modelo LLM clasificador/enrutador en Ollama:** descartado; compite por los 12 GB de VRAM con `OLLAMA_MAX_LOADED_MODELS=1` y añade latencia en cada turno.
- **Usar embeddings o enrutador en la nube:** descartado; viola la política de privacidad local-first (`ADR-0007`) y añade latencia y costo.
- **Aumentar `OLLAMA_NUM_CTX` por defecto a 32768:** descartado; puede provocar *offload* parcial de capas a CPU en la RTX 2060 12 GB y degradar drásticamente los tokens/s.

## Ventajas

- Mayor cobertura de las 94 herramientas ante lenguaje natural o sinónimos sin sobrepasar el rango óptimo de 10–14 esquemas simultáneos.
- Cero modelos extra en VRAM y cero dependencia de servicios cloud.
- Menor latencia en consultas con múltiples lecturas independientes gracias a `Promise.allSettled`.
- Menor tasa de errores silenciosos y alucinación de IDs entre etapas.
- Observabilidad trazable en `MessageExecutionTrace` (`semanticToolCandidates`, `unlockedTools`, `deferred`, `loop_detected`, presupuesto de contexto).

## Desventajas / riesgos

- Mayor complejidad en `ChatService.runStageLoop` (manejo paralelo de lecturas, deduplicación y desbloqueo dinámico).
- El desbloqueo en medio del turno puede ampliar temporalmente `stage.toolSpecs` hasta 18 herramientas si el modelo consulta varias veces `tools.discover` (mitigado por el tope de 6 por llamada y 18 por etapa).
- Los presets de muestreo y la latencia real con `qwen3:8b` deben validarse en el host físico mediante `test:live` y `GET /api/ps`.

## Consecuencias

- Se agregan `apps/api/src/tools/semantic-tool-retriever.service.ts`, `apps/api/src/tools/builtin/discover-tools.ts`, `apps/api/src/chat/stage-handoff.ts`, `apps/api/src/chat/thinking-policy.ts` y la suite `apps/api/src/chat/agent-orchestration.eval.spec.ts`.
- Se actualizan `AgentRegistry`, `ToolRegistry`/`ToolsService`/`ToolsModule`, `OllamaProvider`, `AiService`, `execution-planner.ts`, `chat-context.ts`, `chat-trace.types.ts`, `chat.service.ts` y `apps/api/test/ollama.live-spec.ts`.
- Se mantienen intactas las garantías de seguridad: `tools.discover` y `SemanticToolRetriever` nunca exponen herramientas `personal: true` a proveedores cloud ni herramientas L2/admin a usuarios `member`.
- Verificación en hardware real pendiente: confirmar `size_vram == size` en `/api/ps` con `OLLAMA_NUM_CTX=16384` (y documentar `24576` solo con `OLLAMA_FLASH_ATTENTION=1` + `OLLAMA_KV_CACHE_TYPE=q8_0`).
