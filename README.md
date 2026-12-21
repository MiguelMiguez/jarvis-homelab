# JARVIS HOMELAB

Servidor doméstico autoadministrado con IA local, automatizaciones, servicios de red,
almacenamiento y domótica, operado a través de un asistente llamado **JARVIS**.

> **Estado del proyecto: diseño + infraestructura como código, sin desplegar.**
> Existen la configuración de Ansible del host (`infra/ansible`, validada solo de forma
> estática) y los stacks Docker Compose (`infra/compose`, validados de forma estática y con
> pruebas de arranque en un entorno de desarrollo; ver [VALIDATION.md](./infra/compose/VALIDATION.md)).
> Todavía no hay código de aplicación funcional: `apps/api` está en desarrollo por incrementos
> ([README](./apps/api/README.md)). Nada fue instalado en el servidor aún
> (Fase 0 del [roadmap](./docs/roadmap.md) sin iniciar).

## Qué es

Un único servidor físico (Ryzen 5 1500X, 16 GB RAM, RTX 2060 12 GB) con Ubuntu Server
26.04 LTS que ejecuta:

| Área | Solución prevista | Fase |
|---|---|---|
| IA local | Ollama (GPU) | Actual (MVP) |
| Proveedores cloud | Adaptadores en el backend (opcionales) | Actual (MVP+) |
| Asistente JARVIS | React + Vite (web) / NestJS (API) / PostgreSQL | Actual (MVP) |
| Voz | Wyoming: faster-whisper (STT) + Piper (TTS), push-to-talk | Siguiente |
| Domótica | Home Assistant (contenedor) | Siguiente |
| Notificaciones | ntfy autoalojado | Siguiente |
| Administración del homelab | Panel de estado + catálogo de acciones permitidas | Siguiente |
| Multimedia | Jellyfin + Samba | Futuro |
| Cámaras | Integración HA → Frigate (cuando haya cámaras) | Futuro |

Acceso **solo por LAN y Tailscale**. Ningún puerto se abre en el router del ISP.

## Documentación

| Documento | Contenido |
|---|---|
| [CLAUDE.md](./CLAUDE.md) | Reglas para agentes de IA que trabajen en el repo |
| [.github/copilot-instructions.md](./.github/copilot-instructions.md) | Reglas concisas para GitHub Copilot |
| [.github/prompts/](./.github/prompts/) | Prompts reutilizables por área (arquitectura → auditoría) |
| [docs/project-brief.md](./docs/project-brief.md) | Visión, objetivos, alcance, no-objetivos |
| [docs/architecture/system-architecture.md](./docs/architecture/system-architecture.md) | Componentes, módulos, flujos, presupuestos de RAM/VRAM |
| [docs/architecture/network-architecture.md](./docs/architecture/network-architecture.md) | Red, puertos, Tailscale, firewall, TLS |
| [docs/architecture/security-model.md](./docs/architecture/security-model.md) | Modelo de amenazas, niveles de privilegio, controles |
| [docs/hardware/hardware-inventory.md](./docs/hardware/hardware-inventory.md) | Inventario, roles de discos, pendientes de verificación |
| [docs/deployment-plan.md](./docs/deployment-plan.md) | Procedimiento de despliegue por etapas |
| [docs/guides/vm-virtualbox.md](./docs/guides/vm-virtualbox.md) | VM de desarrollo en VirtualBox: Ansible + stack `core` antes del servidor real |
| [docs/roadmap.md](./docs/roadmap.md) | Fases, entregables y criterios de salida |
| [docs/decisions/](./docs/decisions/README.md) | Registros de decisiones de arquitectura (ADR) |

## Estructura prevista del repositorio

```text
jarvis-homelab/
├── apps/
│   ├── web/            # React + TypeScript + Vite
│   ├── api/            # NestJS (monolito modular)
│   └── agent/          # Agente de host con catálogo de acciones (Fase 8)
├── packages/
│   └── shared/         # Tipos y esquemas compartidos (contratos API)
├── infra/
│   ├── ansible/        # Configuración del host (inventario, roles, playbooks)
│   └── compose/        # Stacks Docker Compose por dominio
└── docs/
```

Existen `docs/`, `infra/ansible/` ([README](./infra/ansible/README.md); validado solo de
forma estática, no aplicado aún a un host) e `infra/compose/` ([README](./infra/compose/README.md);
stacks `ai`, `cameras`, `core`, `home`, `media` y `notify`, validados en desarrollo) y `apps/api/`
([README](./apps/api/README.md); backend NestJS en desarrollo por incrementos). `apps/web`,
`apps/agent` y `packages/` se crean en las fases indicadas en el [roadmap](./docs/roadmap.md).

## Principios

1. **Local primero**: la IA, los datos y las cámaras se quedan en casa salvo decisión explícita.
2. **Sin exposición a Internet**: Tailscale para acceso remoto; cero port-forwarding.
3. **Nada destructivo automatizado**: ningún playbook, job ni herramienta de JARVIS formatea,
   particiona ni borra datos de usuario.
4. **Pocas piezas**: cada tecnología nueva requiere un ADR.
5. **Bajo consumo**: un solo host, sin virtualización ni orquestadores.
