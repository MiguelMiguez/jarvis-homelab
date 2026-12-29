# apps/api — JARVIS API (NestJS)

API central de JARVIS: chat con modelos de IA, herramientas tipadas con niveles de riesgo,
aprobaciones, auditoría e integración con los servicios del homelab.
Arquitectura: [system-architecture.md](../../docs/architecture/system-architecture.md) ·
Seguridad: [security-model.md](../../docs/architecture/security-model.md) ·
ORM: [ADR-0023](../../docs/decisions/0023-orm-prisma.md).

> **Estado (2026-12-25):** backend desplegado y verificado en **`jarvis`** hasta **`0.7.3`**
> (incluye auth + backend TOTP 2FA, chat SSE en segundo plano [ADR-0025](../../docs/decisions/0025-chat-background-generation.md),
> perfil/memoria/recordatorios, voz Wyoming, SearXNG, Home Assistant + Google Calendar lectura/escritura,
> `ntfy`, media *arr + Jellyfin + `media.request` con `season`/`episodes`, telemetría de hardware/SMART,
> `jarvis-agent` y Gaming Mode). En rama `feat/homelab-improvements` queda **`0.7.4`** (`bdb1d8e`,
> polling de episodios en Sonarr tras crear una serie nueva), pendiente de despliegue.

## Stack

| Pieza | Versión | Nota |
|---|---|---|
| Node.js | 24 (≥ 24) | La imagen de desarrollo usa `node:24`. Prisma 7 soporta 20.19+/22.12+/24; con Node 26 muestra un aviso en la instalación (funciona, no soportado oficialmente) |
| NestJS | 12 | Paquete ESM (`"type": "module"`): imports relativos con extensión `.js` |
| TypeScript | 6.0 | TS 7 todavía no es compatible con el CLI de Nest |
| Prisma ORM | 7.10 | Generador `prisma-client` (ESM) en `src/generated/prisma` (no versionado) + `@prisma/adapter-pg` |
| Vitest | 4 | Unit (`src/**/*.spec.ts`), e2e (`test/**/*.e2e-spec.ts`) e integración (`test/**/*.int-spec.ts`) |
| oxlint / Prettier | — | Lint y formato |
| pnpm | 12 (workspace en la raíz) | Fijado en `packageManager` del `package.json` raíz. Builds permitidas: solo `prisma` y `@prisma/engines` (`allowBuilds` en `pnpm-workspace.yaml`) |

## Comandos

Desde `apps/api` (si pnpm no está instalado: `npx pnpm@12.30.1 <comando>`;
en PowerShell con la política de scripts restringida usar `npx.cmd`):

```bash
pnpm install          # desde la raíz del repo (postinstall: prisma generate)
pnpm start:dev        # API en http://127.0.0.1:3000 con recarga (requiere .env con DB_PASSWORD)
pnpm typecheck        # tsc --noEmit
pnpm lint             # oxlint
pnpm test             # tests unitarios
pnpm test:e2e         # tests e2e (HTTP en proceso con supertest, sin base de datos)
pnpm test:int         # tests de integración: PostgreSQL efímero en Docker (requiere Docker)
pnpm test:live        # contra Ollama real; requiere OLLAMA_LIVE_URL (y opcional OLLAMA_LIVE_MODEL)
pnpm build            # prisma generate + nest build → dist/
pnpm start:prod       # node dist/main.js
pnpm prisma:validate  # valida schema.prisma
pnpm migrate:status   # estado de migraciones contra DB_*
pnpm migrate:deploy   # aplica migraciones pendientes (paso explícito antes de levantar la API)
pnpm cli:create-admin --username <nombre>   # primer admin; contraseña por stdin (ver AuthModule)
```

Base local para `start:dev`: `docker compose -f compose.yaml -f compose.dev.yaml --profile db up -d`
desde `infra/compose/core`, luego `pnpm migrate:deploy`.

## Imagen Docker

[Dockerfile](./Dockerfile) multi-stage; contexto de build = **raíz del repo** (workspace y lockfile
de pnpm), filtrado por [.dockerignore](../../.dockerignore) (sin `node_modules`, `.env`, `docs`,
`infra`, `.git`, tests).

```bash
# desde la raíz del repo; mismo tag para ambas imágenes (= JARVIS_API_TAG del stack core)
docker build -f apps/api/Dockerfile --target runtime --build-arg VERSION=0.1.0 -t jarvis/api:0.1.0 .
docker build -f apps/api/Dockerfile --target migrate -t jarvis/api-migrate:0.1.0 .
```

| Etapa | Contenido | Tamaño (medido) |
|---|---|---|
| `build` | `pnpm install --frozen-lockfile` (solo scripts aprobados: motores de Prisma), `prisma generate`, `nest build`, `pnpm deploy --prod` | — (no se publica) |
| `runtime` → `jarvis/api` | `dist/`, dependencias de producción y `package.json`. Sin CLI de Prisma ni de Nest, sin código fuente. Se eliminan los query compilers de Prisma para otras bases (solo PostgreSQL) y los source maps de dependencias | ≈ 429 MB (336 MB son la base `node:24.24.0-trixie-slim`) |
| `migrate` → `jarvis/api-migrate` | CLI de Prisma + schema-engine, `schema.prisma`, migraciones, `prisma.config.ts`. Comando: `prisma migrate deploy` | ≈ 1 GB (dependencias del propio CLI de Prisma); one-shot, nunca corre como servicio |

Propiedades de `jarvis/api`: usuario `node` (uid 1000); archivos de la app propiedad de `root`
(la app no puede modificar su código); funciona con `read_only: true` + `tmpfs /tmp` y
`cap_drop: [ALL]`; `HEALTHCHECK` = `GET /api/health`; `NODE_ENV=production`, `HOST=0.0.0.0`.

**Despliegue** (stack `core`): las migraciones son un **paso explícito** previo a levantar o
actualizar la API ([ADR-0023](../../docs/decisions/0023-orm-prisma.md)):

```bash
docker compose --profile db up -d --wait
docker compose --profile migrate run --rm migrate     # idempotente
docker compose --profile app up -d --wait
docker compose exec -T api node dist/cli/create-admin.js --username miguel   # primera vez; contraseña por stdin
```

