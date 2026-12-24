# Procedimiento: base.yml

**Roles:** `common` → `users` → `ssh` → `firewall` → `monitoring`.
**Riesgo:** medio (SSH y firewall). Mitigado con verificaciones previas y orden de tareas.

## Requisitos

- [preflight](./preflight.md) sin hallazgos críticos.
- `users_admin_authorized_keys` con al menos una clave pública real.
- `firewall_lan_subnet` igual a la subred de la notebook (ej. `192.168.1.0/24`).
- `ansible_user` definido en el inventario y presente en `ssh_allow_users`.

## Ejecución

```bash
INV=inventories/homelab/hosts.yml
ansible-playbook -i $INV playbooks/base.yml --check --diff
ansible-playbook -i $INV playbooks/base.yml
```

**Mantener abierta una segunda sesión SSH** durante la primera aplicación: `reload` de sshd
y la activación de UFW no cortan sesiones existentes, y esa sesión sirve de rescate.

## Qué cambia

| Rol | Cambios |
|---|---|
| `common` | Paquetes base, zona horaria, `/etc/apt/apt.conf.d/20auto-upgrades` y `52jarvis-unattended-upgrades` (solo seguridad, sin reinicio) |
| `users` | Usuario admin en `sudo`, `authorized_keys`, hash de contraseña desde Vault (opcional) |
| `ssh` | `/etc/ssh/sshd_config.d/10-jarvis-hardening.conf`: sin root, sin contraseñas, `AllowUsers` |
| `firewall` | UFW: SSH desde LAN y `tailscale0`, puertos de apps solo por `tailscale0`, deny incoming |
| `monitoring` | smartd, lm-sensors, nvme-cli, sysstat, journald ≤ 500 MB, recolectores solo lectura `jarvis-telemetry.service` (CPU/swap/discos/GPU/sensores) y `jarvis-smart-status.timer` (SMART por `by-id`) → `/var/lib/jarvis/*.json` |

## Protecciones anti-bloqueo (rol `ssh`)

1. Assert: puerto 22, `ansible_user` ≠ root y dentro de `AllowUsers`.
2. Cada usuario de `AllowUsers` debe tener `authorized_keys` no vacío; si no, **aborta sin tocar sshd**.
3. El drop-in se valida con `sshd -t -f` antes de escribirse; luego `sshd -t` de la configuración completa.
4. Se usa `reload`, nunca `restart`.
5. El drop-in `10-*` se carga antes que `50-cloud-init.conf` (sshd usa el primer valor leído).

## Verificación

```bash
# Desde la notebook, en una sesión NUEVA:
ssh jarvis@<ip> 'sudo sshd -T | grep -E "^(passwordauthentication|permitrootlogin|allowusers)"'
ssh -o PubkeyAuthentication=no jarvis@<ip>     # debe fallar (sin contraseña)
ssh jarvis@<ip> 'sudo ufw status verbose'
```

Re-ejecutar `base.yml`: debe terminar con `changed=0` (idempotencia).

## Si algo sale mal

Ver [recovery.md](../recovery.md#ssh-bloqueado) y [UFW](../recovery.md#ufw-bloquea-el-acceso).
