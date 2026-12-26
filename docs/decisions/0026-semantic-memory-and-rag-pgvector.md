# ADR-0026: Memoria semántica enriquecida y RAG liviano con `pgvector`

- Estado: Propuesta
- Fecha: 2026-12-26

## Contexto

Hasta ahora `ProfileService.getPromptContext()` inyecta los últimos 30 recuerdos del usuario
ordenados únicamente por fecha (`updatedAt DESC`), sin relevancia semántica, sin distinción de
procedencia (`fact` / `preference` / `decision` / `hypothesis`), sin ciclo de vida
(`active` / `outdated`), ni detección de contradicciones. Tampoco existe una base de conocimiento
local (RAG) para consultar notas técnicas o documentación de proyectos propios sin saturar la
ventana de contexto de `qwen3:8b`.

Restricciones del hardware actual (`docs/hardware/hardware-inventory.md`):
- **16 GB de RAM** compartidos entre 15 contenedores Docker y el sistema operativo.
- **RTX 2060 de 12 GB** con `OLLAMA_MAX_LOADED_MODELS=1` (`qwen3:8b` usa ~7,7 GiB de VRAM):
  cargar un modelo de embeddings dentro de la misma instancia de Ollama desalojaría `qwen3:8b` en
  cada consulta.
- Privacidad (ADR-0007): los recuerdos y documentos personales **nunca** se envían a proveedores
  cloud externos.

## Decisión

1. **PostgreSQL 17 con `pgvector`:**
   - Cambiar la imagen del servicio `postgres` en `infra/compose/core/compose.yaml` (y en
     `apps/api/test/support/postgres.global-setup.ts`) de `postgres:17.12-trixie` a
     `pgvector/pgvector:0.8.1-pg17-trixie` (misma versión mayor de PostgreSQL y misma base Debian
     Trixie; compatible con `/srv/appdata/postgres` previo `pg_dump`).
   - Habilitar la extensión `vector` en la migración `20261226000000_semantic_memory_pgvector`.

2. **Memoria persistente enriquecida (`user_memories`):**
   - Agregar la categoría `decision` a `memory_category`.
   - Incorporar columnas de procedencia y ciclo de vida:
     - `kind` (`memory_kind`: `fact | preference | decision | hypothesis`, defecto `fact`).
     - `status` (`memory_status`: `active | outdated`, defecto `active`).
     - `project` (`VARCHAR(64)`, opcional) para agrupar recuerdos por proyecto.
     - `source_detail` (`VARCHAR(200)`, opcional) para registrar origen/fuente.
     - `superseded_by_id` (FK self opcional con `ON DELETE SET NULL`) para trazabilidad al
       reemplazar un recuerdo desactualizado por uno nuevo.
     - `embedding_model` (`VARCHAR(128)`, opcional) y `embedding vector` (sin dimensión fija para
       permitir cambiar de modelo de embeddings sin migrar la columna; las búsquedas vectoriales
       siempre filtran por `embedding_model`).
   - Detección de posibles conflictos/duplicados al crear recuerdos (advertencia léxica sobre
     recuerdos activos similares en la misma categoría o proyecto).

3. **Base de conocimiento personal liviana (`knowledge_chunks`):**
   - Tabla dedicada para notas técnicas, documentación de proyectos y resúmenes de conversación
     (`knowledge_source_type`: `note | project_doc | conversation_summary`).
   - Fragmentación determinística (~800 caracteres con solapamiento de 120 caracteres), acotada por
     usuario (máx. 100 documentos, 1 000 chunks, 32 KB por documento).
   - Aislamiento estricto por `user_id` en todas las consultas y herramientas (`personal: true`).

4. **Búsqueda híbrida con Reciprocal Rank Fusion (RRF):**
   - Leg léxica: PostgreSQL Full-Text Search (`spanish` + `simple` para identificadores técnicos)
     combinado con coincidencia `ILIKE`.
   - Leg semántica (opt-in): similitud coseno `pgvector` (`<=>`) filtrada por `embedding_model`.
   - Fusión mediante RRF (`k = 60`) con ponderación suave por `kind` (`decision`/`fact`/`preference`
     levemente por encima de `hypothesis`).

