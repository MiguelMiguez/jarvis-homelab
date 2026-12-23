# Procedimiento: agent.yml

**Rol:** `agent`. **Riesgo:** medio (el usuario `jarvis-agent` está en el grupo `docker`, equivalente a root; por eso el catálogo es cerrado y la revisión de seguridad es obligatoria antes de habilitarlo).
Base: [ADR-0010](../../../../docs/decisions/0010-controlled-admin-operations.md), [roadmap › Fase 8](../../../../docs/roadmap.md#fase-8--acciones-administrativas-controladas).

> **Estado:** implementado en el repo, **sin aplicar ni probar en el host**. ADR-0010 sigue en *Propuesta*: la revisión de seguridad del agente está pendiente.

## Qué es

`jarvis-agent` (`apps/agent`) es un proceso Node en el host que escucha **solo** en un socket Unix y ejecuta acciones de un **catálogo estático** (`apps/agent/src/catalog.ts`). Recibe exactamente `{ actionId, requestId }`: cualquier otro campo → `400 forbidden_parameters`; acción fuera de catálogo → `404 unknown_action`. Ejecuta con `execFile` y `shell: false`, sin parámetros libres.

| `actionId` | Comando fijo | Privilegio que usa |
|---|---|---|
| `restart:<id>` | `docker restart jarvis-<stack>-<servicio>-1` | grupo `docker` |
| `backup:run` | `systemctl start --no-block jarvis-backup.service` | regla polkit |
| `backup:check` | `systemctl start --no-block jarvis-backup-check.service` | regla polkit |
| `apt:list-upgrades` | `apt-get -s upgrade` (simulación) | ninguno |
| `gaming:start` / `gaming:stop` | `systemctl start --no-block` / `stop --no-block jarvis-gaming.service` | regla polkit |
| `gaming:status` | `systemctl is-active jarvis-gaming.service` (solo lectura; exit `3` = "no activo" es una respuesta válida, `okExitCodes`) | ninguno (consulta de propiedades, sin polkit) |

Contenedores reiniciables (`<id>`): `ollama`, `whisper`, `piper`, `searxng`, `homeassistant`, `ntfy`, `jellyfin`, `radarr`, `sonarr`, `prowlarr`, `qbittorrent`. **`api` no está** a propósito: reiniciarse a sí misma perdería el resultado de la aprobación y la auditoría. La lista del API (`RESTARTABLE_SERVICES` en `apps/api/src/tools/builtin/admin-tools.ts`) y la del agente deben ser idénticas; lo verifica un test del API.

En el API, todas las tools `host.*` y `gaming.*` son **L2** (solo `admin`, aprobación humana) y **personales** (`personal = true`: nunca se ofrecen a LLMs cloud, ADR-0007). Única excepción: `gaming.status`, lectura **L0** (solo `admin`, personal). Lo que hace Gaming Mode en el host (detener contenedores, ajustar la CPU) lo hacen los helpers root de la propia unidad (`ExecStartPre=+` / `ExecStopPost=+`, rol `gaming`): el agente no gana permisos nuevos. Ver [gaming.md](./gaming.md).

## Requisitos

- [docker](./docker.md) aplicado (el grupo `docker` debe existir) y [backup](./backup.md) si se quieren usar `backup:*`.
- `playbooks/gaming.yml` solo si se quiere `gaming:*` (sin la unidad, `systemctl` falla y la tool devuelve el error). Procedimiento: [gaming.md](./gaming.md).
- **Checkout del repo en el servidor** en `agent_repo_dir` (por defecto `/opt/jarvis/repo`), con lo commiteado y **propiedad de `agent_build_user`** (por defecto `jarvis_admin_user`), que debe poder escribir `node_modules/` y `apps/agent/dist/`. Ningún playbook clona el repo; se copia igual que para construir la imagen del API:

  ```bash
  # Desde el control node (WSL), en la raíz del repo
  ssh <admin>@jarvis 'sudo mkdir -p /opt/jarvis/repo && sudo chown <admin>: /opt/jarvis/repo && rm -rf /opt/jarvis/repo/*'
  git archive --format=tar HEAD | ssh <admin>@jarvis 'tar -x -C /opt/jarvis/repo'
  ```

- Salida a internet en la primera corrida: tarball de Node.js (`nodejs.org`, verificado con SHA-256 fijado en `agent_node_sha256`), `pnpm` vía corepack y las dependencias de desarrollo del agente según `pnpm-lock.yaml`.

## Ejecución

```bash
INV=inventories/homelab/hosts.yml
ansible-playbook -i $INV playbooks/agent.yml --check --diff --ask-vault-pass
ansible-playbook -i $INV playbooks/agent.yml --diff --ask-vault-pass
ansible-playbook -i $INV playbooks/agent.yml --check --diff --ask-vault-pass   # esperado: changed=0

# Después: renderizar JARVIS_AGENT_GID en el .env de core y recrear la API
ansible-playbook -i $INV playbooks/deploy.yml --diff --ask-vault-pass
sudo docker compose --project-directory /opt/jarvis/compose/core --profile app up -d api
```

En `--check` se omiten la descompresión de Node, el build y el arranque (dependen de pasos anteriores).

## Qué instala y configura

| Elemento | Ruta / detalle |
|---|---|
| Usuario / grupo | `jarvis-agent` (sistema, `nologin`, sin home), miembro de `docker`. El rol informa el gid (`agent_gid`) |
| Node.js | Tarball oficial v24.24.0 (`agent_node_version`, igual que `apps/api/Dockerfile`) en `/usr/local/lib/jarvis-node/` (`root`, fuera del backup de `/opt/jarvis`) |
| Build | Como `agent_build_user` (no root): `corepack pnpm@12.30.1 --filter @jarvis/agent install --frozen-lockfile --ignore-scripts` y `... build` (`tsc`) |
| Código instalado | `/opt/jarvis/agent/{dist/,package.json}` (`root:root`, `0644`/`0755`): el agente no puede modificarse a sí mismo. Un cambio en estos archivos reinicia el servicio (handler) |
| Servicio | `/etc/systemd/system/jarvis-agent.service` (`enabled` + `started`), `NoNewPrivileges`, `ProtectSystem=strict`, `ProtectHome`, `PrivateTmp` |
| Directorio del socket | `/run/jarvis-agent` `0750 jarvis-agent:jarvis-agent`: `RuntimeDirectory=` (usa `User=`/`Group=` del servicio) + `/etc/tmpfiles.d/jarvis-agent.conf` (lo crea al boot, antes de Docker) + `RuntimeDirectoryPreserve=yes` (mismo inodo entre reinicios, necesario para el bind mount del API) |
| Socket | `/run/jarvis-agent/agent.sock` `0660 jarvis-agent:jarvis-agent` (el agente hace `chmod` al escuchar) |
| polkit | Paquete `polkitd` + `/etc/polkit-1/rules.d/50-jarvis-agent.rules` (`root`, `0644`) |

### Regla polkit

Solo el usuario `jarvis-agent`, solo la acción `org.freedesktop.systemd1.manage-units`, solo `verb` `start`/`stop` y solo las unidades exactas `jarvis-backup.service`, `jarvis-backup-check.service` y `jarvis-gaming.service` (`action.lookup("unit")` / `action.lookup("verb")`). Todo lo demás cae en `NOT_HANDLED` → política por defecto (autenticación de admin, que el agente no tiene). `restart`, `enable`, `mask`, edición de unidades (`manage-unit-files`) y `daemon-reload` siguen prohibidos. `systemctl is-active` (`gaming:status`) solo lee propiedades por D-Bus y no pasa por polkit. Las listas viven en `agent_polkit_units` / `agent_polkit_verbs` y deben coincidir con el catálogo (test en `apps/agent/src/server.spec.ts`).

### Cómo llega la API al socket

El contenedor `api` (usuario `node`) monta `/run/jarvis-agent` **solo lectura** y recibe el grupo `jarvis-agent` con `group_add: ${JARVIS_AGENT_GID}` (ver [infra/compose/README.md › core](../../../compose/README.md#core)). Con eso atraviesa el directorio (`x` de grupo en `0750`) y abre el socket (`rw` de grupo en `0660`). `deploy.yml` crea el grupo si falta, lee su gid con `getent` y lo escribe en `/opt/jarvis/compose/core/.env` (un valor en `vault_deploy_stack_env.core.JARVIS_AGENT_GID` tiene prioridad).

## Verificación (criterio de salida Fase 8)

```bash
systemctl status jarvis-agent --no-pager
ls -ld /run/jarvis-agent; ls -l /run/jarvis-agent/agent.sock      # drwxr-x--- / srw-rw----, jarvis-agent
getent group jarvis-agent; sudo grep JARVIS_AGENT_GID /opt/jarvis/compose/core/.env

# Catálogo y rechazo fuera de catálogo (como root, desde el host)
sudo curl -s --unix-socket /run/jarvis-agent/agent.sock http://agent/actions
sudo curl -s --unix-socket /run/jarvis-agent/agent.sock -H 'content-type: application/json' \
  -d '{"actionId":"shell:exec","requestId":"t1"}' http://agent/execute          # 404 unknown_action

# polkit: permitido vs. denegado (sin tocar nada real)
sudo -u jarvis-agent systemctl start --no-block jarvis-backup-check.service      # OK
sudo -u jarvis-agent systemctl restart jarvis-backup-check.service               # Access denied
sudo -u jarvis-agent systemctl stop ssh.service                                  # Access denied

# Desde el contenedor de la API (usuario node + grupo jarvis-agent)
sudo docker compose --project-directory /opt/jarvis/compose/core exec api id
sudo docker compose --project-directory /opt/jarvis/compose/core exec api \
  node -e "require('http').get({socketPath:'/run/jarvis-agent/agent.sock',path:'/health'},r=>r.pipe(process.stdout))"
```

## Supuestos no verificados

- Nada de este rol se ejecutó todavía (Ansible no corre en el entorno de desarrollo Windows): pendientes `--syntax-check`, `ansible-lint` y la corrida real.
- Que `corepack` de Node 24.24.0 descargue y verifique `pnpm@12.30.1` sin intervención.
- Que polkit evalúe la regla con `NoNewPrivileges=yes` en el servicio (esperado: polkit autoriza por D-Bus, no por setuid).
- Que `docker restart` funcione con `ProtectSystem=strict` y sin `HOME` (esperado: solo usa `/var/run/docker.sock`).
