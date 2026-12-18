# Recuperación ante errores

Principio: **no improvisar comandos destructivos**. Ante la duda, detenerse, conservar logs
y revisar. Rollback de configuración = revertir el commit y re-aplicar el playbook
([deployment-plan.md, sección 8](../../../docs/deployment-plan.md)).

## Índice

- [Un playbook falla a mitad de camino](#un-playbook-falla-a-mitad-de-camino)
- [SSH bloqueado](#ssh-bloqueado)
- [UFW bloquea el acceso](#ufw-bloquea-el-acceso)
- [Tailscale no conecta](#tailscale-no-conecta)
- [Almacenamiento](#almacenamiento)
- [Driver NVIDIA](#driver-nvidia)
- [Docker no arranca](#docker-no-arranca)
- [Repositorio apt no disponible](#repositorio-apt-no-disponible)
- [Problemas del control node (WSL2)](#problemas-del-control-node-wsl2)
- [Vault](#vault)

## Un playbook falla a mitad de camino

1. Leer el mensaje del `assert`/`fail`: los asserts de este repo dicen qué no se modificó.
2. Corregir la variable o el estado del host.
3. Re-ejecutar con `--check --diff`; luego aplicar. Las tareas son idempotentes: re-ejecutar
   es seguro.
4. Para retomar desde una tarea: `--start-at-task "<nombre>"` (solo si se entiende el estado).

## SSH bloqueado

Acceso alternativo, en orden: sesión SSH que quedó abierta → SSH por Tailscale →
SSH por LAN → **consola física** (teclado y monitor; el servidor tiene GPU dedicada).

Desde la consola o una sesión abierta:

```bash
sudo sshd -t                                          # ver el error de configuración
sudo mv /etc/ssh/sshd_config.d/10-jarvis-hardening.conf /root/
sudo sshd -t && sudo systemctl reload ssh
```

Causas típicas: `AllowUsers` sin el usuario correcto, `authorized_keys` con permisos
incorrectos (`chmod 700 ~/.ssh; chmod 600 ~/.ssh/authorized_keys`), clave privada equivocada
en el inventario. Corregir variables y re-aplicar `base.yml`.

## UFW bloquea el acceso

Desde la consola física o una sesión abierta:

```bash
sudo ufw status numbered
sudo ufw allow from <subred-lan> to any port 22 proto tcp
```

**No** usar `ufw disable` como solución: corregir `firewall_lan_subnet` (debe coincidir con la
subred real de la notebook) y re-aplicar `base.yml`. Verificar la IP de la notebook en la LAN:
en WSL2 la IP de origen es la del host Windows (NAT), que sí pertenece a la LAN.

## Tailscale no conecta

```bash
sudo systemctl status tailscaled
sudo tailscale status
sudo journalctl -u tailscaled --since "-15min"
```

- `NeedsLogin`: la auth key expiró o ya se usó → generar una nueva (tag `tag:homelab`),
  actualizar el vault y re-ejecutar `remote-access.yml`.
- Tag rechazado: el owner del tag en la política del tailnet no incluye la key.
- Mientras tanto, SSH por LAN sigue disponible (regla de rescate en UFW).

## Almacenamiento

**Nunca** formatear, recrear particiones ni "probar" con `mkfs` para resolver un error de
verificación. Las fallas del rol `storage` son intencionales: indican que algo no coincide.

| Mensaje | Causa probable | Acción |
|---|---|---|
| `by-id ... does not exist` | Disco desconectado / muerto / nombre mal copiado | Revisar cables, `ls -l /dev/disk/by-id`, SMART |
| `Identity mismatch` | Disco reemplazado o datos de inventario erróneos | Comparar con preflight; actualizar variables solo si el disco es el correcto |
| `UUID occurrences=2` | Disco clonado | Desconectar el clon; resolver a mano |
| `hosts /, /boot or swap` | `by_id` apunta al disco del sistema | Corregir la declaración |
| `mounted at ... expected ...` | Montaje manual en otra ruta | `sudo umount <ruta>` y re-ejecutar |
| `not mounted but contains files` | Algo escribió en el disco del sistema con el HDD ausente | Revisar el contenido, moverlo a mano, recién después montar |
| `Sentinel ... missing` | Falta `.jarvis-disk-id` o contenido distinto | Verificar disco por serie; recrear el centinela a mano (deployment-plan.md, etapa 2) |

Desmontar es seguro: `sudo umount /srv/<x>`. Para editar un punto de montaje inmutable con el
disco desmontado: `sudo chattr -i /srv/<x>` y al terminar `sudo chattr +i /srv/<x>`.

Si el sistema no arranca por fstab (no debería: se usa `nofail` + `x-systemd.device-timeout`):
desde la consola de emergencia, `mount -o remount,rw /`, comentar la línea en `/etc/fstab`, reiniciar.

## Driver NVIDIA

- Pantalla negra / módulo no carga tras reinicio: en GRUB elegir *Advanced options* → kernel
  anterior, o revertir el snapshot LVM de root tomado antes de instalar.
- Secure Boot: si no se enroló la MOK, el módulo no carga. `sudo mokutil --sb-state` y repetir
  el enrolamiento (`sudo update-secureboot-policy --enroll-key`, reiniciar, *Enroll MOK*).
- Cambiar de rama: actualizar `nvidia_driver_package`, desinstalar la rama anterior a mano con
  `apt` (no automatizado) y re-aplicar `nvidia.yml`.

## Docker no arranca

```bash
sudo journalctl -u docker --since "-15min"
sudo dockerd --validate --config-file /etc/docker/daemon.json
```

Si `daemon.json` es inválido: revertir el cambio en el repo y re-aplicar `docker.yml`, o
temporalmente `sudo mv /etc/docker/daemon.json /root/` y `sudo systemctl start docker`.
**Nunca** usar `docker system prune --volumes` ni `docker volume prune`.

## Repositorio apt no disponible

Error del tipo `does not have a Release file` para `resolute` (26.04) en Docker/Tailscale:

- Docker: `docker_apt_release: <codename publicado>` o `docker_install_source: ubuntu`.
- Tailscale: `tailscale_apt_release: <codename publicado>`.
- Limpiar el repo fallido: `sudo rm /etc/apt/sources.list.d/<nombre>.sources && sudo apt update`.

## Problemas del control node (WSL2)

| Síntoma | Solución |
|---|---|
| `Ansible is being run in a world writable directory ... ignoring it as an ansible.cfg source` | Clonar el repo en `~/` (filesystem de WSL), no en `/mnt/c` |
| `UNPROTECTED PRIVATE KEY FILE` | Mover la clave a `~/.ssh` de WSL y `chmod 600` |
| `Host key verification failed` tras reinstalar el servidor | `ssh-keygen -R <host>` y verificar la nueva huella en la consola |
| No resuelve `*.ts.net` | Tailscale instalado en Windows: WSL2 usa su DNS; verificar `/etc/resolv.conf` o usar la IP 100.x |

## Vault

- Contraseña del vault perdida: no se recupera. Recrear el vault desde el gestor de
  contraseñas y rotar los secretos que contenía.
- `vault.yml` commiteado sin cifrar: rotar **todos** los secretos que contenía, eliminarlo
  del historial y cifrarlo (ver [secrets.md](./secrets.md)).
