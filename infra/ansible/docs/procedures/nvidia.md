# Procedimiento: nvidia.yml

**Rol:** `nvidia`. **Riesgo:** medio (módulo de kernel). Nunca reinicia el host.

## Requisitos

- `nvidia_enabled: true` (homelab).
- `nvidia_driver_package` fijado explícitamente (ej. `nvidia-driver-580-server`), elegido
  del reporte de [preflight](./preflight.md) (`ubuntu-drivers list --gpgpu`).
  **Supuesto no verificado:** rama compatible con Ubuntu 26.04 + RTX 2060.
- Recomendado: snapshot LVM de root antes de instalar (deployment-plan.md, sección 7).

## Ejecución

```bash
INV=inventories/homelab/hosts.yml
ansible-playbook -i $INV playbooks/nvidia.yml --check --diff
ansible-playbook -i $INV playbooks/nvidia.yml
# Reinicio MANUAL en ventana de mantenimiento:
ssh jarvis@<host> sudo systemctl reboot
# Verificar
ansible-playbook -i $INV playbooks/nvidia.yml
```

## Comportamiento

1. Verifica que haya una GPU NVIDIA (`lspci`).
2. Informa si Secure Boot está habilitado.
3. Instala el paquete de driver fijado (nunca `ubuntu-drivers autoinstall`).
4. Agrega el repo de `nvidia-container-toolkit` y lo instala.
5. Habilita `nvidia-persistenced` (si el driver ya está cargado).
6. Informa el resultado de `nvidia-smi` y si se requiere reinicio.

El runtime `nvidia` en `/etc/docker/daemon.json` lo gestiona el rol `docker`
(`docker_enable_nvidia_runtime: true`) para que un solo rol sea dueño de ese archivo.

## Secure Boot

Si está habilitado, al instalar el driver Ubuntu pide una contraseña MOK (por debconf). En el
reinicio siguiente, **en la consola física**, elegir *Enroll MOK* e ingresar esa contraseña.
Sin este paso el módulo no carga. Alternativa: deshabilitar Secure Boot en BIOS
(hardware-inventory.md, sección 4).

## Verificación

```bash
nvidia-smi
# Después de docker.yml (imagen CUDA con versión fijada; elegir una compatible con el driver):
sudo docker run --rm --gpus all nvidia/cuda:<version>-base-ubuntu24.04 nvidia-smi
```

## Si algo sale mal

Ver [recovery.md](../recovery.md#driver-nvidia).
