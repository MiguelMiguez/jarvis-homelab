# Procedimiento: agent.yml

**Rol:** `agent`. **Riesgo:** medio (instala un servicio que puede arrancar unidades de systemd concretas vía polkit; el usuario `jarvis-agent` **no** está en el grupo `docker`).
Base: [ADR-0010](../../../../docs/decisions/0010-controlled-admin-operations.md), [roadmap › Fase 8](../../../../docs/roadmap.md#fase-8--acciones-administrativas-controladas).

> **Estado:** implementado en el repo, **sin aplicar ni probar en el host**. La revisión de seguridad de ADR-0010 está hecha y sus hallazgos corregidos (ver [ADR-0010 › Estado de implementación](../../../../docs/decisions/0010-controlled-admin-operations.md#estado-de-implementación)); falta la verificación en el host de esta página.

## Qué es

`jarvis-agent` (`apps/agent`) es un proceso Node en el host que escucha **solo** en un socket Unix y ejecuta acciones de un **catálogo estático** (`apps/agent/src/catalog.ts`). Recibe exactamente `{ actionId, requestId }`: cualquier otro campo → `400 forbidden_parameters`; acción fuera de catálogo → `404 unknown_action`. Ejecuta con `execFile` y `shell: false`, sin parámetros libres.

| `actionId` | Comando fijo | Privilegio que usa |
|---|---|---|
| `restart:<id>` | `systemctl --no-ask-password start jarvis-restart@<id>.service` (espera al oneshot; timeout 65 s) | regla polkit (`start` de esa instancia) → helper root endurecido |
| `backup:run` | `systemctl --no-ask-password start --no-block jarvis-backup.service` | regla polkit (`start`) |
| `backup:check` | `systemctl --no-ask-password start --no-block jarvis-backup-check.service` | regla polkit (`start`) |
| `apt:list-upgrades` | `apt-get -s upgrade` (simulación) | ninguno |
| `gaming:start` / `gaming:stop` | `systemctl --no-ask-password start --no-block` / `stop --no-block jarvis-gaming.service` | regla polkit (`start`/`stop`) |
| `gaming:status` | `systemctl --no-ask-password is-active jarvis-gaming.service` (solo lectura; exit `3` = "no activo" es una respuesta válida, `okExitCodes`) | ninguno (consulta de propiedades, sin polkit) |

`--no-ask-password`: si polkit no autoriza, `systemctl` falla al instante con "Access denied" en vez de intentar pedir contraseña.

Servicios reiniciables (`<id>`): `ollama`, `whisper`, `piper`, `searxng`, `homeassistant`, `ntfy`, `jellyfin`, `radarr`, `sonarr`, `prowlarr`, `qbittorrent`. **`api` no está** a propósito: reiniciarse a sí misma perdería el resultado de la aprobación y la auditoría. El mapa `id → contenedor` vive en **un solo lugar**: `agent_restartable_containers` (`roles/agent/defaults/main.yml`), del que se renderizan el `case` del helper y las instancias de la regla polkit. Un test del API exige que coincidan los ids del agente (`RESTARTABLE_SERVICE_IDS`), del API (`RESTARTABLE_SERVICES`) y de Ansible, y otro del agente que cada acción `systemctl` del catálogo use exactamente las unidades/verbos de `agent_polkit_unit_verbs` (+ las instancias de reinicio) y nada más.

En el API, todas las tools `host.*` y `gaming.*` son **L2** (solo `admin`, aprobación humana) y **personales** (`personal = true`: nunca se ofrecen a LLMs cloud, ADR-0007; además `ToolsService` rechaza una tool personal propuesta por un modelo si el proveedor no es local). Única excepción: `gaming.status`, lectura **L0** (solo `admin`, personal). Lo que hace Gaming Mode en el host (detener contenedores, ajustar la CPU) lo hacen los helpers root de la propia unidad (`ExecStartPre=+` / `ExecStopPost=+`, rol `gaming`): el agente no gana permisos nuevos. Ver [gaming.md](./gaming.md).

## Requisitos

- [deploy](./deploy.md) aplicado al menos una vez: el rol `directories` deja `/opt/jarvis` como `root:root` (el rol `agent` **falla** si el directorio padre de `/opt/jarvis/agent` no es de root o es escribible por grupo/otros).
- [docker](./docker.md) aplicado (los reinicios los hace el helper como root) y [backup](./backup.md) si se quieren usar `backup:*`.
- `playbooks/gaming.yml` solo si se quiere `gaming:*` (sin la unidad, `systemctl` falla y la tool devuelve el error). Procedimiento: [gaming.md](./gaming.md).
- **En el control node** (WSL), no en el servidor: este repo con lo que se quiere desplegar **commiteado**, `git`, **Node.js ≥ 24** con `corepack` (o `pnpm` 12.30.1 en el `PATH` y `agent_controller_pnpm: [pnpm]`) y salida a internet para las dependencias de desarrollo del agente según `pnpm-lock.yaml`. Instalación sugerida en WSL: tarball oficial de Node 24 o `nvm install 24`.
- En el servidor, salida a internet en la primera corrida para el tarball de Node.js (`nodejs.org`, verificado con el SHA-256 fijado en `agent_node_sha256`).

## Cómo se construye (revisión de seguridad, H1)

El servidor **nunca** compila el agente: antes se construía en `/opt/jarvis/repo` como el admin, un árbol que el admin (o cualquier cosa corriendo como él) podía modificar entre el build y la copia. Ahora:

1. En el control node (`delegate_to: localhost`, `run_once`, sin `become`, también en `--check`): `git archive` del commit `HEAD` en un directorio temporal nuevo (solo lo commiteado; el árbol de trabajo y su `node_modules` no se tocan, así que una copia de Windows usada desde WSL no se rompe), `corepack pnpm@12.30.1 --filter @jarvis/agent install --frozen-lockfile --ignore-scripts` y `... build` (`tsc`).
2. Se calcula el SHA-256 de cada archivo de `apps/agent/dist/` (manifiesto).
3. Se copian `dist/` y `package.json` a `/opt/jarvis/agent` (`root:root`, archivos `0644`, directorios `0755`), se borran archivos viejos que no están en el manifiesto y se verifica en el servidor el SHA-256 y el dueño de cada archivo contra el manifiesto. El manifiesto queda en `/opt/jarvis/agent/dist.sha256` y el commit en `/opt/jarvis/agent/build-ref`.
4. El directorio temporal se borra siempre (`always:`).

Alternativa (`agent_build_on_controller: false`): usar un `dist/` ya construido (p. ej. por CI) en `agent_prebuilt_dir` (por defecto `apps/agent` del repo del control node); el rol solo verifica que exista `dist/main.js` y hace los pasos 2–3. Si el repo está en `/mnt/c` y `git` responde *dubious ownership*, clonarlo dentro de WSL (recomendado también por `ansible.cfg`) o agregar `git config --global --add safe.directory <ruta>`. Build manual equivalente:

```bash
# En WSL, en la raíz del repo (requiere Node 24 + corepack)
corepack pnpm@12.30.1 --filter @jarvis/agent install --frozen-lockfile --ignore-scripts
corepack pnpm@12.30.1 --filter @jarvis/agent build
```

`/opt/jarvis/repo` ya no hace falta para el agente (sigue sirviendo para construir la imagen del API).

## Ejecución

```bash
INV=inventories/homelab/hosts.yml
ansible-playbook -i $INV playbooks/deploy.yml --diff --ask-vault-pass          # /opt/jarvis root:root
ansible-playbook -i $INV playbooks/agent.yml --check --diff --ask-vault-pass
ansible-playbook -i $INV playbooks/agent.yml --diff --ask-vault-pass
ansible-playbook -i $INV playbooks/agent.yml --check --diff --ask-vault-pass   # esperado: changed=0

# Después (primera vez): renderizar JARVIS_AGENT_GID en el .env de core y recrear la API
ansible-playbook -i $INV playbooks/deploy.yml --diff --ask-vault-pass
sudo docker compose --project-directory /opt/jarvis/compose/core --profile app up -d api
```

En `--check` el build en el control node **sí** corre (no cambia nada en el host); se omiten la descompresión de Node, la verificación del manifiesto en el servidor y el arranque.

## Qué instala y configura

| Elemento | Ruta / detalle |
|---|---|
| Usuario / grupo | `jarvis-agent` (sistema, `nologin`, sin home). Grupos suplementarios exactos `agent_supplementary_groups` (vacío) con `append: false`: si una versión anterior lo había puesto en `docker`, la corrida lo **saca**, y el rol falla si sigue ahí. El rol informa el gid (`agent_gid`) |
| Node.js | Tarball oficial v24.24.0 (`agent_node_version`, igual que `apps/api/Dockerfile`) en `/usr/local/lib/jarvis-node/` (`root`, fuera del backup de `/opt/jarvis`) |
| Código instalado | `/opt/jarvis/agent/{dist/,package.json,dist.sha256,build-ref}` (`root:root`, `0644`/`0755`): el agente no puede modificarse a sí mismo. Un cambio en estos archivos reinicia el servicio (handler) |
| Servicio | `/etc/systemd/system/jarvis-agent.service` (`enabled` + `started`), endurecido (ver abajo) |
| Reinicios | `/usr/local/libexec/jarvis-restart-container` (`root`, `0755`, `case` con la lista cerrada; `docker restart -t 30 <contenedor>`) + `/etc/systemd/system/jarvis-restart@.service` |
| Directorio del socket | `/run/jarvis-agent` `0750 jarvis-agent:jarvis-agent`: `RuntimeDirectory=` (usa `User=`/`Group=` del servicio) + `/etc/tmpfiles.d/jarvis-agent.conf` (lo crea al boot, antes de Docker) + `RuntimeDirectoryPreserve=yes` (mismo inodo entre reinicios, necesario para el bind mount del API) |
| Socket | `/run/jarvis-agent/agent.sock` `0660 jarvis-agent:jarvis-agent` (`UMask=0117` + `chmod` del agente al escuchar, como red de seguridad) |
| polkit | Paquete `polkitd` + `/etc/polkit-1/rules.d/50-jarvis-agent.rules` (`root`, `0644`) |

### Reinicio de contenedores sin grupo `docker` (M1)

`jarvis-agent` ya no está en `docker` (equivalente a root). Un reinicio es `systemctl start jarvis-restart@<id>.service`: una unidad plantilla `Type=oneshot` que corre como **root** el helper con la instancia como único argumento; el helper la compara literalmente contra la lista cerrada (`case`) y si no está sale con código 2. La unidad: `After=`/`Requires=docker.service`, `TimeoutStartSec=60`, `NoNewPrivileges=yes`, `CapabilityBoundingSet=` (vacío), `AmbientCapabilities=`, `PrivateNetwork=yes`, `RestrictAddressFamilies=AF_UNIX`, `ProtectSystem=strict`, `ProtectHome=yes`, `PrivateTmp=yes`, `PrivateDevices=yes`, `ProtectKernelTunables/Modules/Logs=yes`, `ProtectControlGroups=yes`, `SystemCallArchitectures=native`, `DOCKER_CONFIG=/nonexistent`.

Por qué funciona sin capabilities: `/var/run/docker.sock` es `root:docker 0660` y el proceso es **root, dueño del socket**, así que el permiso de escritura del dueño alcanza sin `CAP_DAC_OVERRIDE`. Conectarse a un socket Unix funciona aunque el sistema de archivos esté montado solo lectura (`ProtectSystem=strict`) y dentro de un namespace de red privado (los sockets con ruta en el FS no dependen del namespace de red). Verificación en el host abajo.

### Regla polkit

Solo el usuario `jarvis-agent`, solo la acción `org.freedesktop.systemd1.manage-units` y un **mapa unidad → verbos** renderizado como JSON (`agent_polkit_unit_verbs` + una entrada por `agent_restartable_containers`), consultado con `Object.prototype.hasOwnProperty.call` (una unidad llamada `__proto__`/`constructor` no matchea nada):

| Unidad | Verbos |
|---|---|
| `jarvis-backup.service`, `jarvis-backup-check.service` | `start` |
| `jarvis-gaming.service` | `start`, `stop` |
| `jarvis-restart@<id>.service` (una por servicio reiniciable) | `start` |

Todo lo demás cae en `NOT_HANDLED` → política por defecto (autenticación de admin, que el agente no tiene). `restart`, `stop` de backups, `enable`, `mask`, edición de unidades (`manage-unit-files`) y `daemon-reload` siguen prohibidos. `systemctl is-active` (`gaming:status`) solo lee propiedades por D-Bus y no pasa por polkit. La regla se probó con un arnés JS (64 casos: permitidos, verbos ajenos, claves de prototipo, otros usuarios y acciones).

### Servicio endurecido (L1/L2)

`UMask=0117`, `NoNewPrivileges=yes`, `CapabilityBoundingSet=` y `AmbientCapabilities=` vacíos, `PrivateNetwork=yes`, `RestrictAddressFamilies=AF_UNIX`, `IPAddressDeny=any`, `PrivateTmp`, `PrivateDevices`, `ProtectSystem=strict` (+ `ReadWritePaths=/run/jarvis-agent`), `ProtectHome`, `ProtectKernelTunables/Modules/Logs`, `ProtectControlGroups`, `ProtectClock`, `ProtectHostname`, `ProtectProc=invisible`, `RestrictNamespaces`, `RestrictRealtime`, `RestrictSUIDSGID`, `LockPersonality`, `SystemCallArchitectures=native`, `SystemCallFilter=@system-service`, `SystemCallFilter=~@privileged`, `SystemCallErrorNumber=EPERM`, `TasksMax=64`, `MemoryMax=256M`. **Sin** `MemoryDenyWriteExecute` (el JIT de V8 lo necesita).

`systemctl` habla con systemd por el bus de sistema de D-Bus (`/run/dbus/system_bus_socket`, socket Unix): `ProtectSystem=strict` no impide conectarse a un socket, `PrivateNetwork`/`IPAddressDeny` no afectan sockets Unix con ruta, `PrivateDevices` solo cambia `/dev` y `ProtectProc=invisible` solo oculta procesos ajenos en el `/proc` del servicio (polkit identifica al llamador por las credenciales del peer de D-Bus, desde su propio namespace).

### Auditoría y límites del agente (M2)

- Una línea JSON por evento en stdout (journal): `request` (GET), `start`/`end` de cada acción (con `actionId`, `requestId`, `ok`, `exitCode`, `durationMs`) y `rejected` con el código (`400`, `404`, `413`, `429`) y el motivo. **Nunca** incluye cuerpos, parámetros rechazados ni la salida de los comandos. Ver: `journalctl -u jarvis-agent -o cat | jq`.
- Concurrencia: como máximo **4** acciones a la vez y un **lock por acción** (`gaming:start`/`gaming:stop` comparten uno; `gaming:status` y el resto, uno propio). Si no hay lugar: `429 busy` (sin cola).
- HTTP: `headersTimeout` 5 s, `requestTimeout` 10 s, `keepAliveTimeout` 1 s, `maxConnections` 16. En Node, `requestTimeout`/`headersTimeout` solo cubren la **recepción** del pedido: una acción de hasta 65 s sigue respondiendo (lo prueba `server.spec.ts`).
- El API espera más que el agente: `HOST_AGENT_TIMEOUT_MS` = 70 s en `HostAgentClient` y 75 s de timeout para `host.restart_service`.

### Cómo llega la API al socket

El contenedor `api` (usuario `node`) monta `/run/jarvis-agent` **solo lectura** y recibe el grupo `jarvis-agent` con `group_add: ${JARVIS_AGENT_GID}` (ver [infra/compose/README.md › core](../../../compose/README.md#core)). Con eso atraviesa el directorio (`x` de grupo en `0750`) y abre el socket (`rw` de grupo en `0660`). `deploy.yml` crea el grupo si falta, lee su gid con `getent` y lo escribe en `/opt/jarvis/compose/core/.env` (un valor en `vault_deploy_stack_env.core.JARVIS_AGENT_GID` tiene prioridad).

## Verificación (criterio de salida Fase 8)

```bash
systemctl status jarvis-agent --no-pager
id jarvis-agent                                                   # sin docker
ls -ld /opt/jarvis /opt/jarvis/agent; cat /opt/jarvis/agent/build-ref   # root:root
(cd /opt/jarvis/agent/dist && sha256sum -c /opt/jarvis/agent/dist.sha256)
ls -ld /run/jarvis-agent; ls -l /run/jarvis-agent/agent.sock      # drwxr-x--- / srw-rw----, jarvis-agent
getent group jarvis-agent; sudo grep JARVIS_AGENT_GID /opt/jarvis/compose/core/.env
systemd-analyze security jarvis-agent.service | tail -n 1         # exposición baja esperada
journalctl -u jarvis-agent -o cat -n 20                           # líneas JSON de auditoría

# Catálogo y rechazo fuera de catálogo (como root, desde el host)
sudo curl -s --unix-socket /run/jarvis-agent/agent.sock http://agent/actions
sudo curl -s --unix-socket /run/jarvis-agent/agent.sock -H 'content-type: application/json' \
  -d '{"actionId":"shell:exec","requestId":"t1"}' http://agent/execute          # 404 unknown_action

# polkit: permitido vs. denegado (sin tocar nada real)
sudo -u jarvis-agent systemctl --no-ask-password start --no-block jarvis-backup-check.service   # OK
sudo -u jarvis-agent systemctl --no-ask-password restart jarvis-backup-check.service            # Access denied
sudo -u jarvis-agent systemctl --no-ask-password stop jarvis-backup.service                     # Access denied
sudo -u jarvis-agent systemctl --no-ask-password start jarvis-restart@api.service               # Access denied
sudo -u jarvis-agent systemctl --no-ask-password stop ssh.service                               # Access denied
sudo -u jarvis-agent docker ps                                                                  # permission denied (sin grupo docker)

# Reinicio por la unidad endurecida (root sin capabilities -> socket de Docker)
sudo -u jarvis-agent systemctl --no-ask-password start jarvis-restart@ntfy.service && echo OK
journalctl -u 'jarvis-restart@ntfy.service' -n 5 --no-pager
sudo systemctl start jarvis-restart@nope.service; echo $?         # falla: "unknown service id" (exit 2)
systemd-analyze security 'jarvis-restart@ntfy.service' | tail -n 1

# Desde el contenedor de la API (usuario node + grupo jarvis-agent)
sudo docker compose --project-directory /opt/jarvis/compose/core exec api id
sudo docker compose --project-directory /opt/jarvis/compose/core exec api \
  node -e "require('http').get({socketPath:'/run/jarvis-agent/agent.sock',path:'/health'},r=>r.pipe(process.stdout))"
```

## Supuestos no verificados

- Nada de este rol se ejecutó en el host. En WSL pasaron `--syntax-check`, `ansible-lint` (perfil `production`), `yamllint`, el render de las plantillas (helper con `bash -n` y prueba con `docker` simulado, unidades con `systemd-analyze verify`) y el arnés de la regla polkit; el build desde `git archive` + `--frozen-lockfile` se probó en el control node de Windows (en WSL falta instalar Node 24).
- Que el CLI de Docker conecte al socket como root con `CapabilityBoundingSet=` vacío, `PrivateNetwork=yes` y `RestrictAddressFamilies=AF_UNIX` (esperado; el cliente Go solo abre `AF_UNIX` con `DOCKER_HOST` por defecto).
- Que `systemctl` (D-Bus) y polkit funcionen bajo el sandbox completo del servicio (`SystemCallFilter`, `ProtectProc=invisible`, `PrivateNetwork`), y que Node 24 arranque con `SystemCallFilter=~@privileged`, `TasksMax=64` y `MemoryMax=256M`.
- Que `apt-get -s upgrade` funcione como usuario sin privilegios con `ProtectSystem=strict` (solo lee las listas de apt).
- Que `corepack` de Node 24 en el control node descargue y verifique `pnpm@12.30.1` sin intervención.
