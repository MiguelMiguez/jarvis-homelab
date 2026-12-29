# Stacks Docker Compose de JARVIS

> Estado (2026-12-25): **desplegado y verificado en `jarvis`** (15 contenedores saludables en los
> stacks `core`, `ai`, `home`, `notify`, `media` y `dns`; solo `cameras` sigue pendiente para Fase 10).
> Arquitectura: [system-architecture](../../docs/architecture/system-architecture.md),
> [network-architecture](../../docs/architecture/network-architecture.md),
> [ADR-0002](../../docs/decisions/0002-bare-metal-ubuntu-docker-compose.md),
> [ADR-0005](../../docs/decisions/0005-network-access-tailscale-caddy.md).

## 1. Alcance

| Stack | Servicios | Profiles | Fase del roadmap | ADR |
|---|---|---|---|---|
| [`core`](./core/compose.yaml) | `postgres`, `api`, `docker-socket-proxy` | `db`, `app`, `panel` | 4 (db/app), 7 (panel) | 0006, 0010, 0013 |
| [`ai`](./ai/compose.yaml) | `ollama`, `whisper`, `piper`, `searxng` | `llm`, `voice`, `search` | 3 (llm), 6 (voice/search) | 0007, 0008, 0024 |
| [`home`](./home/compose.yaml) | `homeassistant` | `home` | 6 | 0009 |
| [`notify`](./notify/compose.yaml) | `ntfy` | `notify` | 7 | 0012 |
| [`media`](./media/compose.yaml) | `jellyfin`, `radarr`, `sonarr`, `prowlarr`, `qbittorrent` | `jellyfin`, `arr`, `downloads` | 9 | 0018 |
| [`dns`](./dns/compose.yaml) | `adguardhome` | `dns` | 11 | 0021 |
| [`cameras`](./cameras/compose.yaml) | `frigate` | `frigate` | 10 | 0015 |

**Fuera de alcance:** no hay compose para estos servicios hasta que su ADR pase a *Aceptada*.
Excepciones ya implementadas y verificadas en `jarvis`: `media` (*arr + qBittorrent, [ADR-0018](../../docs/decisions/0018-media-automation-and-calendar.md)) y `dns` (AdGuard Home, [ADR-0021](../../docs/decisions/0021-dns-adblocker-adguard-home.md)); ambos ADR siguen en *Propuesta* hasta que el dueño los acepte.

| Servicio | Stack previsto | ADR (Propuesta) |
|---|---|---|
| Mosquitto (MQTT) | `home` | [0019](../../docs/decisions/0019-mqtt-broker-mosquitto.md) |
| n8n | `workflows` | [0020](../../docs/decisions/0020-workflow-automation-n8n.md) |
| Open WebUI | `ai` (profile opcional) | [0022](../../docs/decisions/0022-auxiliary-llm-ui-open-webui.md) |

**Frontend:** no es un contenedor en producción. `apps/web` se compila a estáticos y los
sirve **Caddy en el host**, con el mismo origen que `/api` y sin CORS. Solo en desarrollo hay un
contenedor con el servidor de Vite (`core/compose.dev.yaml`).

## 2. Estructura

```text
infra/compose/
├── README.md            # este documento
├── VALIDATION.md        # resultados de validación
├── .gitignore           # ignora .env reales
├── .gitattributes       # finales de línea LF
├── .yamllint
└── <stack>/
    ├── compose.yaml      # producción (lo copia Ansible deploy.yml a /opt/jarvis/compose/<stack>/)
    ├── compose.dev.yaml  # override de desarrollo (NO se copia al servidor)
    └── .env.example      # variables documentadas, sin valores secretos
```

## 3. Principios aplicados

| Requisito | Implementación |
|---|---|
| Nada se despliega por defecto | **Todos** los servicios tienen `profiles`. `docker compose up -d` sin profile no levanta nada. Para fijar qué arranca en cada servidor se usa `COMPOSE_PROFILES` en el `.env`. |
| Imágenes fijadas | Tag de versión exacto verificado en el registry (nunca `latest`). `jarvis/api` y `jarvis/api-migrate` se construyen localmente y usan `JARVIS_API_TAG` obligatorio. |
| Puertos | Solo `127.0.0.1:<puerto>`. Caddy (host) es el único borde. Postgres y socket-proxy **no** publican puertos. **Única excepción documentada ([ADR-0021](../../docs/decisions/0021-dns-adblocker-adguard-home.md)):** DNS `53/tcp` y `53/udp` de `adguardhome` enlazados exclusivamente a `${ADGUARD_TS_BIND_IP}` (`tailscale0`, nunca `0.0.0.0`). |
| Redes privadas | Red `internal` por stack para bases de datos y el proxy. Redes compartidas `internal` entre stacks (§4). |
| Privilegios | Sin `privileged`. `no-new-privileges` en todos. `cap_drop: [ALL]` donde la imagen lo permite y caps mínimas explícitas donde el init las necesita (§6). |
| Secretos | Variables `${VAR:?}` obligatorias en `.env` (0600, renderizado desde Ansible Vault). `.env` ignorado por git. |
| Persistencia | Bind mounts explícitos a `/srv/*` (rutas de [ADR-0003](../../docs/decisions/0003-disk-layout-and-storage-roles.md)). Sin volúmenes anónimos en producción. |
| Restart | `unless-stopped` en producción (respeta un `stop` manual tras reiniciar el host); `"no"` en desarrollo. |
| Healthchecks | Todos los servicios. Comandos verificados en la imagen (§9). |
| Recursos | `mem_limit` en todos; `cpus` en los servicios que transcodifican o hacen inferencia en CPU. |
| Logs | `json-file` 10 MB × 3 por contenedor (igual que `daemon.json` del rol Ansible `docker`). |
| GPU | Reserva de dispositivo NVIDIA de Compose (`deploy.resources.reservations.devices`). **Pendiente de verificar en el host** (§7). |

