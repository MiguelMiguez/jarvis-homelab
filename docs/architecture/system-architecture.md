# Arquitectura del sistema

> Estado (2026-12-25): **desplegado y verificado en `jarvis`** (15 contenedores Docker saludables
> en los stacks `core`, `ai`, `home`, `notify`, `media` y `dns`; `cameras` sigue siendo futuro).
> Las cifras de RAM/VRAM reflejan límites ajustados en operación real (ver §5 y [roadmap](../roadmap.md)).

## 1. Vista de contexto

```mermaid
flowchart LR
  subgraph Usuarios
    U1[Owner<br/>navegador / celular]
    U2[Familia]
  end
  subgraph Casa[Red doméstica - router ISP]
    SRV[(Servidor JARVIS)]
    IOT[Dispositivos IoT / cámaras]
    TV[TV / clientes LAN]
  end
  CLOUD[Proveedores LLM cloud<br/>opcional]
  TS[Tailscale<br/>coordinación]
  NTFY[Teléfono con app ntfy]

  U1 -- Tailscale (WireGuard) --> SRV
  U2 -- Tailscale / LAN --> SRV
  SRV -- LAN --> IOT
  TV -- LAN (solo multimedia, futuro) --> SRV
  SRV -- HTTPS saliente --> CLOUD
  SRV -. control plane .- TS
  SRV -- push --> NTFY
```

## 2. Vista de contenedores (despliegue)

```mermaid
flowchart TB
  subgraph Host[Ubuntu Server 26.04 - host]
    CADDY[Caddy<br/>systemd, TLS ts.net]
    TSD[tailscaled]
    AGENT[jarvis-agent<br/>systemd, catálogo de acciones<br/>Fase 8]
    RESTIC[restic + pg_dump<br/>systemd timers]
    subgraph core[stack: core]
      API[jarvis-api<br/>NestJS]
      PG[(PostgreSQL)]
      DSP[docker-socket-proxy<br/>solo lectura]
    end
    subgraph ai[stack: ai]
      OLL[Ollama<br/>GPU]
      STT[wyoming-faster-whisper<br/>GPU]
      TTS[wyoming-piper<br/>CPU]
      SX[SearXNG<br/>búsqueda local]
    end
    subgraph home[stack: home]
      HA[Home Assistant<br/>network_mode: host]
    end
    subgraph notify[stack: notify]
      NT[ntfy]
    end
    subgraph media[stack: media]
      JF[Jellyfin]
      ARR[Radarr / Sonarr / Prowlarr / qBittorrent]
    end
    subgraph dns[stack: dns]
      AG[AdGuard Home<br/>tailscale0:53]
    end
    subgraph cameras[stack: cameras - futuro]
      FR[Frigate]
    end
  end

  CADDY -->|/ estáticos web| WEB[(build React)]
  CADDY -->|/api| API
  CADDY --> HA
  CADDY --> NT
  CADDY --> JF
  CADDY --> AG
  API --> PG
  API --> OLL
  API --> STT
  API --> TTS
  API --> SX
  API --> HA
  API --> NT
  API --> JF
  API --> ARR
  API --> DSP
  API -.->|unix socket| AGENT
  HA --> STT
  HA --> TTS
  HA -.-> OLL
  RESTIC --> PG
```

### Stacks Compose

| Stack | Servicios | Motivo de agrupación |
|---|---|---|
| `core` | `api`, `postgres`, `docker-socket-proxy` | Ciclo de vida de la aplicación JARVIS |
| `ai` | `ollama`, `whisper`, `piper`, `searxng` | IA local, voz y búsqueda web privada |
| `home` | `homeassistant` | Debe seguir funcionando aunque JARVIS falle |
| `notify` | `ntfy` | Independiente: avisa incluso si `core` está caído |
| `media` | `jellyfin`, `radarr`, `sonarr`, `prowlarr`, `qbittorrent` | Multimedia y automatización *arr (ADR-0018) |
| `dns` | `adguardhome` | DNS y bloqueo de anuncios solo en `tailscale0` (ADR-0021) |
| `cameras` (futuro) | `frigate` | Compite por VRAM/CPU; se habilita solo con cámaras compradas |

Implementación, profiles, redes y volúmenes: [`infra/compose/README.md`](../../infra/compose/README.md).
Ningún servicio arranca sin profile explícito.

El frontend React se compila a estáticos y lo sirve Caddy directamente (sin contenedor
Node en ejecución). Mismo origen para web y `/api` → sin CORS.

Caddy, tailscaled, restic y el agente corren en el **host** (no en Docker): necesitan el
socket de tailscaled, acceso a discos o privilegios de host, y así se evita montar sockets
sensibles en contenedores.

