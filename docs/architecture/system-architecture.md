# Arquitectura del sistema

> Estado: **propuesta**. Nada de esto está implementado. Las cifras de RAM/VRAM son
> estimaciones a validar con mediciones reales (ver [roadmap](../roadmap.md)).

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
    end
    subgraph home[stack: home]
      HA[Home Assistant<br/>network_mode: host]
    end
    subgraph notify[stack: notify]
      NT[ntfy]
    end
    subgraph media[stack: media - futuro]
      JF[Jellyfin]
    end
    subgraph cameras[stack: cameras - futuro]
      FR[Frigate]
    end
  end

  CADDY -->|/ estáticos web| WEB[(build React)]
  CADDY -->|/api| API
  CADDY --> HA
  CADDY --> NT
  API --> PG
  API --> OLL
  API --> STT
  API --> TTS
  API --> HA
  API --> NT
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
| `ai` | `ollama`, `whisper`, `piper` | Comparten GPU; se reinician juntos sin tocar el core |
| `home` | `homeassistant` | Debe seguir funcionando aunque JARVIS falle |
| `notify` | `ntfy` | Independiente: avisa incluso si `core` está caído |
| `media` (futuro) | `jellyfin` | Carga pesada de disco/GPU, aislable |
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

| Módulo | Responsabilidad | Fase |
|---|---|---|
| `auth` | Usuarios, sesiones (cookie httpOnly), roles, re-autenticación (step-up) | MVP |
| `assistant` | Conversaciones, orquestación de prompts, streaming SSE, ejecución de tools | MVP |
| `llm` | Puerto `LlmProvider`; adaptadores `ollama`, `openai-compatible`, `anthropic`; router por política | MVP |
| `audit` | Registro inmutable (append-only) de acciones y tool calls | MVP |
| `voice` | Proxy a Wyoming STT/TTS para el navegador | Siguiente |
| `home` | Cliente REST/WebSocket de Home Assistant; tools de domótica | Siguiente |
| `homelab` | Estado de contenedores (vía proxy RO), GPU, sistema; solicitudes al agente | Siguiente |
| `storage` | Uso de discos, SMART, estado de backups — **solo lectura** | Siguiente |
| `automation` | Jobs programados del homelab (`@nestjs/schedule`) con estado en PostgreSQL | Siguiente |
| `notification` | Puerto `Notifier`; adaptador `ntfy` | Siguiente |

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

Cada tool declara su nivel de privilegio (ver [security-model](./security-model.md)):

| Tool | Nivel | Ejemplo |
|---|---|---|
| `homelab.status` | L0 | "¿Cómo está el servidor?" |
| `storage.usage` | L0 | "¿Cuánto espacio queda?" |
| `home.get_state` | L0 | "¿Está prendida la luz del living?" |
| `home.call_service` (dominios permitidos) | L1 | "Apagá la luz del living" |
| `homelab.request_action` (catálogo) | L2 | "Reiniciá Home Assistant" → confirmación |
| formatear, borrar, shell, cambiar firewall | L3 | **No existe** |

### Modelo de datos inicial (PostgreSQL)

| Entidad | Notas |
|---|---|
| `user`, `session` | Hash argon2id; sesiones revocables |
| `conversation`, `message` | Mensajes con proveedor/modelo usado y tokens |
| `provider_config` | Proveedores habilitados, modelos por defecto; claves en `.env`, no en DB |
| `tool_invocation` | Tool, argumentos, nivel, resultado, confirmación |
| `audit_event` | Append-only (sin UPDATE/DELETE para el rol de la app) |
| `job_run` | Ejecuciones de jobs programados |
| `notification` | Historial de avisos enviados |

Migraciones versionadas desde el inicio. ORM a definir en Fase 4 (ADR pendiente):
TypeORM o Prisma, uno solo.

## 4. Flujos principales

### 4.1 Chat
1. Web → `POST /api/conversations/:id/messages` (cookie de sesión).
2. `assistant` arma contexto, `LlmRouter` elige proveedor.
3. Respuesta en streaming por **SSE** al navegador.
4. Si el modelo pide una tool: se valida nivel y rol; L0/L1 se ejecutan, L2 genera una
   solicitud de confirmación que el usuario aprueba en la UI (no en el chat de texto).

### 4.2 Voz (push-to-talk)
1. Navegador graba con `MediaRecorder` (requiere HTTPS → certificado ts.net).
2. `voice` envía audio a faster-whisper (Wyoming) → texto.
3. Texto entra al flujo de chat. Respuesta final → Piper → audio al navegador.
4. Wake word y satélites: futuro, vía Home Assistant Assist.

### 4.3 Acción administrativa (Fase 8)
1. Usuario/LLM solicita `restart:homeassistant`.
2. API valida rol `admin`, nivel L2, pide confirmación + re-autenticación reciente.
3. API envía `{actionId}` al agente por socket Unix.
4. Agente busca el ID en su catálogo estático, ejecuta el comando fijo, devuelve resultado.
5. Se registra en `audit_event` y se notifica por ntfy.

## 5. Presupuestos de recursos (estimados, a medir)

### RAM (16 GB)

| Componente | Estimado |
|---|---|
| Ubuntu + servicios del host | 1,0 GB |
| PostgreSQL (`shared_buffers` 512 MB) | 0,7–1,0 GB |
| jarvis-api | 0,3–0,5 GB |
| Ollama (memoria de host con modelo 100 % en GPU) | 1–2 GB |
| faster-whisper + Piper | 0,7–1,2 GB |
| Home Assistant | 0,4–0,8 GB |
| ntfy, Caddy, proxy | 0,1 GB |
| **Subtotal MVP + Siguiente** | **~4,2–6,6 GB** |
| Jellyfin (futuro) | 0,5–1,5 GB |
| Frigate (futuro, 2–4 cámaras) | 1–2 GB |

Cada contenedor tendrá `mem_limit`. Swapfile de 4 GB en M.2 como red de seguridad.

### VRAM (12 GB)

| Consumidor | Estimado | Política |
|---|---|---|
| LLM 7–8B Q4 + contexto 8k | 5–6,5 GB | `OLLAMA_MAX_LOADED_MODELS=1`, `OLLAMA_KEEP_ALIVE` corto |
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
