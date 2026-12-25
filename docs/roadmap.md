# Roadmap

> Estado actual (2026-12-25): **Fases 1–9 operativas en `jarvis` (parcial en notificaciones y 2FA)**
> con `apps/api` y `apps/web` en **`0.6.0`** (generación de chat en segundo plano,
> [ADR-0025](./decisions/0025-chat-background-generation.md)). En la rama `feat/homelab-improvements`
> se encuentran implementadas mejoras adicionales pendientes de despliegue en WSL2/host como **`0.7.0`**.
> Siguen pendientes **`memtest86+`** (prioritario de Fase 0), Frigate/cámaras, Mosquitto, UPS/NUT,
> RAG (`pgvector`) y wake word / satélites de voz.
>
> Estado por entregable:
>
> | Entregable | Fase | Estado / Pendiente |
> |---|---|---|
> | Fase 0 (`memtest86+`, estrés térmico) | 0 | **Pendiente** (`memtest86+` prioritario); telemetría de hardware y SMART en vivo ya operativa en `jarvis` |
> | Host base + Ansible (`base/ssh/firewall/tailscale/docker/nvidia/caddy/storage/backup`) | 1–2 | **Verificado en vivo en `jarvis`**; backups restic locales + restauración validados. En rama `feat/homelab-improvements` (pendiente de aplicar): GRUB Zen 1 y reglas UFW codificadas en Ansible, y backup offsite cifrado restic opt-in ([ADR-0011](./decisions/0011-backups-restic.md)) |
> | Stack `ai` (`ollama` con `qwen3:8b`, Whisper GPU, Piper, SearXNG) | 3, 6 | **Verificado en vivo en `jarvis`** ([llm-phase3.md](./benchmarks/llm-phase3.md), [ADR-0024](./decisions/0024-local-web-search-searxng.md)) |
> | `apps/api` + `apps/web` **`0.6.0`** (chat con generación en segundo plano [ADR-0025](./decisions/0025-chat-background-generation.md), ciclo agente, perfil/memoria, recordatorios, voz, `web.search`, telemetría de hardware/SMART) | 4–7 | **Verificado en vivo en `jarvis`**. En rama `feat/homelab-improvements` (pendiente de despliegue como **`0.7.0`**): `media.request` con alcance por temporada y backend TOTP 2FA ([ADR-0013](./decisions/0013-authentication-authorization.md)) |
> | Stack `home` (Home Assistant + TV Samsung) y Google Calendar | 6 | **Home Assistant + TV Samsung verificados en vivo en `jarvis`**. Pendiente conectar Google Calendar vía OAuth en HA para `home.calendar_events` y resumen matutino ([procedimiento](../infra/ansible/docs/procedures/notify-calendar.md)) |
> | Notificaciones `ntfy` ([ADR-0012](./decisions/0012-notifications-ntfy.md)) y AdGuard Home ([ADR-0021](./decisions/0021-dns-adblocker-adguard-home.md)) | 7, 11 | **Configuración de infraestructura en rama `feat/homelab-improvements`** (pendiente de despliegue y activación en el host; ver [notify-calendar.md](../infra/ansible/docs/procedures/notify-calendar.md) y [adguard.md](../infra/ansible/docs/procedures/adguard.md)) |
> | Agente de host (`jarvis-agent`, [ADR-0010](./decisions/0010-controlled-admin-operations.md)) | 8 | **Verificado en vivo en `jarvis`** (`host.*` y `gaming.*` sobre socket Unix). En rama `feat/homelab-improvements`: backend TOTP 2FA (ADR-0013) pendiente de despliegue |
> | Stack `media` (Jellyfin NVENC + *arr + qBittorrent, [ADR-0018](./decisions/0018-media-automation-and-calendar.md)) | 9 | **Verificado en vivo en `jarvis`**. En rama `feat/homelab-improvements`: `media.request` acotado por temporada (pendiente de despliegue `0.7.0`) |
> | Gaming Mode (Gamescope + Steam + PCSX2 + DualSense + Sunshine/Moonlight, [ADR-0017](./decisions/0017-gaming-mode-and-tv-output.md)) | 9 | **Verificado en vivo en `jarvis`**. En rama `feat/homelab-improvements`: desconexión automática de DualSense al salir de Gaming Mode |
> | Frigate / cámaras ([ADR-0015](./decisions/0015-cameras-phased-frigate.md)), Mosquitto ([ADR-0019](./decisions/0019-mqtt-broker-mosquitto.md)) | 10 | **Pendiente** |
> | UPS + NUT, RAG (`pgvector`), wake word / satélites de voz | 11 | **Pendiente** (backup offsite restic ya cableado opt-in en rama, sin activar; AdGuard Home en rama, pendiente de despliegue) |

