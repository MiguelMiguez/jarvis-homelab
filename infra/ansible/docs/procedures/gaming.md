# Procedimiento: gaming.yml

**Rol:** `gaming`. **Riesgo:** medio (crea la cuenta dedicada `jarvis-gaming`, instala paquetes gráficos de 32 bits, cambia opciones del módulo `nvidia-drm` y, si se habilita Sunshine, abre puertos en UFW solo para `tailscale0` y la LAN).
Base: [ADR-0017](../../../../docs/decisions/0017-gaming-mode-and-tv-output.md), [ADR-0010](../../../../docs/decisions/0010-controlled-admin-operations.md), [ADR-0018](../../../../docs/decisions/0018-media-automation-and-calendar.md), [infra/compose/README.md › 8](../../../compose/README.md#8-recursos-y-combinaciones-recomendadas), [network-architecture.md › 4](../../../../docs/architecture/network-architecture.md#4-firewall-ufw--nftables).

> **Estado:** implementado en el repo, **sin aplicar ni probar en el host**. Las plantillas se renderizaron y verificaron en WSL (Ubuntu 26.04): `bash -n`, `systemd-analyze verify` y una prueba funcional de `prepare`/`restore` con `docker`, `sysfs` y Ollama simulados. Gamescope, Steam, PCSX2, el DualSense y Sunshine no se probaron con el hardware real. Incluye los cambios de la revisión de seguridad de ADR-0010 (usuario dedicado, `uaccess` sin grupo `input`, credenciales de Sunshine desde Vault, web UI sin regla UFW por defecto, regla polkit para el usuario de juego).

## Qué es

El servidor sigue **headless 24/7**. Gaming Mode es una sesión gráfica mínima **bajo demanda**: `jarvis-gaming.service` (nunca habilitada al boot) abre una sesión de logind en `seat0`/`tty7` para la cuenta **dedicada `jarvis-gaming`** (no el admin) y corre **Gamescope + Steam Big Picture** en la salida HDMI del TV Samsung. PCSX2 (Flatpak) se agrega a Steam como juego externo; el DualSense entra por Bluetooth; Sunshine (opcional) permite jugar por Moonlight sobre Tailscale.

```text
gaming.start (L2, aprobación) ─► jarvis-agent: systemctl start --no-block jarvis-gaming.service
  ExecStartPre=+ jarvis-gaming-prepare (root)   descarga modelos de Ollama, detiene contenedores pesados,
                                                governor "performance", swappiness 10, persistencia NVIDIA
  ExecStart     jarvis-gaming-session (usuario) sink HDMI por defecto, Sunshine (opcional), gamescope -e -- steam -gamepadui
  ExecStopPost=+ jarvis-gaming-restore (root)   deshace exactamente lo anterior (también si Steam se cierra
                                                desde el TV, si la sesión se cae o si el arranque falla)
gaming.stop  (L2, aprobación) ─► jarvis-agent: systemctl stop --no-block jarvis-gaming.service
gaming.status (L0, admin)     ─► jarvis-agent: systemctl is-active jarvis-gaming.service (sin polkit)
```

El agente sigue haciendo **solo** `systemctl start|stop|is-active` sobre una unidad fija: todo lo privilegiado lo hacen los helpers `+` (root) que instala este rol. La única regla polkit que agrega este rol **quita** permisos: `49-jarvis-gaming.rules` responde `NO` a toda acción `org.freedesktop.login1.*` (apagar, reiniciar, suspender, inhibidores) y `org.freedesktop.udisks2.*` (montar/formatear discos) pedida por `jarvis-gaming`, que de otro modo polkit concedería por ser la sesión local activa. `gaming.start` avisa por ntfy que Frigate/cámaras quedan en pausa y `gaming.stop` que se restauran (mejor esfuerzo).

### Cuenta `jarvis-gaming` (revisión de seguridad ADR-0010, H1)

Steam, Proton y PCSX2 ejecutan código de terceros: por eso la sesión **no** corre como el admin (que tiene `sudo` y acceso a `/opt/jarvis`). El rol crea `gaming_user` (`jarvis-gaming`): home propio, contraseña bloqueada (`!`), shell `/bin/bash` y **exactamente** los grupos `video`, `render`, `audio` (`append: false`). Falla si la cuenta es el admin o el agente, o si queda en `sudo`, `docker`, `jarvis-agent`, `input` u otro grupo privilegiado (`gaming_forbidden_groups`, verificado con `getent group`). SSH: el rol `ssh` la pone en `DenyUsers` (`ssh_deny_users`) y no está en `AllowUsers`; este rol verifica con `sshd -T` que sshd la rechaza. Todo lo derivado del home (`sunshine.conf`, Steam, datos del Flatpak, linger, el flag `steam-desktop-ui`) usa el home de esa cuenta; los directorios de juegos/ROMs/BIOS pasan a ser suyos.

## Requisitos

- [nvidia](./nvidia.md) aplicado con `nvidia_driver_package` fijado (homelab: `nvidia-driver-580-server-open`) y el host **reiniciado**. De ese valor se deriva el paquete de 32 bits `libnvidia-gl-580-server:i386`.
- [base](./base.md) aplicado: UFW activo (si se va a usar Sunshine el rol **falla** sin él) y el drop-in de sshd con `DenyUsers jarvis-gaming` (el rol lo verifica con `sshd -T`).
- Con Sunshine: `vault_sunshine_user` y `vault_sunshine_password` (≥ 16 caracteres, nunca `CHANGEME`) en el Vault del inventario (ver `inventories/homelab/vault.example.yml`); el rol falla si faltan.
- [docker](./docker.md) y los stacks desplegados (los nombres de contenedor `jarvis-<stack>-<servicio>-1` salen de `name:` en `infra/compose/*/compose.yaml`).
- [agent](./agent.md) si se quiere manejar Gaming Mode desde JARVIS (`gaming.*`). Sin agente funciona igual con `sudo systemctl start|stop jarvis-gaming.service`.
- `/srv/data` montado con su centinela para crear `games/` y `roms/` (si no, el rol lo informa y no los crea).
- Salida a internet: repos de Ubuntu (multiverse, i386), Flathub y, con Sunshine, GitHub (el `.deb` se verifica con SHA-256 fijado).
- Hardware: TV conectado por HDMI a la RTX 2060 y adaptador Bluetooth USB.

## Ejecución

```bash
INV=inventories/homelab/hosts.yml
ansible-playbook -i $INV playbooks/gaming.yml --check --diff --ask-vault-pass
ansible-playbook -i $INV playbooks/gaming.yml --diff --ask-vault-pass
ansible-playbook -i $INV playbooks/gaming.yml --check --diff --ask-vault-pass   # esperado: changed=0
```

En `--check` sobre un host sin los paquetes se omiten los pasos que dependen de ellos (multiverse, i386, Flatpak, Sunshine). Si el rol cambió `/etc/modprobe.d/jarvis-nvidia-drm.conf`, regenera el initramfs y **avisa** que hay que reiniciar: el rol nunca reinicia.

```bash
sudo systemctl reboot            # en una ventana de mantenimiento
cat /sys/module/nvidia_drm/parameters/modeset    # debe decir Y
```

## Qué instala y configura

| Elemento | Detalle |
|---|---|
| Paquetes | `pipewire`, `pipewire-pulse`, `wireplumber`, `pulseaudio-utils` (`pactl`), `bluez`, `flatpak`, `vulkan-tools`, `kbd` (`chvt`), `libcap2-bin`, `jq`, `curl`, `polkitd`, `acl` (para el `become_user` a la cuenta de juego); `gamescope` (multiverse, `/usr/games/gamescope`). Sin NVIDIA (VM de desarrollo) además `mesa-vulkan-drivers`; en el homelab el camino Vulkan es el ICD de NVIDIA |
| Steam | Componente `multiverse` (`add-apt-repository`), arquitectura `i386`, `steam-installer` (binario `/usr/games/steam`), `steam-devices` (reglas udev de Steam Input) y `libnvidia-gl-<rama>:i386`. En 26.04 `steam-installer` no tiene pregunta de licencia en debconf: el consentimiento lo pide `/usr/games/steam` en su primera ejecución (ver abajo) |
| KMS NVIDIA | `/etc/modprobe.d/jarvis-nvidia-drm.conf`: `options nvidia-drm modeset=1 fbdev=1` + `update-initramfs -u` (handler). Gamescope sin KMS = pantalla negra |
| Controlador | `/etc/modules-load.d/jarvis-gaming.conf` (`hid_playstation`, `uinput`), `/etc/udev/rules.d/70-jarvis-gaming-input.rules` (hidraw del DualSense/DualSense Edge y `/dev/uinput` con `static_node`: **solo `TAG+="uaccess"`**, sin `GROUP`/`MODE`: el acceso es una ACL que logind da al usuario de la sesión activa del seat y quita al terminar), `/etc/bluetooth/main.conf` (`ControllerMode = dual`, `FastConnectable = true`, `[Policy] AutoEnable = true`), `bluetooth.service` habilitado |
| Usuario | `jarvis-gaming` (`gaming_user`, ver arriba) en `video`, `render`, `audio` (sin `input`); **linger** habilitado (`loginctl enable-linger`) para que su PipeWire/WirePlumber y su bus de sesión existan; `pipewire.socket`, `pipewire-pulse.socket` y `wireplumber.service` habilitados globalmente como unidades de usuario. Limpieza: si el admin quedó en `input` por una versión anterior del rol, se lo saca (`gpasswd -d`, `gaming_cleanup_admin_input_group`) |
| polkit | `/etc/polkit-1/rules.d/49-jarvis-gaming.rules`: `NO` a `org.freedesktop.login1.*` y `org.freedesktop.udisks2.*` para `jarvis-gaming` |
| PCSX2 | Flatpak `net.pcsx2.PCSX2` (sistema, Flathub), override `--filesystem=/srv/data/roms/ps2:ro`, lanzador `/usr/local/bin/jarvis-pcsx2` (`flatpak run net.pcsx2.PCSX2 -bigpicture -fullscreen`). Fijado: ver [Fijar PCSX2](#fijar-pcsx2) |
| Directorios | `/srv/data/games`, `/srv/data/roms`, `/srv/data/roms/ps2`, `/srv/data/roms/ps2/bios` (dueño `jarvis-gaming`, `0755`; solo tras verificar montaje + centinela; nunca se borran) |
| Helpers | `/usr/local/libexec/jarvis-gaming-{prepare,restore,session}` (`root`, `0755`) |
| Estado | `/var/lib/jarvis-gaming/` (`root`, `0700`): qué contenedores se detuvieron, governor/swappiness/persistencia previos. En disco a propósito (ver [Recuperación](#qué-se-detiene-y-qué-se-restaura)) |
| Unidades | `jarvis-gaming.service` (**deshabilitada**), `jarvis-gaming-recover.service` (habilitada, oneshot al boot, solo corre si quedó estado) |
| Sunshine (opcional) | `.deb` de LizardByte fijado (`gaming_sunshine_version` + `gaming_sunshine_sha256`, build `ubuntu26.04`), binario real `root:jarvis-gaming` `0750` con `cap_sys_admin+p` re-aplicada, credenciales de la web UI desde Vault, unidad de usuario empaquetada mantenida **deshabilitada**, `~jarvis-gaming/.config/sunshine/sunshine.conf` (`0600`) y reglas UFW. Ver [Sunshine](#sunshine--moonlight-por-tailscale) |

Variables principales (`roles/gaming/defaults/main.yml`): resolución de render `gaming_render_width/height` (1920×1080; 2560×1440 para juegos livianos), salida `gaming_output_width/height` (3840×2160), `gaming_refresh_rate` (60), `gaming_upscale_filter` (`fsr`), `gaming_adaptive_sync` (`false`), `gaming_preferred_output` (vacío; p. ej. `HDMI-A-1`), `gaming_vt` (7), `gaming_stop_containers`, `gaming_cpu_governor`, `gaming_vm_swappiness`, `gaming_warm_ollama_model` (vacío = apagado), `gaming_enable_sunshine` (`false`).

### La sesión (kiosk)

`jarvis-gaming.service` es una unidad de sistema con `User=`, `PAMName=login`, `TTYPath=/dev/tty7`, `StandardInput=tty`, `TTYReset`/`TTYVHangup`/`TTYVTDisallocate`, `UtmpIdentifier=tty7` y `XDG_SESSION_TYPE=wayland`/`XDG_SEAT=seat0`. Con eso `pam_systemd` registra una **sesión de logind en seat0**: el usuario recibe `XDG_RUNTIME_DIR=/run/user/<uid>`, ACLs de `/dev/dri/*`, `/dev/snd/*` y `/dev/input/*`, y Gamescope puede ser **DRM master**. `Conflicts=getty@tty7.service`. El helper `prepare` hace `chvt 7` para que esa sesión sea la activa; `restore` vuelve a `tty1`.

Prioridad: `CPUWeight=1000` e `IOWeight=1000` (el resto del sistema usa 100) y `Nice=-5` (systemd lo aplica como root antes de cambiar de usuario: la sesión **no** recibe `CAP_SYS_NICE`).

## Primera vez

### 1. Entrar a Gaming Mode

- Desde JARVIS: **Herramientas → `gaming.start` → Invocar**, y aprobar en **Aprobaciones** (L2). Enciende el TV y elige `GAMING_TV_HDMI_SOURCE` vía Home Assistant.
- Desde el host: `sudo systemctl start jarvis-gaming.service`.

### 2. Steam: instalación y login en el TV

La primera ejecución de `/usr/games/steam` pregunta "Install / Cancel" con un diálogo `zenity` (por defecto *Cancel*) que no se puede contestar con el joystick. Con `gaming_steam_accept_install: true` (decisión del dueño: acepta instalar el cliente propietario de Steam) el lanzador responde **solo ese diálogo y solo mientras Steam no está instalado**; después descarga ~300 MB y se actualiza. Luego:

1. Conectar un teclado USB (más cómodo que el teclado en pantalla) e iniciar sesión con la cuenta de Steam. Steam Guard pide el código del celular.
2. **Configuración → Controlador**: activar soporte para controles de PlayStation.
3. **Configuración → Pantalla**: dejar la resolución en "Automática" (Gamescope ya escala a 4K).

### 3. Agregar PCSX2 como juego que no es de Steam

Big Picture no permite agregar juegos externos de forma confiable, y este rol **no** edita `shortcuts.vdf` (binario, se corrompe si Steam está abierto). Se hace una sola vez con la interfaz de escritorio de Steam dentro de Gamescope (teclado y mouse USB, o desde una PC por Moonlight):

```bash
# Como admin, actuando sobre la cuenta de juego (no tiene login propio)
sudo -u jarvis-gaming mkdir -p ~jarvis-gaming/.config/jarvis-gaming
sudo -u jarvis-gaming touch ~jarvis-gaming/.config/jarvis-gaming/steam-desktop-ui
sudo systemctl start jarvis-gaming.service
```

1. En Steam: **Juegos → Agregar un juego que no es de Steam a mi biblioteca… → Explorar…** y elegir `/usr/local/bin/jarvis-pcsx2`. Nombre: `PCSX2`.
2. Cerrar Steam (**Steam → Salir**): la sesión termina y se restaura todo.
3. Volver a Big Picture:

```bash
sudo -u jarvis-gaming rm ~jarvis-gaming/.config/jarvis-gaming/steam-desktop-ui
```

### 4. BIOS y ROMs de PS2

Solo volcados propios (BIOS de tu consola y tus discos). Los directorios son de `jarvis-gaming`:

- **Forma automatizada (recomendada, un solo comando desde Windows o WSL2):**
  ```powershell
  # Vista previa (solo lectura, no transfiere nada)
  node scripts/sync-ps2-roms.mjs --dry-run

  # Escanea ~/Downloads (subcarpetas hasta nivel 2), omite juegos ya subidos y transfiere los nuevos
  node scripts/sync-ps2-roms.mjs

  # O indicando una carpeta o archivo puntual
  node scripts/sync-ps2-roms.mjs --source "C:\ruta\a\juegos"
  ```
  También está disponible como `pnpm sync:ps2`. El script verifica `/srv/data/.jarvis-disk-id` y
  espacio libre antes de escribir, sube directamente a `/srv/data/roms/ps2/.staging` (nunca `/tmp`),
  mueve los archivos de forma atómica con dueño `jarvis-gaming:jarvis-gaming` (`0644`), no sobrescribe
  juegos existentes y elimina `.staging` solo si queda vacío.

- **Forma manual (BIOS o archivos sueltos):**
  ```bash
  scp SCPH-XXXXX.bin "Mi juego.chd" <admin>@jarvis:
  ssh <admin>@jarvis 'sudo install -o jarvis-gaming -g jarvis-gaming -m 0644 SCPH-XXXXX.bin /srv/data/roms/ps2/bios/ && sudo install -o jarvis-gaming -g jarvis-gaming -m 0644 "Mi juego.chd" /srv/data/roms/ps2/ && rm SCPH-XXXXX.bin "Mi juego.chd"'
  ```

En el primer arranque de PCSX2 (asistente): **BIOS** → `/srv/data/roms/ps2/bios`; **Juegos** → `/srv/data/roms/ps2`. Ambos son **solo lectura** dentro del Flatpak; memory cards, estados y configuración quedan en `~jarvis-gaming/.var/app/net.pcsx2.PCSX2/` (sin backup, igual que `/srv/data/roms`). Recomendado en la RTX 2060: renderer **Vulkan**, resolución interna 3× (≈1080p) o 4× para juegos livianos.

### 5. Emparejar el DualSense (una vez)

Con Gaming Mode apagado o encendido, por SSH:

```bash
bluetoothctl
  power on
  agent on
  default-agent
  scan on
# En el joystick: mantener PS + Create hasta que la barra de luz parpadee rápido
  pair XX:XX:XX:XX:XX:XX
  trust XX:XX:XX:XX:XX:XX
  connect XX:XX:XX:XX:XX:XX
  scan off
  quit
```

Después basta con apretar **PS** para reconectar. Comprobación: `journalctl -k | grep -i playstation` (driver `hid_playstation`), `getfacl /dev/hidraw<N>` con Gaming Mode activo (`user:jarvis-gaming:rw-`; fuera de la sesión solo `root`, `crw-------`).

### Fijar PCSX2

**Recomendado después de la primera instalación** (revisión de seguridad ADR-0010, L6): el rol instala el build actual de Flathub una vez y nunca lo actualiza por su cuenta, pero sin commit fijado una reinstalación traería otro build. Para fijarlo de verdad: copiar el commit que informa el rol (o `flatpak info --system --show-commit net.pcsx2.PCSX2`) a `gaming_pcsx2_commit` en el inventario. Con un commit fijado, el rol despliega exactamente ese commit (`flatpak update --commit=`) y lo enmascara (`flatpak mask`) contra `flatpak update`. Para actualizar: revisar el changelog de Flathub, cambiar el commit y re-aplicar.

## Sunshine + Moonlight por Tailscale

Opcional (`gaming_enable_sunshine: true`). Sunshine **solo corre dentro de la sesión de Gaming Mode** (lo lanza `jarvis-gaming-session` y muere con ella); sin cliente conectado no codifica (0 % de NVENC).

| Puerto | Proto | Uso | `tailscale0` | LAN (`firewall_lan_subnet`) |
|---|---|---|---|---|
| 47984, 47989, 48010 | TCP | HTTPS/HTTP de emparejamiento, RTSP | ✔ | ✔ |
| 47998–48000 | UDP | Video, control, audio | ✔ | ✔ |
| 47990 | TCP | Web UI (PIN, usuarios) | ✖ por defecto; ✔ solo desde `gaming_sunshine_admin_ips` | ✖ |

Los puertos se derivan de `gaming_sunshine_port` (47989). Nunca hay reglas desde "any"; `upnp = disabled`. Al poner `gaming_enable_sunshine: false` y re-aplicar, el rol **borra** esas reglas (el paquete queda instalado pero no se ejecuta). La regla anterior que abría la web UI a todo el tailnet se borra siempre.

**Web UI (revisión de seguridad ADR-0010, M4).** Sin regla UFW por defecto: se llega por **túnel SSH** a loopback (UFW nunca filtra `lo`). Opcional: `gaming_sunshine_admin_ips` con las IP Tailscale (`100.64.0.0/10`, `/32` o CIDR) de los equipos del dueño abre 47990 solo desde ellas y solo en `tailscale0` (sacar una IP de la lista no borra su regla: `sudo ufw status numbered` + `sudo ufw delete <n>`). Usuario y contraseña de la web UI **no** se crean a mano: el rol los provisiona desde Vault (`vault_sunshine_user`, `vault_sunshine_password`) con `sunshine <conf> --creds` como `jarvis-gaming` (`no_log`), y solo los vuelve a escribir cuando cambian (huella sha256 en `/var/lib/jarvis-sunshine/`, solo root; borrarla fuerza re-provisionar).

**Binario (L7).** El rol deja el binario real de Sunshine (`readlink -f /usr/bin/sunshine`) en `root:jarvis-gaming` `0750`: nadie más puede ejecutar un binario con `cap_sys_admin`. Orden obligatorio: `chown` **borra** las file capabilities (el xattr `security.capability`) y `chmod` no, así que primero dueño/modo y después `community.general.capabilities` vuelve a aplicar `cap_sys_admin+p` (`gaming_sunshine_file_caps`). Ambos pasos son idempotentes. Una actualización del paquete deja `root:root 0755` (y el postinst vuelve a poner la capability): la próxima corrida de `gaming.yml` restaura el estado.

1. Cargar `vault_sunshine_user` / `vault_sunshine_password` en el Vault, `gaming_enable_sunshine: true` en el inventario y aplicar `gaming.yml`.
2. Entrar a Gaming Mode.
3. Web UI por túnel SSH (llega como `localhost`, certificado autofirmado):

   ```bash
   ssh -L 47990:127.0.0.1:47990 <admin>@jarvis
   # luego https://localhost:47990 con el usuario/contraseña del Vault
   ```

4. En Moonlight (celular/notebook con Tailscale): agregar el host por IP Tailscale o `jarvis.<tailnet>.ts.net`, y cargar el PIN en la web UI → **PIN**.

`sunshine.conf` lo gestiona Ansible (`encoder = nvenc`, `capture = kms`, `origin_web_ui_allowed = lan`, `address_family = ipv4`, `upnp = disabled`): lo que se cambie desde la web UI se pisa en la próxima corrida; cambiar las variables del rol.

## Qué se detiene y qué se restaura

`jarvis-gaming-prepare` registra **antes de tocar nada** en `/var/lib/jarvis-gaming/` y `jarvis-gaming-restore` deshace **exactamente** eso:

| Contenedor (`gaming_stop_containers`) | Por qué se detiene |
|---|---|
| `jarvis-ai-ollama-1` | 5–6,5 GB de VRAM del LLM + contexto CUDA. Antes se descargan los modelos con `keep_alive: 0` (JSON armado con `jq`) |
| `jarvis-ai-whisper-1` | 1–2 GB de VRAM (STT en GPU) |
| `jarvis-ai-piper-1` | TTS en CPU (2 de los 4 núcleos del Ryzen 5 1500X); sin whisper no sirve |
| `jarvis-cameras-frigate-1` | Decodificación NVDEC + detección TensorRT continuas, 2 CPU y ~3 GB de RAM |
| `jarvis-media-jellyfin-1` | Transcodificación NVENC/NVDEC que compite con el juego y con Sunshine |
| `jarvis-media-qbittorrent-1` | I/O de disco y CPU (hashing) que generan tirones (ADR-0018) |

**Siguen corriendo:** Home Assistant (TV, domótica), ntfy, `core` (API + PostgreSQL), radarr/sonarr/prowlarr (solo metadatos, carga despreciable), Caddy, backups.

- Solo se detiene (y luego se arranca) lo que **estaba corriendo**: un contenedor que ya estaba parado sigue parado.
- El restore corre como `ExecStopPost`: al salir de Steam desde el TV, con `gaming.stop`, si Gamescope se cae o si el arranque falla. Es idempotente; si `docker start` falla, el contenedor queda registrado para el próximo intento (`sudo /usr/local/libexec/jarvis-gaming-restore`).
- **Corte de luz en plena sesión:** como los contenedores usan `restart: unless-stopped`, Docker no levantaría los que se detuvieron a mano. Por eso el estado está en disco (no en `/run`) y `jarvis-gaming-recover.service` los arranca al boot.
- La API no alerta por ntfy sobre esos contenedores "exited" mientras Gaming Mode está activo (la lista vive también en `apps/api/src/gaming/gaming-mode.constants.ts`; un test exige que sea idéntica a la del rol).
- Opcional: `gaming_warm_ollama_model` precarga ese modelo al salir (apagado por defecto: se carga con la primera pregunta).

## Ajustes de rendimiento

Solo ajustes seguros y reversibles (se guardan los valores previos y se restauran al salir):

| Ajuste | Valor en Gaming Mode | Motivo |
|---|---|---|
| Governor de CPU (sysfs) | `performance` | El 1500X sube y mantiene frecuencia; evita latencia de escalado. Se restaura el anterior (p. ej. `schedutil`) |
| `vm.swappiness` | `10` | Con 16 GB, mantener en RAM las páginas del juego |
| Persistencia NVIDIA | encendida | Evita la reinicialización del driver al abrir/cerrar contextos (el rol `nvidia` ya la deja activa con `nvidia-persistenced`) |
| Prioridad de la sesión | `CPUWeight=1000`, `IOWeight=1000`, `Nice=-5` | Lo que siga corriendo (HA, API, backups) no le quita CPU/disco al juego |
| Gamescope | render 1920×1080 → salida 3840×2160 con FSR, `-r 60`, sin VRR | La RTX 2060 rinde a 1080p; FSR da una imagen limpia en el TV 4K. Juegos livianos: `gaming_render_*` 2560×1440 |

No se tocan: mitigaciones del kernel, overclock, límites de potencia de la GPU ni el planificador de I/O.

## Cómo salir de Gaming Mode

- **En el TV:** Steam → **Energía → Salir de Steam**. La sesión termina sola y se restaura todo.
- **Desde JARVIS:** mientras Gaming Mode está activo **la IA local está en pausa**: el chat responde *"JARVIS está en Gaming Mode: la IA local está en pausa…"* sin cargar el modelo. Salir **no necesita la IA**: **Herramientas → `gaming.stop` → Invocar** y aprobar en **Aprobaciones**. `gaming.stop` puede volver el TV a `GAMING_TV_RESTORE_SOURCE` si está definida.
- **Por SSH:** `sudo systemctl stop jarvis-gaming.service`.
- Al salir de la sesión (por cualquiera de las vías anteriores), `jarvis-gaming-restore` desconecta automáticamente los controles Bluetooth emparejados (`gaming_disconnect_bluetooth_controllers: true`, filtro `gaming_bluetooth_controller_pattern`) mediante `bluetoothctl disconnect` para que se apaguen solos y ahorren batería; siguen emparejados para reconectar tocando **PS**.
- Con `GAMING_CLOUD_FALLBACK=true` (y `CLOUD_ENABLED=true`), las conversaciones **no sensibles** se responden con el proveedor cloud mientras dure Gaming Mode (sin contexto ni herramientas personales). Por defecto está apagado: nada sale a cloud. La decisión se toma **una vez por mensaje**: una respuesta que ya empezó con la IA local (y lleva contexto personal) nunca se pasa a cloud a mitad de camino; si Gaming Mode arranca en medio, las siguientes llamadas de esa respuesta quedan en espera (`pinnedRoute`, revisión de seguridad ADR-0010, H2).

La API se entera del fin de la sesión al instante con `gaming.stop` y, si se salió desde el TV, en ≤ 30 s (consulta `gaming:status`).

## Verificación

```bash
systemctl is-enabled jarvis-gaming.service          # disabled
systemctl is-enabled jarvis-gaming-recover.service  # enabled
cat /sys/module/nvidia_drm/parameters/modeset       # Y
dpkg --print-foreign-architectures                  # i386
dpkg -l steam-installer steam-devices 'libnvidia-gl-*' | grep ^ii
ls /var/lib/systemd/linger/                          # jarvis-gaming
id jarvis-gaming                                     # solo jarvis-gaming, video, render, audio
sudo grep '^jarvis-gaming:!' /etc/shadow >/dev/null && echo bloqueada
sudo sshd -T | grep -E '^(allowusers|denyusers)'     # denyusers jarvis-gaming
getent group input                                   # sin el admin ni jarvis-gaming
cat /etc/polkit-1/rules.d/49-jarvis-gaming.rules
flatpak info --system net.pcsx2.PCSX2 && flatpak override --system --show net.pcsx2.PCSX2
# Con Sunshine
stat -c '%U:%G %a' "$(readlink -f /usr/bin/sunshine)"   # root:jarvis-gaming 750
getcap "$(readlink -f /usr/bin/sunshine)"               # cap_sys_admin=p
sudo ufw status numbered | grep -E '47990|sunshine'     # 47990 solo con gaming_sunshine_admin_ips

# Con Gaming Mode activo
systemctl status jarvis-gaming.service --no-pager
loginctl list-sessions; loginctl show-session <id> -p Seat -p VTNr -p Type -p Active   # seat0, 7, wayland, yes
sudo cat /var/lib/jarvis-gaming/stopped-containers
docker ps --format '{{.Names}}'                      # sin ollama/whisper/piper/frigate/jellyfin/qbittorrent
cat /sys/devices/system/cpu/cpu0/cpufreq/scaling_governor    # performance
nvidia-smi                                           # gamescope y el juego usan la GPU, Ollama no
journalctl -u jarvis-gaming.service -b --no-pager | tail -50

# Al salir
systemctl is-active jarvis-gaming.service            # inactive
sudo ls -A /var/lib/jarvis-gaming                    # vacío
sudo ufw status numbered | grep sunshine             # solo con Sunshine habilitado
```

## Problemas frecuentes

| Síntoma | Qué revisar |
|---|---|
| Pantalla negra en el TV | `cat /sys/module/nvidia_drm/parameters/modeset` debe ser `Y` (si no: reiniciar tras aplicar el rol). `journalctl -u jarvis-gaming -b` (errores de DRM/libseat de gamescope). `loginctl` debe mostrar la sesión en `seat0`, `VTNr=7`, `Active=yes`; si no, `sudo chvt 7`. Probar `gaming_preferred_output: HDMI-A-1`. Entrada del TV correcta (`GAMING_TV_HDMI_SOURCE`) |
| Sin audio | `wpctl status` (como `jarvis-gaming`: `sudo -u jarvis-gaming XDG_RUNTIME_DIR=/run/user/$(id -u jarvis-gaming) wpctl status`): debe existir un sink HDMI de NVIDIA. `wpctl set-default <id>` o `pactl set-default-sink <nombre>`. Si no aparece: `pactl list cards` y `pactl set-card-profile <card> output:hdmi-stereo` (o `-extra1`). Verificar linger (`ls /var/lib/systemd/linger`) y `systemctl --user status pipewire-pulse` (como esa cuenta). El patrón del sink es `gaming_audio_sink_match` |
| El DualSense no conecta o no responde | `lsmod | grep hid_playstation`, `bluetoothctl info <MAC>` (`Paired/Trusted/Connected: yes`), volver a emparejar. Permisos (con Gaming Mode activo): `getfacl /dev/hidraw<N> /dev/uinput` debe mostrar `user:jarvis-gaming:rw-`; si no, `loginctl` (la sesión debe ser la activa de `seat0`). En Steam: soporte de controles PlayStation activado |
| Steam no arranca | `dpkg -l | grep 'libnvidia-gl.*i386'` (misma versión que el driver), `vulkaninfo --summary` como `jarvis-gaming`. Primera vez: ver el log (descarga del bootstrap) |
| No volvieron los contenedores | `sudo cat /var/lib/jarvis-gaming/stopped-containers` y `sudo /usr/local/libexec/jarvis-gaming-restore`; `journalctl -u jarvis-gaming-recover -b` |
| JARVIS sigue diciendo "Gaming Mode" tras salir | Esperar ≤ 30 s (caché) o invocar `gaming.status`. Si el agente no responde, la API asume "inactivo" |
| Moonlight: stream negro o sin control | `getcap "$(readlink -f /usr/bin/sunshine)"` (`cap_sys_admin=p`; si falta, re-aplicar `gaming.yml`), `getfacl /dev/uinput`, log de la sesión. Reglas: `sudo ufw status numbered` |
| Steam/Proton pide apagar o montar un disco y falla | Esperado: `49-jarvis-gaming.rules` niega `login1.*`/`udisks2.*` a `jarvis-gaming`. Apagar el servidor siempre como admin por SSH |

## Migración desde la versión que usaba la cuenta admin

Antes de la revisión de seguridad la sesión corría como `jarvis_admin_user`. Al re-aplicar `gaming.yml`:

- Se crea `jarvis-gaming` y Steam arranca **de cero** en su home (descarga ~300 MB y pide login de nuevo). Opcional, para conservar juegos instalados: con Gaming Mode apagado, `sudo rsync -a ~<admin>/.local/share/Steam/ ~jarvis-gaming/.local/share/Steam/ && sudo chown -R jarvis-gaming: ~jarvis-gaming/.local/share/Steam` (y lo mismo para `~/.var/app/net.pcsx2.PCSX2/` si hay memory cards). Después borrar las copias del admin.
- El admin sale del grupo `input` (si estaba). `video`/`render`/`audio` del admin no se tocan: revisarlos con `id <admin>` y sacarlos a mano si no se usan (`sudo gpasswd -d <admin> video`).
- El linger del admin habilitado por la versión anterior queda: `sudo loginctl disable-linger <admin>` si no se usa (detiene sus unidades de usuario al cerrar sesión).
- Los nodos `/dev/hidraw*` y `/dev/uinput` pueden conservar grupo `input`/`0660` de la regla vieja hasta el próximo reinicio (el `udevadm trigger` del handler no siempre reescribe permisos): reiniciar en una ventana de mantenimiento y verificar `ls -l /dev/uinput` → `crw-------`.
- Re-aplicar también [base](./base.md) (drop-in de sshd con `DenyUsers`) y [agent](./agent.md).

## Supuestos no verificados

- Nada de este rol se ejecutó en el host. En WSL pasaron `--syntax-check`, `ansible-lint` (perfil `production`), `yamllint`, el render de todas las plantillas con Sunshine on/off y `bash -n`; la regla polkit se probó con un arnés JS. Falta la corrida real.
- Que una cuenta con contraseña bloqueada (`!`) abra la sesión PAM `login` de la unidad (esperado: `pam_unix` solo mira el bloqueo en `auth`, que la unidad no usa; la cuenta sí pasa `account`).
- Que logind aplique las ACL `uaccess` a `/dev/uinput` y al hidraw del DualSense para la sesión de la unidad, y que Sunshine (dentro de la sesión) inyecte entrada sin grupo `input`.
- Que Steam/Gamescope no necesiten ninguna acción `org.freedesktop.login1.*` para funcionar (inhibidores denegados: solo warnings esperados).
- Que `sunshine <conf> --creds <usuario> <contraseña>` guarde las credenciales y salga sin abrir captura ni red en la versión fijada.
- Gamescope 3.16 (paquete de 26.04) con el driver 580-server-open, KMS y salida 4K por HDMI en el Samsung; nombres de flags verificados contra el binario, no su comportamiento.
- Que la sesión de logind de una unidad de sistema con `PAMName=login` obtenga DRM master (patrón de kiosk documentado por systemd/cage, no probado acá).
- Primera ejecución de Steam con el diálogo aceptado automáticamente y login en el TV.
- PCSX2 Flatpak con `-bigpicture -fullscreen` lanzado desde Steam dentro de Gamescope.
- DualSense por Bluetooth con el adaptador real; selección automática del sink HDMI de NVIDIA.
- Sunshine `2026.914.233613` (SHA-256 verificado descargando el `.deb`): captura KMS bajo Gamescope con el binario `0750` y la capability re-aplicada.
- Ganancia real de los ajustes de rendimiento (governor/swappiness) en el Ryzen 5 1500X (driver `acpi-cpufreq`).
