# Procedimiento: storage.yml

**Roles:** `storage` → `directories`. **Riesgo:** bajo por diseño (ver garantías).
Base: [ADR-0003](../../../../docs/decisions/0003-disk-layout-and-storage-roles.md),
[ADR-0004](../../../../docs/decisions/0004-filesystem-and-storage-safety.md).

## Garantías

- **Nunca** formatea, particiona, borra ni ejecuta `mkfs`/`parted`/`wipefs`/`dd`.
- Por defecto es **solo verificación** (`storage_allow_changes: false`).
- Los cambios no destructivos (entrada en fstab por UUID con `nofail`, montaje, crear el punto
  de montaje vacío y marcarlo `chattr +i`) requieren **dos** variables por línea de comando.
- Se verifican **todos** los discos antes de modificar **cualquiera**.

## Preparación manual previa

Formatear es un paso **manual y único**, descrito en
[deployment-plan.md, etapa 2](../../../../docs/deployment-plan.md). Ansible no lo automatiza.
Al terminarlo, cada disco debe tener:

1. Una partición GPT con ext4 y etiqueta `JARVIS_FAST` / `JARVIS_DATA` / `JARVIS_BACKUP`.
2. El archivo centinela `.jarvis-disk-id` en la raíz del filesystem con `<LABEL>:<UUID>`
   (UUID en minúsculas).

## Qué verifica (por disco)

| Verificación | Fuente |
|---|---|
| Declaración sin `CHANGEME`, sin `/dev/sdX`, sin `nvme0n1`, sin `-partN` | variables |
| `/dev/disk/by-id/<by_id>` existe | `stat` |
| Modelo y serie del disco resuelto coinciden | `lsblk --json` |
| Una partición de **ese** disco tiene el UUID, label y fstype declarados | `lsblk --json` |
| El UUID aparece una sola vez en el sistema (sin clones) | `lsblk --json` |
| El disco no aloja `/`, `/boot` ni swap | `lsblk --json` |
| No está montado en otra ruta, y nada más ocupa su punto de montaje | `lsblk`, facts |
| Si está montado: centinela = `<LABEL>:<UUID>` | `slurp` |

Disco ausente con `required: true` → falla sin cambios. Con `required: false` → se informa.

## Ejecución

```bash
INV=inventories/homelab/hosts.yml

# 1. Solo verificación (por defecto)
ansible-playbook -i $INV playbooks/storage.yml --check --diff
ansible-playbook -i $INV playbooks/storage.yml

# 2. Montaje (no destructivo) tras revisar el reporte del paso 1
ansible-playbook -i $INV playbooks/storage.yml --check --diff \
  -e storage_allow_changes=true -e storage_confirm_host=jarvis
ansible-playbook -i $INV playbooks/storage.yml \
  -e storage_allow_changes=true -e storage_confirm_host=jarvis
```

`storage_confirm_host` debe ser igual al `inventory_hostname` del servidor. **No** dejar
`storage_allow_changes: true` en `group_vars`.

## Qué cambia con autorización

1. Crea el punto de montaje si no existe (`root:root 0755`).
2. Si el disco **no** está montado: verifica que el directorio esté vacío y aplica `chattr +i`.
3. `ansible.posix.mount` con `src: UUID=…`, `opts: defaults,nofail,x-systemd.device-timeout=10s`.
4. Vuelve a leer el centinela ya montado; si no coincide, falla y pide desmontar a mano.

Luego `directories` crea los subdirectorios (`/srv/fast/ollama`, `/srv/data/photos`, …)
**solo** si `mountpoint -q` y el centinela son correctos.

## Verificación

```bash
findmnt -o TARGET,SOURCE,LABEL,UUID /srv/fast /srv/data /srv/backup
cat /srv/data/.jarvis-disk-id
grep -E '/srv/(fast|data|backup)' /etc/fstab        # UUID=..., nofail
sudo umount /srv/backup && lsattr -d /srv/backup    # debe mostrar 'i'; luego: sudo mount /srv/backup
```

Prueba de disco ausente (deployment-plan.md, etapa 3): desconectar el HDD de backup,
arrancar, confirmar que el sistema levanta y que `storage.yml` falla sin modificar nada.

## Si algo sale mal

Ver [recovery.md](../recovery.md#almacenamiento).