## Resumen

| Fase | Nombre | Horizonte | Depende de |
|---|---|---|---|
| 0 | Verificación de hardware | Actual | — |
| 1 | Host base con Ansible | Actual | 0 |
| 2 | Almacenamiento y backups | Actual | 1 |
| 3 | IA local (Ollama) | Actual | 1 |
| 4 | JARVIS MVP (chat) | Actual | 2, 3 |
| 5 | Adaptadores cloud | Actual | 4 |
| 6 | Home Assistant + voz | Siguiente | 4 |
| 7 | Panel homelab + notificaciones + jobs | Siguiente | 4 |
| 8 | Acciones administrativas controladas | Siguiente | 7 |
| 9 | Multimedia (Jellyfin, Samba) | Futuro | 2 |
| 10 | Cámaras (Frigate) | Futuro | 6, cámaras compradas |
| 11 | Wake word, satélites, RAG, offsite, UPS | Futuro | variable |

## Fase 0 — Verificación de hardware
- BIOS, memtest, SMART, estrés térmico, medición de consumo.
- **Salida:** [inventario](./hardware/hardware-inventory.md) sin pendientes críticos.

## Fase 1 — Host base
- Instalación Ubuntu, repo con `infra/ansible`, roles base/ssh/firewall/tailscale/docker/nvidia/caddy.
- **Salida:** acceso SSH por Tailscale, `nvidia-smi` en contenedor, Caddy sirviendo una
  página estática con HTTPS ts.net, reinicio limpio.

## Fase 2 — Almacenamiento y backups
- Preparación manual de discos, rol `storage` (verificación), restic + timers.
- **Salida:** restauración probada; prueba de disco ausente superada.

## Fase 3 — IA local
- Stack `ai` con Ollama. Elegir 1–2 modelos 7–8B (uno general, uno con buen soporte de tools).
- Medir tokens/s, latencia del primer token y VRAM; registrar resultados reales.
- **Salida:** benchmark documentado con datos medidos.

## Fase 4 — JARVIS MVP
- Monorepo pnpm: `apps/web`, `apps/api`, `packages/shared`.
- ADR del ORM: [ADR-0023](./decisions/0023-orm-prisma.md) (Prisma 7).
- Módulos `AuthModule`, `ChatModule`, `AIProviderModule` (adaptador Ollama + cloud abstracto),
  `AuditModule`, `SystemModule` (health + estado), `ToolsModule` y `ApprovalModule` básicos.
- UI: login, lista de conversaciones, chat con streaming SSE.
- **Salida:** chat funcional desde el celular vía Tailscale; funciona con WAN desconectada.

## Fase 5 — Adaptadores cloud
- Adaptador OpenAI-compatible y/o Anthropic; `LlmRouter` con política de sensibilidad y presupuesto.
- **Salida:** cloud desactivado por defecto; tests que prueben que contexto sensible no sale a cloud.

## Fase 6 — Home Assistant + voz
- Stack `home`; stack `ai` con Wyoming whisper/piper; HA Assist configurado.
- Módulos `home` (tools L0/L1 con allowlist de dominios) y `voice` (push-to-talk).
- Estado: stack `home` (Home Assistant + TV Samsung) y voz (`whisper` GPU / `piper`) verificados
  en vivo en `jarvis`; pendiente conectar Google Calendar OAuth en HA
  ([procedimiento](../infra/ansible/docs/procedures/notify-calendar.md)).