## 3. Backend: `jarvis-api` (NestJS, monolito modular)

Un único proceso, módulos por dominio, integraciones detrás de interfaces.
Implementación y documentación por módulo: [`apps/api/README.md`](../../apps/api/README.md).

| Módulo | Responsabilidad | Fase |
|---|---|---|
| `AuthModule` | Usuarios, sesiones (cookie httpOnly), roles, re-autenticación (step-up) | MVP |
| `ChatModule` | Conversaciones, mensajes, streaming SSE | MVP |
| `AIProviderModule` | Puerto `LlmProvider`; adaptadores `ollama` y cloud (abstracto/extensible); router por política; límites de consumo y métricas | MVP |
| `AgentModule` | Bucle acotado de tool calling (máximo de pasos, sin autonomía): el LLM propone, el servidor decide | MVP (básico) |
| `ToolsModule` | Registro tipado de tools (allowlist), validación de argumentos, nivel de riesgo, permisos, ejecución y registro de resultados | MVP |
| `ApprovalModule` | Solicitudes de aprobación para tools L2: objeto con expiración, aprobado fuera del chat y validado por el servidor | MVP (básico) |
| `AuditModule` | Registro inmutable (append-only) de acciones y tool calls | MVP |
| `SystemModule` | Healthcheck y estado del servidor (contenedores vía proxy RO, CPU/RAM/disco/GPU) — **solo lectura** | MVP |
| `SettingsModule` | Configuración persistida (proveedores habilitados, modelos por defecto, presupuestos) | MVP |
| `IntegrationModule` | Clientes de servicios del homelab: Home Assistant, docker-socket-proxy, agente de host (Fase 8) | Siguiente |
| `NotificationModule` | Puerto `Notifier`; adaptador `ntfy` | Siguiente |
| `voice` | Proxy a Wyoming STT/TTS para el navegador | Siguiente (no se implementa aún) |
| `automation` | Jobs programados (`@nestjs/schedule`) con estado en PostgreSQL | Siguiente (no se implementa aún) |

Equivalencia con nombres usados antes en esta documentación: `assistant` → `ChatModule` +
`AgentModule`; `llm` → `AIProviderModule`; `homelab` y `storage` → `SystemModule` (lectura)
+ `IntegrationModule` (clientes); `home` → `IntegrationModule` + tools de `ToolsModule`.

### Puerto de LLM (contrato conceptual)

```ts
interface LlmProvider {
  id: string;                       // 'ollama', 'openai', ...
  capabilities: { tools: boolean; vision: boolean; streaming: boolean };
  locality: 'local' | 'cloud';
  chat(req: ChatRequest, signal: AbortSignal): AsyncIterable<ChatChunk>;
  listModels(): Promise<ModelInfo[]>;
}
```

El `LlmRouter` elige proveedor según: preferencia del usuario, sensibilidad de los datos
(contexto con datos del hogar/cámaras ⇒ solo `local`), disponibilidad y presupuesto
mensual cloud. Si el proveedor cloud falla, **no** reenvía automáticamente datos
sensibles a otro proveedor cloud.

### Tools del asistente

Cada tool declara su nivel de privilegio (ver [security-model](./security-model.md)). Contrato,
invariantes y flujo de invocación: [apps/api/README.md › ToolsModule](../../apps/api/README.md).

| Tool | Nivel | Estado | Ejemplo |
|---|---|---|---|
| `system.api_health`, `system.current_time` | L0 | Implementada (live) | "¿Está bien la API?" / "¿Qué hora es?" |
| `ai.list_providers`, `ai.my_usage` | L0 | Implementadas (live) | "¿Qué modelos hay?" / "¿Cuánto usé este mes?" |
| `homelab.status` | L0 | Implementada (live: host, discos, base, contenedores, Ollama, GPU, hardware/SMART y backups) | "¿Cómo está el servidor?" |
| `web.search` | L0 | Implementada (live, SearXNG) | "Buscá novedades de…" |
| `memory.*` / `reminder.*` | L0 / L1 | Implementadas (live, personales) | "Recordame…" / "Anotá que…" |
| `home.list_entities`, `home.get_state`, `home.calendar_events` | L0 | Implementadas (live; `calendar_events` consulta todos los calendarios por defecto) | "¿Qué tengo en mi calendario esta semana?" |
| `home.call_service` (dominios permitidos) | L1 | Implementada (live) | "Apagá la luz del living" |
| `home.calendar_create_event` | L1 (`admin`) | Implementada (live desde `0.7.2`) | "Agendame vacaciones del 16 al 24 de enero" |
| `home.run_script` | L2 (`admin`) | Implementada (live) | "Ejecutá el script modo cine" → confirmación |
| `notify.send` | L1 (`admin`) | Implementada (live, `ntfy`) | "Mandame una notificación de prueba" |
| `media.search`, `media.status` | L0 | Implementadas (live) | "¿Cómo van las descargas?" |
| `media.play_on_tv` | L1 | Implementada (live) | "Prendé el TV en Jellyfin" |
| `media.request` (`season` + `episodes` opcional) | L2 (`admin`) | Implementada (live `0.7.3`; polling `0.7.4` en rama) | "Bajá los capítulos 1, 2 y 3 de la T2 de From" |
| `gaming.status` | L0 (`admin`) | Implementada (live) | "¿Está activo el modo juego?" |
| `host.restart_service`, `host.backup_run`, `host.backup_check`, `host.apt_list_upgrades`, `gaming.start`, `gaming.stop` | L2 (`admin`) | Implementadas (live vía `jarvis-agent`) | "Reiniciá Home Assistant" → confirmación |
| formatear, borrar, shell, cambiar firewall | L3 | **No existe** (ni representable) | — |

