# Copilot Instructions — jarvis-homelab

Servidor doméstico con IA local, domótica y almacenamiento, operado por el asistente JARVIS.
Host único: Ryzen 5 1500X, 16 GB RAM, RTX 2060 12 GB, Ubuntu Server 26.04 LTS.
Fuente de verdad: `docs/` y `docs/decisions/` (ADR). Reglas extendidas: `CLAUDE.md`.

## Arquitectura

- Monorepo pnpm: `apps/web` (React+TS+Vite), `apps/api` (NestJS monolito modular),
  `apps/agent` (agente de host), `packages/shared`, `infra/ansible`, `infra/compose/<stack>`.
- Stacks Compose: `core` (api, postgres, docker-socket-proxy), `ai` (ollama, whisper, piper),
  `home` (homeassistant), `notify` (ntfy), `media` (jellyfin), `cameras` (frigate).
  Todo servicio tiene `profiles`: nada arranca por defecto. Ver `infra/compose/README.md`.
- En el host (systemd, no Docker): Caddy, tailscaled, restic, jarvis-agent.
- Integraciones externas detrás de interfaces (`LlmProvider`, `Notifier`, cliente HA).
- Respetá la fase actual de `docs/roadmap.md`; no adelantes fases.
- Tecnología nueva ⇒ ADR previo en `docs/decisions/`. No agregar Kubernetes, Redis, colas,
  n8n, Prometheus, ORMs extra ni frameworks CSS sin ADR.

## Prohibido: cambios destructivos

- Nunca generar: `mkfs`, `wipefs`, `parted`/`fdisk`/`sgdisk` de escritura, `dd` a dispositivos,
  `community.general.filesystem`, `community.general.parted`, `lvremove`, `rm -rf` sobre `/srv/*`,
  `docker volume prune`, `docker system prune --volumes`, `DROP`/`TRUNCATE` fuera de migraciones revisadas.
- Discos por `UUID=` o `/dev/disk/by-id/`, nunca `/dev/sdX`.
- Jobs que escriben en `/srv/data` o `/srv/backup`: verificar `mountpoint -q` y centinela `.jarvis-disk-id`.
- Ansible de almacenamiento solo verifica (assert), nunca formatea.
- Backend de almacenamiento solo lectura. Acciones L3 (formatear, borrar, shell libre,
  firewall, usuarios) no se implementan.
- Acciones L2 solo vía catálogo estático del agente: sin parámetros libres, con confirmación
  server-side, re-autenticación y auditoría. El LLM nunca autoriza acciones.

## Seguridad y red

- Contenedores publican solo en `127.0.0.1`. Caddy es el único borde. Sin port-forwarding ni Funnel.
- Nunca montar `docker.sock` con escritura; lectura vía `docker-socket-proxy` con `POST=0`.
- Nunca commitear secretos. `.env.example` sin valores; secretos de infra en Ansible Vault.
- Contexto sensible (domótica, cámaras, documentos) nunca a proveedores cloud.

## Estilo de código

- Código, identificadores y commits en inglés; documentación en español.
- TypeScript `strict`, sin `any` implícito. Validar entradas en el borde (DTOs / esquemas compartidos).
- NestJS: módulos por dominio, controladores finos, lógica en servicios, dependencias por inyección.
- React: componentes funcionales, lógica en hooks, acceso a API centralizado en una capa `api/`.
- Compose: imágenes con versión fijada (nunca `latest`), `mem_limit`, healthcheck,
  `no-new-privileges`, `cap_drop: [ALL]` cuando sea posible, bind mounts explícitos.
- Ansible: roles idempotentes, ejecutables con `--check --diff`, FQCN de módulos.
- Comentarios solo donde aporten; sin código muerto.

## Testing

- Tests junto al cambio que los justifica: casos que fallarían sin el cambio.
- Backend: unit tests de servicios y guards; e2e de endpoints críticos (auth, tools L2).
- Cubrir siempre: rechazo de acciones fuera de catálogo, bloqueo de egreso de datos sensibles
  a cloud, verificación de rol/nivel de privilegio.
- Ansible: `ansible-lint` y `--check`. Compose: `docker compose config`.
- **No inventar resultados**: no afirmar que algo pasó tests o funciona si no se ejecutó.
  Indicar explícitamente qué se verificó y qué no.
