# Procedimiento: deploy.yml

**Rol:** `directories` + tareas de despliegue. **Riesgo:** bajo. **No** ejecuta `docker compose up`.

## Alcance

Prepara `/opt/jarvis/compose/<stack>/` con `compose.yaml` y `.env` (desde Vault) y crea las redes
Docker compartidas `jarvis-ai`, `jarvis-notify` y `jarvis-media` (`--internal`) si faltan. Levantar
cada stack es manual y por fase ([ADR-0016](../../../../docs/decisions/0016-ansible-host-config-secrets.md)).
Los stacks disponibles están en [`infra/compose/`](../../../compose/README.md). Ningún stack se
despliega por defecto: `deploy_stacks: []` hasta habilitarlos por fase. `compose.dev.yaml` nunca se copia.

Si `core` está en `deploy_stacks`, además crea el grupo de sistema `jarvis-agent` si no existe
(idempotente, misma definición que el rol [agent](./agent.md)), lee su gid con `getent` y agrega
`JARVIS_AGENT_GID=<gid>` al `.env` de `core` (obligatorio para `group_add` del `api`). Un valor en
`vault_deploy_stack_env.core.JARVIS_AGENT_GID` tiene prioridad. Así `core` se puede desplegar antes
que el agente; en ese caso las tools `host.*` / `gaming.*` fallan al conectar hasta aplicar `agent.yml`.

## Requisitos

- [docker](./docker.md) aplicado.
- `infra/compose/<stack>/compose.yaml` en el repo para cada stack de `deploy_stacks`.
- Valores del `.env` en `vault_deploy_stack_env.<stack>`.

## Ejecución

```bash
INV=inventories/homelab/hosts.yml
ansible-playbook -i $INV playbooks/deploy.yml --check --diff
ansible-playbook -i $INV playbooks/deploy.yml
# Luego, manualmente en el servidor (todos los servicios tienen profile: sin él no arranca nada):
sudo docker compose --project-directory /opt/jarvis/compose/<stack> --profile <profile> up -d
```

## Política de Compose (se valida antes de copiar cualquier stack)

| Regla | Excepción |
|---|---|
| Imagen con tag o digest, nunca `:latest` | — |
| Sin `privileged: true` | — |
| Sin dispositivos de bloque (`/dev/sd*`, `/dev/nvme*`, `/dev/disk/*`) | — |
| Sin `docker.sock` | `docker-socket-proxy`, solo `:ro` |
| Puertos publicados solo en `127.0.0.1:` | — |
| Sin `network_mode: host` | `homeassistant` |

Un servicio que viola la política hace fallar el playbook **sin copiar nada**.

## Archivos en el servidor

| Ruta | Dueño | Modo |
|---|---|---|
| `/opt/jarvis` | root:root | 0755 (traversable: el admin llega a su `/opt/jarvis/repo`) |
| `/opt/jarvis/compose` | root:root | 0750 |
| `/opt/jarvis/compose/<stack>/compose.yaml` | root | 0640 |
| `/opt/jarvis/compose/<stack>/.env` | root | 0600 |

`/opt/jarvis` y `/opt/jarvis/compose` eran del admin hasta la revisión de seguridad de ADR-0010 (H1): quien es dueño de un directorio padre puede renombrar y reemplazar hijos de root (`/opt/jarvis/agent`, `compose/<stack>/compose.yaml`) sin `sudo`. El rol `directories` los pasa a `root:root` en la próxima corrida de `deploy.yml`; todo el despliegue ya corre como root (`become`) y los comandos de Compose se ejecutan con `sudo`. `/opt/jarvis/repo` (checkout para construir la imagen del API) sigue siendo del admin; crearlo requiere `sudo` (`sudo install -d -o <admin> -g <admin> /opt/jarvis/repo`).

## Verificación

```bash
sudo docker compose --project-directory /opt/jarvis/compose/<stack> config --quiet
sudo stat -c '%a %U' /opt/jarvis/compose/<stack>/.env     # 600 root
```