### Modelo de datos inicial (PostgreSQL)

Esquema: [`apps/api/prisma/schema.prisma`](../../apps/api/prisma/schema.prisma). Tablas en
`snake_case` plural; ids UUIDv7.

| Tabla | Estado | Notas |
|---|---|---|
| `users`, `sessions` | Creada (migración TOTP aplicada en `0.7.0`) | Hash argon2id; campos TOTP cifrados (AES-256-GCM) y códigos de recuperación de un solo uso; sesiones revocables (HMAC-SHA256 del token); `reauthenticated_at` para step-up |
| `user_profiles`, `memories`, `reminders` | Creada | Perfil personal (zona horaria, locale, bio, rutinas), recuerdos y recordatorios por usuario con `notified_at` |
| `conversations`, `messages` | Creada | Mensajes con proveedor/modelo usado y tokens. Conversación con `sensitivity` (`standard`/`sensitive`, un solo sentido, impuesto por trigger). Borrar un usuario con conversaciones está restringido (FK `RESTRICT`) |
| `settings` | Creada | Clave/valor JSON no secreto (proveedores habilitados, modelos por defecto, presupuestos); claves API en `.env`, no en DB |
| `tool_invocations` | Creada | Tool, argumentos validados, nivel (`L0`–`L2`; **`L3` no existe en el enum**), estado, resultado |
| `approvals` | Creada | Una por invocación; estado, expiración, quién decidió |
| `audit_events` | Creada | Sin FK a usuarios. Append-only impuesto por triggers (rechazan `UPDATE`/`DELETE`/`TRUNCATE`) |
| `llm_usage` | Creada | Un registro por pedido a un LLM: proveedor, modelo, tokens, costo USD, latencias, resultado. Base del presupuesto cloud mensual y de las métricas |
| `job_run` | Futuro | Ejecuciones de jobs programados |
| `notification` | Futuro | Historial de avisos enviados |

Migraciones versionadas desde el inicio con Prisma ORM 7
([ADR-0023](../decisions/0023-orm-prisma.md)).

## 4. Flujos principales

### 4.1 Chat
1. Web → `POST /api/v1/conversations/:id/messages` (cookie de sesión + header CSRF).
2. `ChatModule` arma el contexto; `AiService` aplica límites y `LlmRouter` elige proveedor según
   la sensibilidad de la conversación. Los rechazos responden JSON antes de guardar nada.
3. Respuesta en streaming por **SSE** al navegador. La generación es un trabajo del servidor
   ([ADR-0025](../decisions/0025-chat-background-generation.md)): desconectarse **no** la aborta;
   se guarda progresivamente (`messages.status`), se reanuda con
   `GET …/generation/stream` y se detiene solo con `POST …/generation/cancel`.
4. Si el modelo pide una tool (incrementos siguientes): se valida nivel y rol; L0/L1 se ejecutan,
   L2 genera una solicitud de confirmación que el usuario aprueba en la UI (no en el chat de texto).

### 4.2 Voz (push-to-talk)
1. Navegador graba con `MediaRecorder` (requiere HTTPS → certificado ts.net).
2. `voice` envía audio a faster-whisper (Wyoming) → texto.
3. Texto entra al flujo de chat. Respuesta final → Piper → audio al navegador.
4. Wake word y satélites: futuro, vía Home Assistant Assist.

### 4.3 Acción administrativa (Fase 8)
1. Usuario/LLM solicita la herramienta L2 (p. ej. `homelab.request_action` con `restart:homeassistant`).
2. `ToolsModule` valida rol `admin` y argumentos, y **no ejecuta**: crea la invocación
   `pending_approval` y su aprobación (vence en 10 min). *(Implementado.)*
