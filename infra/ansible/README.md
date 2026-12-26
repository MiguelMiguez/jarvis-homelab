# infra/ansible — Configuración del host JARVIS

Configuración reproducible del servidor (Ubuntu Server 26.04 LTS) con Ansible, según
[ADR-0016](../../docs/decisions/0016-ansible-host-config-secrets.md). El control node es
**WSL2 Ubuntu** en la notebook del owner, conectado al servidor por SSH.

> **Estado (2026-12-25):** roles y playbooks aplicados y verificados en **`jarvis`**
> (incluidos `caddy`, `backup`, `agent`, `gaming`, `notify` y `dns`/AdGuard Home). La copia offsite
> en `backup` es opt-in (`backup_offsite_enabled: false` por defecto).

## Contenido

```text
infra/ansible/
├── ansible.cfg                 # inventario por defecto = development
├── requirements.yml            # colecciones (ansible.posix, community.general)
├── requirements.txt            # ansible-core, ansible-lint, yamllint (venv)
├── Makefile                    # atajos (lint, check, apply)
├── inventories/
│   ├── development/            # VM descartable, sin GPU ni discos de datos
│   │   ├── hosts.example.yml   # copiar a hosts.yml (gitignored)
│   │   ├── vault.example.yml   # claves esperadas del vault (sin valores)
│   │   └── group_vars/all/main.yml
│   └── homelab/                # servidor real
│       └── (misma estructura)
├── playbooks/
│   ├── preflight.yml           # SOLO LECTURA
│   ├── base.yml                # common, users, ssh, firewall, monitoring
│   ├── remote-access.yml       # tailscale + reglas de firewall en tailscale0
│   ├── storage.yml             # storage (verificación) + directories
│   ├── nvidia.yml              # driver fijado + nvidia-container-toolkit
│   ├── docker.yml              # Docker Engine + Compose plugin
│   ├── deploy.yml              # copia stacks Compose + .env desde Vault (sin "up")
│   ├── backup.yml              # restic + pg_dump + timers systemd (ADR-0011)
│   ├── caddy.yml               # Caddy en el host con HTTPS de Tailscale (ADR-0005)
│   ├── agent.yml               # jarvis-agent: build, systemd, socket, polkit (ADR-0010)
│   ├── gaming.yml              # Gaming Mode bajo demanda (ADR-0017)
│   └── site.yml                # todo, en el orden del plan de despliegue
├── roles/                      # common, users, ssh, firewall, docker, nvidia,
│                               # storage, tailscale, directories, monitoring, backup, caddy,
│                               # agent, gaming
└── docs/
    ├── procedures/             # un procedimiento por playbook
    ├── secrets.md              # Ansible Vault
    └── recovery.md             # recuperación ante errores
```

## Roles

