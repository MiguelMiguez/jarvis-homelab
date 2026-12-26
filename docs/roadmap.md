# Roadmap

> Estado actual (2026-12-25): **Fases 1–9 + AdGuard Home (Fase 11) operativas y verificadas en `jarvis`**
> (15 contenedores Docker saludables) con `apps/api` verificado en vivo hasta **`0.7.3`**. En la rama
> `feat/homelab-improvements` queda commiteada **`0.7.4`** (`bdb1d8e`, polling de episodios en Sonarr
> tras crear una serie nueva), pendiente de build/despliegue en `jarvis`.
> Siguen pendientes **`memtest86+`** y estrés térmico (Fase 0), UI de TOTP en `apps/web`, activación
> de backup offsite `restic`, Frigate/cámaras, Mosquitto, UPS/NUT, RAG (`pgvector`), tópicos `ntfy`
> por usuario y wake word / satélites de voz.
>
> Estado por entregable:
>
> | Entregable | Fase | Estado / Pendiente |
> |---|---|---|
> | Fase 0 (`memtest86+`, estrés térmico, medidor de consumo) | 0 | **Pendiente** (`memtest86+` prioritario); estabilidad Zen 1 aplicada (BIOS `Global C-state Control = Disabled` + GRUB `processor.max_cstate=1 idle=nomwait rcu_nocbs=0-7`), y telemetría de hardware/SMART en vivo para los 4 discos |
> | Host base + Ansible (`base/ssh/firewall/tailscale/docker/nvidia/caddy/storage/backup/agent/gaming`) | 1–2 | **Verificado en vivo en `jarvis`**; backups restic locales + restauración validados, GRUB Zen 1 y reglas UFW (`tailscale0` TCP/UDP) aplicados. Backup offsite cifrado restic opt-in cableado en rol `backup` ([ADR-0011](./decisions/0011-backups-restic.md)), pendiente de activar con destino cloud |
> | Stack `ai` (`ollama` con `qwen3:8b`, Whisper GPU, Piper, SearXNG) | 3, 6 | **Verificado en vivo en `jarvis`** (`OLLAMA_MEM_LIMIT=6g`; [llm-phase3.md](./benchmarks/llm-phase3.md), [ADR-0024](./decisions/0024-local-web-search-searxng.md)) |
> | `apps/api` (`0.7.3` live; `0.7.4` en rama) + `apps/web` (chat en segundo plano [ADR-0025](./decisions/0025-chat-background-generation.md), ciclo agente, perfil/memoria, recordatorios, voz, `web.search`, telemetría/SMART) | 4–7 | **Verificado en vivo en `jarvis`**. Backend TOTP 2FA ([ADR-0013](./decisions/0013-authentication-authorization.md)) activo desde `0.7.0`. **En rama (Etapas 1–6 completas, listas para despliegue unificado):** Etapa 1 (ADR-0026 `pgvector`, TOTP UI, `SettingsModule`, búsqueda/resúmenes de chat), Etapa 2 (`AgentModule` secuencial + selector en UI, `web.fetch_page`, `git.*`), Etapa 3 (ADR-0027 `openwakeword` + rol `voice_satellite` + `POST /voice/satellite/turn` + `vision.analyze_snapshot` + TTS por oraciones/Modo voz), Etapa 4 (`homelab.container_logs`, `homelab.adguard_stats`, `homelab.endpoints_health`, `metric_samples` + anomalías + Dashboard), Etapa 5 (`ProductivityModule`: `projects`/`tasks`/`notes` + agenda unificada + auto-indexado RAG + `/productivity`), **Etapa 6** (`automations`/`automation_runs` + tópicos `ntfy` por usuario + horario silencioso + alertas L2 multi-admin + `/automations`) y `0.7.4` (polling Sonarr) |
> | Stack `home` (Home Assistant + TV Samsung) y Google Calendar | 6 | **Verificado en vivo en `jarvis`**: HA `:8443` + TV Samsung + Google Calendar OAuth (4 calendarios). `home.calendar_events` (L0 multi-calendario), `home.calendar_create_event` (L1 admin) y resumen matutino consolidado operativos desde `0.7.1`/`0.7.2` ([procedimiento](../infra/ansible/docs/procedures/notify-calendar.md)) |
> | Notificaciones `ntfy` ([ADR-0012](./decisions/0012-notifications-ntfy.md)) | 7 | **Verificado en vivo en `jarvis`** (`:8444`, `deny-all`, push móvil + `notify.send` operativos). **En rama (Etapa 6):** tópicos `ntfy` por usuario (`user_profiles.ntfy_topic`), horario silencioso y alertas L2 multi-admin listos para despliegue unificado |
> | AdGuard Home ([ADR-0021](./decisions/0021-dns-adblocker-adguard-home.md)) | 11 | **Verificado en vivo en `jarvis`** (stack `dns`, DNS `100.112.88.56:53` TCP/UDP, panel `:8445`, Global Nameserver + *Override local DNS* en Tailscale probados con `nslookup`; [adguard.md](../infra/ansible/docs/procedures/adguard.md)) |
> | Agente de host (`jarvis-agent`, [ADR-0010](./decisions/0010-controlled-admin-operations.md)) | 8 | **Verificado en vivo en `jarvis`** (`host.*` y `gaming.*` sobre socket Unix). Backend TOTP 2FA activo desde `0.7.0` (UI en `apps/web` pendiente) |
> | Stack `media` (Jellyfin NVENC + *arr + qBittorrent, [ADR-0018](./decisions/0018-media-automation-and-calendar.md)) | 9 | **Verificado en vivo en `jarvis`** (`JELLYFIN_MEM_LIMIT=3g`, NVENC/NVDEC/CUDA tone-mapping, Sonarr + qBittorrent + `media.request` con `season` y `episodes`/`EpisodeSearch`). Fix `0.7.4` de polling al crear series nuevas commiteado en rama, pendiente de despliegue |
> | Gaming Mode (Gamescope + Steam + PCSX2 + DualSense + Sunshine/Moonlight, [ADR-0017](./decisions/0017-gaming-mode-and-tv-output.md)) | 9 | **Verificado en vivo en `jarvis`** (PC, celular y tablet emparejados; desconexión automática de DualSense al salir de la sesión) |
> | Frigate / cámaras ([ADR-0015](./decisions/0015-cameras-phased-frigate.md)), Mosquitto ([ADR-0019](./decisions/0019-mqtt-broker-mosquitto.md)) | 10 | **Pendiente** |
> | UPS + NUT, RAG (`pgvector`), wake word / satélites de voz | 11 | **Parcial en rama:** RAG liviano con `pgvector` + memoria enriquecida ([ADR-0026](./decisions/0026-semantic-memory-and-rag-pgvector.md)) y wake word / satélite manos libres + visión USB local ([ADR-0027](./decisions/0027-handsfree-voice-satellite-and-local-usb-vision.md)) implementados en repo, pendientes de migración/despliegue en `jarvis` (junto con calibración real de micrófono Logitech 720p y parlantes Bluetooth). UPS/NUT sigue pendiente |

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
- Estado: stack `home` (Home Assistant + TV Samsung + Google Calendar OAuth) y voz (`whisper` GPU /
  `piper`) verificados en vivo en `jarvis`; `home.calendar_events` (lectura multi-calendario, L0) y
  `home.calendar_create_event` (escritura, L1 admin) operativos
  ([procedimiento](../infra/ansible/docs/procedures/notify-calendar.md)).
