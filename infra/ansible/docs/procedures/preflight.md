# Procedimiento: preflight.yml

**Tipo:** solo lectura. **Riesgo:** nulo (no instala, no escribe archivos, no toca servicios).

## Objetivo

Inspeccionar el host antes de cualquier cambio y obtener los datos para completar las
variables del entorno (discos, GPU, red, SSH).

## Requisitos

- Acceso SSH por clave con `ansible_user` (no root) y `sudo`.
- Inventario y `group_vars` del entorno copiados/configurados.

## Ejecución

```bash
ansible-playbook -i inventories/homelab/hosts.yml playbooks/preflight.yml
# Modo estricto: falla si hay hallazgos
ansible-playbook -i inventories/homelab/hosts.yml playbooks/preflight.yml -e preflight_strict=true
```

## Qué inspecciona

| Área | Comando | Uso del resultado |
|---|---|---|
| SO | facts | Ubuntu ≥ 26.04, x86_64, systemd |
| Discos | `lsblk --json` (MODEL, SERIAL, WWN, UUID, LABEL) | Completar `storage_disks` |
| Referencias estables | `find /dev/disk/by-id` | Completar `by_id` (disco entero, sin `-partN`) |
| SMART | `smartctl -H -i /dev/disk/by-id/...` | Salud de discos declarados |
| Montajes | `findmnt --real` | Ver qué está montado y dónde |
| GPU | `lspci`, `mokutil --sb-state`, `ubuntu-drivers list --gpgpu`, `nvidia-smi` | Elegir `nvidia_driver_package`; Secure Boot |
| SSH | `sshd -T` | Configuración efectiva |
| Firewall | `ufw status verbose` | Estado actual |
| Red | `ss -tlnpH`, `tailscale status` | Puertos escuchando en `0.0.0.0` |

## Completar `storage_disks` a partir del reporte

Para cada disco de datos, cruzar con la etiqueta física y el
[inventario de hardware](../../../../docs/hardware/hardware-inventory.md):

```yaml
- name: data
  label: JARVIS_DATA              # LABEL de la partición
  mount_point: /srv/data
  model: "WDC WD10EZEX-00BN5A0"   # MODEL del disco (lsblk)
  serial: "WD-WCC3F0000000"       # SERIAL del disco (lsblk)
  by_id: "ata-WDC_WD10EZEX-00BN5A0_WD-WCC3F0000000"   # nombre en /dev/disk/by-id
  uuid: "0b1c2d3e-..."            # UUID de la partición ext4
  fstype: ext4
  required: true
```

Si el disco todavía no tiene partición/filesystem, **no se completa `uuid`**: primero se
prepara a mano (ver [storage.md](./storage.md#preparación-manual-previa)).

## Verificación

- El reporte termina con `No findings.` o con una lista de hallazgos a resolver.
- `ansible-playbook ... preflight.yml` debe terminar con `changed=0`.