5. **Puerto HTTP `EmbeddingService` local-only y opt-in:**
   - Variables de entorno `EMBEDDING_PROVIDER` (`none | ollama | openai-compatible`, defecto
     `none`), `EMBEDDING_BASE_URL`, `EMBEDDING_MODEL`, `EMBEDDING_TIMEOUT_MS` (defecto `5000`).
   - Cuando `EMBEDDING_PROVIDER !== 'none'`, la validación al arranque exige `EMBEDDING_BASE_URL`
     y `EMBEDDING_MODEL`, y **rechaza hosts públicos/externos** (solo loopback, hostnames internos
     de Docker sin punto o rangos IPv4 privados RFC1918 / CGNAT Tailscale).
   - **Degradación segura:** si el proveedor de embeddings está deshabilitado (`none`), falla o
     expira por timeout, las operaciones de memoria/conocimiento continúan guardando y la búsqueda
     opera en modo FTS/léxico sin romper el chat.

6. **Estrategia anti-evicción de VRAM:**
   - Por defecto el sistema opera con `EMBEDDING_PROVIDER=none` (FTS híbrido listo y sin consumo
     extra de RAM/VRAM) hasta medir en `jarvis` un contenedor de embeddings CPU liviano (compatible
     con el protocolo `openai-compatible` o `ollama`) o evaluar `OLLAMA_MAX_LOADED_MODELS=2` con un
     modelo pequeño (p. ej. `nomic-embed-text`).

## Alternativas consideradas

| Alternativa | Por qué no |
|---|---|
| Base vectorial dedicada (Qdrant, Chroma, Milvus) | Suma un motor nuevo, consumo de RAM y otro backup separado en un host de 16 GB |
| `onnxruntime-node` embebido en `apps/api` | Requiere binarios nativos/build scripts (`allowBuilds` en `pnpm-workspace.yaml`) y engorda la imagen Docker |
| Usar Ollama para embeddings con `OLLAMA_MAX_LOADED_MODELS=1` | Desaloja `qwen3:8b` de la RTX 2060 en cada consulta, degradando gravemente la latencia |
| API de embeddings cloud | Envía datos personales/proyectos fuera del homelab (viola ADR-0007) |

## Ventajas

- Reutiliza PostgreSQL 17 y los backups existentes (`pg_dump` + `restic`), sin servicios extra en
  reposo.
- Permite activar embeddings locales en cualquier momento solo cambiando variables de entorno.
- Inyección selectiva de contexto: el chat local recibe recuerdos relevantes + fragmentos RAG con
  procedencia y fecha, en lugar de volcar ciegamente los últimos 30 recuerdos.
- Ningún dato personal sale a proveedores cloud.

## Desventajas / riesgos

- Sin índices HNSW declarados en Prisma inicialmente (para evitar drift con `prisma migrate diff`
  en Prisma 7.10). Con el cupo acotado (200 recuerdos activos + 1 000 chunks por usuario), el
  escaneo exacto por `user_id` en PostgreSQL es suficientemente rápido.
- La búsqueda vectorial real queda inactiva hasta configurar un servidor local de embeddings y
  medir su impacto en RAM/VRAM en `jarvis`.
- Cambiar la imagen de PostgreSQL en producción requiere `pg_dump` previo y verificación del
  arranque.

## Consecuencias

- Actualizar `infra/compose/core/compose.yaml`, `.env.example` y `postgres.global-setup.ts`.
- Agregar validación `EMBEDDING_*` en `apps/api/src/config`.
- Procedimiento de actualización en `jarvis`:
  1. Ejecutar backup `pg_dump` (y/o `jarvis-backup.service`).
  2. Cambiar `postgres` a `pgvector/pgvector:0.8.1-pg17-trixie` y levantar `--profile db up -d`.
  3. Ejecutar `--profile migrate run --rm migrate` para aplicar `20261226000000_semantic_memory_pgvector`.
  4. Desplegar las nuevas imágenes `jarvis/api:<tag>` y el build de `apps/web`.
  5. *(Opcional futuro)* Levantar un servicio local de embeddings CPU y activar `EMBEDDING_*`.
