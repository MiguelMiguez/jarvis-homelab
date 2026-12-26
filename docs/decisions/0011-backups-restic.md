# ADR-0011: Backups con restic + pg_dump

- Estado: Propuesta
- Fecha: 2026-12-18

## Contexto
Sin RAID, la protección de datos depende de backups versionados. Un solo disco de backup
de 500 GB en el mismo equipo.

## Decisión
- **restic** (binario único, cifrado, deduplicación) con repositorio en `/srv/backup/restic`.
- `pg_dump` en formato custom antes de cada backup (no se copia el directorio de datos en caliente).
- Timers **systemd** en el host (no dependen de la API ni de Docker).
- Alcance: `/srv/appdata`, `/opt/jarvis`, dumps, `/srv/data/photos`, `/srv/data/documents`.
- Retención: 7 diarios, 4 semanales, 6 mensuales.
- `restic check` semanal; **simulacro de restauración** trimestral (manual, documentado).
- Pre-chequeo obligatorio de montaje + centinela del disco de backup.
- Contraseña del repositorio en Ansible Vault **y** en un gestor de contraseñas externo.
- Futuro: segundo repositorio offsite (cloud compatible con restic) para datos críticos.

## Alternativas consideradas
| Alternativa | Por qué no |
|---|---|
| rsync | Sin versionado ni cifrado nativos |
| BorgBackup | Excelente; restic tiene soporte nativo de destinos cloud para el futuro offsite |
| Duplicati | Más pesado; historial de problemas de restauración |
| Snapshots de filesystem | No es backup (mismo disco) |

## Ventajas
- Versionado protege contra borrado y ransomware local limitado.
- Mismo método para local y offsite.

## Desventajas / riesgos
- Backup en el mismo equipo (sin offsite aún): robo, incendio, sobretensión lo pierden todo.
- Perder la contraseña ⇒ backup irrecuperable.
- `forget --prune` borra snapshots viejos del repositorio (no datos de origen): política fija, no configurable desde JARVIS.

## Consecuencias
JARVIS muestra estado y antigüedad del último backup y alerta si supera 36 h.

## Estado de implementación
- **Local (verificado en vivo en `jarvis`):** `restic`, `pg_dump -Fc`, timers systemd
  (`jarvis-pgdump`, `jarvis-backup`, `jarvis-backup-check`) y restauración probados. El estado se
  publica en `/var/lib/jarvis/backup-status.json`.
- **Offsite (implementado opt-in en rama, sin activar):** el rol Ansible `backup` incluye soporte
  para un segundo repositorio cifrado (`backup_offsite_enabled: false` por defecto) pendiente de
  elegir destino cloud (S3/B2/R2/SFTP).
- El **Estado** de este ADR sigue en *Propuesta*: aceptarlo es decisión del dueño.