3. El admin abre la aprobación en la UI, se re-autentica (≤ 5 min) y aprueba con la confirmación
   firmada que ata herramienta + argumentos + vencimiento. Un solo uso; auditado antes de ejecutar. *(Implementado.)*
4. API envía `{actionId}` al agente por socket Unix. *(Fase 8.)*
5. Agente busca el ID en su catálogo estático, ejecuta el comando fijo, devuelve resultado. *(Fase 8.)*
6. Se registra en `audit_events` *(implementado)* y se notifica por ntfy *(pendiente, `NotificationModule`)*.

## 5. Presupuestos de recursos (estimados, a medir)

### RAM (16 GB)

| Componente | Estimado |
|---|---|
| Ubuntu + servicios del host | 1,0 GB |
| PostgreSQL (`shared_buffers` 512 MB) | 0,7–1,0 GB |
| jarvis-api | 0,3–0,5 GB |
| Ollama (memoria de host con modelo 100 % en GPU) | `mem_limit: 6g` (ajustado en producción; evitó OOM de `llama-server` con 4 GB) |
| faster-whisper + Piper | 0,7–1,2 GB (`whisper` 1,5 GB límite, `piper` 512 MB límite) |
| Home Assistant | 0,4–0,8 GB (límite 1 GB) |
| ntfy, AdGuard Home, SearXNG, Caddy, proxy | ~0,4–0,7 GB (`adguardhome` 256 MB, `searxng` 256 MB, `ntfy` 128 MB) |
| Jellyfin (activo) | `mem_limit: 3g` (ajustado en producción; evitó OOM de `ffmpeg` 4K HDR con 1,5 GB) |
| *arr + qBittorrent (activos) | ~0,5–0,8 GB reales (límites: radarr/sonarr/qbittorrent 512 MB, prowlarr 256 MB) |
| Frigate (futuro, 2–4 cámaras) | 1–2 GB |

Cada contenedor tendrá `mem_limit`. Swapfile de 4 GB en M.2 como red de seguridad.

### VRAM (12 GB)

| Consumidor | Estimado | Política |
|---|---|---|
| LLM 7–8B (`qwen3:8b` medido en `jarvis`) | ~7,7 GiB VRAM | `OLLAMA_MAX_LOADED_MODELS=1`, `OLLAMA_KEEP_ALIVE` corto |
| faster-whisper `small`/`medium` int8 | 1–2 GB | Modelo fijo |
| Frigate detector (futuro) | ~1 GB | Solo si hay cámaras |
| Jellyfin NVENC (futuro) | ~0,3 GB/stream | Limitar streams simultáneos |
| Margen | ≥ 1,5 GB | — |

Modelos de 13–14B (~9 GB) solo si no corren Frigate/transcodificación a la vez.
Un modelo que no entra en VRAM cae parcialmente a CPU y la latencia se degrada mucho
con 4 núcleos: se considera configuración no soportada.

## 6. Disposición de almacenamiento (resumen)

| Disco | Montaje | Contenido | Clase de dato |
|---|---|---|---|
| M.2 256 GB | `/`, `/var/lib/docker`, `/srv/appdata` | SO, imágenes, PostgreSQL, config HA | Crítico (en backup) |
| SSD SATA 120 GB | `/srv/fast` | Modelos Ollama/Whisper, cachés | Reproducible |
| HDD 1 TB | `/srv/data` | Multimedia, documentos, fotos, grabaciones | Mixto |
| HDD 500 GB | `/srv/backup` | Repositorio restic | Copia |

Detalle y protección contra formateos: [ADR-0003](../decisions/0003-disk-layout-and-storage-roles.md),
[ADR-0004](../decisions/0004-filesystem-and-storage-safety.md).

## 7. Actual vs futuro

| Capacidad | MVP | Siguiente | Futuro |
|---|:-:|:-:|:-:|
| Chat local (Ollama) | ✔ | | |
| Adaptador cloud | ✔ (apagado por defecto) | | |
| Login + roles | ✔ | | |
| Voz push-to-talk | | ✔ | |
| Home Assistant + tools | | ✔ | |
| Panel homelab (lectura) | | ✔ | |
| ntfy + jobs programados | | ✔ | |
| Acciones administrativas (catálogo) | | ✔ | |
| Jellyfin / Samba | | | ✔ |
| Frigate / cámaras | | | ✔ |
| Wake word / satélites | | | ✔ |
| RAG con pgvector | | | ✔ |
| Backup offsite / UPS | | | ✔ (recomendado pronto) |
