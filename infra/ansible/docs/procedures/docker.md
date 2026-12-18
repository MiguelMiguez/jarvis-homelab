# Procedimiento: docker.yml

**Rol:** `docker`. **Riesgo:** bajo-medio (reinicio de `dockerd` al cambiar `daemon.json`).

## Requisitos

- [base](./base.md) aplicado.
- Si hay GPU: [nvidia](./nvidia.md) aplicado antes (orden de site.yml).

## Ejecución

```bash
INV=inventories/homelab/hosts.yml
ansible-playbook -i $INV playbooks/docker.yml --check --diff
ansible-playbook -i $INV playbooks/docker.yml
```

## Comportamiento

- `docker_install_source: docker_ce` → repo oficial de Docker (`docker-ce`, `docker-compose-plugin`).
  `ubuntu` → paquetes del archivo de Ubuntu (`docker.io`, `docker-compose-v2`).
- **Supuesto:** el repo de Docker publica el codename de 26.04. Si no, fijar
  `docker_apt_release` al último publicado o usar `docker_install_source: ubuntu`.
- `/etc/docker/daemon.json`:
  - `log-driver: json-file` con `max-size`/`max-file` (ADR-0014).
  - `live-restore: true` (los contenedores siguen vivos si `dockerd` reinicia).
  - `ip: 127.0.0.1`: un puerto publicado sin IP explícita queda en loopback.
  - Runtime `nvidia` si `docker_enable_nvidia_runtime: true`.
- **No** agrega usuarios al grupo `docker` (equivale a root). `docker_users` existe solo para
  una excepción explícita y documentada.
- No inicia ningún stack.

## Docker socket

Ninguna aplicación de JARVIS monta `/var/run/docker.sock`. La única excepción prevista es
`docker-socket-proxy` en modo lectura (`:ro`, `POST=0`), y `deploy.yml` lo hace cumplir.

## Docker y UFW

Docker inserta reglas de iptables propias y un puerto publicado en `0.0.0.0` **saltea UFW**.
Mitigaciones: `ip: 127.0.0.1` en `daemon.json`, validación de puertos en `deploy.yml` y
verificación con `ss -tlnp` tras cada despliegue.

## Verificación

```bash
sudo docker info --format '{{.LoggingDriver}} {{.LiveRestoreEnabled}}'
sudo docker compose version
sudo ss -tlnp
```
