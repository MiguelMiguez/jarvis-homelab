# ADR-0017: Gaming Mode (Steam + PCSX2) y salida HDMI al TV Samsung Tizen

- Estado: Propuesta
- Fecha: 2026-12-18

## Contexto
El homelab se ubica físicamente junto a un televisor **Samsung Tizen (2K/4K)** conectado por
HDMI. Además de operar como servidor 24/7, se requiere ejecutar emulación de PS2 (**PCSX2**)
y juegos livianos de **Steam** con un joystick **DualSense (PS5)** por Bluetooth USB.
La RTX 2060 (12 GB VRAM) y el Ryzen 5 1500X (16 GB RAM) no pueden sostener simultáneamente
un LLM local cargado en VRAM y una sesión de gaming 2K/4K sin degradación.

## Decisión
- **Fase 9** del roadmap (junto a Multimedia).
- **Sin escritorio permanente:** el servidor sigue arrancando en modo headless (Ubuntu Server).
  Al activar **Gaming Mode**, se lanza una sesión gráfica mínima bajo demanda con **Gamescope**
  + **Steam Big Picture** (con **PCSX2** agregado como aplicación externa).
- **Resolución de salida:** Gamescope renderiza juegos a 1080p o 1440p (según carga) con
  escalado limpio hacia la salida HDMI 2K/4K del TV Samsung, cuidando la RTX 2060.
- **Controlador:** DualSense (PS5) emparejado por Bluetooth USB mediante `bluez` y soporte
  nativo del kernel Linux (`hid-playstation`).
- **Streaming remoto (Sunshine + Moonlight):** instalar **Sunshine** en el host (bajo demanda
  dentro de Gaming Mode, accesible solo por Tailscale/LAN, nunca expuesto a Internet) para
  hacer streaming tanto de Steam como de PCSX2 hacia clientes **Moonlight** (celular, notebook).
  Cuando se juega directo en el TV por HDMI con Gamescope sin clientes conectados, Sunshine no
  codifica video (**0 % de overhead** sobre NVENC).
- **Orquestación de recursos (catálogo en `apps/agent`):**
  - Acción `gaming:start`: descarga modelos activos de Ollama (`keep_alive: 0` / stop),
    pausa servicios pesados de GPU (Frigate si está activo), solicita a Home Assistant
    encender el TV Samsung Tizen y cambiar a la entrada HDMI del homelab, y lanza Gamescope + Steam.
  - Acción `gaming:stop` (o al cerrar la sesión): libera el display y vuelve a habilitar
    los servicios de IA local.
  - Mientras Gaming Mode está activo, el `LlmRouter` puede responder consultas simples en
    espera o derivar tráfico no sensible a cloud si está habilitado.

## Alternativas consideradas
| Alternativa | Por qué no |
|---|---|
| Instalar escritorio completo (GNOME/KDE) 24/7 | Desperdicia 1–2 GB de RAM y ciclos de CPU en reposo |
| Dual boot Windows / Linux | Apaga todos los servicios del homelab (HA, backups, JARVIS) mientras se juega |
| Solo Steam Remote Play | Menor flexibilidad para emuladores externos como PCSX2 respecto de Sunshine + Moonlight |

## Ventajas
- Cero overhead de RAM/VRAM cuando no se juega, y 0 % overhead de codificación cuando se juega por HDMI directo.
- Aprovecha los 12 GB completos de la RTX 2060 durante gaming sin tocar la estabilidad de
  Home Assistant ni PostgreSQL.
- Permite jugar Steam y PCSX2 tanto en el TV por HDMI como de forma remota vía Moonlight sobre Tailscale.

## Desventajas / riesgos
- Requiere instalar paquetes gráficos mínimos (Mesa/Vulkan/NVIDIA DRM, PipeWire para audio HDMI,
  `gamescope`, `bluez`, `flatpak` para PCSX2, `sunshine`) en un host inicialmente server.
- No hay HDMI-CEC nativo en la GPU: el encendido y cambio de entrada del TV depende de la
  integración de red **Samsung Smart TV** en Home Assistant.

## Consecuencias
- `apps/agent` agrega las acciones estáticas `gaming:start` y `gaming:stop` al catálogo.
- Las ROMs de PS2 (volcados propios y BIOS propia) y biblioteca Steam liviana viven en
  `/srv/data/roms/ps2` y `/srv/data/games` (sin backup en el HDD de 500 GB).