## 4. Redes

```mermaid
flowchart LR
  subgraph core
    PG[(postgres)]
    API[api]
    DSP[docker-socket-proxy]
  end
  subgraph ai
    OLL[ollama]
    WH[whisper]
    PI[piper]
  end
  subgraph notify
    NT[ntfy]
  end
  subgraph media
    JF[jellyfin]
    RA[radarr]
    SO[sonarr]
    PR[prowlarr]
    QB[qbittorrent]
  end
  HA[homeassistant<br/>network_mode: host]
  CADDY[Caddy - host]

  API -- core_db internal --- PG
  API -- core_docker-api internal --- DSP
  API -- jarvis-ai internal --- OLL & WH & PI
  API -- jarvis-notify internal --- NT
  API -- jarvis-media internal --- JF & RA & SO
  RA & SO -- media_arr --- PR & QB
  JF -- media_jellyfin --> NET((Internet))
  RA & SO & PR & QB -- media_arr --> NET
  HA -- 127.0.0.1:11434/10300/10200 --> OLL & WH & PI
  API -- host.docker.internal:8123 --> HA
  CADDY -- 127.0.0.1 --> API & NT & HA & JF
```

| Red | Tipo | Miembros | Motivo |
|---|---|---|---|
| `jarvis-core_db` | internal | postgres, api | Postgres sin salida a Internet ni puerto publicado |
| `jarvis-core_docker-api` | internal | docker-socket-proxy, api | API Docker de solo lectura |
| `jarvis-<stack>_default` | bridge | servicios que publican en loopback o descargan (modelos, metadatos) | Docker no publica puertos de contenedores conectados solo a redes `internal` |
| `jarvis-ai` | **externa**, internal | api, ollama, whisper, piper | Comunicación entre stacks |
| `jarvis-notify` | **externa**, internal | api, ntfy | Comunicación entre stacks |
| `jarvis-media` | **externa**, internal | api, jellyfin, radarr, sonarr | Tools `media.*` (api → servicios) y webhook (radarr/sonarr → `http://api:3000`). prowlarr y qbittorrent **no** están acá |
| `jarvis-dns` | **externa**, internal | api, adguardhome | Estadísticas de solo lectura (`homelab.adguard_stats` / dashboard → `http://adguardhome:80`) |
| `jarvis-media_jellyfin` | bridge | jellyfin | Salida a Internet (metadatos) y puerto en loopback. Aísla Jellyfin (expuesto en la LAN vía Caddy) de las *arr y del cliente torrent |
| `jarvis-media_arr` | bridge | radarr, sonarr, prowlarr, qbittorrent | Salida a Internet (indexadores, trackers) y puertos en loopback. radarr/sonarr llegan a `http://prowlarr:9696` y `http://qbittorrent:8085` por esta red; la `api` y jellyfin no la ven |

### Redes compartidas (una sola vez por host)

Son externas para que cada stack se pueda iniciar, detener o actualizar sin depender de otro.
En el servidor las crea Ansible (`deploy.yml`). En desarrollo, a mano:

```bash
docker network create --internal jarvis-ai
docker network create --internal jarvis-notify
docker network create --internal jarvis-media
docker network create --internal jarvis-dns
```

**Home Assistant → API**: la API llega a HA por `host.docker.internal:8123` (gateway del host).
UFW tiene `deny incoming`, así que en la Fase 6 hará falta una regla que permita la subred de
`jarvis-core_default` hacia el puerto 8123 del host. Queda **pendiente**: la subred la asigna
Docker y se debe leer en el servidor (`docker network inspect jarvis-core_default`).

## 5. Almacenamiento

