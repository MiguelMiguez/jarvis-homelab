# Validación de los stacks Compose

- Fecha: 2026-12-18
- Entorno: Windows + Docker Desktop (backend WSL2), Docker Engine 29.0.1, Docker Compose v2.40.3.
  **No es el servidor JARVIS**: sin GPU NVIDIA, sin `/srv/*`, sin UFW ni Caddy.
- Los recursos de prueba (contenedores, volúmenes `*-dev`, redes, imágenes) se eliminaron al terminar.

## 1. Validación estática

| Prueba | Comando / herramienta | Resultado |
|---|---|---|
| Sintaxis e interpolación (producción) | `docker compose -f compose.yaml --profile '*' config --quiet` en los 6 stacks | ✅ OK |
| Sintaxis con override de desarrollo | `docker compose -f compose.yaml -f compose.dev.yaml --profile '*' config --quiet` | ✅ OK |
| Nada arranca por defecto | `docker compose config --services` sin profile | ✅ lista vacía en los 6 stacks |
| Secretos obligatorios | `config` con el `.env.example` sin completar | ✅ falla con `POSTGRES_PASSWORD is required` / `NTFY_BASE_URL is required` |
| Overrides de dev | `config --format json` | ✅ HA sin `network_mode` + `127.0.0.1:8123`; `ollama` sin `deploy`; whisper con imagen CPU; core suma `deps` y `web` |
| Política Compose de Ansible | `playbooks/tasks/validate_stack.yml` **real**, `ansible-core` 2.19 en contenedor | ✅ `ok=24 failed=0` (imagen fijada, sin `privileged`, sin dispositivos de bloque, `docker.sock` solo `:ro` en el proxy, puertos solo en `127.0.0.1`, `host` solo en HA) |
| Puertos publicados (prod) | `config --format json` | ✅ solo `127.0.0.1`: api 3000, ollama 11434, whisper 10300, piper 10200, ntfy 8090, jellyfin 8096, frigate 8971. Postgres y el proxy **sin** puertos |
| Lint YAML | `yamllint -c infra/compose/.yamllint` | ✅ OK (después de convertir CRLF → LF) |
| Ansible tras los cambios (`deploy.yml`, `directories`) | `yamllint`, `ansible-lint --offline` (perfil production), `--syntax-check deploy.yml` | ✅ 0 fallas, 0 advertencias en 72 archivos; sintaxis OK |
| Tags de imagen existentes | API de Docker Hub / ghcr.io + `docker buildx imagetools inspect` | ✅ todos los tags existen (consultados el 2026-12-18) |

## 2. Pruebas de arranque (con `compose.dev.yaml`)

Con override de dev: volúmenes con nombre en lugar de `/srv`, sin GPU y con builds CPU de whisper y frigate.

| Servicio | Resultado | Qué se verificó |
|---|---|---|
| postgres | ✅ healthy | `pg_isready` OK con `cap_drop: ALL` + `CHOWN DAC_OVERRIDE FOWNER SETGID SETUID`. En la red `internal` no resuelve DNS externo |
| docker-socket-proxy | ✅ healthy | `GET /containers/json` → **200**; `POST /containers/<id>/restart` → **403**; `GET /images/json` → **403** |
| ntfy | ✅ healthy | `read_only` + `cap_drop: ALL`. `/v1/health` → `healthy:true`. Publicación anónima → **403** (`deny-all`) |
| piper | ✅ healthy | `cap_drop: ALL`; descargó la voz `es_ES-davefx-medium` |
| whisper (CPU, mismo init s6 que la build `gpu`) | ✅ healthy | Caps mínimas suficientes para el init; el modelo `small-int8` existe y cargó (`rhasspy/faster-whisper-small-int8`) |
| ollama | ✅ healthy | `cap_drop: ALL`; `ollama pull qwen2.5:0.5b` escribió en el volumen; `/api/version` → `0.40.24` en `127.0.0.1:11434` |
| homeassistant | ✅ healthy | El healthcheck `python3` → `/manifest.json` funciona (en bridge, no en host network) |
| jellyfin | ✅ healthy | `cap_drop: ALL`, `cpus=2`, `/media` montado `rw=false`; healthcheck `curl /health` OK |
| frigate (build CPU) | ✅ healthy | Sin `privileged`; `shm_size` aplicado; healthcheck `curl :5000/api/version` OK; generó `config.yaml` en el primer arranque; `:8971` sirve **HTTPS autofirmado** |

### Problemas encontrados y corregidos durante la validación

| Problema | Corrección |
|---|---|
| En dev, el puerto de Postgres no se publicaba: Docker no publica puertos de contenedores conectados solo a redes `internal` | El override de dev agrega la red `default` a postgres. En prod sigue sin puertos |
| El puerto 5432 estaba ocupado o reservado en la máquina de desarrollo | Variable `DEV_POSTGRES_PORT` |
| El default del override para `WHISPER_MODEL` nunca aplicaba porque el `.env` siempre lo define | Se quitó del override y quedó documentado en `.env.example` |
| Archivos con CRLF (creados en Windows) | `.gitattributes` con `eol=lf` y conversión a LF |
| Frigate 0.18 usa `config.yaml` (no `.yml`) y TLS propio en 8971 | Documentación corregida y decisión de proxy diferida a la Fase 10 |

