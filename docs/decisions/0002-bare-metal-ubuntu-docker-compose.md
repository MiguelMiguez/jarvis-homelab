# ADR-0002: Ubuntu Server en bare metal + Docker Compose

- Estado: Propuesta
- Fecha: 2026-12-18

## Contexto
Un único host con 16 GB de RAM, CPU de 4 núcleos y una GPU que debe compartirse entre
Ollama, STT, Frigate y Jellyfin. La CPU no tiene gráficos integrados.

## Decisión
Ubuntu Server 26.04.1 LTS (`ubuntu-26.04.1-live-server-amd64`) instalado directamente sobre el hardware. Servicios en Docker
Compose, separados en stacks por dominio (`core`, `ai`, `home`, `notify`, `media`).
Servicios de infraestructura del host (Caddy, tailscaled, restic, agente) como unidades systemd.

## Alternativas consideradas
| Alternativa | Por qué no |
|---|---|
| Proxmox + VMs/LXC | Overhead de RAM; passthrough de la única GPU complica la consola y compartirla entre VMs |
| Kubernetes (k3s) | Complejidad operativa desproporcionada para un nodo |
| Home Assistant OS como base | Limita el resto de los servicios |
| Todo nativo con apt/systemd | Versiones atadas a la distro; upgrades más frágiles |
| Podman | Viable, pero menos ejemplos con GPU NVIDIA + Compose; sin beneficio claro acá |

## Ventajas
- Máximo de RAM/VRAM disponible para cargas reales.
- GPU compartida entre contenedores con NVIDIA Container Toolkit.
- Compose es simple, declarativo y conocido.

## Desventajas / riesgos
- Sin snapshots de VM; se compensa con LVM snapshots y backups.
- **Ubuntu 26.04 es reciente**: disponibilidad de drivers NVIDIA, Docker CE y
  `nvidia-container-toolkit` para esta versión debe verificarse antes de instalar.
  Plan B: usar los paquetes del archivo de Ubuntu (`ubuntu-drivers`, `docker.io`) o, si hay bloqueos de kernel/CUDA con la RTX 2060, instalar **Ubuntu Server 24.04 LTS** manteniendo el resto de la arquitectura sin cambios.
- Docker manipula el firewall (ver ADR-0005).

## Consecuencias
Un fallo del host detiene todo; se acepta (no hay requisito de alta disponibilidad).
