# Roadmap

> Estado actual (2026-12-22): **Fases 1, 2 (parcial), 3 y 4 base desplegadas en `jarvis`**
> (ver [VALIDATION.md §4](../infra/compose/VALIDATION.md) y [llm-phase3.md](./benchmarks/llm-phase3.md)).
> Quedan pendientes verificaciones de Fase 0 (**memtest86+** prioritario, SMART detallado y
> estrés térmico). `apps/api` y `apps/web` ya incluyen ciclo agente con tool calling, perfil,
> memoria personal y recordatorios (pendientes de desplegar en el servidor).
>
> Estado por entregable:
>
> | Entregable | Fase | Estado / Pendiente |
> |---|---|---|
> | Fase 0 (memtest86+, SMART detallado, estrés térmico) | 0 | **Pendiente** (prioritario por segfault de gcc) |
> | Host base + Ansible (`base/ssh/firewall/tailscale/docker/nvidia/caddy/storage/backup`) | 1–2 | Aplicado en `jarvis`; backups restic + restauración validados |
> | Stack `ai` (`ollama`, `qwen2.5:7b` 60 tok/s) | 3 | Desplegado en GPU; pendiente comparar modelo ~9B con tools y 16k ctx |
> | `apps/api` + `apps/web` (chat, ciclo agente, perfil/memoria, recordatorios, tools L0/L1) | 4–5 | Implementado y testeado en dev; pendiente desplegar actualización en `jarvis` |
> | Wave 2 en `apps/api`: `web.search` + SearXNG ([ADR-0024](./decisions/0024-local-web-search-searxng.md)), herramientas `home.*` (allowlist por dominio/servicio; scripts solo L2 con aprobación), voz por Wyoming (`/voice/*`), ntfy (`notify.send` solo admin) y jobs de automatización (recordatorios persistidos, alertas, resumen matutino) | 6–7 | Implementado y testeado en dev (unit/e2e, servicios simulados); **pendiente de despliegue y verificación** contra HA, whisper/piper, ntfy y SearXNG reales. Notificaciones solo para admins (tópico ntfy único) |
> | Wave 3 multimedia ([ADR-0018](./decisions/0018-media-automation-and-calendar.md)): tools `media.*` personales (`search`, `request`, `status`, `play_on_tv`), webhook Radarr/Sonarr → ntfy (`POST /api/v1/webhooks/media`), compose *arr (`radarr`, `sonarr`, `prowlarr`, `qbittorrent` opcional) y red `jarvis-media` | 9 | Implementado y testeado en dev (unit, servicios simulados); **pendiente de despliegue y verificación** contra Radarr/Sonarr/Jellyfin reales y el TV Samsung. ADR-0018 sigue en *Propuesta* |
> | Wave 4 agente de host y Gaming Mode ([ADR-0010](./decisions/0010-controlled-admin-operations.md), [ADR-0017](./decisions/0017-gaming-mode-and-tv-output.md)): `apps/agent` (catálogo estático por socket Unix, sin parámetros libres), tools L2 personales `host.*` (`restart_service`, `backup_run`, `backup_check`, `apt_list_upgrades`) y `gaming.*` (`start`, `stop` y `status` L0), roles Ansible `agent` (build no-root, systemd, regla polkit) y `gaming` (Gaming Mode completo de ADR-0017: sesión kiosk de logind en `tty7`, Steam + `i386` + libs NVIDIA de 32 bits, PCSX2 Flatpak, DualSense, Sunshine opcional solo por Tailscale/LAN, helpers root que detienen/restauran solo los contenedores pesados que corrían y ajustan CPU), socket montado en `api` con `group_add`, `LlmRouter` en espera (o cloud opt-in) durante Gaming Mode | 8–9 | Implementado y testeado en dev (unit, socket simulado; tests de socket omitidos en Windows; plantillas de `gaming` verificadas en WSL); **sin aplicar en el host**: pendientes la corrida de `agent.yml`/`gaming.yml`, la revisión de seguridad del agente y la prueba con el hardware real (TV, GPU, DualSense). ADR-0010 y ADR-0017 siguen en *Propuesta* |
> | Stacks `home`, `ai` (`voice`), `notify`, `media`, `cameras` | 6–10 | Pendientes de despliegue en el host real con `/srv/*` |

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
- Estado: herramientas `home.*` y `VoiceModule` implementados en dev (Wave 2), pendientes de
  despliegue y de verificar con Home Assistant y whisper/piper reales.
- **Salida:** "apagá la luz X" por voz desde el navegador funciona y queda auditado.

## Fase 7 — Panel homelab, notificaciones y jobs
- `docker-socket-proxy` RO, módulos `homelab`, `storage`, `notification`, `automation`.
- Jobs: estado de backups, SMART semanal, espacio en disco, "reboot required", contenedores unhealthy.
- Estado: cliente ntfy, `notify.send` y `AutomationModule` (recordatorios vencidos, alertas de
  salud, resumen matutino) implementados en dev (Wave 2), pendientes de despliegue. Tópicos ntfy
  por usuario: pendiente (hoy solo se notifica a admins).
- **Salida:** dashboard de estado y alertas ntfy ante condiciones simuladas no destructivas.

## Fase 8 — Acciones administrativas controladas
- `apps/agent` con catálogo estático; TOTP para admin; confirmación firmada; auditoría.
- Catálogo inicial: reiniciar contenedores de una lista, disparar backup, `restic check`,
  `apt` en modo simulación (listar actualizaciones).
- Estado: `apps/agent`, tools L2 `host.*` / `gaming.*` y rol Ansible `agent` implementados en dev
  (Wave 4), sin aplicar en el host; revisión de seguridad pendiente
  ([procedimiento](../infra/ansible/docs/procedures/agent.md)).
- **Salida:** revisión de seguridad del agente; intento de acción fuera de catálogo rechazado.

## Fase 9 — Multimedia
- Jellyfin (NVENC), Samba con usuarios propios; excepción LAN documentada.
- Estado: automatización *arr + tools `media.*` + webhook → ntfy implementados en dev (Wave 3),
  pendientes de despliegue y verificación en el host.
- Gaming Mode (ADR-0017): rol `gaming` completo + tools `gaming.*` implementados en dev, pendientes
  de aplicar y probar con el hardware ([procedimiento](../infra/ansible/docs/procedures/gaming.md)).

## Fase 10 — Cámaras
- Elegir cámaras con RTSP/ONVIF y uso local sin nube; Frigate con detector en GPU y NVDEC.
- Grabaciones en `/srv/data/frigate` con retención; nunca a proveedores cloud.
- Evaluar VRAM conjunta con LLM antes de habilitar.

## Fase 11 — Futuro
- Wake word / satélites de voz (HA Assist), RAG con `pgvector`, backup offsite de datos
  críticos, UPS + NUT (apagado ordenado), DNS local para el tailnet, router con VLANs.

## Orden recomendado y justificación

1. **Hardware → host → backups** antes de cualquier aplicación: sin backups probados no se
   guardan datos reales.
2. **Ollama antes que el backend**: valida el supuesto más riesgoso (rendimiento de la GPU
   y drivers en Ubuntu 26.04) antes de invertir en código.
3. **Chat antes que voz y domótica**: es la base de todos los demás flujos.
4. **Lectura antes que escritura**: el panel de estado (L0) precede a las acciones (L2).
5. **Cámaras al final**: dependen de compra de hardware y son las que más compiten por VRAM.
