# CLAUDE.md — Guía para agentes de IA

Este archivo define cómo debe trabajar cualquier agente de IA (Claude, Copilot, etc.)
dentro del repositorio **jarvis-homelab**. Leelo completo antes de modificar algo.

## Contexto

- Proyecto personal: servidor doméstico con IA local, domótica, almacenamiento y un asistente "JARVIS".
- Un solo host físico: Ryzen 5 1500X (4C/8T), 16 GB RAM, RTX 2060 12 GB, Ubuntu Server 26.04 LTS.
- **Estado actual: documentación de diseño + `infra/ansible` + `infra/compose`** (validados solo
  de forma estática y, en Compose, con pruebas de arranque en desarrollo; nada aplicado a un host
  real) **+ `apps/api` en desarrollo por incrementos** (ver `apps/api/README.md`).
- Fuente de verdad de la arquitectura: `docs/`. Las decisiones están en `docs/decisions/` (ADR).

## Stack aprobado

| Capa | Tecnología |
|---|---|
| Frontend | React + TypeScript + Vite |
| Backend | NestJS + TypeScript (monolito modular) |
| Persistencia | PostgreSQL (una instancia) |
| Servicios | Docker Compose (stacks separados por dominio) |
| Config. del host | Ansible (+ Ansible Vault para secretos) |
| Proxy / TLS | Caddy en el host, certificados de Tailscale |
| IA local | Ollama |
| Voz | Wyoming faster-whisper + Wyoming Piper |
| Domótica | Home Assistant (contenedor) |
| Notificaciones | ntfy |
| Backups | restic + pg_dump |
| Monorepo | pnpm workspaces (sin Nx/Turborepo) |

**No agregues tecnologías fuera de esta lista sin crear antes un ADR** en `docs/decisions/`
con alternativas, ventajas y desventajas. Ejemplos de cosas que NO se agregan sin ADR:
Kubernetes, Proxmox, Redis, colas de mensajes, n8n/Node-RED, Prometheus/Grafana, ORMs
adicionales, frameworks CSS pesados.

## Reglas no negociables

### 1. Almacenamiento: nunca destructivo
- **Prohibido** en código, playbooks, scripts y herramientas del asistente:
  `mkfs`, `wipefs`, `parted`/`fdisk`/`sgdisk` en modo escritura, `dd` hacia dispositivos,
  `community.general.filesystem`, `community.general.parted`, `lvremove`, `rm -rf` sobre
  `/srv/*`, `docker volume prune`, `docker system prune --volumes`.
- Los discos se preparan **a mano** siguiendo `docs/deployment-plan.md`. Ansible solo
  **verifica** (UUID, label, archivo centinela) y falla si algo no coincide.
- Referenciá discos por `UUID=` o `/dev/disk/by-id/`, **nunca** por `/dev/sdX`.
- Todo job que escriba en `/srv/data` o `/srv/backup` debe verificar antes
  `mountpoint -q` y el archivo centinela `.jarvis-disk-id`.
- El módulo de almacenamiento del backend es **solo lectura** (uso, SMART). No existen
  endpoints para formatear, particionar, montar/desmontar o borrar.

### 2. Operaciones administrativas
- El backend **no** monta `/var/run/docker.sock` con permisos de escritura.
  Lectura vía `docker-socket-proxy` con `POST=0`.
- Las acciones sobre el host se ejecutan solo vía el agente de host (`apps/agent`) usando
  un **catálogo estático** de acciones con ID fijo. Sin parámetros libres, sin shell
  arbitrario, sin `eval`.
- Niveles de privilegio (ver `docs/architecture/security-model.md`): L0 lectura,
  L1 acción benigna, L2 acción operativa (requiere confirmación + re-autenticación),
  L3 prohibida (no se implementa).
- El LLM **nunca** decide por sí solo una acción L2. La confirmación la valida el servidor.

### 3. Red
- Ningún contenedor publica puertos en `0.0.0.0`. Solo `127.0.0.1:<puerto>`.
- Caddy (en el host) es el único punto de entrada HTTP(S).
- Nunca configurar port-forwarding en el router ni activar Tailscale Funnel.

### 4. Secretos
- Nunca commitear secretos. `.env` reales fuera del repo (en el servidor, permisos 600).
- Secretos de infraestructura: Ansible Vault. Plantillas: `.env.example` sin valores.

### 5. Honestidad técnica
- **No inventes resultados.** No afirmes que algo "funciona", "fue probado" o "rinde X
  tokens/s" si no se ejecutó. Usá "pendiente de verificar" o "estimado".
- Si una versión/compatibilidad (p. ej. drivers NVIDIA en Ubuntu 26.04) no está confirmada,
  marcala como supuesto.

## Convenciones

- Documentación en **español**; código, identificadores, commits y nombres de archivos en **inglés**.
- TypeScript `strict`. Validación de entrada en el borde (DTOs con `class-validator` en NestJS;
  esquemas compartidos en `packages/shared`).
- NestJS organizado por módulos de dominio (`assistant`, `llm`, `voice`, `home`, `homelab`,
  `storage`, `automation`, `notification`, `auth`, `audit`). Controladores finos; lógica en servicios;
  integraciones externas detrás de interfaces (puertos/adaptadores).
- Imágenes Docker con **versión fijada** (nunca `latest`).
- Contenedores: `no-new-privileges`, `cap_drop: [ALL]` cuando sea posible, usuario no-root,
  límites de memoria.
- Cada stack Compose en `infra/compose/<stack>/` con su `compose.yaml` y `.env.example`.
- Ansible: roles idempotentes; todo playbook debe poder correrse con `--check --diff`.

## Flujo de trabajo para cambios

1. Revisá `docs/roadmap.md` para saber en qué fase estamos y no adelantar fases.
2. Si el cambio implica una decisión técnica nueva → ADR primero.
3. Cambios pequeños y verificables. Actualizá la documentación afectada en el mismo cambio.
4. Indicá explícitamente qué se verificó y qué no.

## Comandos

Ansible (desde `infra/ansible`, en WSL2 con el venv activo; ver `infra/ansible/README.md`):

```bash
make lint                                   # yamllint + ansible-lint (perfil production)
make syntax ENV=homelab                     # --syntax-check de todos los playbooks
make check PLAYBOOK=<nombre> ENV=homelab    # --check --diff
```

Backend (desde `apps/api`; pnpm 12 vía `npx pnpm@12.30.1` si no está instalado):

```bash
pnpm typecheck && pnpm lint && pnpm test && pnpm test:e2e && pnpm build
pnpm test:int   # integración con PostgreSQL efímero en Docker (requiere Docker)
```

Imagen (desde la raíz del repo; ver `apps/api/README.md` › Imagen Docker):

```bash
docker build -f apps/api/Dockerfile --target runtime -t jarvis/api:<tag> .
docker build -f apps/api/Dockerfile --target migrate -t jarvis/api-migrate:<tag> .
```

NestJS 12 es ESM: imports relativos con extensión `.js`. Propiedades decoradas con
anotación de tipo explícita (Vitest no infiere metadata). Detalle en `apps/api/README.md`.
