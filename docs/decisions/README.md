# Registro de decisiones de arquitectura (ADR)

Cada decisión técnica relevante se documenta acá antes de implementarse.

## Formato

```markdown
# ADR-NNNN: Título
- Estado: Propuesta | Aceptada | Reemplazada por ADR-XXXX | Descartada
- Fecha: AAAA-MM-DD
## Contexto
## Decisión
## Alternativas consideradas
## Ventajas
## Desventajas / riesgos
## Consecuencias
```

Un ADR aceptado no se edita en su sustancia: si cambia la decisión se crea uno nuevo que lo reemplaza.

## Índice

| ADR | Título | Estado |
|---|---|---|
| [0001](./0001-record-architecture-decisions.md) | Registrar decisiones con ADR | Aceptada |
| [0002](./0002-bare-metal-ubuntu-docker-compose.md) | Ubuntu en bare metal + Docker Compose | Propuesta |
| [0003](./0003-disk-layout-and-storage-roles.md) | Disposición de discos y roles | Propuesta |
| [0004](./0004-filesystem-and-storage-safety.md) | ext4 y protección contra formateos | Propuesta |
| [0005](./0005-network-access-tailscale-caddy.md) | Acceso por Tailscale con Caddy como único borde | Propuesta |
| [0006](./0006-monorepo-modular-monolith.md) | Monorepo pnpm + monolito modular NestJS | Propuesta |
| [0007](./0007-llm-provider-adapters-local-first.md) | Adaptadores de LLM, local primero | Propuesta |
| [0008](./0008-voice-pipeline-wyoming.md) | Voz con Wyoming (faster-whisper + Piper) | Propuesta |
| [0009](./0009-home-assistant-container.md) | Home Assistant en contenedor | Propuesta |
| [0010](./0010-controlled-admin-operations.md) | Operaciones administrativas por catálogo | Propuesta |
| [0011](./0011-backups-restic.md) | Backups con restic + pg_dump | Propuesta |
| [0012](./0012-notifications-ntfy.md) | Notificaciones con ntfy | Propuesta |
| [0013](./0013-authentication-authorization.md) | Autenticación local y RBAC | Propuesta |
| [0014](./0014-minimal-observability.md) | Observabilidad mínima sin Prometheus | Propuesta |
| [0015](./0015-cameras-phased-frigate.md) | Cámaras por fases con Frigate | Propuesta |
| [0016](./0016-ansible-host-config-secrets.md) | Ansible para el host y Ansible Vault | Propuesta |
| [0017](./0017-gaming-mode-and-tv-output.md) | Gaming Mode (Steam + PCSX2) y salida HDMI al TV Samsung Tizen | Propuesta |
| [0018](./0018-media-automation-and-calendar.md) | Automatización multimedia (*arr + Jellyfin + TV) y Google Calendar | Propuesta |
| [0019](./0019-mqtt-broker-mosquitto.md) | Broker MQTT local con Eclipse Mosquitto | Propuesta |
| [0020](./0020-workflow-automation-n8n.md) | Orquestador de flujos visuales con n8n | Propuesta |
| [0021](./0021-dns-adblocker-adguard-home.md) | DNS local con bloqueo de publicidad usando AdGuard Home | Propuesta |
| [0022](./0022-auxiliary-llm-ui-open-webui.md) | Interfaz auxiliar opcional para Ollama con Open WebUI | Propuesta |
| [0023](./0023-orm-prisma.md) | Prisma como ORM del backend | Propuesta |
| [0024](./0024-local-web-search-searxng.md) | Búsqueda web privada local con SearXNG | Propuesta |
| [0025](./0025-chat-background-generation.md) | Generación del chat en segundo plano, persistida y reanudable | Propuesta |
| [0026](./0026-semantic-memory-and-rag-pgvector.md) | Memoria semántica enriquecida y RAG liviano con `pgvector` | Propuesta |
| [0027](./0027-handsfree-voice-satellite-and-local-usb-vision.md) | Satélite de voz manos libres (`openWakeWord` + PipeWire AEC) y visión USB local bajo demanda | Propuesta |
| [0028](./0028-desktop-pwa-local-screen-vision-and-knowledge-graph.md) | PWA de escritorio, visión local de pantalla, navegación transversal y mapa mental | Propuesta |
| [0029](./0029-external-integrations-notion-github-spotify-drive.md) | Integraciones personales externas (Notion, GitHub, Spotify, Google Drive) | Propuesta |
| [0030](./0030-qwen3-orchestration-semantic-tool-routing.md) | Orquestación optimizada para `qwen3:8b` (enrutamiento semántico, descubrimiento dinámico, muestreo adaptativo y estado estructurado) | Propuesta |

## Decisiones pendientes

- Destino de backup offsite — Fase 11 (rol `backup` ya soporta copia offsite opt-in).
- Aceptación formal de los ADR en estado *Propuesta* ya desplegados y verificados en `jarvis`.
- *(Resuelto: modelos LLM Fase 3 — `qwen3:8b` en producción, ver [llm-phase3.md](../benchmarks/llm-phase3.md)).*