- **Salida:** "apagá la luz X" por voz desde el navegador funciona y queda auditado.

## Fase 7 — Panel homelab, notificaciones y jobs
- `docker-socket-proxy` RO, módulos `homelab`, `storage`, `notification`, `automation`.
- Jobs: estado de backups, SMART semanal, espacio en disco, "reboot required", contenedores unhealthy.
- Estado: cliente `ntfy`, `notify.send`, `AutomationModule` y telemetría de hardware/SMART
  implementados (`0.6.0` en `jarvis`); activación del stack `notify` cableada en rama
  `feat/homelab-improvements`, pendiente de despliegue y alta de usuario/token
  ([procedimiento](../infra/ansible/docs/procedures/notify-calendar.md)). Tópicos ntfy por usuario:
  pendiente (hoy solo se notifica a admins).
- **Salida:** dashboard de estado y alertas ntfy ante condiciones simuladas no destructivas.

## Fase 8 — Acciones administrativas controladas
- `apps/agent` con catálogo estático; TOTP para admin; confirmación firmada; auditoría.
- Catálogo inicial: reiniciar contenedores de una lista, disparar backup, `restic check`,
  `apt` en modo simulación (listar actualizaciones).
- Estado: `apps/agent`, tools L2 `host.*` / `gaming.*` y rol Ansible `agent` verificados en vivo
  en `jarvis` ([procedimiento](../infra/ansible/docs/procedures/agent.md)). Backend TOTP 2FA
  (ADR-0013) implementado en rama `feat/homelab-improvements`, pendiente de despliegue (`0.7.0`).
- **Salida:** revisión de seguridad del agente; intento de acción fuera de catálogo rechazado.

## Fase 9 — Multimedia
- Jellyfin (NVENC), Samba con usuarios propios; excepción LAN documentada.
- Estado: Jellyfin (NVENC), *arr, qBittorrent y tools `media.*` verificados en vivo en `jarvis`;
  `media.request` con alcance por temporada implementado en rama `feat/homelab-improvements`
  (pendiente de despliegue `0.7.0`).
- Gaming Mode (ADR-0017): Gamescope + Steam + PCSX2 + DualSense + Sunshine/Moonlight verificados
  en vivo en `jarvis` ([procedimiento](../infra/ansible/docs/procedures/gaming.md)). Desconexión
  automática de DualSense al salir implementada en rama `feat/homelab-improvements`.

## Fase 10 — Cámaras
- Elegir cámaras con RTSP/ONVIF y uso local sin nube; Frigate con detector en GPU y NVDEC.
- Grabaciones en `/srv/data/frigate` con retención; nunca a proveedores cloud.
- Evaluar VRAM conjunta con LLM antes de habilitar.
- Estado: pendiente (junto con Mosquitto, [ADR-0019](./decisions/0019-mqtt-broker-mosquitto.md)).

## Fase 11 — Futuro
- Wake word / satélites de voz (HA Assist), RAG con `pgvector`, UPS + NUT (apagado ordenado),
  router con VLANs.
- Backup offsite cifrado con `restic` (ADR-0011): cableado opt-in en rol `backup` en rama
  `feat/homelab-improvements` (`backup_offsite_enabled: false` por defecto, pendiente de activar).
- DNS local para el tailnet con AdGuard Home (ADR-0021): infraestructura cableada en rama
  `feat/homelab-improvements`, pendiente de despliegue
  ([procedimiento](../infra/ansible/docs/procedures/adguard.md)).

## Orden recomendado y justificación

1. **Hardware → host → backups** antes de cualquier aplicación: sin backups probados no se
   guardan datos reales.
2. **Ollama antes que el backend**: valida el supuesto más riesgoso (rendimiento de la GPU
   y drivers en Ubuntu 26.04) antes de invertir en código.
3. **Chat antes que voz y domótica**: es la base de todos los demás flujos.
4. **Lectura antes que escritura**: el panel de estado (L0) precede a las acciones (L2).
5. **Cámaras al final**: dependen de compra de hardware y son las que más compiten por VRAM.
