# Procedimiento: deploy.yml

**Rol:** `directories` + tareas de despliegue. **Riesgo:** bajo. **No** ejecuta `docker compose up`.

## Alcance

Prepara `/opt/jarvis/compose/<stack>/` con `compose.yaml` y `.env` (desde Vault) y crea las redes
Docker compartidas `jarvis-ai`, `jarvis-notify` y `jarvis-media` (`--internal`) si faltan. Levantar
cada stack es manual y por fase ([ADR-0016](../../../../docs/decisions/0016-ansible-host-config-secrets.md)).
Los stacks disponibles están en [`infra/compose/`](../../../compose/README.md). Ningún stack se
despliega por defecto: `deploy_stacks: []` hasta habilitarlos por fase. `compose.dev.yaml` nunca se copia.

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
| `/opt/jarvis/compose/<stack>/compose.yaml` | root | 0640 |
| `/opt/jarvis/compose/<stack>/.env` | root | 0600 |

## Verificación

```bash
sudo docker compose --project-directory /opt/jarvis/compose/<stack> config --quiet
sudo stat -c '%a %U' /opt/jarvis/compose/<stack>/.env     # 600 root
```