- **Salida:** "apagá la luz X" por voz desde el navegador funciona y queda auditado.

## Fase 7 — Panel homelab, notificaciones y jobs
- `docker-socket-proxy` RO, módulos `homelab`, `storage`, `notification`, `automation`.
- Jobs: estado de backups, SMART semanal, espacio en disco, "reboot required", contenedores unhealthy.
- Estado: stack `notify` (`ntfy` `:8444`, `deny-all`), cliente `ntfy`, `notify.send`,
  `AutomationModule` (con resumen matutino multi-calendario) y telemetría de hardware/SMART
  verificados en vivo en `jarvis` ([procedimiento](../infra/ansible/docs/procedures/notify-calendar.md)).
  Tópicos `ntfy` por usuario: pendiente (hoy solo se notifica a admins).
- **Salida:** dashboard de estado y alertas ntfy ante condiciones simuladas no destructivas.

## Fase 8 — Acciones administrativas controladas
- `apps/agent` con catálogo estático; TOTP para admin; confirmación firmada; auditoría.
- Catálogo inicial: reiniciar contenedores de una lista, disparar backup, `restic check`,
  `apt` en modo simulación (listar actualizaciones).
- Estado: `apps/agent`, tools L2 `host.*` / `gaming.*` y rol Ansible `agent` verificados en vivo
  en `jarvis` ([procedimiento](../infra/ansible/docs/procedures/agent.md)). Backend TOTP 2FA
  (ADR-0013) migrado y desplegado en `0.7.0+`; UI de inscripción en `apps/web` pendiente.
- **Salida:** revisión de seguridad del agente; intento de acción fuera de catálogo rechazado.

## Fase 9 — Multimedia
- Jellyfin (NVENC), Samba con usuarios propios; excepción LAN documentada.
- Estado: Jellyfin (NVENC/NVDEC/CUDA tone-mapping, `JELLYFIN_MEM_LIMIT=3g`), *arr, qBittorrent y
  tools `media.*` verificados en vivo en `jarvis` (incluye `media.request` con alcance por `season`
  y `episodes` / `EpisodeSearch` en `0.7.3`). Fix `0.7.4` (`bdb1d8e`, polling de episodios tras crear
  una serie nueva) pendiente de despliegue.
- Gaming Mode (ADR-0017): Gamescope + Steam + PCSX2 + DualSense + Sunshine/Moonlight (PC, celular
  y tablet) y desconexión automática de DualSense al salir verificados en vivo en `jarvis`
  ([procedimiento](../infra/ansible/docs/procedures/gaming.md)).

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
- DNS local para el tailnet con AdGuard Home (ADR-0021): **verificado en vivo en `jarvis`**
  (`100.112.88.56:53` TCP/UDP, panel `:8445`, Global Nameserver + *Override local DNS* en Tailscale;
  [procedimiento](../infra/ansible/docs/procedures/adguard.md)).

## Orden recomendado y justificación

1. **Hardware → host → backups** antes de cualquier aplicación: sin backups probados no se
   guardan datos reales.
2. **Ollama antes que el backend**: valida el supuesto más riesgoso (rendimiento de la GPU
   y drivers en Ubuntu 26.04) antes de invertir en código.
3. **Chat antes que voz y domótica**: es la base de todos los demás flujos.
4. **Lectura antes que escritura**: el panel de estado (L0) precede a las acciones (L2).
5. **Cámaras al final**: dependen de compra de hardware y son las que más compiten por VRAM.
