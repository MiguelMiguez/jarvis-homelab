# Procedimiento: backup.yml

**Rol:** `backup`. **Riesgo:** bajo (solo escribe en el repositorio restic verificado y `/srv/backup/dumps`; nunca toca ni borra datos de origen).
Base: [ADR-0011](../../../../docs/decisions/0011-backups-restic.md), [deployment-plan.md §5](../../../../docs/deployment-plan.md#5-etapa-4--backups-antes-que-datos).

## Requisitos

- [storage](./storage.md) aplicado: `/srv/backup`, `/srv/data` y `/srv/appdata` montados con centinelas `.jarvis-disk-id` válidos.
- Contraseña del repositorio restic (≥ 16 caracteres) cargada en Ansible Vault como `vault_backup_restic_password` **y guardada también en un gestor de contraseñas externo** (sin ella el backup es irrecuperable).

## Ejecución

```bash
INV=inventories/homelab/hosts.yml
ansible-playbook -i $INV playbooks/backup.yml --check --diff --ask-vault-pass
ansible-playbook -i $INV playbooks/backup.yml --diff --ask-vault-pass
```

## Qué instala y configura

| Elemento | Ruta / detalle |
|---|---|
| Paquete | `restic` (APT) |
| Contraseña del repo | `/etc/jarvis/restic.pass` (`root:root 0600`) |
| Repositorio restic | `/srv/backup/restic` (`0700`, inicializado si no existe) |
| Dump PostgreSQL | `/srv/backup/dumps/jarvis.dump` (`pg_dump -Fc`, atómico vía `.tmp`) |
| Scripts | `/usr/local/sbin/jarvis-pgdump`, `jarvis-backup`, `jarvis-backup-check` (`0750`) |
| Timers systemd | `jarvis-pgdump.timer` (02:30 diario), `jarvis-backup.timer` (03:00 diario), `jarvis-backup-check.timer` (domingos 04:30) |
| Estado de lectura | `/var/lib/jarvis/backup-status.json` (`0644`), solo tras una corrida exitosa. Lo lee la API (montaje `:ro` de `/var/lib/jarvis`, `GET /api/v1/system/backups`); si tiene más de 36 h, el estado del servidor advierte |

## Garantías de seguridad

- Cada script verifica `mountpoint -q` y el archivo centinela `.jarvis-disk-id` antes de escribir. Si el disco está desmontado o el centinela no coincide, **aborta con error sin escribir nada**.
- `/srv/appdata/postgres` queda excluido del backup de archivos en caliente; PostgreSQL se respalda mediante `pg_dump -Fc`.
- `restic forget --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --prune` opera **solo** sobre snapshots del repositorio.

## Verificación (criterio de salida Fase 2)

```bash
# 1. Confirmar timers activos
sudo systemctl list-timers 'jarvis-*'

# 2. Probar una corrida manual de dump + backup + check
sudo systemctl start jarvis-pgdump.service
sudo systemctl start jarvis-backup.service
sudo systemctl start jarvis-backup-check.service
cat /var/lib/jarvis/backup-status.json

# 3. Simulacro de restauración a directorio temporal
sudo restic -r /srv/backup/restic --password-file /etc/jarvis/restic.pass snapshots
sudo restic -r /srv/backup/restic --password-file /etc/jarvis/restic.pass restore latest \
  --include /srv/backup/dumps --target /tmp/jarvis-restore-test
ls -lh /tmp/jarvis-restore-test/srv/backup/dumps/jarvis.dump
sudo rm -rf /tmp/jarvis-restore-test
```