Verificado en Docker Desktop (2026-12-21): ver [infra/compose/README.md › core](../../infra/compose/README.md#core).

## Convenciones HTTP

| Aspecto | Regla |
|---|---|
| Prefijo | `/api` |
| Versionado | Por URI, versión por defecto `1` → `/api/v1/...`. Excepción: `GET /api/health` (sin versión, contrato del healthcheck del contenedor) |
| Validación | `ValidationPipe` global: `whitelist`, `forbidNonWhitelisted`, `transform`. Toda entrada se describe con DTOs de `class-validator` |
| Tamaño del cuerpo | JSON hasta **100 kB** en todas las rutas (`413` si se excede). Única excepción: `POST /api/v1/voice/transcribe` acepta hasta **4 MB** (audio en base64). Ver [configure-app.ts](./src/bootstrap/configure-app.ts). El `413` lo responde Express antes de Nest (cuerpo no JSON) |
| Errores | Respuestas de Nest sin detalles internos (los 5xx no exponen mensajes) |
| OpenAPI | UI en `/api/docs`, JSON en `/api/docs/openapi.json`. Activo fuera de producción; en producción solo con `SWAGGER_ENABLED=true` |
| Cabeceras | `X-Powered-By` deshabilitado |
| Streaming | SSE (incremento de Chat) |

## Configuración

Variables validadas al arrancar ([env.validation.ts](./src/config/env.validation.ts)); si
alguna es inválida el proceso no arranca y el error nombra la variable **sin mostrar su valor**.
Plantilla local: [.env.example](./.env.example). En contenedores las define
[infra/compose/core](../../infra/compose/core/compose.yaml).

| Variable | Defecto | Descripción |
|---|---|---|
| `NODE_ENV` | `development` | `development` \| `production` \| `test` |
| `PORT` | `3000` | Puerto HTTP |
| `HOST` | `127.0.0.1` | Interfaz de escucha. `0.0.0.0` solo dentro del contenedor |
| `SWAGGER_ENABLED` | (según `NODE_ENV`) | Fuerza OpenAPI encendido/apagado |
| `DB_HOST` | `127.0.0.1` | Host de PostgreSQL (`postgres` en Compose) |
| `DB_PORT` | `5432` | Puerto de PostgreSQL |
| `DB_NAME` | `jarvis` | Base de datos |
| `DB_USER` | `jarvis` | Usuario |
| `DB_PASSWORD` | — (**obligatoria**) | Contraseña |
| `DB_POOL_MAX` | `10` | Conexiones máximas del pool (1–50) |
| `SESSION_SECRET` | — (**obligatoria**, ≥ 32) | Clave HMAC de los tokens de sesión (y, más adelante, de objetos firmados) |
| `SESSION_TTL_HOURS` | `168` | Vida absoluta de la sesión |
| `SESSION_IDLE_TIMEOUT_MINUTES` | `720` | Expiración por inactividad |
| `SESSION_COOKIE_SECURE` | `true` | Flag `Secure` de la cookie. Los navegadores lo aceptan en `http://localhost` |
| `TRUST_PROXY` | `loopback` | `trust proxy` de Express. En Compose: `loopback, uniquelocal` (Caddy entra por el gateway del bridge) |
| `AI_DEFAULT_PROVIDER` | `ollama` | Proveedor si el pedido no elige uno. **Debe ser local** (falla al arrancar si no) |
| `AI_USER_REQUESTS_PER_MINUTE` | `20` | Pedidos de IA por usuario y minuto |
| `AI_FIRST_TOKEN_TIMEOUT_MS` | `120000` | Hasta el primer fragmento (incluye cargar el modelo) |
| `AI_IDLE_TIMEOUT_MS` | `30000` | Máximo sin recibir fragmentos |
| `AI_TOTAL_TIMEOUT_MS` | `300000` | Duración máxima de una respuesta |
| `AI_QUEUE_TIMEOUT_MS` | `60000` | Espera máxima por un lugar libre en el proveedor (luego `busy`) |
| `CHAT_MAX_ACTIVE_GENERATIONS_PER_USER` | `3` | Respuestas del chat generándose a la vez por usuario (1–10, ADR-0025). Excedido → `429 too_many_generations` |
| `OLLAMA_BASE_URL` | `http://127.0.0.1:11434` | En Compose: `http://ollama:11434` |
| `OLLAMA_DEFAULT_MODEL` | `qwen2.5:7b` | Default en código; en `jarvis` se usa **`qwen3:8b`** ([benchmark Fase 3](../../docs/benchmarks/llm-phase3.md)) |
| `OLLAMA_MAX_CONCURRENCY` | `1` | Generaciones simultáneas (una GPU) |
| `OLLAMA_NUM_CTX` | `16384` | Ventana de contexto (tokens, 2048–65536) que se pide a Ollama. Mantenerla ≤ `OLLAMA_CONTEXT_LENGTH` del stack `ai` |
| `CLOUD_ENABLED` | `false` | Habilita el proveedor cloud compatible con OpenAI |
| `CLOUD_PROVIDER_ID` | `openai` | Id visible (`openai`, `gemini`, …). `ollama` está reservado |
| `CLOUD_BASE_URL` | — | Obligatoria si está habilitado. `https` salvo loopback. Ej.: `https://api.openai.com/v1` |
| `CLOUD_API_KEY` | — | Obligatoria si está habilitado. Solo en el entorno |
| `CLOUD_DEFAULT_MODEL` | — | Obligatoria si está habilitado |
| `CLOUD_INPUT_USD_PER_MTOK` / `CLOUD_OUTPUT_USD_PER_MTOK` | `0` | Precio por millón de tokens, para calcular el costo |
| `CLOUD_MONTHLY_BUDGET_USD` | `5` | Tope mensual (mes calendario UTC) |
| `CLOUD_MAX_CONCURRENCY` | `2` | Pedidos cloud simultáneos |
| `DOCKER_PROXY_URL` | — | `docker-socket-proxy` (solo lectura). En Compose: `http://docker-socket-proxy:2375` (perfil `panel`). Sin valor: contenedores "no configurado" |
| `SYSTEM_DISK_PATHS` | `/` | Rutas absolutas separadas por coma, medidas con `statfs`. `/` = el disco de `/var/lib/docker` |
| `BACKUP_STATUS_PATH` | `/var/lib/jarvis/backup-status.json` | JSON que escribe el host tras cada backup exitoso (rol Ansible `backup`). Ruta absoluta sin `.`/`..`; solo configuración, nunca desde un pedido. En Compose: montaje `:ro` de `/var/lib/jarvis` |
| `HARDWARE_STATUS_PATH` | `/var/lib/jarvis/hardware-status.json` | JSON periódico del colector de telemetría de hardware/GPU (rol Ansible `monitoring`) |
| `SMART_STATUS_PATH` | `/var/lib/jarvis/smart-status.json` | JSON periódico del colector SMART de los 4 discos (rol Ansible `monitoring`) |
| `EMBEDDING_PROVIDER` | `none` | Embeddings locales para memoria semántica/RAG ([ADR-0026](../../docs/decisions/0026-semantic-memory-and-rag-pgvector.md)): `none` \| `ollama` \| `openai-compatible` |
| `EMBEDDING_BASE_URL` / `EMBEDDING_MODEL` | — | Obligatorias si `EMBEDDING_PROVIDER !== none`. Solo hosts locales/privados/Tailscale (nunca cloud) |
| `EMBEDDING_TIMEOUT_MS` | `5000` | Timeout por pedido de embedding (`500`–`30000` ms); ante fallo degrada a FTS/léxico |
| `GIT_REPOS_ROOT` | — | Directorio raíz (solo lectura) de repositorios Git locales para las tools `git.*` (Etapa 2, `personal: true`) |
| `SEARXNG_BASE_URL` | — | SearXNG local (ADR-0024). Sin valor: `web.search` responde "no configurado". En Compose: `http://searxng:8080` (opcional, perfil `search` del stack `ai`) |
| `HA_BASE_URL` / `HA_TOKEN` | — | API REST de Home Assistant y token de larga duración. Hacen falta los dos; sin ellos las herramientas `home.*` fallan con "no configurado". En Compose la URL es fija: `http://host.docker.internal:8123` |
| `NTFY_BASE_URL` | — | Servidor ntfy. Sin valor: no se envía ninguna notificación. En Compose: `http://ntfy:8080` (fija) |
| `NTFY_TOPIC` | `jarvis` | Tópico **único y compartido**, del admin (ver [Automatizaciones](#automationmodule-srcautomation)) |
| `NTFY_TOKEN` | — | Token de publicación de ntfy (opcional) |
| `WYOMING_STT_HOST` / `WYOMING_STT_PORT` | — / `10300` | faster-whisper (Wyoming). Sin host: transcripción deshabilitada. En Compose: `whisper` |
| `WYOMING_TTS_HOST` / `WYOMING_TTS_PORT` | — / `10200` | Piper (Wyoming). Sin host: síntesis deshabilitada. En Compose: `piper` |
| `AUTOMATION_ENABLED` | `true` | Trabajos en segundo plano (recordatorios, salud, resumen matutino). Nunca corren con `NODE_ENV=test` |
| `MORNING_BRIEFING_HOUR` | `8` | Hora local (0–23) del resumen matutino, en la zona horaria del perfil del primer admin |
| `HOST_AGENT_SOCKET_PATH` | — | Socket Unix de `jarvis-agent` (ADR-0010). Sin valor: las tools `host.*` / `gaming.*` responden "no configurado" y Gaming Mode se considera inactivo. En Compose: `/run/jarvis-agent/agent.sock` |
| `GAMING_TV_HDMI_SOURCE` | `HDMI1` | Entrada del TV que `gaming.start` selecciona vía Home Assistant |
| `GAMING_TV_RESTORE_SOURCE` | — | Entrada del TV que `gaming.stop` vuelve a seleccionar (p. ej. `TV`). Sin valor: el TV queda como está |
| `GAMING_CLOUD_FALLBACK` | `false` | Con Gaming Mode activo, envía las consultas `standard` que irían al modelo local al proveedor cloud (requiere `CLOUD_ENABLED`). `false`: mensaje de espera, nada sale a cloud |
| `RADARR_BASE_URL` / `RADARR_API_KEY` | — | Radarr en `http://radarr:7878` por `jarvis-media` (ADR-0018). Sin ambos: películas "no configurado" |
| `RADARR_QUALITY_PROFILE` / `RADARR_ANIMATION_QUALITY_PROFILE` | — | Nombres exactos de Quality Profile en Radarr para películas normales (`dual`) y animadas (`latino`). Sin definir: primer perfil de Radarr |
| `SONARR_BASE_URL` / `SONARR_API_KEY` | — | Sonarr en `http://sonarr:8989` por `jarvis-media` (ADR-0018). Sin ambos: series "no configurado" |
| `SONARR_QUALITY_PROFILE` / `SONARR_ANIMATION_QUALITY_PROFILE` | — | Nombres exactos de Quality Profile en Sonarr para series normales (`dual`) y animación/anime (`latino`). Sin definir: primer perfil de Sonarr |
| `JELLYFIN_BASE_URL` / `JELLYFIN_API_KEY` | — | Jellyfin en `http://jellyfin:8096` por `jarvis-media`. Sin ambos: búsqueda en biblioteca local devuelve `[]` |
| `SAMSUNG_TV_ENTITY_ID` | `media_player.samsung_tv` | Entidad `media_player.*` de Home Assistant que controla `media.play_on_tv` |
| `MEDIA_WEBHOOK_SECRET` | — | Secreto compartido (≥ 32 chars sin espacios) para `POST /api/v1/webhooks/media` |

Los módulos leen la configuración solo a través de `AppConfigService` (tipado), nunca de
`process.env`. Excepción: `prisma.config.ts` (CLI de Prisma) arma la URL con las mismas variables.

## Módulos

| Módulo | Estado | Responsabilidad |
|---|---|---|
| `AppConfigModule` | ✅ Incremento 1 | Carga y validación de variables de entorno; `AppConfigService` tipado (global) |
| `SystemModule` | ✅ Incremento 9 | Liveness, readiness y estado del servidor de solo lectura |
| `IntegrationModule` | ✅ Live | Clientes: Docker RO, SearXNG, Home Assistant, ntfy, Media (*arr + Jellyfin) y `jarvis-agent` |
| `DatabaseModule` | ✅ Live | `PrismaService`, esquema y migraciones (incluye `20261225000000_user_totp`) |
| `AuditModule` | ✅ Live | Auditoría append-only: escritura, consulta y `GET /api/v1/audit` (admin) |
| `AuthModule` | ✅ Live | Sesiones, roles, CSRF, límites de login, step-up, alta del primer admin y backend TOTP 2FA |
| `AIProviderModule` | ✅ Live | `LlmProvider`, Ollama, cloud abstracto + OpenAI-compatible, router, límites, métricas |
| `ChatModule` | ✅ Live | Conversaciones propias, sensibilidad de un solo sentido, mensajes con respuesta SSE generada en segundo plano, persistida y reanudable (ADR-0025) |
| `ToolsModule` | ✅ Live | Lista permitida estática de herramientas tipadas, validación, niveles de riesgo, registro de resultados |
| `ApprovalModule` | ✅ Live | Aprobación humana de acciones L2: confirmación firmada, step-up, un solo uso, vencimiento |
| `ProfileModule` | ✅ Live | Perfil personal, recuerdos y recordatorios por usuario (`/api/v1/profile*`), contexto personal solo para modelos locales |
| `VoiceModule` | ✅ Live | STT/TTS locales vía Wyoming (`/api/v1/voice/*`) |
| `AutomationModule` | ✅ Live | Trabajos proactivos por ntfy: recordatorios vencidos, alertas del homelab, resumen matutino multi-calendario |
| `GamingModule` | ✅ Live | Estado de Gaming Mode (`GamingModeStateService`) vía `jarvis-agent` (ADR-0017) |
| `MediaModule` | ✅ Live | Webhook `POST /api/v1/webhooks/media` de Radarr/Sonarr (solo red interna `jarvis-media`, Caddy devuelve `404`) → aviso `ntfy` |
| `AgentModule` | ✅ Live (en rama) | Perfiles de agentes especializados lógicos secuenciales (`GET /api/v1/agents`), enrutamiento determinístico y *least privilege* de herramientas |
| `SettingsModule` | ✅ Live (en rama) | Configuración runtime no secreta en tabla `settings` (`GET/PATCH /api/v1/settings`, solo admin): overrides de modelos por defecto, modelo de resúmenes, presupuesto cloud y hora del resumen matutino |

### AppConfigModule (`src/config`)

- `validateEnv` convierte y valida `process.env` con `class-transformer` + `class-validator`.
  Los booleanos se parsean de forma explícita (`true/false/1/0`): la conversión implícita
  convertiría `"false"` en `true`.
- Las propiedades llevan **anotación de tipo explícita**: los transformadores por archivo
  (Vitest/oxc) no infieren tipos para la metadata de decoradores.
- `.env` local se lee solo fuera de `NODE_ENV=test`.

### DatabaseModule (`src/database`)

- `PrismaService` (global) extiende el cliente generado y usa `@prisma/adapter-pg` con un pool
  `pg` (`DB_POOL_MAX`, timeout de conexión 5 s). Es el **único** acceso a PostgreSQL.
- Conexión **perezosa**: el proceso arranca aunque la base no esté disponible; readiness lo informa.
- Esquema: [prisma/schema.prisma](./prisma/schema.prisma) (tablas descritas en
  [system-architecture.md §3](../../docs/architecture/system-architecture.md)).
- Migraciones: [prisma/migrations](./prisma/migrations). Flujo para cambiar el esquema:
  1. Editar `schema.prisma`.
  2. Generar el SQL: `pnpm exec prisma migrate dev --create-only --name <cambio>` contra la base
     de desarrollo (o `prisma migrate diff` para revisar).
  3. Revisar el SQL; agregar a mano lo que Prisma no expresa (permisos, triggers).
  4. `pnpm test:int`: el test de drift falla si el esquema y las migraciones no coinciden.
- Nunca editar una migración ya aplicada. Producción: `prisma migrate deploy` como paso
  explícito antes de levantar la API (no al arrancar el proceso).

### AuditModule (`src/audit`)

Global: cualquier módulo inyecta `AuditService`.

```ts
await audit.record({
  actor: { type: 'user', userId },          // o { type: 'system' }
  action: 'tool.invoke',                    // <dominio>.<acción>, minúsculas
  outcome: 'success',                       // success | failure | denied
  target: { type: 'tool', id: 'system.status' },
  metadata: { durationMs: 12 },             // se sanea antes de guardar
  ipAddress,                                // se descarta si no es una IP válida
});
```

| Pieza | Comportamiento |
|---|---|
| Append-only | Sin métodos de update/delete. En la base, triggers rechazan `UPDATE`, `DELETE` y `TRUNCATE` ([migración](./prisma/migrations/20261221010000_audit_append_only/migration.sql)) |
| `record()` | Valida el nombre de la acción; **lanza** si no puede guardar. Acciones privilegiadas deben auditar **antes** de actuar y abortar si falla (fail closed) |
| Metadata | [sanitize-metadata.ts](./src/audit/sanitize-metadata.ts): redacta claves que terminan en `password`, `secret`, `token`, `apikey`, `authorization`, `cookie`, `credential(s)`, `privatekey`, `hash`, `totp`, `otp` (sin distinguir mayúsculas, `_` ni `-`; `promptTokens` no se redacta); profundidad ≤ 5, strings ≤ 1000, ≤ 50 entradas, total ≤ 8 KB (si no, se reemplaza por `{ truncated, originalBytes }`); `Error` → solo `name` |
| `requestId` | Se completa solo desde el contexto de la petición HTTP ([request-context.ts](./src/common/request-context.ts)) |
| Consulta | `AuditQueryService.list()`: filtros `from`/`to`/`action`/`actorUserId`/`outcome`, más nuevos primero, paginación por cursor sobre el id UUIDv7 (precisión de milisegundo), `limit` 1–200 (defecto 50). DTO validado: [list-audit-events.query.dto.ts](./src/audit/dto/list-audit-events.query.dto.ts) |

**Request id:** cada respuesta HTTP lleva `X-Request-Id` (UUID generado por el servidor; el valor
enviado por el cliente se ignora para que no pueda falsificar la correlación).

| Método | Ruta | Acceso | Descripción |
|---|---|---|---|
| `GET` | `/api/v1/audit` | `admin` | Query: `from`, `to`, `action`, `actorUserId`, `outcome`, `limit`, `cursor` → `{ items, nextCursor }` |

### AuthModule (`src/auth`)

Implementa [ADR-0013](../../docs/decisions/0013-authentication-authorization.md).

**Modelo: denegar por defecto.** Tres guards globales, en este orden:

| Guard | Regla |
|---|---|
| `CsrfGuard` | `POST`/`PUT`/`PATCH`/`DELETE` exigen el header `X-Jarvis-CSRF: 1` (403 si falta), incluso en rutas públicas. Un sitio ajeno no puede enviarlo sin preflight CORS, que la API nunca concede; se suma a `SameSite=Strict` |
| `SessionAuthGuard` | Toda ruta exige sesión válida salvo `@Public()` (solo health y login). 401 si falta, es inválida, expiró, está revocada, inactiva o el usuario está deshabilitado |
| `RolesGuard` | `@Roles('admin')` restringe por rol (403) |

Además, `@RequireRecentAuth()` (guard por ruta) exige re-autenticación en los últimos 5 min
(403 `code: "reauthentication_required"`); lo usarán las acciones L2.

| Método | Ruta | Acceso | Descripción |
|---|---|---|---|
| `POST` | `/api/v1/auth/login` | Público | `{ username, password, totpCode? }` → `200` usuario + cookie de sesión (`totpCode` requerido solo si el usuario tiene TOTP activo) |
| `POST` | `/api/v1/auth/logout` | Sesión | Revoca la sesión en la base y borra la cookie → `204` |
| `GET` | `/api/v1/auth/me` | Sesión | Usuario actual |
| `POST` | `/api/v1/auth/reauthenticate` | Sesión | `{ password, totpCode? }` → `204`; habilita L2 por 5 min |
| `GET` | `/api/v1/auth/totp/status` | Sesión | Estado de TOTP 2FA del usuario actual |
| `POST` | `/api/v1/auth/totp/setup` | Sesión | Inicia alta TOTP; devuelve secreto y URI `otpauth://` (una sola vez) |
| `POST` | `/api/v1/auth/totp/enable` | Sesión | `{ code }` → activa 2FA y devuelve 8 códigos de recuperación de un solo uso (una sola vez) |
| `POST` | `/api/v1/auth/totp/disable` | Sesión | `{ password, code }` → desactiva TOTP tras confirmar contraseña y código TOTP/recuperación |

| Aspecto | Implementación |
|---|---|
| Contraseñas | argon2id (`@node-rs/argon2`, binario precompilado, sin scripts de instalación), m=19 MiB, t=2, p=1 (mínimo OWASP). Política: 12–256 caracteres, sin reglas de composición (NIST 800-63B) |
| Sesión | Token aleatorio de 256 bits solo en la cookie `jarvis_session` (`HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/api`). En la base: `HMAC-SHA256(SESSION_SECRET, token)`. Vida 7 días, inactividad 12 h; `last_seen_at` se escribe como máximo una vez por minuto |
| Enumeración | Usuario inexistente, contraseña incorrecta y usuario deshabilitado → mismo `401`. Usuario inexistente igual corre una verificación argon2 (mismo tiempo) |
| Fuerza bruta | Bloqueo persistente: 5 fallos seguidos → cuenta bloqueada 15 min (`429`, incluso con la contraseña correcta). En memoria: 10 fallos por usuario (exista o no) y 20 por IP cada 15 min → `429`. Mismo `429` para ambos casos. La re-autenticación comparte el límite |
| IP del cliente | `req.ip` con `TRUST_PROXY` (Caddy delante) |
| Auditoría | `auth.login` (éxito/fallo/denegado con motivo), `auth.logout`, `auth.reauthenticate`, `user.create`. Nunca se guarda la contraseña |

**Primer admin** (no hay registro público ni endpoint de alta todavía). La contraseña se lee por
stdin, nunca por argumentos, para que no quede en el historial:

```bash
pnpm build
# PowerShell 7
Read-Host -MaskInput | pnpm cli:create-admin --username miguel --display-name "Miguel"
# bash
read -rs P && printf '%s' "$P" | pnpm cli:create-admin --username miguel
# en el contenedor
docker compose exec -T api node dist/cli/create-admin.js --username miguel
```

### AIProviderModule (`src/ai`)

Implementa [ADR-0007](../../docs/decisions/0007-llm-provider-adapters-local-first.md).
`AiService.streamChat()` es la **única** forma de llamar a un modelo (la usará `ChatModule`).

```text
streamChat ─► límite por usuario ─► LlmRouter (proveedor + sensibilidad) ─► Gaming Mode (espera o cloud opt-in)
           ─► presupuesto cloud ─► lugar libre (semáforo por proveedor) ─► provider.chat() con timeouts ─► llm_usage
```

| Pieza | Comportamiento |
|---|---|
| Contrato | [llm.types.ts](./src/ai/llm.types.ts): `LlmProvider` (`id`, `locality`, `capabilities`, `defaultModel`, `maxConcurrency`, `chat()` → `AsyncIterable<ChatChunk>`, `listModels()`, `cost()`). Fragmentos: `delta` (texto) y `done` (tokens + motivo de fin) |
| Ollama | [ollama.provider.ts](./src/ai/providers/ollama.provider.ts): `POST /api/chat` con streaming NDJSON; `GET /api/tags` para modelos |
| Cloud | [cloud-llm.provider.ts](./src/ai/providers/cloud-llm.provider.ts): base abstracta (precio, presupuesto, limpieza de secretos). [openai-compatible.provider.ts](./src/ai/providers/openai-compatible.provider.ts): Chat Completions con SSE (OpenAI, Gemini vía su endpoint compatible, OpenRouter…). Los ids de herramienta se envían con el punto codificado como `-` (`system.current_time` → `system-current_time`, porque esas APIs exigen `^[a-zA-Z0-9_-]{1,64}$`) y se decodifican al recibir `tool_calls`; la conversión es biyectiva porque los ids nunca contienen `-`. **Apagado por defecto**: si `CLOUD_ENABLED=false` ni se instancia. Otro protocolo (p. ej. Anthropic nativo) = otra subclase de `CloudLlmProvider` |
| Router | [llm-router.ts](./src/ai/llm-router.ts): proveedor pedido o `AI_DEFAULT_PROVIDER` (local). Contexto `sensitive` + proveedor cloud → **rechazo** `sensitive_data_blocked` (no se redirige en silencio). **Sin fallback automático** entre proveedores, salvo la única excepción opt-in de Gaming Mode (fila siguiente) |
| Gaming Mode | [ADR-0017](../../docs/decisions/0017-gaming-mode-and-tv-output.md). `GamingModeStateService` ([src/gaming](./src/gaming)) sabe si la sesión de juego está activa: `gaming.start`/`gaming.stop` lo fijan al instante y si no se consulta `gaming:status` (`systemctl is-active` vía `jarvis-agent`) con caché de 30 s; un error cuenta como "inactivo". Activo + proveedor local → **no se carga el modelo**: se responde un mensaje de espera en español (proveedor `gaming-mode`, sin registro en `llm_usage`) que explica cómo salir sin la IA (Herramientas → `gaming.stop` + Aprobaciones). Solo si `GAMING_CLOUD_FALLBACK=true`, `CLOUD_ENABLED=true`, la conversación es `standard` y hay presupuesto, va al proveedor cloud (sin contexto ni herramientas personales, modelo por defecto del cloud). Un pedido explícito a cloud no cambia |
| Timeouts | [stream-utils.ts](./src/ai/stream-utils.ts) `guardedStream`: primer fragmento, inactividad y total; cancela la petición HTTP al proveedor si vence un plazo, si el cliente cancela o si el consumidor deja de leer |
| Límites | Por usuario: `AI_USER_REQUESTS_PER_MINUTE` (en el bucle de herramientas del chat solo cuenta la primera llamada de cada mensaje; las siguientes van con `continuation: true` y saltean **solo** este límite). Por proveedor: semáforo (`OLLAMA_MAX_CONCURRENCY=1`) con espera máxima `AI_QUEUE_TIMEOUT_MS` → `busy`. Cloud: si lo gastado en el mes (UTC) ≥ `CLOUD_MONTHLY_BUDGET_USD` → `budget_exceeded` **antes** de llamar (un pedido en curso puede pasarse por su propio costo; acotarlo con `maxOutputTokens`) |
| Métricas | Tabla `llm_usage`: un registro por pedido que llegó al proveedor (usuario, conversación, proveedor, modelo, tokens, costo, latencia total y al primer token, resultado, código de error). Si guardar la métrica falla, la respuesta sigue |
| Errores | `LlmError` con `code` estable → HTTP vía [llm-exception.filter.ts](./src/ai/llm-exception.filter.ts): `provider_not_available`/`bad_request` 400, `sensitive_data_blocked` 403, `model_not_found` 404, `rate_limited`/`budget_exceeded` 429, `busy`/`unavailable` 503, `timeout` 504, `auth`/`provider_error` 502. Los mensajes nunca incluyen la API key: los errores 401/403 del proveedor no devuelven el cuerpo (puede repetir la clave) y el resto se limpia de tokens tipo clave |

| Método | Ruta | Acceso | Descripción |
|---|---|---|---|
| `GET` | `/api/v1/ai/providers` | Sesión | Proveedores habilitados (sin secretos) |
| `GET` | `/api/v1/ai/providers/:id/models` | Sesión | Modelos del proveedor |
| `GET` | `/api/v1/ai/usage?month=YYYY-MM` | `admin` | Uso por proveedor/modelo y estado del presupuesto cloud |
| `GET` | `/api/v1/ai/usage/timeseries?from&to&granularity&provider` | `admin` | Serie temporal por bucket UTC + proveedor + modelo (ver abajo) |

**Serie temporal de uso** (`UsageService.timeseries`). `from` inclusivo y `to` **exclusivo**: fecha
(`2026-12-01` = medianoche UTC) o fecha-hora **con** zona (`Z`/`±hh:mm`; sin zona → `400`, se
leería en la zona del servidor). Por defecto: los 30 días que terminan en la próxima medianoche UTC.
`granularity`: `day` (defecto, rango máx. 366 días) u `hour` (máx. 7 días); `from < to` o `400`.
`provider` opcional. Agrega en PostgreSQL con `date_trunc(granularity, created_at, 'UTC')` mediante
`Prisma.sql` (todos los valores como parámetros `$n`, sin interpolar texto). Cada punto:
`bucket`, `provider`, `model`, `requests`, `promptTokens`, `completionTokens`, `costUsd` (6
decimales), `avgLatencyMs`, `errorCount` (`outcome = error`). Los buckets sin pedidos se omiten
(el cliente completa los ceros).

### ChatModule (`src/chat`)

| Método | Ruta | Descripción |
|---|---|---|
| `POST` | `/api/v1/conversations` | `{ title?, sensitivity? }` → `201`. Sin título: se toma del primer mensaje |
| `GET` | `/api/v1/conversations` | Propias, más recientes primero. `archived`, `q` (búsqueda en título, resumen y mensajes), `limit` (1–100), `cursor` |
| `GET` | `/api/v1/conversations/:id` | Conversación con sus últimos 200 mensajes |
| `PATCH` | `/api/v1/conversations/:id` | `{ title?, archived?, sensitivity? }`. No hay borrado: se archiva |
| `POST` | `/api/v1/conversations/:id/summarize` | Genera y persiste un resumen (`summary`) respetando sensibilidad; si es local, también lo indexa en RAG (`conversation_summary`) |
| `POST` | `/api/v1/conversations/:id/messages` | `{ content (1–8000), provider?, model?, temperature? }` → **SSE** |
| `GET` | `/api/v1/conversations/:id/generation/stream` | Reanuda la respuesta en curso → **SSE** (reenvío + en vivo). Sin generación activa → `204` |
| `POST` | `/api/v1/conversations/:id/generation/cancel` | Detiene la respuesta en curso → `200 { messageId, status }`. Sin generación activa → `204` (idempotente) |

**Generación en segundo plano** ([ADR-0025](../../docs/decisions/0025-chat-background-generation.md)):
la respuesta la genera un trabajo del servidor (`ChatGenerationRegistry`, en memoria), no el pedido
HTTP. Cerrar la conexión **no** la detiene: sigue, se guarda y se puede reanudar.

**Eventos SSE** (`text/event-stream`, `data` en JSON; iguales en envío y reanudación):

| Evento | `data` |
|---|---|
| `user_message` | Mensaje del usuario ya guardado (`MessageDto`) |
| `start` | `{ provider, model, locality, messageId }` (`messageId` = mensaje del asistente en curso) |
| `delta` (0..n) | `{ text }`. Al reanudar, el texto acumulado llega fusionado (un `delta` por tramo entre herramientas) |
| `tool_call` (0..n) | `{ callId, toolId, arguments }` |
| `tool_result` (0..n) | `{ callId, toolId, status: succeeded \| pending_approval \| failed, invocationId?, approvalId?, expiresAt?, errorCode?, message? }` |
| `done` | `{ messageId, usage: { promptTokens, completionTokens }, finishReason }` |
| `error` | `{ code, message, retryable }` (códigos de `LlmError`; `cancelled` tras `…/cancel`) |

Además, cada 15 s se envía un comentario `: ping` para que proxies no corten la conexión mientras
el modelo carga.

**Estado de los mensajes** (`MessageDto.status`): los del usuario siempre `complete`; los del
asistente `pending` (aceptado, sin salida) → `streaming` → `complete` | `error` | `cancelled`, con
`errorCode`/`errorMessage`. Las conversaciones incluyen `activeGeneration: { messageId, status } |
null` (`messageId` es `null` mientras espera un lugar en el proveedor) y el listado suma
`lastAssistantStatus` (estado del último mensaje del asistente, o `null`).

| Regla | Detalle |
|---|---|
| Dueño | Toda consulta filtra por usuario. Conversación ajena o inexistente → `404` (no revela existencia). También para admin, y también en `…/generation/*` |
| Rechazos antes del stream | Validación (`400`), `404`, archivada (`409 conversation_archived`), otra respuesta en curso (`409 generation_in_progress`), demasiadas generaciones (`429 too_many_generations`), límites (`429 rate_limited`), sensibilidad (`403`), presupuesto (`429`), `busy` (`503`) → JSON normal con `code`. **Nada se guarda** |
| Mensajes guardados | Cuando el proveedor aceptó el pedido (evento `start`) se guardan el del usuario y el del asistente (`pending`, vacío) |
| Progreso | El texto parcial se guarda como máximo 1 vez/s o cada 2000 caracteres (y antes de cada herramienta). `GET /conversations/:id` superpone el texto en memoria, que puede ir adelante de la base |
| Final | `complete` con proveedor, modelo y tokens; `error` con el código; `cancelled` conserva el parcial. Solo los `complete` vuelven al modelo como historial |
| Desconexión | **No** aborta. La generación sigue; reanudar con `GET …/generation/stream` |
| Cancelación | `POST …/generation/cancel` aborta la llamada al proveedor (libera la GPU; uso `cancelled`), el bucle de herramientas se detiene antes de la siguiente; espera hasta 3 s y devuelve `{ messageId, status }` (`cancelled`, o `complete`/`error` si terminó antes) |
| Reinicio de la API | Al arrancar, las filas `pending`/`streaming` previas pasan a `error` con `errorCode: interrupted` (en segundo plano; si la base no responde, al leer igual se informan como `interrupted`) |
| Concurrencia | Una generación por conversación; hasta `CHAT_MAX_ACTIVE_GENERATIONS_PER_USER` (3) por usuario. En memoria: **una sola instancia de API** |
| Sensibilidad | `sensitive` ⇒ solo proveedores locales. **Un solo sentido**: no se puede volver a `standard` (la API responde `400` y un trigger de PostgreSQL lo impide igual) |
| Contexto | [chat-context.ts](./src/chat/chat-context.ts): system prompt + últimos 40 mensajes `user`/`assistant` que entren en 24 000 caracteres (se descartan los más viejos) + el mensaje nuevo. El system prompt es solo la persona: **no es un control de seguridad** |
| Modelos | `model` es libre dentro de un formato seguro; el proveedor responde `model_not_found` si no existe. Una lista de modelos permitidos llega con `SettingsModule` |

Pendiente de verificar: el streaming a través de Caddy (debería enviar cada evento sin buffer
para `text/event-stream`; se prueba al desplegar).

### ToolsModule (`src/tools`)

Herramientas que la UI (y más adelante el modelo, vía `AgentModule`) puede invocar. **Lista
permitida estática**: solo existe lo que está registrado en código; no hay registro en tiempo de
ejecución, shell, `eval`, rutas ni comandos libres, ni acceso al socket de Docker.

Cada herramienta es una clase que implementa `ToolDefinition` ([tool.types.ts](./src/tools/tool.types.ts)):

| Campo | Uso |
|---|---|
| `id` | Fijo, `<dominio>.<acción>` en minúsculas |
| `description` | Para la UI y el modelo |
| `parameters` | JSON Schema (objeto, `additionalProperties: false`) que se muestra al modelo |
| `argsType` | DTO de class-validator: **el validador real** |
| `category` | `read` u `write` (separación lectura/escritura) |
| `riskLevel` | `L0` lectura, `L1` acción benigna, `L2` operativa. `L3` no existe (ni en el tipo ni en la base) |
| `requiredRoles` | Roles que pueden invocarla |
| `timeoutMs` | Por defecto 10 s; `execute` recibe un `AbortSignal` |
| `personal` | `true` si lee o escribe datos personales del usuario (perfil, recuerdos, recordatorios, estado y control del hogar: todas las `home.*`). **Nunca se ofrece a un modelo cloud**: `ChatService` filtra por este flag, no por prefijo del id |
| `execute(args, ctx)` | Ejecutor. `ctx` = usuario, id de invocación, señal y origen (`user` desde la UI/API, `llm` desde el modelo) |

**Invariantes verificados al arrancar** ([tool-registry.ts](./src/tools/tool-registry.ts)); si alguno
falla, la API no arranca: id válido y único; `read` ⇒ `L0`; `write` ⇒ `L1`/`L2`; `L2` ⇒ solo `admin`;
schema cerrado; **las propiedades del schema coinciden exactamente con las que valida el DTO** (lo
que ve el modelo y lo que acepta el validador no pueden divergir).

**Invocación** ([tools.service.ts](./src/tools/tools.service.ts)):

1. Límite: 30 invocaciones por usuario y minuto → `rate_limited`.
2. Herramienta fuera de la lista → `tool_not_found` (404) · rol insuficiente → `forbidden` (403). Ambos auditados como `denied`.
3. Argumentos: objeto JSON, sin conversión implícita de tipos, sin propiedades extra, sin claves
   `__proto__`/`constructor`/`prototype` → si no, `invalid_arguments` (400) con detalle por campo. Nada se ejecuta ni se guarda.
4. Según el riesgo:
   - **`L2`: nunca se ejecuta acá.** Se guarda como `pending_approval` junto con su aprobación
     (misma transacción, vence en 10 min) y responde `202` con `approvalId`. Ver `ApprovalModule`.
   - `L0`/`L1`: se ejecuta con timeout. Las de escritura se auditan **antes** de actuar
     (`tool.invoke_started`; si no se puede auditar, no se actúa) y todas después (`tool.invoke`).
5. Resultado: se guarda en `tool_invocations` (estado, argumentos validados, resultado ≤ 32 KB,
   código de error, tiempos). Fallos: `timeout` (504), `execution_failed` / `result_too_large` (502).
   El detalle interno del error solo va al log.

| Método | Ruta | Descripción |
|---|---|---|
| `GET` | `/api/v1/tools` | Herramientas disponibles para el rol (con su schema) |
| `POST` | `/api/v1/tools/:id/invoke` | `{ arguments? }` → `200` `{ invocationId, status: "succeeded", result }` o `202` `{ status: "pending_approval" }` |
| `GET` | `/api/v1/tools/invocations` | Propias, más nuevas primero (`limit`, `cursor`; admin: `all=true`) |
| `GET` | `/api/v1/tools/invocations/:id` | Una invocación (propia; admin: cualquiera) |

**Herramientas incluidas** ([read-tools.ts](./src/tools/builtin/read-tools.ts)), todas `read`/`L0`, roles `admin` y `member`:

| Id | Devuelve |
|---|---|
| `system.api_health` | Estado de la API, base de datos y tiempo activo |
| `ai.list_providers` | Proveedores de IA habilitados y modelo por defecto (sin claves ni URLs) |
| `ai.my_usage` | `{ month? }` → uso de IA del propio usuario (pedidos, tokens, costo) |
| `homelab.status` | Estado del servidor (mismo contenido que `GET /system/status`) |

**Herramientas personales, integraciones y administración** (`personal` = solo modelos locales):

| Id | Riesgo | Roles | Personal | Qué hace |
|---|---|---|---|---|
| `system.current_time` | L0 | admin, member | ✅ | Fecha/hora en la zona del perfil |
| `memory.recall` / `memory.remember` / `memory.update` / `memory.forget` | L0 / L1 / L1 / L1 | admin, member | ✅ | Recuerdos del propio usuario con procedencia, ciclo de vida (`active`/`outdated`), detección de conflictos y búsqueda híbrida (FTS + `pgvector` opt-in) |
| `knowledge.search` / `knowledge.save_note` | L0 / L1 | admin, member | ✅ | Base de conocimiento personal (RAG local, `knowledge_chunks`, [ADR-0026](../../docs/decisions/0026-semantic-memory-and-rag-pgvector.md)) |
| `reminder.list` / `reminder.create` / `reminder.complete` | L0 / L1 / L1 | admin, member | ✅ | Recordatorios del propio usuario |
| `web.search` / `web.fetch_page` | L0 | admin, member | — | Búsqueda en SearXNG local y lectura segura de páginas públicas (anti-SSRF DNS/IP, truncado, advertencia de dato no confiable) |
| `git.list_repos` / `git.repo_overview` / `git.read_file` / `git.recent_commits` / `git.diff_summary` | L0 | admin, member | ✅ | Asistencia Git local solo lectura (`execFile` sin shell, bloqueo de secretos `.env`/claves y path traversal) |
| `home.list_entities` / `home.get_state` | L0 | admin, member | ✅ | Lectura de entidades y estados de Home Assistant |
| `home.calendar_events` | L0 | admin, member | ✅ | Próximos eventos de Google Calendar vía HA (`entityId` opcional; si se omite, consulta todos los `calendar.*` ordenados por fecha) |
| `home.call_service` | L1 | admin, member | ✅ | Un servicio permitido sobre **una** entidad (ver abajo) |
| `home.calendar_create_event` | L1 | **admin** | ✅ | Crea eventos (día completo o con horario) vía `calendar.create_event`; si omite `entityId` usa el primer calendario editable (`supported_features`) |
| `home.run_script` | **L2** | admin | ✅ | Ejecuta un `script.*` de Home Assistant **solo tras aprobación humana**; sin variables |
| `notify.send` | L1 | **admin** | — | Push al tópico ntfy compartido (del admin) |
| `media.search` / `media.status` | L0 | admin, member | ✅ | Busca en Jellyfin/Radarr/Sonarr y consulta cola de descargas |
| `media.play_on_tv` | L1 | admin, member | ✅ | Enciende el TV Samsung vía HA y selecciona fuente/app (por defecto `Jellyfin`) |
| `media.request` | **L2** | admin | ✅ | Agrega película (Radarr) o serie en Sonarr por temporada (`season`, default 1) o episodios puntuales (`episodes` + `EpisodeSearch`). Polling de episodios en rama (`0.7.4`) |
| `gaming.status` | L0 | **admin** | ✅ | Consulta `gaming:status` en `jarvis-agent` (`{ active, state }`) |
| `gaming.start` / `gaming.stop` | **L2** | admin | ✅ | Inicia/detiene Gaming Mode vía `jarvis-agent` |
| `host.restart_service` / `host.backup_run` / `host.backup_check` / `host.apt_list_upgrades` | **L2** | admin | ✅ | Acciones del catálogo cerrado de `jarvis-agent` (ADR-0010) |

**`home.call_service` (L1)** — validado en el DTO y de nuevo en `HomeAssistantClient.callService`
(defensa en profundidad), con `forbidden` si el cliente recibe algo fuera de la política:

| Dominio | Servicios permitidos |
|---|---|
| `light`, `switch` | `turn_on`, `turn_off`, `toggle` |
| `fan` | `turn_on`, `turn_off`, `toggle`, `set_percentage` |
| `climate` | `set_temperature`, `set_hvac_mode`, `turn_on`, `turn_off` |
| `media_player` | `turn_on`, `turn_off`, `volume_set`, `volume_mute`, `select_source`, `media_play`, `media_pause`, `media_stop` |
| `scene` | `turn_on` |

- `entityId` es **obligatorio** y debe empezar con `<dominio>.` (no hay llamadas a todo un dominio).
- `data`: objeto plano de hasta 10 claves `^[a-z_]{1,32}$` con valores string/number/boolean; se
  rechazan las claves de destino `entity_id`, `device_id`, `area_id`, `floor_id`, `label_id`
  (sin distinguir mayúsculas) y `__proto__`/`constructor`/`prototype` a cualquier profundidad.
- **Los scripts no se exponen en L1**: un script puede hacer cualquier cosa (abrir cerraduras,
  desarmar alarmas). Solo existe `home.run_script` (L2, admin, aprobación + re-autenticación).
  `lock`, `alarm_control_panel`, `shell_command`, `homeassistant`, etc. no son alcanzables.

**Agregar una herramienta:** crear la clase (`@Injectable`, implementa `ToolDefinition`), su DTO y
su schema; registrarla en `providers` y en el `inject` de `TOOL_DEFINITIONS` en
[tools.module.ts](./src/tools/tools.module.ts); tests de su ejecutor. Las acciones sobre el host
(Fase 8) se implementan como herramientas `L2` que piden al agente de host un id de su catálogo
estático, nunca un comando. Única lectura de host: `gaming.status` (`L0`, solo `admin`, `personal`),
que consulta `gaming:status` (`systemctl is-active jarvis-gaming.service`) y devuelve `{ active, state }`.

### ApprovalModule (`src/approvals`)

Decisión humana sobre invocaciones `L2` ([security-model.md §4](../../docs/architecture/security-model.md)).
Todo el controlador es **solo `admin`**.

```text
POST /tools/:id/invoke (L2) ─► invocación pending_approval + aprobación pending (vence en 10 min)
GET  /approvals/:id         ─► detalle + confirmation (firmada)
POST /auth/reauthenticate   ─► step-up (5 min)
POST /approvals/:id/approve ─► { confirmation } ─► approved (atómico) ─► auditoría ─► ejecución
```

| Control | Implementación |
|---|---|
| Confirmación firmada | [approval-signer.ts](./src/approvals/approval-signer.ts): `HMAC-SHA256` con una clave derivada de `SESSION_SECRET` (separada de la de sesiones) sobre `aprobación | invocación | herramienta | SHA-256(argumentos canónicos) | vencimiento`. Si cambia cualquiera (p. ej. alguien edita los argumentos en la base), la confirmación deja de valer. Solo se obtiene leyendo el detalle con sesión de admin: un "sí" en el chat, el modelo o una petición cross-site no pueden aprobar |
| Step-up | `@RequireRecentAuth()`: contraseña reingresada en los últimos 5 min (`403 reauthentication_required`) |
| Un solo uso | Transición atómica `pending → approved` condicionada a no vencida: aprobaciones repetidas o concurrentes → una gana, el resto `409`. La ejecución vuelve a reclamar la invocación (`pending_approval → running`) |
| Fail closed | Se audita `approval.approve` **antes** de ejecutar; si no se puede, la invocación queda `failed` (`audit_failed`) y no se ejecuta |
| Revalidación | Antes de ejecutar se comprueba que la herramienta siga registrada con el mismo nivel y que los argumentos guardados sigan siendo válidos |
| Vencimiento | 10 min. Barrido cada 60 s y al consultar: aprobación e invocación → `expired` (auditado `approval.expire`). Aprobar o rechazar una vencida → `410 approval_expired` |
| Rechazo | Sin step-up ni confirmación (no ejecuta nada): aprobación e invocación → `rejected` |
| Origen | La invocación guarda `source` (`user`/`llm`) y el detalle lo muestra; el origen no cambia los requisitos para aprobar |

| Método | Ruta | Descripción |
|---|---|---|
| `GET` | `/api/v1/approvals?status=` | Por estado (por defecto `pending`), más nuevas primero (hasta 100) |
| `GET` | `/api/v1/approvals/:id` | Detalle con herramienta, argumentos, solicitante, origen y `confirmation` (solo si está pendiente) |
| `POST` | `/api/v1/approvals/:id/approve` | `{ confirmation, note? }` + step-up → `200 { approval, result }` |
| `POST` | `/api/v1/approvals/:id/reject` | `{ note? }` → `200` |

Pendiente: aviso por ntfy de cada acción L2 (llega con `NotificationModule`) y TOTP para admin
(Fase 8, requisito antes de habilitar acciones L2 reales sobre el host). Con un solo admin, quien
pide y quien aprueba puede ser la misma persona: el step-up y la confirmación firmada siguen siendo obligatorios.

### SystemModule (`src/system`)

| Método | Ruta | Auth | Respuesta |
|---|---|---|---|
| `GET` | `/api/health` | No | `200 { "status": "ok", "uptimeSeconds": number }` |
| `GET` | `/api/health/ready` | No | `200 { "status": "ok", "checks": { "database": "up" } }` o `503` con `"unavailable"` / `"down"` |
| `GET` | `/api/v1/system/status` | Sesión | Estado del servidor (ver abajo). También como herramienta L0 `homelab.status` |
| `GET` | `/api/v1/system/backups` | Sesión | Último backup exitoso del host (ver abajo). Misma información que la sección `backups` del estado |
| `GET` | `/api/v1/system/containers/:name/logs` | `admin` | Logs recientes (secretos redactados) de un contenedor `jarvis-*` vía `docker-socket-proxy` (L0, auditado; `homelab.container_logs`) |
| `GET` | `/api/v1/system/adguard` | `admin` | Estadísticas DNS de AdGuard Home (solo lectura; `ADGUARD_BASE_URL`, `homelab.adguard_stats`) |
| `GET` | `/api/v1/system/endpoints` | Sesión | Conectividad y latencia de los servicios internos configurados (`homelab.endpoints_health`) |
| `GET` | `/api/v1/system/metrics/history` | Sesión | Histórico de `metric_samples` (1–336 h) y anomalías determinísticas (`homelab.metrics_history`) |

- **Liveness** (`/api/health`, healthcheck del contenedor): no consulta dependencias, para que una
  dependencia caída no reinicie la API en bucle.
- **Readiness** (`/api/health/ready`): `SELECT 1` con timeout de 2 s. El detalle del error va solo
  al log, nunca a la respuesta.

**Estado del servidor** ([system-status.service.ts](./src/system/system-status.service.ts)). Solo
lectura: no existe ninguna operación que cambie algo. Cada sección se obtiene por separado y, si su
fuente falla o no está configurada, vale `{ available: false, reason }` (nunca datos inventados).
Cache de 5 s.

| Sección | Fuente | Notas |
|---|---|---|
| `host` | `os` + `/proc/meminfo` (`MemAvailable`) + `/sys/fs/cgroup/memory.max` | El contenedor comparte el kernel: uptime, carga, CPUs y memoria son del **host**; `api` = RSS de la API contra su `mem_limit` |
| `disks` | `statfs` de `SYSTEM_DISK_PATHS` | Por defecto `/` (overlay del contenedor = disco de `/var/lib/docker`, el M.2). `/srv/data` y `/srv/backup` **no** se montan en la API (le darían acceso a los datos): su uso llega con el agente de host (Fase 8) |
| `database` | Readiness | |
| `containers` | `docker-socket-proxy` vía `IntegrationModule` | Solo `GET /containers/json`; se exponen nombre, imagen, estado, salud y labels de Compose (sin env, mounts ni comandos) |
| `ollama` | `GET /api/ps` | Modelos cargados y VRAM que usan |
| `gpu` / `hardware` / `smart` | `HARDWARE_STATUS_PATH` y `SMART_STATUS_PATH` | Telemetría en vivo escrita por los timers del host (rol Ansible `monitoring`: GPU RTX 2060, temperaturas, CPU/RAM/discos y SMART de los 4 discos) |
| `backups` | `BACKUP_STATUS_PATH` | Igual que `GET /system/backups` |

Contrato OpenAPI: cada sección es una clase concreta (`HostSectionDto`, `DisksSectionDto`,
`DatabaseSectionDto`, `ContainersSectionDto`, `OllamaSectionDto`, `GpuSectionDto`,
`BackupStatusDto`) con `available` obligatorio, `reason` solo si `available=false` y el resto de
los campos solo si `available=true` ([system-status.dto.ts](./src/system/system-status.dto.ts)).

`status` es `degraded` si hay advertencias: base caída, disco ≥ 90 %, API ≥ 90 % de su límite de
memoria, contenedor `unhealthy`, contenedor de un stack `jarvis-*` detenido, Ollama inaccesible,
último backup exitoso con más de 36 h. Un archivo de backup ausente **no** advierte (desarrollo,
rol `backup` sin aplicar): se ve como `backups.available=false`.

**Estado de backups** ([backup-status.service.ts](./src/system/backup-status.service.ts)). Lee el
JSON que escribe `jarvis-backup` en el host
([plantilla](../../infra/ansible/roles/backup/templates/jarvis-backup.sh.j2)):
`{"status":"ok","last_success_utc":"…Z","repository":"/srv/backup/restic","snapshot_count":N}`.
El script solo lo escribe tras una corrida exitosa: un backup fallido se detecta por antigüedad
(`stale` > 36 h). Lectura acotada (≤ 4 KB, solo archivo regular, `O_NONBLOCK`), `JSON.parse` seguro
y **lista blanca** de campos validados (`status`, `lastSuccessAt`, `repository`, `snapshotCount`);
campos desconocidos se descartan y cualquier campo inválido invalida el archivo. Derivados:
`ageSeconds` y `stale`. Ausente, ilegible, demasiado grande o inválido →
`{ available: false, reason }` con motivo genérico (sin ruta, contenido ni stack). `repository` (ruta
del host) solo se muestra a `admin`; para otros roles es `null` (en `GET /system/backups`,
`GET /system/status` y la herramienta `homelab.status`).

### IntegrationModule (`src/integrations`)

Clientes de servicios del homelab detrás de interfaces. Hoy: `DockerReadClient`
([docker-read-client.ts](./src/integrations/docker/docker-read-client.ts)), implementado por
[docker-socket-proxy.client.ts](./src/integrations/docker/docker-socket-proxy.client.ts): solo `GET`,
timeout 3 s, máximo 200 contenedores. La API **no** monta `docker.sock`; el proxy corre con
`CONTAINERS=1`, `INFO=1`, `POST=0` (verificado: `POST /containers/:id/restart` y `GET /images/json`
responden `403`). Además (Wave 2, pendiente de despliegue y verificación en el host):
[searxng.client.ts](./src/integrations/search/searxng.client.ts),
[ha.client.ts](./src/integrations/home-assistant/ha.client.ts) (lista permitida por dominio y
servicio, nunca registra `HA_TOKEN`) y [ntfy.client.ts](./src/integrations/notify/ntfy.client.ts).
Próximo: agente de host (Fase 8).

### ProfileModule (`src/profile`)

Datos personales por usuario (ADR-0007): solo se inyectan en prompts de modelos **locales**.
Cada usuario ve y modifica únicamente lo suyo; los cambios se auditan con `metadata.via`
(`user` desde la UI/API, `assistant` desde una herramienta).

| Método | Ruta | Descripción |
|---|---|---|
| `GET` | `/api/v1/profile` | Perfil (`timezone`, `locale`, `bio`, `routines`, `preferences`); valores por defecto si no existe |
| `PUT` | `/api/v1/profile` | Actualiza (zona IANA y locale BCP 47 validados; textos ≤ 4000) |
| `GET` | `/api/v1/profile/memories` | Recuerdos (`category?`, `kind?`, `status?`, `project?`, `q?`; por defecto `status=active`) |
| `GET` | `/api/v1/profile/memories/search` | Búsqueda híbrida FTS + `pgvector` (`q`, `category?`, `kind?`, `project?`, `includeOutdated?`, `limit?`) |
| `POST` | `/api/v1/profile/memories` | `{ content (≤ 500), category?, kind?, project?, sourceDetail?, supersedesId? }` → máx. 200 activos (400 total); devuelve `potentialConflicts` si hay similares |
| `PATCH` | `/api/v1/profile/memories/:id` | `{ content?, category?, kind?, status?, project? }` |
| `DELETE` | `/api/v1/profile/memories/:id` | `204` |
| `GET` | `/api/v1/profile/knowledge` | Documentos indexados en RAG local (`project?`) |
| `GET` | `/api/v1/profile/knowledge/search` | Búsqueda híbrida en `knowledge_chunks` (`q`, `project?`, `limit?`) |
| `POST` | `/api/v1/profile/knowledge` | `{ title, content (≤ 32 KB), project?, sourceType?, sourceKey? }` → fragmenta e indexa |
| `DELETE` | `/api/v1/profile/knowledge` | Query: `sourceType`, `sourceKey` → `204` |
| `GET` | `/api/v1/profile/reminders` | Recordatorios (`status?`) |
| `POST` | `/api/v1/profile/reminders` | `{ title (≤ 200), notes? (≤ 1000), dueAt (ISO 8601) }` → máx. 100 pendientes |
| `PATCH` | `/api/v1/profile/reminders/:id` | `{ title?, notes?, dueAt?, status? }`. Cambiar `dueAt` o reabrir (`pending`) vuelve a habilitar su notificación (`notified_at = NULL`) |

### ProductivityModule (`src/productivity`)

Productividad personal aislada por usuario (Stage 5). Todas las herramientas (`productivity.*`)
son `personal: true` (nunca se exponen a proveedores cloud).

| Método | Ruta | Descripción |
|---|---|---|
| `GET` | `/api/v1/productivity/agenda` | Agenda unificada (`days?` 1–30): tareas vencidas, próximas/prioritarias, recordatorios pendientes y eventos de Google Calendar (HA) |
| `GET` / `POST` / `PATCH` / `DELETE` | `/api/v1/productivity/projects` (`/:id`) | CRUD de proyectos personales con conteo de tareas abiertas y notas |
| `GET` / `POST` / `PATCH` / `DELETE` | `/api/v1/productivity/tasks` (`/:id`) | CRUD de tareas (`todo`/`in_progress`/`done`/`cancelled`, prioridad, vencimiento, vínculo a proyecto) |
| `GET` / `POST` / `PATCH` / `DELETE` | `/api/v1/productivity/notes` (`/:id`) | CRUD de notas Markdown con etiquetas; **se indexan automáticamente en `knowledge_chunks` (RAG local)** |

### VoiceModule (`src/voice`)

STT/TTS y wake word 100 % locales vía protocolo Wyoming (TCP) contra faster-whisper, Piper y
openWakeWord (stack `ai`, perfil `voice`/`wakeword`), más el satélite manos libres del host
([ADR-0027](../../docs/decisions/0027-handsfree-voice-satellite-and-local-usb-vision.md)).

| Método | Ruta | Descripción |
|---|---|---|
| `GET` | `/api/v1/voice/status` | `{ sttConfigured, ttsConfigured, wakeWordConfigured, satelliteConfigured, visionConfigured }` |
| `POST` | `/api/v1/voice/transcribe` | `{ audioBase64 (WAV PCM 16 bit), language? }` → `{ text }` (JSON hasta 4 MB) |
| `POST` | `/api/v1/voice/synthesize` | `{ text (1–1000) }` → `{ audioBase64, mimeType: "audio/wav" }` |
| `POST` | `/api/v1/voice/satellite/turn` | **Solo loopback** (bloqueado `404` en Caddy). Header `X-Voice-Satellite-Secret` (fail-closed `503`). `{ audioBase64, language?, conversationId? }` → stream **NDJSON** (`transcript`, `audio` por oración, `done`) sobre una conversación `sensitive` (JSON hasta 4 MB) |

Límite: 10 pedidos por minuto, por usuario y por endpoint (`transcribe` y `synthesize` por
separado) → `429 { code: "rate_limited" }` ([voice-rate-limit.guard.ts](./src/voice/voice-rate-limit.guard.ts)).
Para `satellite/turn`, 20 pedidos/min por IP ([voice-satellite-secret.guard.ts](./src/voice/voice-satellite-secret.guard.ts)).
La visión USB local (`vision.analyze_snapshot`, L0 `admin`, `personal: true`) usa `VISION_SNAPSHOT_URL`,
`VISION_SNAPSHOT_SECRET` y `VISION_OLLAMA_MODEL` y se pausa automáticamente durante Gaming Mode.

### AutomationModule (`src/automation`)

Trabajos en segundo plano ([automation.service.ts](./src/automation/automation.service.ts)),
solo lectura + notificaciones (nunca ejecutan acciones L2/L3). Desactivables con
`AUTOMATION_ENABLED=false`; requieren `NTFY_BASE_URL`. Primera pasada 30 s después de arrancar.

| Trabajo | Frecuencia | Qué hace |
|---|---|---|
| Recordatorios vencidos | 1 min | Recordatorios `pending` con `due_at <= ahora` y `notified_at IS NULL` (lotes de 20, más antiguos primero). Tras un envío exitoso guarda `notified_at` (con guarda `notified_at IS NULL` y mismo `due_at`): cada recordatorio se notifica una vez, también tras reiniciar, y los viejos ya notificados no bloquean a los nuevos |
| Salud del homelab | 15 min | Advertencias de `GET /system/status` y anomalías detectadas sobre `metric_samples`; avisa solo las nuevas (deduplicación en memoria: tras reiniciar se reenvían las activas) |
| Muestras de métricas | 5 min | Guarda una fila compacta en `metric_samples` (CPU, RAM, discos, GPU, temperaturas, contenedores y cantidad de avisos) y poda datos > 14 días ([ADR-0014](../../docs/decisions/0014-minimal-observability.md)) |
| Resumen matutino | 15 min (envía una vez por día) | A la hora `MORNING_BRIEFING_HOUR` en la zona del perfil del **primer admin** (por fecha de alta; sin perfil → `America/Argentina/Buenos_Aires`): recordatorios pendientes de admins, eventos de las **próximas 24 h** de **todos** los calendarios `calendar.*` de Home Assistant (etiquetados con el nombre del calendario cuando hay más de uno) y alertas del servidor. La marca "ya enviado hoy" es en memoria |

**Multiusuario y horario silencioso (Stage 6):** cada usuario puede configurar su `ntfyTopic`
personal y su franja `quietHoursStart`/`quietHoursEnd` en `PUT /api/v1/profile`. Los recordatorios
y automatizaciones (`GET/POST/PATCH/DELETE /api/v1/automations`, `POST /:id/run`, `GET /:id/runs`,
tools `automation.*`) solo ejecutan acciones seguras L0/L1, respetan el horario silencioso en
ejecuciones programadas y las aprobaciones L2 notifican al tópico por defecto y a los tópicos
personales de los `admin` activos.

## Tests

| Archivo | Tipo | Cubre |
|---|---|---|
| `src/config/env.validation.spec.ts` | Unit | Valores por defecto, conversión de tipos, `DB_PASSWORD` obligatoria, rechazo de valores inválidos, el error no filtra valores |
| `src/system/health.service.spec.ts` | Unit | Readiness `up`, `down` por error y `down` por timeout |
| `src/audit/sanitize-metadata.spec.ts` | Unit | Detección de claves secretas (y falsos positivos), redacción anidada, valores no JSON, ciclos, límites de tamaño |
| `src/audit/audit.service.spec.ts` | Unit | Rechazo de nombres de acción inválidos sin escribir, mapeo del actor, IP inválida descartada, errores propagados |
| `src/audit/dto/list-audit-events.query.dto.spec.ts` | Unit | Validación de filtros, `limit`, cursor y propiedades no permitidas |
| `src/auth/session-token.spec.ts` | Unit | Tokens de 256 bits, formato, HMAC dependiente del secreto |
| `src/auth/password.service.spec.ts` | Unit | Hash argon2id con parámetros OWASP, verificación, hash corrupto no lanza |
| `src/auth/login-rate-limiter.spec.ts` | Unit | Bloqueo por usuario (aunque no exista) y por IP, fin de ventana, reseteo tras éxito |
| `src/auth/guards/guards.spec.ts` | Unit | CSRF por método y valor, roles, ventana de re-autenticación |
| `test/auth.int-spec.ts` | Integración | Login con cookie endurecida y solo HMAC en la base; mismo 401 para usuario inexistente y contraseña incorrecta (auditados, sin contraseña); bloqueo tras 5 fallos; usuario deshabilitado; logout revoca; sesiones expiradas/inactivas; CSRF con sesión válida; step-up; `/audit` solo admin |
| `src/ai/stream-utils.spec.ts` | Unit | Líneas partidas entre fragmentos y UTF-8 cortado; timeouts de primer fragmento, inactividad y total; cancelación externa y del consumidor abortan la petición |
| `src/ai/providers/ollama.provider.spec.ts` | Unit (HTTP real en loopback) | Streaming NDJSON y cuerpo enviado, 404 → `model_not_found`, conexión rechazada → `unavailable`, error a mitad del stream, stream truncado, timeout, listado de modelos |
| `src/ai/providers/openai-compatible.provider.spec.ts` | Unit (HTTP real en loopback) | SSE con uso final, header `Authorization`, costo; 401 sin devolver el cuerpo (la clave no aparece); limpieza de claves en otros errores; 429 |
| `src/ai/llm-router.spec.ts` | Unit | Proveedor por defecto, elección explícita, **sensible nunca a cloud**, proveedor desconocido, validación al arrancar |
| `src/ai/semaphore.spec.ts` | Unit | Cola, `busy` por timeout, cancelación en cola, liberación idempotente |
| `src/ai/ai.service.spec.ts` | Unit | Eventos y métrica de éxito; error registrado; corte del consumidor → aborta y registra `cancelled`; límite por usuario; presupuesto agotado y contexto sensible **sin llamar** al proveedor cloud; costo; `busy` |
| `test/ai.int-spec.ts` | Integración | Agregados de `llm_usage` por mes (meses anteriores no cuentan para el presupuesto); `/ai/providers` sin secretos; errores de proveedor con `code`; `/ai/usage` y `/ai/usage/timeseries` solo admin; serie por día y por hora (`to` exclusivo, errores, costo, latencia media) y rechazos `400` |
| `test/ollama.live-spec.ts` | Live (opcional) | Contra Ollama real: modelo instalado, streaming con tokens, modelo inexistente, cancelación. No mide rendimiento (eso es el benchmark de la Fase 3) |
| `src/chat/chat-context.spec.ts` | Unit | Orden del contexto, se excluyen mensajes `system`/`tool` guardados, presupuesto de caracteres y de mensajes, título, formato SSE |
| `test/chat.int-spec.ts` | Integración (PostgreSQL + proveedores falsos por HTTP real) | Stream completo y persistencia (mensajes con `status`, título, uso); historial en el contexto; aislamiento entre usuarios (404, también en `…/generation/*`) y validación sin guardar nada; **conversación sensible nunca llega al proveedor cloud** (0 pedidos) y la estándar sí; sensibilidad de un solo sentido (API + trigger); error del proveedor como evento SSE y fila `error`; **desconexión no aborta** (sigue `streaming`, visible en listado/detalle), reanudación con reenvío, cancelación (aborta el proveedor, uso `cancelled`, parcial guardado como `cancelled`), `204` sin generación; `409 generation_in_progress`; listado, paginación y archivado |
| `src/tools/tool-registry.spec.ts` | Unit | Cada invariante rechaza la definición inválida (id, L3, read≠L0, write=L0, L2 abierto a members, schema abierto, schema ≠ DTO); duplicados; filtro por rol; las herramientas incluidas cumplen todo |
| `test/tools.int-spec.ts` | Integración (con herramientas de prueba L1/L2) | Listado por rol; ejecución L0 guardada y auditada; argumentos inválidos (faltantes, extra, tipo, largo, array) sin ejecutar; prototype pollution (descartado por HTTP y rechazado para llamadores internos); fuera de lista y rol insuficiente auditados; **L2 nunca se ejecuta** (`pending_approval` + aprobación); L1 auditada antes y después; timeout, error (sin filtrar detalles) y resultado demasiado grande; invocaciones visibles solo para su dueño/admin; herramientas incluidas con base real |
| `src/approvals/approval-signer.spec.ts` | Unit | JSON canónico; la confirmación verifica solo para el mismo sujeto (otra aprobación, invocación, herramienta, argumentos o vencimiento la invalidan); otro secreto y tokens mal formados |
| `test/approvals.int-spec.ts` | Integración | Camino completo (detalle → step-up → aprobar → ejecuta una vez, auditoría en orden); sin step-up `403`; confirmación faltante, falsa o de otra aprobación sin ejecutar (auditado); argumentos alterados en la base invalidan la confirmación; **aprobaciones concurrentes: una sola ejecución**; vencida `410`; barrido periódico; rechazo sin ejecutar; solo admin y CSRF |
| `src/system/host-metrics.spec.ts` | Unit | `MemAvailable` (no `MemFree`), límite cgroup (`max` = sin límite), cálculo de disco como `df`, fallback sin `/proc` |
| `src/integrations/docker/docker-socket-proxy.client.spec.ts` | Unit (HTTP real en loopback) | Solo `GET /containers/json?all=1`; campos mínimos (labels arbitrarios, mounts y comandos no salen); `403`/`500`/inaccesible → no disponible; salud desde el estado |
| `src/system/system-status.service.spec.ts` | Unit | Todo sano → `ok`; cada advertencia (base, disco, contenedor unhealthy o detenido, Ollama, backup viejo); contenedores ajenos detenidos y backup ausente no alertan; fuentes caídas o sin configurar no rompen el resto ni filtran el error; cache |
| `src/system/backup-status.service.spec.ts` | Unit (archivos temporales reales) | Formato exacto del script del host; lista blanca (campos extra y `__proto__` descartados); JSON inválido y cada campo inválido; límite de tamaño; solo la ruta configurada; `stale` a las 36 h y fecha futura; `ENOENT`/`EACCES`/`EISDIR`/otros sin filtrar ruta, stack ni contenido |
| `src/ai/usage.service.spec.ts` | Unit | Rango por defecto, límite derivado, zonas horarias, `from ≥ to` y rango máximo por granularidad (sin consultar la base); SQL con todos los valores como parámetros (`$n`); filtro de proveedor opcional; mapeo y redondeo de puntos |
| `src/ai/dto/usage-timeseries.query.dto.spec.ts` | Unit | Fechas válidas, fecha-hora sin zona, fechas imposibles, granularidad, `provider` y propiedades no permitidas |
| `test/system.int-spec.ts` | Integración (PostgreSQL + proxy falso) | Requiere sesión; agrega host real, disco, base, contenedores y lo no disponible; advertencias; solo `GET` al proxy; herramienta `homelab.status` |
| `test/health.e2e-spec.ts` | E2E | `/api/health` sin auth, sin `X-Powered-By`, `X-Request-Id` del servidor, contrato OpenAPI (incluye secciones tipadas del estado, `/system/backups` y `/ai/usage/timeseries`), 404, OpenAPI deshabilitable, readiness `503` sin base; borde de auth: 401 sin sesión o con cookie mal formada, 403 sin CSRF, 400 por cuerpo inválido |
| `test/audit.int-spec.ts` | Integración | Evento saneado con `requestId`; `UPDATE`/`DELETE`/`TRUNCATE` (SQL y Prisma) rechazados sin cambiar la fila; paginación sin huecos ni duplicados; filtros |
| `test/persistence.int-spec.ts` | Integración | Sin drift entre esquema y migraciones; conversación + mensajes (cascade); usernames únicos; no se borra un usuario con historial; **`L3` no representable en la base**; una aprobación por invocación; auditoría sin FK |
| `test/readiness.int-spec.ts` | Integración | `/api/health/ready` → `200` con PostgreSQL real |
| `test/body-limit.e2e-spec.ts` | E2E | Cuerpo JSON > 100 kB → `413` en rutas comunes (incluida `/voice/synthesize`); `/voice/transcribe` acepta 1 MB (llega al guard de sesión, `401`) y rechaza > 4 MB |
| `src/voice/voice-rate-limit.guard.spec.ts` | Unit | 10 pedidos/min por usuario y endpoint, luego `429 rate_limited`; contadores separados |
| `src/tools/builtin/wave2-tools.spec.ts` | Unit | Invariantes de las herramientas Wave 2; todas las `home.*` son `personal`; `home.call_service` rechaza dominio `script`, servicios fuera de la lista, `entityId` faltante o de otro dominio, claves de destino/anidadas/inválidas en `data` (DTO y cliente, sin llamar a HA); `home.run_script` L2 solo admin; SearXNG y ntfy |
| `src/chat/chat.service.spec.ts` | Unit | Bucle de herramientas; contexto y herramientas personales (incluidas todas las `home.*` reales) nunca van a un proveedor cloud; generación en segundo plano: filas `user` + `assistant pending` ordenadas, desconexión sin abort con respuesta completa guardada, cancelación (proveedor abortado, parcial `cancelled`, también entre herramientas), reanudación (reenvío fusionado + deltas en vivo), detalle con texto en vivo, error del proveedor guardado, `409 generation_in_progress`, `429 too_many_generations`, `409 conversation_archived`, rechazo previo sin guardar nada |
| `src/chat/chat-generation.spec.ts` | Unit | Log compacto y reenvío, liberación antes del evento final, suscriptor que falla aislado, solo `cancel()` aborta |
| `src/chat/chat-generation.sse.spec.ts` | Unit | Desconexión del cliente no cancela; reenvío + en vivo hasta `done`; generación ya terminada |
| `src/chat/assistant-message.writer.spec.ts` | Unit | *Throttling* por tiempo y por caracteres, `checkpoint` antes de herramientas, escritura final última y truncado, fallo parcial tolerado |
| `src/chat/chat-generation-recovery.service.spec.ts` | Unit | Al arrancar marca `pending`/`streaming` previos como `error interrupted`; base caída no impide arrancar |
| `src/automation/automation.service.spec.ts` | Unit | Recordatorio notificado una vez con `notifiedAt` persistido (también con otra instancia); sin inanición con 25 vencidos ya notificados; reintento si falla el envío; solo admins; resumen en la zona del perfil del admin y sin datos de members |
| `src/profile/profile.service.spec.ts` | Unit | Locale, límites con bloqueo por usuario, origen auditado; `notifiedAt` se limpia al cambiar `dueAt` o reabrir |

**Integración:** [postgres.global-setup.ts](./test/support/postgres.global-setup.ts) levanta un
contenedor `postgres:17.12-trixie` (misma imagen que Compose) con datos en `tmpfs`, puerto
aleatorio en `127.0.0.1` y contraseña aleatoria, aplica las migraciones reales con
`prisma migrate deploy` y lo detiene al terminar (`--rm`). No hay `DROP`/`TRUNCATE`: la base
desaparece con el contenedor. Los tests usan datos únicos (UUID) en lugar de limpiar tablas.

`configureApp()` ([configure-app.ts](./src/bootstrap/configure-app.ts)) se comparte entre
`main.ts` y los e2e: los tests usan el mismo prefijo, versionado, validación y OpenAPI que producción.
