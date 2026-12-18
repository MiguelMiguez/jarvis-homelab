# ADR-0004: ext4 y protección contra formateos accidentales

- Estado: Propuesta
- Fecha: 2026-12-18

## Contexto
El riesgo más probable de pérdida de datos en un homelab es el error humano (elegir el
`/dev/sdX` equivocado, un playbook mal parametrizado, un `prune`), seguido de fallas de
hardware. Además, un agente de IA con herramientas podría proponer comandos destructivos.

## Decisión

### Filesystem
ext4 en todos los discos, con etiqueta (`JARVIS_FAST`, `JARVIS_DATA`, `JARVIS_BACKUP`).

### Controles contra formateo y borrado
1. **Preparación manual única** de discos, documentada en el plan de despliegue, con los
   HDD desconectados durante la instalación del SO.
2. **Ansible solo verifica**: `assert` sobre UUID, label y centinela. Prohibidos los módulos
   `filesystem`, `parted`, y comandos `mkfs`/`wipefs`/`dd` (lista en `CLAUDE.md`).
3. **Identificación estable**: `UUID=` en fstab, `/dev/disk/by-id` en procedimientos.
4. **Centinela** `.jarvis-disk-id` (`<LABEL>:<UUID>`) en la raíz de cada disco; todo job
   que escribe verifica `mountpoint -q` + centinela y aborta si no coinciden.
5. **Punto de montaje inmutable** (`chattr +i` sobre el directorio vacío) para que, si el
   disco no monta, nadie escriba en el disco del sistema.
6. `nofail` + `x-systemd.device-timeout` para que un disco ausente no impida arrancar.
7. **Bind mounts explícitos** en Compose, nunca volúmenes anónimos; `docker volume prune`
   y `system prune --volumes` prohibidos.
8. **API de almacenamiento solo lectura**; acciones de disco son L3 (no existen).
9. **Backups versionados** (ADR-0011) como última línea de defensa.
10. Multimedia montada `:ro` en los contenedores que solo leen.

## Alternativas consideradas
| Alternativa | Ventaja | Por qué no (por ahora) |
|---|---|---|
| Btrfs con snapshots | Snapshots instantáneos y checksums | Más complejidad operativa y de recuperación; restic cubre el versionado |
| ZFS | Integridad y snapshots excelentes | Consumo de RAM (ARC) con 16 GB; sin redundancia los checksums solo detectan, no reparan |
| XFS | Buen rendimiento | No se puede reducir; sin ventaja relevante |

## Ventajas
- ext4 es estable, con herramientas de recuperación maduras y cero tuning.
- Las protecciones son simples, verificables y no dependen de una tecnología extra.

## Desventajas / riesgos
- Sin checksums de datos: la corrupción silenciosa no se detecta en el disco (mitigación
  parcial: `restic check --read-data-subset`).
- Sin snapshots locales instantáneos: un borrado se recupera desde el último backup
  (hasta 24 h de pérdida).
- `chattr +i` puede confundir en mantenimiento manual: documentarlo.

## Consecuencias
Revisar Btrfs para `/srv/data` si aparece la necesidad de snapshots frecuentes.
