---
description: "Revisión y evolución de la arquitectura de JARVIS HOMELAB"
agent: "agent"
---

Actuá como Staff Software Architect y Platform Engineer.
Tu modelo de trabajo es Claude Opus 5.5.

Necesito diseñar un proyecto personal llamado JARVIS HOMELAB.
Va a ser un servidor doméstico autoadministrado, con IA local,
automatizaciones, servicios de red, almacenamiento y domótica.

HARDWARE OBJETIVO:

- CPU: AMD Ryzen 5 1500X, 4 cores / 8 threads.
- RAM: 16 GB DDR4.
- GPU: NVIDIA RTX 2060 12 GB.
- Motherboard: ASRock B450M-HDV R4.0.
- M.2: 256 GB.
- SSD SATA: 120 GB.
- HDD: 1 TB.
- HDD: 500 GB.
- Sistema operativo: Ubuntu Server 26.04 LTS.
- Red doméstica mediante router del ISP.
- Acceso local y remoto mediante Tailscale.

OBJETIVOS:

1. Ejecutar modelos de IA localmente con Ollama.
2. Conectar proveedores cloud mediante adaptadores.
3. Crear un asistente JARVIS con chat y voz.
4. Administrar servicios del homelab.
5. Integrar Home Assistant y cámaras.
6. Automatizar tareas y notificaciones.
7. Administrar almacenamiento y multimedia.
8. Permitir operaciones administrativas controladas.

TECNOLOGÍAS PREFERIDAS:

- React + TypeScript + Vite para el frontend.
- NestJS + TypeScript para el backend.
- PostgreSQL para persistencia.
- Docker Compose para servicios.
- Ansible para configuración del servidor.
- Ubuntu Server como sistema base.

TAREA:
Antes de programar, analizá la arquitectura completa.

Creá:

- CLAUDE.md.
- README.md.
- docs/project-brief.md.
- docs/architecture/system-architecture.md.
- docs/architecture/network-architecture.md.
- docs/architecture/security-model.md.
- docs/hardware/hardware-inventory.md.
- docs/deployment-plan.md.
- docs/roadmap.md.
- docs/decisions/ con las decisiones técnicas iniciales.

REGLAS:

- No generes toda la aplicación todavía.
- No agregues tecnologías innecesarias.
- Priorizá soluciones mantenibles y de bajo consumo.
- Documentá las ventajas y desventajas de las decisiones.
- Diferenciá funcionalidades actuales de futuras.
- No inventes pruebas que no ejecutaste.
- No diseñes automatizaciones destructivas.
- El almacenamiento debe tener protección contra formateos accidentales.

Al finalizar, presentame la arquitectura resultante,
los riesgos técnicos y el orden recomendado de implementación.

## Contexto obligatorio

- [Instrucciones del repo](../copilot-instructions.md)
- [Arquitectura del sistema](../../docs/architecture/system-architecture.md)
- [Roadmap](../../docs/roadmap.md)
- [Decisiones (ADR)](../../docs/decisions/README.md)