Las rutas salen de [ADR-0003](../../docs/decisions/0003-disk-layout-and-storage-roles.md) y del
[plan de despliegue](../../docs/deployment-plan.md#0-convenciones-del-host). Los directorios los
crea el rol Ansible `directories` (`root:root 0755`), y solo sobre discos montados con centinela
verificado.

| Ruta en el host | Disco | Contenedor → ruta | Contenido | Clase | Backup (restic) |
|---|---|---|---|---|---|
| `/srv/appdata/postgres` | M.2 | postgres → `/var/lib/postgresql/data` | Base de datos JARVIS | Crítico | Sí, vía `pg_dump -Fc` (no el directorio en caliente) |
| `/srv/appdata/homeassistant` | M.2 | homeassistant → `/config` | Config, tokens, historial de HA | Crítico | Sí |
| `/srv/appdata/ntfy` | M.2 | ntfy → `/var/lib/ntfy` | Usuarios, tokens, caché de mensajes | Crítico | Sí |
| `/srv/appdata/adguard/{work,conf}` | M.2 | adguardhome → `/opt/adguardhome/{work,conf}` | Config, filtros, query log de AdGuard Home | Importante | Sí |
| `/srv/appdata/searxng` | M.2 | searxng → `/etc/searxng` | `settings.yml` de SearXNG | Importante | Sí |
| `/srv/appdata/jellyfin` | M.2 | jellyfin → `/config` | Usuarios, biblioteca indexada, metadatos | Importante | Sí |
| `/srv/appdata/radarr` | M.2 | radarr → `/config` | Config, API key, base SQLite | Importante | Sí |
| `/srv/appdata/sonarr` | M.2 | sonarr → `/config` | Config, API key, base SQLite | Importante | Sí |
| `/srv/appdata/prowlarr` | M.2 | prowlarr → `/config` | Indexadores y sus credenciales | Importante | Sí |
| `/srv/appdata/qbittorrent` | M.2 | qbittorrent → `/config` | Config y estado de torrents | Importante | Sí |
| `/srv/appdata/frigate` | M.2 | frigate → `/config` | `config.yaml` + base SQLite de eventos | Importante | Sí |
| `/srv/fast/ollama` | SSD | ollama → `/root/.ollama` | Modelos LLM | Reproducible | No (re-descargar) |
| `/srv/fast/whisper` | SSD | whisper → `/config` | Modelos STT | Reproducible | No |
| `/srv/fast/piper` | SSD | piper → `/data` | Voces TTS | Reproducible | No |
| `/srv/fast/jellyfin-cache` | SSD | jellyfin → `/cache` | Caché de transcodificación e imágenes | Reproducible | No |
| `/srv/fast/downloads` | SSD | radarr, sonarr, qbittorrent → `/downloads` | Descargas en curso | Volátil | No |
| `/srv/data/media` | HDD 1 TB | jellyfin → `/media` (**ro**); radarr → `/movies` (`movies/`); sonarr → `/tv` (`series/`) | Biblioteca multimedia | Re-obtenible | No |
| `/srv/data/frigate` | HDD 1 TB | frigate → `/media/frigate` | Grabaciones y snapshots | Privado, con retención | No (no entra en el disco de backup) |
| `/var/run/docker.sock` | — | docker-socket-proxy (**ro**) | API Docker | — | — |
| `/var/lib/jarvis` | M.2 | api → `/var/lib/jarvis` (**ro**) | `backup-status.json` del rol Ansible `backup` (sin secretos) | Estado derivado | No |
| tmpfs | RAM | frigate → `/tmp/cache` | Segmentos de grabación en curso | Volátil | — |

`/opt/jarvis/compose/<stack>/{compose.yaml,.env}` (M.2) entra en el backup diario
([ADR-0011](../../docs/decisions/0011-backups-restic.md)).

## 6. Privilegios por servicio

| Servicio | Usuario | Capabilities | Otros | Justificación |
|---|---|---|---|---|
| postgres | root → `postgres` (gosu) | `ALL` − + `CHOWN DAC_OVERRIDE FOWNER SETGID SETUID` | sin red externa | El entrypoint hace chown de `PGDATA` y baja de privilegios |
| api | `node` (uid 1000, imagen) + grupo suplementario `jarvis-agent` (`group_add`) | `ALL` − | `read_only`, tmpfs `/tmp`, `/run/jarvis-agent` `:ro` | Proceso Node sin necesidades especiales; el grupo solo da acceso al socket de `jarvis-agent` (catálogo cerrado, ADR-0010) |
| docker-socket-proxy | root | por defecto de Docker | `read_only`, socket `:ro`, `POST=0` | HAProxy necesita leer el socket (root:docker) |
| ollama | root | `ALL` − | — | Escribe en un bind mount de root; no necesita caps |
| whisper | root → `PUID` (s6) | `ALL` − + `CHOWN DAC_OVERRIDE FOWNER SETGID SETUID` | — | El init s6 de linuxserver hace chown de `/config` y baja a `PUID` |
| piper | root | `ALL` − | — | — |
| homeassistant | root | por defecto de Docker | `network_mode: host` | Descubrimiento mDNS/SSDP; integraciones DHCP/ping usan `NET_RAW` |
| ntfy | root | `ALL` − | `read_only` | — |
| jellyfin | root | `ALL` − | biblioteca `:ro` | — |
| radarr, sonarr, prowlarr, qbittorrent | root → `PUID` (s6) | `ALL` − + `CHOWN DAC_OVERRIDE FOWNER SETGID SETUID` | puertos solo en loopback | Igual que whisper: el init s6 de linuxserver hace chown de `/config` y baja a `PUID` |
| frigate | root (s6) | por defecto de Docker | sin `privileged` | El ejemplo oficial marca `privileged` como "puede no ser necesario". La GPU entra por reserva NVIDIA; las cámaras IP no necesitan dispositivos del host |

## 7. GPU (RTX 2060 12 GB) — supuestos y verificaciones pendientes

- Mecanismo: `deploy.resources.reservations.devices` (`driver: nvidia`, `count: 1`,
  `capabilities: [gpu]`), la sintaxis documentada por Docker para el NVIDIA Container Toolkit.
  El toolkit lo instala el rol Ansible `nvidia` (driver todavía `CHANGEME`).
- Imágenes con soporte NVIDIA según su documentación: `ollama/ollama`, `linuxserver/faster-whisper`
  (tag `gpu` = Turing en adelante; `gpu-legacy` = pre-Turing), `jellyfin/jellyfin` (variables
  `NVIDIA_*` en la imagen) y `frigate:*-tensorrt` (build oficial amd64 para NVIDIA).
- **Verificado en vivo en `jarvis` (RTX 2060 12 GB, `nvidia-driver-580-server-open`, CUDA 13.0):**
  `nvidia-smi` operativo en contenedores; Ollama (`qwen3:8b`, ~7,7 GiB VRAM), `faster-whisper` GPU y
  Jellyfin (NVENC + HEVC/HEVC10/VP9 HW decoding + CUDA tone-mapping) funcionando en producción.
- La aceleración de Jellyfin (NVENC/NVDEC) y el detector de Frigate se activan desde **su propia
  configuración**. El compose solo expone la GPU.

## 8. Recursos y combinaciones recomendadas

Límites por defecto. Se configuran por `.env` y los consumos son estimados (system-architecture §5).

| Servicio | `mem_limit` | `cpus` | VRAM estimada |
|---|---|---|---|
| postgres | 1g | — | — |
| api | 512m | — | — |
| docker-socket-proxy | 64m | — | — |
| ollama | `4g` (en `jarvis`: `OLLAMA_MEM_LIMIT=6g`) | — | ~7,7 GiB (`qwen3:8b`) |
| whisper | 1536m | — | 1–2 GB |
| piper | 512m | 2 | — |
| searxng | 256m | — | — |
| homeassistant | 1g | — | — |
| ntfy | 128m | — | — |
| adguardhome | 256m | 1 | — |
| jellyfin | `1536m` (en `jarvis`: `JELLYFIN_MEM_LIMIT=3g`) | 2 | ~0,3 GB/stream |
| radarr | 512m | 1 | — |
| sonarr | 512m | 1 | — |
| prowlarr | 256m | 1 | — |
| qbittorrent | 512m | 1 | — |
| frigate | 3g (incluye tmpfs de 1 GB) | 2 | ~1 GB |

| Escenario | Profiles | RAM máx. (límites) |
|---|---|---|
| Fase 3 — benchmark | `ai: llm` | 4 GB |
| MVP (Fase 4–5) | `core: app` + `ai: llm` | ~5,5 GB |
| Hogar + voz (Fase 6–7) | `core: app,panel` + `ai: llm,voice` + `home` + `notify` | ~8,7 GB |
| + multimedia | lo anterior + `jellyfin` | ~10,2 GB |
| + *arr (Wave 3) | lo anterior + `arr` + `downloads` | ~12 GB (los límites suman 1,75 GB; el uso real de *arr ronda 500–800 MB según ADR-0018) |
| + cámaras | lo anterior (sin *arr) + `frigate` | ~13,2 GB → **no recomendado** con 16 GB (SO + Caddy + caché de página). Con Frigate activo, detener `media` (incluido `arr`/`downloads`) o usar un LLM más chico |

Gaming Mode ([ADR-0017](../../docs/decisions/0017-gaming-mode-and-tv-output.md)) libera la VRAM, la
CPU y el disco deteniendo **solo los contenedores que estaban corriendo** de esta lista: `ollama`,
`whisper` y `piper` (`ai`), `frigate` (`cameras`), `jellyfin` y `qbittorrent` (`media`), con
`docker stop` desde `jarvis-gaming-prepare` (antes descarga los modelos de Ollama con `keep_alive: 0`).
Al salir, `jarvis-gaming-restore` arranca exactamente esos (y al boot si hubo un corte de luz).
Siguen activos `core`, `home`, `notify`, `searxng` y radarr/sonarr/prowlarr. Como Frigate se detiene,
`gaming.start` avisa por ntfy que las cámaras quedan en pausa y `gaming.stop` que se restauran. La
sesión corre como la cuenta dedicada `jarvis-gaming` (sin acceso a Docker). Detalle:
[gaming.md](../ansible/docs/procedures/gaming.md#qué-se-detiene-y-qué-se-restaura).

## 9. Operación

### 9.1 Producción (servidor)

Ansible copia `compose.yaml` y renderiza `.env` en `/opt/jarvis/compose/<stack>/`.
Levantar es **manual y por fase** ([ADR-0016](../../docs/decisions/0016-ansible-host-config-secrets.md)).

```bash
S=/opt/jarvis/compose/<stack>
sudo docker compose --project-directory $S config --quiet          # validar
sudo docker compose --project-directory $S --profile <p> up -d     # iniciar profile(s)
sudo docker compose --project-directory $S ps                      # estado y health
sudo docker compose --project-directory $S --profile <p> stop      # detener (conserva contenedores)
sudo docker compose --project-directory $S --profile <p> down      # detener y quitar contenedores (los datos en /srv quedan)
sudo docker compose --project-directory $S logs -f <servicio>
```

Para que los profiles de un stack arranquen sin pasarlos a mano, definí `COMPOSE_PROFILES` en
`vault_deploy_stack_env.<stack>` (por ejemplo `COMPOSE_PROFILES: app`).

**Nunca** usar `down -v`, `docker volume prune` ni `docker system prune --volumes` (CLAUDE.md).

### 9.2 Actualización (todos los stacks)

1. Leer el changelog de la versión nueva (breaking changes, migraciones).
2. Respaldar antes: `core` → `pg_dump`; `home` → backup propio de HA; resto → backup restic al día.
3. Cambiar el tag fijado en `infra/compose/<stack>/compose.yaml` (en git, con commit).
4. `ansible-playbook -i <inv> playbooks/deploy.yml --check --diff` y después sin `--check`.
5. En el servidor:
   ```bash
   sudo docker compose --project-directory $S --profile <p> pull
   sudo docker compose --project-directory $S --profile <p> up -d
   sudo docker compose --project-directory $S ps        # esperar (healthy)
   ```
6. **Rollback:** revertir el tag en git, `deploy.yml`, `up -d`. Si la versión nueva migró datos
   (Postgres mayor, HA, Jellyfin, Frigate), restaurar los datos previos (§10).

PostgreSQL de **versión mayor** (17 → 18+): nunca cambiar el tag directamente. Hacer dump,
levantar una instancia nueva vacía y restaurar. Además, la imagen 18+ cambió la ruta de `PGDATA`.

### 9.3 Desarrollo

Requisitos: Docker Desktop (backend WSL2) o Docker Engine. Repo clonado en el filesystem de WSL2
para que los bind mounts del monorepo tengan buen rendimiento.

```bash
cd infra/compose/<stack>
cp .env.example .env            # completar las variables obligatorias con valores de desarrollo
docker network create --internal jarvis-ai      # una vez
docker network create --internal jarvis-notify  # una vez
docker network create --internal jarvis-media
docker network create --internal jarvis-dns   # una vez
docker compose -f compose.yaml -f compose.dev.yaml --profile <p> up
```

Diferencias de `compose.dev.yaml` con producción:

| Aspecto | Producción | Desarrollo |
|---|---|---|
| Datos | bind mounts a `/srv/*` | volúmenes con nombre (`<svc>-dev`) |
| GPU | reservada | sin GPU (`deploy: !reset {}`); whisper y frigate usan su build CPU |
| api / web | imagen `jarvis/api:<tag>`; web servida por Caddy | Node 24 con el monorepo montado, `start:dev` y Vite en `127.0.0.1:5173` |
| Postgres | sin puertos | `127.0.0.1:${DEV_POSTGRES_PORT}` |
| Home Assistant | `network_mode: host` | bridge + `127.0.0.1:8123` (sin descubrimiento) |
| Restart | `unless-stopped` | `"no"` |

## 10. Stacks

### core

- **Qué hace:** API NestJS de JARVIS (`api`), sus migraciones (`migrate`, one-shot), su base de
  datos (`postgres`) y el acceso de solo lectura a la API Docker para el panel del homelab
  (`docker-socket-proxy`, `CONTAINERS=1`, `INFO=1`, `POST=0`).
- **Dependencias:** redes externas `jarvis-ai`, `jarvis-notify` y `jarvis-media` creadas. Imágenes
  `jarvis/api:<JARVIS_API_TAG>` y `jarvis/api-migrate:<JARVIS_API_TAG>` construidas **en el
  servidor** desde `apps/api/Dockerfile` (no se publican en ningún registry; ver
  [apps/api/README.md › Imagen Docker](../../apps/api/README.md#imagen-docker)).
  Contrato de la imagen: escucha en `${HOST}:3000` (`HOST=0.0.0.0` en el contenedor; la app usa
  `127.0.0.1` por defecto fuera de él) y responde `GET /api/health` con 2xx sin autenticación.
  Ollama, ntfy y HA son **opcionales** en tiempo de ejecución: la API degrada si no están.
- **Estado de backups:** `api` monta `/var/lib/jarvis` en **solo lectura** para leer
  `backup-status.json` (`BACKUP_STATUS_PATH`, `GET /api/v1/system/backups`). Se monta el directorio
  y no el archivo porque `jarvis-backup` lo reemplaza con `mv` atómico: un bind mount de archivo
  seguiría mostrando el inodo viejo (y, si el archivo no existe, Docker crearía un directorio con
  su nombre). No guardar secretos en `/var/lib/jarvis`. Si el rol `backup` no se aplicó, Docker crea
  el directorio vacío y la API informa `available: false`. Validado solo con `docker compose config`.
- **Agente de host (Fase 8, [ADR-0010](../../docs/decisions/0010-controlled-admin-operations.md)):**
  `api` monta `/run/jarvis-agent` en **solo lectura** (alcanza para `connect()` a un socket Unix; la
  API no puede crear ni reemplazar archivos ahí) y se suma al grupo `jarvis-agent` con
  `group_add: ${JARVIS_AGENT_GID}`. Permisos en el host: directorio `0750 jarvis-agent:jarvis-agent`
  (systemd `RuntimeDirectory` + `tmpfiles.d`), socket `agent.sock` `0660`. `HOST_AGENT_SOCKET_PATH`
  vale por defecto `/run/jarvis-agent/agent.sock`. `JARVIS_AGENT_GID` es **obligatorio** y lo escribe
  `deploy.yml` en el `.env` (`getent group jarvis-agent`; crea el grupo si no existe, así `core` se
  puede desplegar antes que el agente). Se monta el directorio y no el socket porque el agente lo
  recrea en cada arranque; `RuntimeDirectoryPreserve=yes` mantiene el mismo inodo entre reinicios.
  Sin el agente instalado, las tools `host.*` / `gaming.*` fallan con "No se pudo conectar al socket"
  y el resto de la API sigue igual. El agente no está en el grupo `docker`: `host.restart_service`
  reinicia los contenedores de la lista cerrada `agent_restartable_containers` (rol `agent`) a través
  de la unidad root endurecida `jarvis-restart@<id>.service` (revisión de seguridad de ADR-0010), y
  tarda hasta ~65 s en responder. Ver
  [procedimiento agent.yml](../ansible/docs/procedures/agent.md). Validado solo con `docker compose config`.
- **Iniciar:** `--profile db` (solo Postgres, paso 1 del plan) → `--profile migrate run --rm migrate`
  → `--profile app` (Postgres + API) → `--profile panel` (Fase 7).
- **Detener:** `--profile app --profile panel stop`.
- **Actualizar:** §9.2. Siempre `pg_dump` antes. Orden: construir las dos imágenes con el tag nuevo
  → cambiar `JARVIS_API_TAG` → `--profile migrate run --rm migrate` → `--profile app up -d`.
  Si la migración falla, la API anterior sigue corriendo (las migraciones son aditivas hasta ahora).
- **Verificado en desarrollo (2026-12-21, Docker Desktop):** `migrate` aplica las 5 migraciones y
  es idempotente; `api` queda `healthy` con `read_only`, `cap_drop: ALL`, usuario `node`, 512 MB y
  puerto solo en `127.0.0.1`; login, chat SSE con Ollama por la red `jarvis-ai` y estado del
  servidor funcionan; con `panel`, el proxy lista contenedores y un `POST .../restart` desde el
  contenedor de la API recibe `403`. Pendiente en el servidor real: Caddy delante y `/srv/appdata`.
- **Recuperar datos:**
  ```bash
  # 1) Restaurar el dump desde restic a un directorio temporal
  sudo restic -r /srv/backup/restic restore latest --include /srv/backup/dumps --target /tmp/restore
  # 2) Postgres vacío y sano
  sudo docker compose --project-directory $S --profile db up -d
  # 3) Restaurar (formato custom, ADR-0011)
  sudo docker compose --project-directory $S exec -T postgres \
    pg_restore -U jarvis -d jarvis --clean --if-exists < /tmp/restore/<ruta>/<dump>.dump
  ```
  La ruta de los dumps la define el timer `jarvis-pgdump` (Fase 2, pendiente). Ajustar `--include`.

### ai

- **Qué hace:** inferencia LLM local (`ollama`, `OLLAMA_MAX_LOADED_MODELS=1`,
  `OLLAMA_NUM_PARALLEL=1`, `OLLAMA_KEEP_ALIVE` corto), STT (`whisper`, Wyoming, GPU) y TTS
  (`piper`, Wyoming, CPU), compartidos por JARVIS y Home Assistant. Opcional: búsqueda web
  privada (`searxng`, perfil `search`, [ADR-0024](../../docs/decisions/0024-local-web-search-searxng.md)).
- **Dependencias:** driver NVIDIA + NVIDIA Container Toolkit (rol `nvidia`), `/srv/fast` montado,
  red `jarvis-ai`, salida a Internet para la **primera** descarga de modelos (ollama.com, Hugging Face).
  `searxng` necesita `/srv/appdata/searxng/settings.yml` creado **antes** del primer arranque desde
  `searxng-settings.yml.example` (con `secret_key` propio): sin `DAC_OVERRIDE` el entrypoint no
  puede generarlo y el contenedor termina con error (comprobado en Docker Desktop el 2026-12-22).
- **Iniciar:** `--profile llm` (Fase 3); `--profile voice` (Fase 6); `--profile search` (opcional;
  luego `SEARXNG_BASE_URL=http://searxng:8080` en el `.env` de `core`).
  Descargar un modelo: `sudo docker compose --project-directory $S exec ollama ollama pull <modelo>`.
- **Detener:** `--profile llm --profile voice stop` (libera toda la VRAM).
- **Actualizar:** §9.2. Los modelos se conservan en `/srv/fast`.
- **Recuperar datos:** no hay backup. Si se pierde `/srv/fast`, volver a hacer `ollama pull` de los
  modelos (registrados en el benchmark de la Fase 3). Whisper y Piper vuelven a descargar el modelo y
  la voz configurados en el próximo arranque.

### home

- **Qué hace:** Home Assistant Container, el hub de domótica e integraciones (Google Calendar,
  TV Samsung, Assist con Wyoming).
- **Dependencias:** ninguna con otros stacks (debe funcionar aunque `core` falle). Opcional: `ai`
  (voice) para Assist local. UFW bloquea `8123` desde la LAN. Caddy publica `:8443` en el tailnet.
- **Iniciar / detener:** `--profile home up -d` / `--profile home stop`.
- **Actualizar:** §9.2. Antes, crear un backup desde la UI de HA (Settings → System → Backups).
- **Recuperar datos:** detener el stack, restaurar `/srv/appdata/homeassistant` desde restic y
  volver a iniciarlo:
  ```bash
  sudo docker compose --project-directory $S --profile home stop
  sudo restic -r /srv/backup/restic restore latest --include /srv/appdata/homeassistant --target /
  sudo docker compose --project-directory $S --profile home up -d
  ```

### notify

- **Qué hace:** servidor ntfy privado (`auth-default-access: deny-all`) para avisos push. Es
  independiente de `core` para avisar aunque la API esté caída.
- **Dependencias:** red `jarvis-notify`. Caddy publica `:8444` en el tailnet. `NTFY_BASE_URL` es obligatorio.
- **Iniciar / detener:** `--profile notify up -d` / `--profile notify stop`.
- **Primer uso:** crear el usuario admin y el usuario de servicio (`jarvis`), dando ACL `rw` **solo al usuario `user`** (los admins ya tienen acceso total; `ntfy access <admin>` devuelve error):
  `exec ntfy ntfy user add --role=admin <admin>`, `exec ntfy ntfy user add --role=user jarvis`, `exec ntfy ntfy access jarvis jarvis rw` y `exec ntfy ntfy token add jarvis`.
  Ver [notify-calendar.md](../ansible/docs/procedures/notify-calendar.md).
- **Actualizar:** §9.2.
- **Recuperar datos:** igual que `home`, con `/srv/appdata/ntfy` y `--profile notify`.

### media

- **Qué hace:** servidor multimedia Jellyfin con transcodificación NVENC (biblioteca montada en
  solo lectura) y automatización *arr (Wave 3, ADR-0018): `radarr` (películas), `sonarr` (series),
  `prowlarr` (indexadores) y, opcional, `qbittorrent` (descargas, sin VPN paga obligatoria).
  JARVIS los usa con las tools `media.*` y recibe un webhook al completar cada importación.
- **Estado:** desplegado y verificado en vivo en `jarvis` (Jellyfin NVENC/NVDEC/CUDA tone-mapping,
  `JELLYFIN_MEM_LIMIT=3g`, Sonarr + qBittorrent conectados, `media.request` con `season` y `episodes`
  / `EpisodeSearch` en `0.7.3`; fix `0.7.4` de polling de episodios en rama).
- **Profiles:** `jellyfin` (Jellyfin) | `arr` (radarr, sonarr, prowlarr) | `downloads` (qbittorrent).
- **Dependencias:** `/srv/data` y `/srv/fast` montados, red externa `jarvis-media`, GPU (opcional: sin
  ella Jellyfin transcodifica en CPU, limitado a 2 cores). Excepción LAN documentada en
  network-architecture (vía Caddy). El rol `directories` todavía **no** crea
  `/srv/appdata/{radarr,sonarr,prowlarr,qbittorrent}`, `/srv/fast/downloads` ni
  `/srv/data/media/{movies,series}`: crearlos con dueño `PUID:PGID` antes del primer arranque.
- **Redes:** jellyfin, radarr y sonarr se unen a `jarvis-media` (internal) para hablar con la `api`.
  La salida a Internet y los puertos en loopback van por dos bridges separados: `jarvis-media_jellyfin`
  (solo jellyfin) y `jarvis-media_arr` (radarr, sonarr, prowlarr, qbittorrent). prowlarr y
  qbittorrent están **solo** en `arr`: la `api` y jellyfin no los alcanzan. En Radarr/Sonarr, el
  cliente de descargas es `http://qbittorrent:8085` y Prowlarr es `http://prowlarr:9696` (por `arr`);
  en Prowlarr, las apps Radarr/Sonarr son `http://radarr:7878` y `http://sonarr:8989`.
- **Iniciar / detener:** `--profile jellyfin --profile arr up -d` (agregar `--profile downloads` solo
  cuando haga falta) / `--profile jellyfin --profile arr --profile downloads stop`.
- **Conectar la API (`core`):** en el `.env` de `core`, `RADARR_BASE_URL=http://radarr:7878`,
  `SONARR_BASE_URL=http://sonarr:8989`, `JELLYFIN_BASE_URL=http://jellyfin:8096` y sus API keys
  (Radarr/Sonarr: *Settings → General*; Jellyfin: *Dashboard → API Keys*). Sin URL **y** key, la tool
  correspondiente responde "no está configurado". Opcionalmente, fijar los perfiles de idioma con
  `RADARR_QUALITY_PROFILE`, `RADARR_ANIMATION_QUALITY_PROFILE`, `SONARR_QUALITY_PROFILE` y
  `SONARR_ANIMATION_QUALITY_PROFILE` (ver procedimiento
  [media-languages.md](../ansible/docs/procedures/media-languages.md)).
- **Webhook Radarr/Sonarr → JARVIS:** definir `MEDIA_WEBHOOK_SECRET` (mín. 32 caracteres sin
  espacios, `openssl rand -hex 32`) en el `.env` de `core`. En Radarr y Sonarr: *Settings → Connect → + →
  Webhook*:
  - URL: `http://api:3000/api/v1/webhooks/media`, método `POST`. Solo se alcanza dentro de
    `jarvis-media`: Caddy responde `404` a `/api/v1/webhooks/*`.
  - Headers: `X-Media-Webhook-Secret: <MEDIA_WEBHOOK_SECRET>` y `x-jarvis-csrf: 1`.
  - Eventos: **On Import** y **On Upgrade** (ambos llegan como `eventType: Download`; `isUpgrade`
    los distingue). El resto de eventos (incluido *Test*) se aceptan sin notificar.
  - La autenticación corre antes de validar el cuerpo. Sin secreto configurado la API responde `503`;
    con secreto ausente o incorrecto, `401`; más de 30 pedidos por minuto desde la misma IP, `429`.
    Cada llamada (aceptada o rechazada) queda en la auditoría como `media.webhook` (sin el secreto).
    Al importar, la API envía un aviso por ntfy.
- **`media.request` es L2:** agregar una película o serie dispara descargas, así que la tool es solo
  `admin` y espera aprobación humana (pantalla Aprobaciones + re-autenticación), como `home.run_script`.
- **Hardening (checklist, primer arranque y tras cada actualización):**
  - [ ] Radarr y Sonarr: *Settings → General → Authentication Required* = **Enabled** (no
    "Disabled for Local Addresses": dentro de las redes Docker todo es "local").
  - [ ] Prowlarr: igual que Radarr/Sonarr.
  - [ ] qBittorrent (*Options → Web UI*): desactivar **Bypass authentication for clients on localhost**
    y **Bypass authentication for clients in whitelisted IP subnets**; cambiar la contraseña inicial.
  - [ ] qBittorrent (*Options → Connection*): desactivar **UPnP / NAT-PMP** (no abrir puertos en el router).
  - [ ] qBittorrent (*Options → BitTorrent*): limitar el seeding (ratio y/o tiempo) y que al alcanzarlo
    pause o elimine el torrent.
- **Hardlinks:** las descargas están en el SSD (`/srv/fast/downloads`) y la biblioteca en el HDD
  (`/srv/data/media`): son **filesystems distintos**, así que Radarr/Sonarr no pueden hacer hardlink y
  cada importación es una **copia** (I/O extra en el HDD y espacio duplicado hasta que qBittorrent
  borra el torrent terminado). Aceptado por el tamaño del SSD (120 GB); limitar el seeding.
- **Actualizar:** §9.2. Jellyfin y las *arr migran su base de datos al subir de versión: respaldar
  `/srv/appdata/<servicio>` antes. Los tags de imagen están fijados literalmente en
  `media/compose.yaml` (igual que Jellyfin): cambiarlos ahí tras verificar que existen.
- **Recuperar datos:** restaurar `/srv/appdata/<servicio>` desde restic (como en `home`). La
  multimedia y las descargas no tienen backup (re-obtenibles) y la caché se regenera.

### dns

- **Qué hace:** AdGuard Home (`adguard/adguardhome:v0.107.73`, [ADR-0021](../../docs/decisions/0021-dns-adblocker-adguard-home.md)),
  DNS con bloqueo de anuncios y rastreadores para el tailnet.
- **Estado:** desplegado y verificado en vivo en `jarvis` (`100.112.88.56:53` TCP/UDP, wizard
  `127.0.0.1:3001` por túnel SSH, panel `127.0.0.1:3002` publicado por Caddy en `:8445`,
  *Global Nameserver* + *Override local DNS* activos en Tailscale).
- **Excepción de red:** `53/tcp` y `53/udp` se enlazan exclusivamente a `ADGUARD_TS_BIND_IP`
  (allowlisted en `playbooks/deploy.yml`). Procedimiento completo: [adguard.md](../ansible/docs/procedures/adguard.md).
- **Iniciar / detener:** `--profile dns up -d` / `--profile dns stop`.

### cameras

- **Qué hace:** NVR Frigate con decodificación y detección en GPU. Las grabaciones quedan en
  `/srv/data/frigate` y nunca salen a la nube.
- **Dependencias:** cámaras RTSP/ONVIF (todavía no compradas), GPU, `/srv/data` montado. MQTT es
  opcional en Frigate pero necesario para la integración con HA: depende de
  [ADR-0019](../../docs/decisions/0019-mqtt-broker-mosquitto.md). Antes de habilitarlo, medir la
  VRAM con `ai` activo (ADR-0015).
- **Iniciar:** `--profile frigate up -d`. En el primer arranque Frigate crea `config.yaml` e imprime
  la contraseña inicial de `admin` en `logs frigate`. Cambiarla enseguida.
- **Acceso:** `127.0.0.1:8971` sirve **HTTPS con certificado autofirmado** (verificado en dev). En
  la Fase 10, Caddy debe hacer proxy a `https://127.0.0.1:8971` aceptando ese certificado, o hay que
  desactivar el TLS propio de Frigate en `config.yaml`. La decisión queda para esa fase.
- **Detener:** `--profile frigate stop` (`stop_grace_period: 30s` para cerrar las grabaciones).
- **Actualizar:** §9.2. Leer las notas de migración de `config.yaml` entre versiones menores.
- **Recuperar datos:** restaurar `/srv/appdata/frigate` (config + base de eventos) desde restic.
  Las grabaciones no tienen backup.

## 11. Variables de entorno

Cada `<stack>/.env.example` documenta todas sus variables. Obligatorias o secretas:

| Stack | Variable | Tipo | Origen en producción |
|---|---|---|---|
| core | `POSTGRES_PASSWORD` | secreto, obligatorio | Vault `vault_deploy_stack_env.core` |
| core | `SESSION_SECRET` | secreto, obligatorio | Vault |
| core | `JARVIS_API_TAG` | obligatorio | Vault / variables del deploy |
| core | `NTFY_TOKEN`, `HA_TOKEN` | secreto, opcional | Vault |
| core | `RADARR_API_KEY`, `SONARR_API_KEY`, `JELLYFIN_API_KEY`, `MEDIA_WEBHOOK_SECRET` | secreto, opcional | Vault |
| core | `JARVIS_AGENT_GID` | obligatorio (no secreto) | `deploy.yml` (`getent group jarvis-agent`); el Vault solo lo sobrescribe |
| core | `HOST_AGENT_SOCKET_PATH`, `GAMING_TV_HDMI_SOURCE` | opcional | defaults del compose (`/run/jarvis-agent/agent.sock`, `HDMI1`) |
| core | `GAMING_TV_RESTORE_SOURCE`, `GAMING_CLOUD_FALLBACK` | opcional | defaults del compose (vacío = no tocar el TV al salir; `false` = sin derivar a cloud durante Gaming Mode) |
| notify | `NTFY_BASE_URL` | obligatorio | Vault |
| notify | `NTFY_UPSTREAM_BASE_URL` | opcional (solo iOS push relay) | Vault (vacío = sin salir del tailnet) |
| dns | `ADGUARD_TS_BIND_IP` | obligatorio (`tailscale0` IPv4) | Vault (`100.112.88.56`) |
| cameras | `FRIGATE_RTSP_PASSWORD` | secreto, opcional | Vault |

El resto (`TZ`, límites de memoria/CPU, modelos, `COMPOSE_PROFILES`) tiene valores por defecto en el
compose y se puede sobrescribir en el `.env`.
