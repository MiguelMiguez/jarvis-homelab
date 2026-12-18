# Project Brief — JARVIS HOMELAB

## 1. Visión

Un servidor doméstico propio, silencioso y de bajo mantenimiento, que concentre IA local,
domótica, almacenamiento y automatizaciones, y que se opere conversando con un asistente
(JARVIS) por chat o voz, desde casa o de forma remota vía Tailscale.

## 2. Usuarios

| Usuario | Rol | Necesidades |
|---|---|---|
| Owner (administrador) | `admin` | Todo: chat, voz, domótica, estado del homelab, operaciones administrativas controladas |
| Familia / convivientes | `member` | Chat, domótica básica, multimedia. Sin operaciones administrativas |
| Invitados | `guest` (futuro) | Multimedia / domótica limitada, sin chat con datos personales |

## 3. Objetivos

| # | Objetivo | Resultado esperado |
|---|---|---|
| 1 | IA local con Ollama | Modelos 7–8B cuantizados corriendo en GPU, sin depender de Internet |
| 2 | Proveedores cloud vía adaptadores | Interfaz única `LlmProvider`; cloud opcional y con política de datos |
| 3 | Asistente JARVIS con chat y voz | Web app con chat en streaming; voz push-to-talk; wake word a futuro |
| 4 | Administrar servicios del homelab | Ver estado de contenedores, disco, GPU, backups; acciones permitidas |
| 5 | Home Assistant y cámaras | HA como hub domótico; JARVIS lo consulta/controla vía API; cámaras por fases |
| 6 | Automatizaciones y notificaciones | Domótica en HA; tareas del homelab en el backend; avisos por ntfy |
| 7 | Almacenamiento y multimedia | Discos con roles claros, backups versionados, Jellyfin y Samba a futuro |
| 8 | Operaciones administrativas controladas | Catálogo cerrado de acciones, confirmación, auditoría, sin destructivas |

## 4. Alcance por horizonte

### Actual (MVP — Fases 0 a 5)
- Host base endurecido con Ansible, Tailscale, Docker, drivers NVIDIA.
- Discos montados con protección y backups restic funcionando y **restaurados al menos una vez**.
- Ollama en GPU.
- JARVIS web: login, chat en streaming con Ollama, historial en PostgreSQL.
- Adaptador para al menos un proveedor cloud, desactivado por defecto.

### Siguiente (Fases 6 a 8)
- Home Assistant + voz (Wyoming) + push-to-talk en JARVIS.
- Panel de estado del homelab y notificaciones ntfy.
- Herramientas (tools) del asistente: consultar estado, controlar entidades HA.
- Catálogo de acciones administrativas con agente de host.

### Futuro (Fase 9+)
- Jellyfin, Samba.
- Cámaras con Frigate (detección en GPU).
- Wake word y satélites de voz por habitación.
- Memoria/RAG con `pgvector` (extensión de PostgreSQL, no nueva base de datos).
- Backup offsite, UPS con NUT, DNS local con bloqueo de publicidad, router propio con VLANs.

## 5. No-objetivos

- No es un servicio público: sin exposición a Internet, sin multi-tenant.
- No hay alta disponibilidad: un solo host, se acepta downtime.
- No se usa Kubernetes, Proxmox ni virtualización.
- JARVIS no tiene shell libre ni puede ejecutar comandos arbitrarios.
- No se automatiza ningún formateo, particionado o borrado de datos.
- No se entrenan modelos; solo inferencia.

## 6. Restricciones

| Restricción | Impacto |
|---|---|
| 16 GB RAM | Presupuesto estricto por servicio; nada de stacks de observabilidad pesados |
| 12 GB VRAM compartidos | LLM, STT, detección de cámaras y transcodificación compiten; un modelo LLM cargado a la vez |
| CPU de 2017, 4 núcleos | Inferencia en CPU no viable para LLMs; usar GPU para todo lo pesado |
| Sin redundancia de discos | Se compensa con backups versionados, no con RAID |
| Router del ISP | Sin VLANs; red plana; dispositivos IoT/cámaras en la misma red |
| Ubuntu 26.04 LTS reciente | Compatibilidad de drivers/repos a verificar antes de instalar |

## 7. Criterios de éxito del MVP

- Acceso a JARVIS desde el celular fuera de casa vía Tailscale con HTTPS válido.
- Una respuesta de chat local sin Internet (desconectando WAN).
- Restauración exitosa de un backup de PostgreSQL en un entorno limpio.
- Ningún puerto del servidor alcanzable desde Internet (verificado externamente).
- Consumo en reposo medido y documentado (hoy desconocido).