## Estado de implementación
- **Wave 4 + completado (2026-12-23):** implementado en el repo y probado solo en desarrollo
  (tests unitarios; plantillas renderizadas y verificadas en WSL Ubuntu 26.04 con `bash -n`,
  `systemd-analyze verify` y una prueba funcional de los helpers con Docker/sysfs/Ollama simulados).
  Procedimiento: [gaming.md](../../infra/ansible/docs/procedures/gaming.md).
  - **Sesión:** `jarvis-gaming.service` (nunca habilitada al boot) es una sesión kiosk de logind en
    `seat0`/`tty7` (`User=`, `PAMName=login`, `TTYPath=`, `StandardInput=tty`, `Conflicts=getty@tty7`),
    con linger para PipeWire/WirePlumber y `pipewire-pulse`; el lanzador elige el sink HDMI.
    Gamescope (`/usr/games/gamescope`, flags verificados contra 3.16): render 1920×1080 → salida
    3840×2160 con `-F fsr`, `-r 60`, `-f`, `-e`, VRR apagado. `nvidia-drm modeset=1 fbdev=1` fijado.
  - **Steam:** `multiverse` + `i386` + `steam-installer`/`steam-devices` + `libnvidia-gl-<rama>:i386`
    derivado de `nvidia_driver_package`. El paquete de 26.04 no tiene licencia en debconf; el diálogo
    de primera ejecución se acepta solo si `gaming_steam_accept_install` (consentimiento del dueño).
  - **PCSX2:** Flatpak de Flathub (commit fijable con `gaming_pcsx2_commit` + `flatpak mask`), ROMs y BIOS
    en `/srv/data/roms/ps2` de solo lectura, lanzador `/usr/local/bin/jarvis-pcsx2`; se agrega a Steam
    una vez desde la UI de escritorio de Steam (no se edita `shortcuts.vdf`).
  - **DualSense:** `hid_playstation` + `uinput` al boot, reglas udev (grupo `input`, `uaccess`), bluez con
    `ControllerMode = dual`, `FastConnectable`, `AutoEnable`.
  - **Sunshine:** opcional, `.deb` fijado con SHA-256, solo dentro de la sesión; UFW solo desde
    `tailscale0` y la LAN (web UI 47990 solo Tailscale), `upnp = disabled`.
  - **Orquestación (catálogo sin parámetros, sin polkit nuevo):** `ExecStartPre=+` descarga los modelos
    de Ollama (`keep_alive: 0`, JSON con `jq`), detiene **solo los que estaban corriendo** de `ollama`,
    `whisper`, `piper`, `frigate`, `jellyfin` y `qbittorrent`, pone el governor en `performance`,
    `vm.swappiness=10` y persistencia NVIDIA; `ExecStopPost=+` restaura exactamente eso (también si
    Steam se cierra desde el TV o la sesión se cae) y `jarvis-gaming-recover.service` lo hace al boot tras
    un corte de luz. La sesión corre con `CPUWeight/IOWeight=1000` y `Nice=-5`. Home Assistant, ntfy,
    `core` y los *arr de metadatos siguen activos.
  - **Catálogo y API:** nueva acción de solo lectura `gaming:status` (`systemctl is-active`, exit 3 =
    respuesta válida vía `okExitCodes`); `gaming:stop` pasa a `--no-block`. Tool `gaming.status` (L0,
    admin, personal). `GamingModeStateService` (caché 30 s, fallo = inactivo) y routing del `LlmRouter`:
    con Gaming Mode activo **no se carga el modelo local**; se responde un mensaje de espera que indica
    cómo salir sin la IA (Herramientas → `gaming.stop` + Aprobaciones). Derivar a cloud es **opt-in**
    (`GAMING_CLOUD_FALLBACK=true`, `CLOUD_ENABLED=true`, solo conversaciones `standard`, con presupuesto).
    `gaming.stop` puede volver el TV a `GAMING_TV_RESTORE_SOURCE`. El aviso de salud por ntfy ignora
    esos contenedores detenidos mientras dura la sesión.
- **Verificado en vivo en `jarvis` (2026-12-25):** Gamescope + Steam Big Picture + PCSX2 Flatpak
  (BIOS escribible en español y 4 ISOs en `/srv/data/roms/ps2`), DualSense Bluetooth (con
  desconexión automática al salir de Gaming Mode) y Sunshine/Moonlight emparejados en PC, celular
  y tablet.
- **Revisión de seguridad de ADR-0010 (2026-12-23), cambios en Gaming Mode:** la sesión corre como la
  cuenta dedicada **`jarvis-gaming`** (no el admin: contraseña bloqueada, solo `video`/`render`/`audio`,
  sin SSH); DualSense y `/dev/uinput` solo con `uaccess` (se quita el grupo `input`, también al admin);
  regla polkit `49-jarvis-gaming.rules` que niega `login1.*` y `udisks2.*` a esa cuenta; Sunshine con
  credenciales desde Vault, web UI 47990 sin regla UFW por defecto (túnel SSH u opcionalmente
  `gaming_sunshine_admin_ips`) y binario `root:jarvis-gaming 0750` con `cap_sys_admin+p` re-aplicada;
  avisos ntfy de cámaras en pausa/restauradas; el reroute a cloud se decide una vez por mensaje (una
  respuesta local en curso nunca pasa a cloud: espera). Los puntos de "sin polkit nuevo" y "grupo
  `input`" de arriba quedan reemplazados por esto. Detalle en ADR-0010 › Estado de implementación.
- El **Estado** de este ADR sigue en *Propuesta*: aceptarlo es decisión del dueño tras la verificación.
