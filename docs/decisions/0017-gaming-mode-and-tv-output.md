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
