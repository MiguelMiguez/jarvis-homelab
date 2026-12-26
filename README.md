# JARVIS HOMELAB

Servidor doméstico autoadministrado con IA local, automatizaciones, servicios de red,
almacenamiento y domótica, operado a través de un asistente llamado **JARVIS**.

> **Estado del proyecto (2026-12-25): Fases 1–9 + AdGuard Home (Fase 11) operativas en `jarvis`.**
> 15 contenedores Docker saludables (`core`, `ai`, `home`, `notify`, `media`, `dns`) + servicios
> de host (Caddy, Tailscale, `jarvis-agent`, `jarvis-gaming.service`, backups `restic` y telemetría
> de hardware/SMART). `apps/api` está verificado en vivo hasta **`0.7.3`** (`0.7.4` con polling de
> episodios en Sonarr commiteado en `feat/homelab-improvements`, pendiente de despliegue).
> Siguen pendientes: **`memtest86+`** y estrés térmico (Fase 0), UI de TOTP en `apps/web`,
> activación de backup offsite `restic`, Frigate/Mosquitto (Fase 10), UPS/NUT, RAG (`pgvector`) y
> wake word / satélites de voz (Fase 11).

## Qué es

Un único servidor físico (Ryzen 5 1500X, 16 GB RAM, RTX 2060 12 GB) con Ubuntu Server
26.04 LTS que ejecuta:

| Área | Solución | Estado |
|---|---|---|
| IA local | Ollama (GPU, `qwen3:8b`) | ✅ Operativo en `jarvis` |
| Búsqueda web privada | SearXNG local (`web.search`, ADR-0024) | ✅ Operativo en `jarvis` |
| Proveedores cloud | Adaptadores en el backend (apagados por defecto) | ✅ Implementado (opt-in) |
| Asistente JARVIS | React + Vite (`apps/web`) / NestJS (`apps/api`) / PostgreSQL | ✅ Operativo (`0.7.3` live; `0.7.4` en rama) |
| Voz | Wyoming: faster-whisper (GPU) + Piper (TTS), push-to-talk | ✅ Operativo en `jarvis` |
| Domótica y calendario | Home Assistant + TV Samsung + Google Calendar (`home.calendar_*`) | ✅ Operativo en `jarvis` |
| Notificaciones | ntfy autoalojado (`:8444`, `deny-all`) | ✅ Operativo en `jarvis` |
| Administración del homelab | Panel de estado + telemetría/SMART + `jarvis-agent` (L2) | ✅ Operativo en `jarvis` (UI TOTP pendiente) |
| Multimedia | Jellyfin (NVENC/NVDEC/CUDA) + Radarr/Sonarr/Prowlarr/qBittorrent | ✅ Operativo en `jarvis` (`0.7.4` polling pendiente) |
| Gaming Mode | Gamescope + Steam + PCSX2 + DualSense + Sunshine/Moonlight | ✅ Operativo en `jarvis` |
| DNS / bloqueo de anuncios | AdGuard Home solo en Tailscale (`100.112.88.56:53`, `:8445`) | ✅ Operativo en `jarvis` |
| Cámaras / MQTT | Frigate + Mosquitto (ADR-0015, ADR-0019) | ⏳ Pendiente (Fase 10) |
| Offsite / UPS / RAG | `restic` offsite (opt-in en rama), NUT, `pgvector`, wake word | ⏳ Pendiente (Fase 11) |

Acceso **solo por LAN y Tailscale**. Ningún puerto se abre en el router del ISP.

## Documentación

| Documento | Contenido |
|---|---|
| [CLAUDE.md](./CLAUDE.md) | Reglas para agentes de IA que trabajen en el repo |
| [.github/copilot-instructions.md](./.github/copilot-instructions.md) | Reglas concisas para GitHub Copilot |
| [.github/prompts/](./.github/prompts/) | Prompts reutilizables por área (arquitectura → auditoría) |
| [docs/project-brief.md](./docs/project-brief.md) | Visión, objetivos, alcance, no-objetivos |
| [docs/architecture/system-architecture.md](./docs/architecture/system-architecture.md) | Componentes, módulos, flujos, presupuestos de RAM/VRAM |
| [docs/architecture/network-architecture.md](./docs/architecture/network-architecture.md) | Red, puertos, Tailscale, firewall, TLS |
| [docs/architecture/security-model.md](./docs/architecture/security-model.md) | Modelo de amenazas, niveles de privilegio, controles |
| [docs/hardware/hardware-inventory.md](./docs/hardware/hardware-inventory.md) | Inventario, roles de discos, pendientes de verificación |
| [docs/deployment-plan.md](./docs/deployment-plan.md) | Procedimiento de despliegue por etapas |
| [docs/guides/vm-virtualbox.md](./docs/guides/vm-virtualbox.md) | VM de desarrollo en VirtualBox: Ansible + stack `core` antes del servidor real |
| [docs/roadmap.md](./docs/roadmap.md) | Fases, entregables y criterios de salida |
| [docs/decisions/](./docs/decisions/README.md) | Registros de decisiones de arquitectura (ADR) |

## Estructura del repositorio

```text
jarvis-homelab/
├── apps/
│   ├── web/            # React + TypeScript + Vite
│   ├── api/            # NestJS (monolito modular)
│   └── agent/          # Agente de host con catálogo de acciones (Fase 8)
├── packages/
│   └── shared/         # Tipos y esquemas compartidos (contratos API)
├── infra/
│   ├── ansible/        # Configuración del host (inventario, roles, playbooks)
│   └── compose/        # Stacks Docker Compose por dominio
└── docs/
```

Existen y están desplegados en `jarvis`: `docs/`, `infra/ansible/` ([README](./infra/ansible/README.md)),
`infra/compose/` ([README](./infra/compose/README.md); stacks activos `core`, `ai`, `home`, `notify`,
`media` y `dns`; `cameras` pendiente para Fase 10), `apps/api/` ([README](./apps/api/README.md)),
`apps/web/`, `apps/agent/` y `packages/shared/`. Ver el detalle por fase en el [roadmap](./docs/roadmap.md).

## Principios

1. **Local primero**: la IA, los datos y las cámaras se quedan en casa salvo decisión explícita.
2. **Sin exposición a Internet**: Tailscale para acceso remoto; cero port-forwarding.
3. **Nada destructivo automatizado**: ningún playbook, job ni herramienta de JARVIS formatea,
   particiona ni borra datos de usuario.
4. **Pocas piezas**: cada tecnología nueva requiere un ADR.
5. **Bajo consumo**: un solo host, sin virtualización ni orquestadores.
