# ADR-0003: Disposición de discos y roles de almacenamiento

- Estado: Propuesta
- Fecha: 2026-12-18

## Contexto
Cuatro discos heterogéneos (M.2 256 GB, SSD SATA 120 GB, HDD 1 TB, HDD 500 GB), de edad y
salud desconocidas, sin posibilidad de RAID homogéneo.

## Decisión
| Disco | Rol | Ruta |
|---|---|---|
| M.2 256 GB (LVM) | SO, Docker, estado de apps (PostgreSQL, HA) | `/`, `/var/lib/docker`, `/srv/appdata` |
| SSD SATA 120 GB | Datos reproducibles y rápidos (modelos) | `/srv/fast` |
| HDD 1 TB | Datos de usuario y multimedia | `/srv/data` |
| HDD 500 GB | Repositorio de backups | `/srv/backup` |

Clasificación de datos:
- **Crítico** (backup diario): `/srv/appdata`, `/opt/jarvis`, dumps, fotos, documentos.
- **Reproducible** (sin backup): modelos, imágenes Docker, multimedia re-obtenible.

## Alternativas consideradas
| Alternativa | Por qué no |
|---|---|
| RAID1 1 TB + 500 GB | Capacidad útil 500 GB; RAID no es backup (no protege contra borrado/formateo) |
| mergerfs + SnapRAID | Más piezas; con dos discos de distinto tamaño el beneficio es bajo |
| Modelos en el M.2 | Consume espacio del disco crítico con datos re-descargables |
| PostgreSQL en HDD | Latencia peor sin ventaja |

## Ventajas
- La falla del SSD SATA (probablemente el más gastado) no pierde datos.
- Separación física entre datos y su backup.
- Roles simples de explicar y de recuperar.

## Desventajas / riesgos
- El disco de backup (500 GB) no alcanza para todo `/srv/data`: la multimedia no queda respaldada.
- Backup en el mismo equipo: no protege contra robo, incendio o sobretensión (requiere offsite futuro).
- Si el M.2 falla, se reinstala el SO y se restaura `/srv/appdata` desde restic (RTO de horas).

## Consecuencias
Monitorear tamaño de datos críticos; alertar si superan ~70 % del disco de backup.