| Rol | Qué hace | Qué NO hace |
|---|---|---|
| `common` | Paquetes base, zona horaria, `unattended-upgrades` solo seguridad, GRUB Zen 1 (`processor.max_cstate=1 idle=nomwait rcu_nocbs=0-7`) | Reiniciar el host |
| `users` | Usuario admin, claves SSH públicas, cuentas de servicio sin login | Guardar contraseñas en texto plano |
| `ssh` | Drop-in de hardening validado con `sshd -t`, `reload` (`AllowTcpForwarding local`, `GatewayPorts no`) | Cambiar el puerto; aplicar sin claves verificadas |
| `firewall` | UFW deny-by-default; SSH desde LAN y `tailscale0`; puertos TCP y UDP (`53/udp` AdGuard) solo por `tailscale0` | Deshabilitar UFW; abrir TCP a "any" |
| `docker` | Docker Engine, Compose, `daemon.json` (rotación de logs, bind por defecto `127.0.0.1`) | Agregar usuarios al grupo `docker` (salvo lista explícita) |
| `nvidia` | Driver fijado por variable (`nvidia-driver-580-server-open`), `nvidia-container-toolkit`, persistencia | Elegir driver solo; reiniciar |
| `storage` | Verifica modelo + serie + by-id + UUID + label + centinela; con doble autorización: fstab por UUID, montaje, `chattr +i` | `mkfs`, `parted`, `wipefs`, `dd` (prohibidos, ADR-0004) |
| `tailscale` | Instala y une al tailnet con auth key del Vault, tag `tag:homelab` | Funnel; `--reset` de un nodo ya logueado |
| `directories` | `/opt/jarvis`, `/srv/appdata/*` (incluye `ntfy`, `adguard`), subdirectorios de datos | Escribir en un disco sin montaje + centinela verificados |
| `monitoring` | smartmontools/smartd, lm-sensors, nvme-cli, sysstat, límite de journald, timers de telemetría hardware/SMART JSON | Prometheus/Grafana (ADR-0014) |
| `backup` | `restic` + `pg_dump -Fc` + timers systemd con pre-chequeo de montaje y centinela; copia offsite opt-in (`backup_offsite_enabled`) | Borrar/modificar datos de origen; copiar PGDATA en caliente |
| `caddy` | Caddy en el host con TLS automático de Tailscale (`ts.net`), `:443`, `:8443` HA, `:8444` ntfy, `:8445` AdGuard, `:8920` / LAN `:8096` Jellyfin | Abrir puerto 80; exponer servicios fuera de `tailscale0` |
| `agent` | Usuario `jarvis-agent`, Node 24 fijado con SHA-256, build no-root de `apps/agent`, servicio systemd con socket Unix `0660`, regla polkit (solo `start`/`stop` de 3 unidades exactas) | Acciones fuera del catálogo; shell; reiniciar el contenedor `api` |
| `gaming` | Gaming Mode bajo demanda (ADR-0017): sesión kiosk de logind en `tty7` (`jarvis-gaming.service`, deshabilitada al boot), Gamescope + Steam (`i386`, libs NVIDIA de 32 bits, KMS), PCSX2 Flatpak, DualSense (bluez, udev, desconexión Bluetooth automática al salir), Sunshine opcional con UFW solo `tailscale0`/LAN, helpers root que detienen y restauran los contenedores pesados | Instalar un escritorio o display manager; arrancar al boot; reiniciar el host; abrir puertos a "any" |

## 1. Preparar el control node (WSL2 Ubuntu)

```bash
# En PowerShell (una vez): instalar Ubuntu en WSL2
wsl --install -d Ubuntu

# Dentro de WSL2
sudo apt update && sudo apt install -y python3-venv python3-pip git openssh-client make whois

# Clonar el repo DENTRO del filesystem de WSL (no en /mnt/c):
# en /mnt/c los directorios son world-writable y Ansible IGNORA ansible.cfg.
git clone <url-del-repo> ~/jarvis-homelab
cd ~/jarvis-homelab/infra/ansible

python3 -m venv ~/.venvs/jarvis-ansible
source ~/.venvs/jarvis-ansible/bin/activate
pip install -r requirements.txt
ansible-galaxy collection install -r requirements.yml
```

Clave SSH (si no existe), con permisos correctos en el filesystem de WSL:

```bash
ssh-keygen -t ed25519 -C "owner@notebook"
chmod 700 ~/.ssh && chmod 600 ~/.ssh/id_ed25519
ssh-copy-id jarvis@<ip-lan-del-servidor>     # el instalador de Ubuntu ya creó el usuario
ssh jarvis@<ip-lan-del-servidor> true        # debe entrar sin contraseña
```

## 2. Configurar el entorno

```bash
cp inventories/homelab/hosts.example.yml inventories/homelab/hosts.yml
$EDITOR inventories/homelab/hosts.yml                  # IP, usuario
$EDITOR inventories/homelab/group_vars/all/main.yml    # clave pública, subred LAN, etc.
ansible-vault create inventories/homelab/group_vars/all/vault.yml   # ver docs/secrets.md
```

Variables por entorno:

| Variable | development | homelab |
|---|---|---|
| `nvidia_enabled` | `false` | `true` (requiere `nvidia_driver_package`) |
| `tailscale_enabled` | `false` | `true` |
| `storage_disks` | `[]` | 3 discos (completar `CHANGEME` desde el preflight) |
| `storage_allow_changes` | `false` | `false` (se habilita solo por `-e`) |
| `directories_appdata_require_mount` | `false` | `true` |
| `firewall_lan_subnet` | `192.168.56.0/24` | `192.168.1.0/24` |

