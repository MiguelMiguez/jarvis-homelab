# Plan de despliegue

> Estado: **propuesta**. Ningún paso fue ejecutado. Cada etapa tiene una verificación
> explícita: no se avanza si falla.

## 0. Convenciones del host

| Ruta | Disco | Contenido |
|---|---|---|
| `/opt/jarvis/` | M.2 | Checkout del repo (`infra/compose`), `.env` por stack (600) |
| `/srv/appdata/<servicio>/` | M.2 | Estado persistente (PostgreSQL, HA, ntfy, Jellyfin, config de Frigate) — **en backup** |
| `/srv/fast/{ollama,whisper,piper,jellyfin-cache}/` | SSD SATA | Modelos y cachés (reproducibles) |
| `/srv/data/{media,photos,documents,frigate}/` | HDD 1 TB | Datos de usuario |
| `/srv/backup/restic/` | HDD 500 GB | Repositorio restic |

Se usan **bind mounts** a estas rutas, no volúmenes Docker anónimos: hacen visible dónde
vive cada dato y evitan pérdidas por `docker volume prune`.

## 1. Etapa 0 — Preparación física

1. Aplicar ajustes de BIOS del [inventario](./hardware/hardware-inventory.md#4-configuración-de-bios-a-aplicar-fase-0).
2. memtest86+, SMART de todos los discos, registrar series.
3. Etiquetar físicamente cada disco con su rol.

**Verificación:** inventario completado, sin errores de memoria ni SMART críticos.

## 2. Etapa 1 — Instalación de Ubuntu Server 26.04 LTS

1. Antes de instalar, **desconectar los cables SATA de los dos HDD** (evita elegir el
   disco equivocado en el instalador).
2. Instalar en el M.2 con LVM según el particionado del inventario. Dejar espacio libre en el VG.
3. Crear usuario admin, habilitar OpenSSH, cargar clave pública.
4. Apagar, reconectar discos.

**Verificación:** `lsblk -o NAME,SIZE,MODEL,SERIAL,MOUNTPOINT` muestra el SO solo en el M.2.

## 3. Etapa 2 — Preparación MANUAL de discos de datos

> Este es el **único** momento en que se formatean discos, y se hace a mano, nunca con Ansible.

Procedimiento por disco (SSD 120, HDD 1 TB, HDD 500 GB):

1. Identificar por número de serie: `ls -l /dev/disk/by-id/` y cruzar con el inventario.
2. Confirmar que el disco **no** contiene datos a conservar (si contiene, copiarlos antes).
3. Crear partición GPT única y filesystem ext4 **con etiqueta** (`JARVIS_FAST`, `JARVIS_DATA`, `JARVIS_BACKUP`).
4. Registrar UUID en el inventario y en las variables de Ansible.
5. Crear punto de montaje vacío y protegerlo: `chattr +i /srv/data` (con el disco desmontado).
6. Montar y crear el centinela: `/srv/data/.jarvis-disk-id` con contenido `JARVIS_DATA:<UUID>`.

Si un disco ya tiene datos valiosos, **no se formatea**: se documenta y se adapta el plan.

**Verificación:** `findmnt` muestra cada etiqueta en su ruta; el centinela coincide.

## 4. Etapa 3 — Bootstrap con Ansible

Estructura implementada (detalle en [infra/ansible/README.md](../infra/ansible/README.md)):

```text
infra/ansible/
├── inventories/{development,homelab}/   # hosts.example.yml, group_vars/all/{main.yml,vault.yml}
├── playbooks/   # preflight, base, remote-access, storage, nvidia, docker, deploy, site
└── roles/
    ├── common       # paquetes, zona horaria, unattended-upgrades (solo seguridad)
    ├── users        # usuario admin, claves SSH, cuentas de servicio
    ├── ssh          # hardening con verificaciones anti-bloqueo
    ├── firewall     # UFW según network-architecture.md
    ├── tailscale    # instalación, tag, up (auth key en vault)
    ├── storage      # SOLO verificación: modelo, serie, by-id, UUID, label, centinela; fstab con nofail
    ├── directories  # /opt/jarvis, /srv/appdata, subdirectorios solo en discos verificados
    ├── nvidia       # driver fijado + nvidia-container-toolkit
    ├── docker       # Docker Engine + Compose plugin, daemon.json (log rotation)
    └── monitoring   # smartd, sensores, sysstat, límite de journald
```

Pendientes para su fase: rol `caddy` (Fase 1) y rol `backup` (restic + timers, Fase 2).

Orden de ejecución: `preflight → base (common, users, ssh, firewall, monitoring) → remote-access (tailscale)
→ storage (+ directories) → nvidia → docker → deploy`.

Reglas del rol `storage`:
- Usa `ansible.posix.mount` con `src: UUID=...`, `opts: defaults,nofail,x-systemd.device-timeout=10s`,
  solo con `-e storage_allow_changes=true -e storage_confirm_host=<host>`.
- Falla (`assert`) si modelo, serie, by-id, UUID, label o centinela no coinciden.
- No contiene ninguna tarea de formateo ni particionado.

Ejecución: primero `--check --diff`, luego aplicar.

**Verificación:**
- `sudo ufw status verbose` coincide con la tabla de firewall.
- `tailscale status` muestra el nodo con `tag:homelab`.
- `nvidia-smi` muestra la RTX 2060.
- `docker run --rm --gpus all <imagen-cuda-fijada> nvidia-smi` funciona.
- Reinicio completo: todo monta y vuelve solo.
- Prueba de disco ausente: desconectar el HDD de backup, arrancar, confirmar que el sistema
  levanta y que el job de backup **se niega** a correr.

## 5. Etapa 4 — Backups antes que datos

1. Inicializar repositorio restic en `/srv/backup/restic` (contraseña en vault y en un
   gestor de contraseñas fuera del servidor).
2. Timers systemd:
   - `jarvis-pgdump` diario (antes del backup).
   - `jarvis-backup` diario: `/srv/appdata`, `/opt/jarvis` (incluye `.env`), dumps, `/srv/data/{photos,documents}`.
   - `jarvis-backup-check` semanal: `restic check` (lectura parcial de datos).
3. Retención: `forget --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --prune`.
   Opera solo sobre snapshots del repositorio, nunca sobre los datos de origen.

**Verificación:** restaurar un snapshot en un directorio temporal y comparar. Restaurar un
dump de PostgreSQL en un contenedor descartable. Documentar resultado real.

## 6. Etapa 5 — Stacks de servicios

Despliegue por stack, en orden, cada uno con
`sudo docker compose --project-directory /opt/jarvis/compose/<stack> --profile <profile> up -d`
(detalle en [infra/compose/README.md](../infra/compose/README.md)):

| Orden | Stack | Verificación |
|---|---|---|
| 1 | `core` (postgres) | `pg_isready`; no hay puerto expuesto (`ss -tlnp`) |
| 2 | `ai` (ollama) | Descargar un modelo 7–8B; `nvidia-smi` muestra uso de VRAM; medir tokens/s |
| 3 | `core` (api) + build web en Caddy | `https://jarvis.<tailnet>.ts.net` carga con certificado válido desde el celular |
| 4 | `notify` | Notificación de prueba llega al teléfono |
| 5 | `home` | HA accesible en `:8443` por Tailscale y **no** desde LAN en 8123 |
| 6 | `ai` (whisper, piper) | Transcripción de un audio de prueba; síntesis de voz |
| 7 | `media` (futuro) | Transcodificación NVENC visible en `nvidia-smi` |
| 8 | `cameras` (futuro) | VRAM medida con `ai` activo antes de dejarlo corriendo |

Cada `compose.yaml` debe incluir: imágenes fijadas, `restart: unless-stopped`, `mem_limit`,
healthcheck, rotación de logs, `no-new-privileges`, puertos solo en `127.0.0.1`.

## 7. Actualizaciones

| Elemento | Procedimiento |
|---|---|
| Paquetes de seguridad | `unattended-upgrades` automático, sin reinicio automático |
| Kernel / driver NVIDIA | Manual: snapshot LVM de root → actualizar → reiniciar → `nvidia-smi` |
| Imágenes Docker | Manual por stack: leer changelog → `pg_dump` si toca `core` → subir versión fijada → `up -d` |
| PostgreSQL versión mayor | Manual con dump/restore; nunca automático |
| Home Assistant | Manual; HA genera su propio backup antes |

## 8. Rollback

| Cambio | Rollback |
|---|---|
| Imagen Docker | Volver al tag anterior en Compose |
| Configuración del host | Revertir commit y re-aplicar Ansible |
| Actualización de kernel/driver | Arrancar kernel anterior desde GRUB o revertir snapshot LVM |
| Datos de aplicación | Restaurar desde restic |

## 9. Checklist de seguridad post-despliegue

- [ ] Escaneo de puertos desde otro equipo de la LAN: solo 22 visible.
- [ ] Escaneo externo de la IP pública: nada abierto.
- [ ] `ss -tlnp`: ningún contenedor en `0.0.0.0`.
- [ ] Login JARVIS con contraseña errónea limitado por rate limit.
- [ ] Backup restaurado con éxito al menos una vez.