## 3. No verificado (pendiente en el servidor real)

| Ítem | Cuándo | Cómo verificar |
|---|---|---|
| Acceso a GPU (`deploy.resources.reservations.devices`) en ollama, whisper `gpu`, jellyfin, frigate `tensorrt` | Fase 1 (driver + toolkit) y luego cada fase | `docker compose exec <svc> nvidia-smi`; `nvidia-smi` en el host con carga |
| Arranque de las imágenes GPU (`faster-whisper:3.13.0-gpu`, `frigate:0.18.4-tensorrt`) | Fases 6 y 10 | `up -d` + `ps` (healthy) |
| Bind mounts en `/srv/*` creados por Ansible (`root:root 0755`) con las caps definidas | Fase 2+ | `up -d`; revisar dueños con `ls -ln` |
| Home Assistant con `network_mode: host` | Fase 6 | Healthy; `ss -tlnp` muestra `:8123`; no accesible desde la LAN (UFW) |
| API → HA por `host.docker.internal` a través de UFW | Fase 6 | Requiere una regla UFW para la subred de `jarvis-core_default` (pendiente) |
| `api` y `web` (no existe `apps/` todavía) | Fase 4 | Imagen `jarvis/api` con `GET /api/health`; `compose.dev.yaml` con el monorepo |
| Consumo real de RAM/VRAM frente a los `mem_limit` | Fases 3, 6, 9, 10 | `docker stats`, `nvidia-smi` *(medido `ai/ollama` en §4; resto pendiente)* |
| Ejecución de `deploy.yml` (copia, `.env`, creación de redes) | Fase 1+ | ✅ Verificado en `jarvis` el 2026-12-21 (`ai`, `core`) — ver §4 |

## 4. Validación en el servidor real (`jarvis` — 2026-12-21)

Entorno: Ubuntu Server 26.04.1 LTS (`7.0.0-48-generic`), RTX 2060 12 GB (`580.196.07`, CUDA `13.0`), Docker Compose `v5.8.1`, `/var/lib/docker` (`lv-docker` 60 GB), `/srv/appdata` (`lv-appdata` 45 GB) y `/srv/{fast,data,backup}` verificados por `storage.yml`.

| Componente | Resultado | Qué se verificó en `jarvis` |
|---|---|---|
| `deploy.yml` (`ai`, `core`) | ✅ OK | `ok=43 changed=7 failed=0`; redes internas `jarvis-ai` y `jarvis-notify` creadas; `.env` renderizados con modo `600 root`; `docker compose config --quiet` OK |
| GPU en contenedor (`nvidia/cuda:12.6.3-base-ubuntu24.04`) | ✅ OK | `nvidia-smi` detectó la RTX 2060 (`12 288 MiB`, driver `580.196.07`, CUDA `13.0`) |
| `ai` / `ollama` (`ollama/ollama:0.40.24`, profile `llm`) | ✅ healthy | Montado en `/srv/fast/ollama`; puerto solo en `127.0.0.1:11434`; `qwen2.5:7b` cargado 100 % GPU (`4 643 MiB` VRAM, **60,45 tok/s** en caliente; detalle en [llm-phase3.md](../../docs/benchmarks/llm-phase3.md)) |
| `core` / `postgres` (`postgres:17.12-trixie`, profile `db`) | ✅ healthy | Montado en `/srv/appdata/postgres`; sin puertos publicados en el host |
| Imágenes `jarvis/api:0.1.0` y `jarvis/api-migrate:0.1.0` | ✅ construidas | Build local desde `/opt/jarvis/repo` con `apps/api/Dockerfile` (`62,5 s` + `51,8 s`) |
| `core` / `migrate` (`jarvis/api-migrate:0.1.0`, profile `migrate`) | ✅ OK | Aplicó las 5 migraciones Prisma contra PostgreSQL real |
| `core` / `api` (`jarvis/api:0.1.0`, profile `app`) | ✅ healthy | `GET http://127.0.0.1:3000/api/health` → `200 {"status":"ok",...}`; puerto solo en `127.0.0.1:3000` (`ss -tlnH`); primer admin `miguel` creado vía `create-admin.js` |
| `core` / `docker-socket-proxy` (`v0.5.0`, profile `panel`) | ✅ healthy | Sin puertos publicados en el host (`2375/tcp` solo en red interna `jarvis-core_docker-api`) |
| Exposición de puertos (`ss -tlnH`) | ✅ OK | Único servicio TCP en `0.0.0.0` es `sshd` (`:22`); Caddy en `*:443` (filtrado a `tailscale0` por UFW, sin puerto 80); Ollama (`11434`) y API (`3000`) solo en `127.0.0.1` |
| `backup.yml` (`restic` + `pg_dump` + timers) | ✅ OK | `ok=16 changed=8`; timers activos; primer snapshot `112e6167` en `/srv/backup/restic`; `restic check --read-data-subset=10%` OK; restauración en `/tmp` + `pg_restore --list` (73 entradas TOC) validados |
| `caddy.yml` (`https://jarvis.tail698388.ts.net`) | ✅ OK | Certificado real **Let's Encrypt** vía `tailscaled` (`TS_PERMIT_CERT_UID=caddy`); `HTTP/2 200` en `/api/health` con TLSv1.3 y cabeceras `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin` |