## 3. Ejecutar

Regla: **siempre `--check --diff` primero**, revisar, y recién después aplicar.

```bash
# Contraseña del vault: --ask-vault-pass, o un archivo fuera del repo:
export ANSIBLE_VAULT_PASSWORD_FILE=~/.config/jarvis/vault_pass   # chmod 600

INV=inventories/homelab/hosts.yml

ansible-playbook -i $INV playbooks/preflight.yml                 # solo lectura
ansible-playbook -i $INV playbooks/base.yml --check --diff
ansible-playbook -i $INV playbooks/base.yml
```

Orden recomendado (cada uno con su procedimiento en [docs/procedures/](./docs/procedures/)):

1. [preflight](./docs/procedures/preflight.md) → 2. [base](./docs/procedures/base.md) →
3. [remote-access](./docs/procedures/remote-access.md) → 4. [storage](./docs/procedures/storage.md) →
5. [nvidia](./docs/procedures/nvidia.md) → 6. [docker](./docs/procedures/docker.md) →
7. [deploy](./docs/procedures/deploy.md). [site.yml](./docs/procedures/site.md) ejecuta todo en ese orden.

Fuera de `site.yml` (opt-in, Fases 8–9): [agent](./docs/procedures/agent.md) (`jarvis-agent`,
catálogo cerrado por socket Unix + regla polkit, ADR-0010) y [gaming](./docs/procedures/gaming.md)
(Gaming Mode, ADR-0017).

Atajos con `make` (por defecto `ENV=development`):

```bash
make lint
make check PLAYBOOK=base ENV=homelab
make apply PLAYBOOK=base ENV=homelab
make preflight ENV=homelab
```

## Garantías de seguridad

- `preflight.yml` es exclusivamente de lectura (solo `setup`, `stat`, `debug` y comandos de
  inspección con `changed_when: false`).
- Discos identificados por **modelo + serie + `/dev/disk/by-id` + UUID**. Las declaraciones con
  `/dev/sdX`, `nvme0n1`, particiones (`-partN`) o `CHANGEME` son rechazadas.
- Ningún rol contiene `mkfs`, `parted`, `wipefs`, `dd`, `community.general.filesystem` ni
  `community.general.parted`. Formatear es un procedimiento **manual**
  ([deployment-plan.md, etapa 2](../../docs/deployment-plan.md)).
- `storage_allow_changes` es `false` por defecto y además exige
  `-e storage_confirm_host=<inventory_hostname>`. Toda la verificación de **todos** los discos
  corre antes de cualquier cambio.
- SSH: puerto fijo 22, `AllowUsers` debe incluir a `ansible_user`, se verifica que cada usuario
  permitido tenga `authorized_keys` antes de deshabilitar contraseñas, `sshd -t` antes de `reload`.
- UFW: primero se permiten SSH (LAN + `tailscale0`), luego se habilita. Nunca se deshabilita.
  Puertos de aplicaciones solo por `tailscale0`. UDP 41641 desactivado por defecto.
- Secretos solo en Ansible Vault (gitignored); tareas con secretos usan `no_log: true`.
- `deploy.yml` rechaza stacks que monten `docker.sock` (salvo `docker-socket-proxy` en `:ro`),
  publiquen puertos fuera de `127.0.0.1` (salvo la excepción allowlisted de AdGuard Home
  `tailscale0:53`, ADR-0021), usen `privileged`, dispositivos de bloque o `:latest`.

## Supuestos verificados en Ubuntu 26.04.1 (`jarvis`)

- Repositorios APT de Docker, Tailscale y NVIDIA operativos en `jarvis`.
- Driver NVIDIA fijado y verificado: `nvidia-driver-580-server-open` con módulo precompilado
  `linux-modules-nvidia-580-server-open-generic` (`580.196.07`, CUDA 13.0).
- `ssh.service` + hardening aplicado y verificado con `AllowTcpForwarding local`.

## Validación

Ver el estado real de validación en [docs/procedures/site.md](./docs/procedures/site.md#validación-estática).
Comandos:

```bash
make lint                     # yamllint + ansible-lint
make syntax                   # ansible-playbook --syntax-check de cada playbook
```
