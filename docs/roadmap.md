# Roadmap

> Estado actual: **Fase 0 no iniciada**. Existen la documentación de diseño, los ADR,
> `infra/ansible` (validado solo de forma estática) e `infra/compose` (validado de forma estática
> y con pruebas de arranque en desarrollo; ver [VALIDATION.md](../infra/compose/VALIDATION.md)).
> Nada fue aplicado al servidor. `apps/api` está en desarrollo (ver tabla siguiente).
> Cada fase tiene criterios de salida; no se avanza sin cumplirlos.
>
> Trabajo adelantado respecto de su fase (pendiente de verificar en el servidor real):
>
> | Entregable | Fase | Pendiente |
> |---|---|---|
> | Roles Ansible base/ssh/firewall/tailscale/docker/nvidia/monitoring | 1 | Aplicar al host; rol `caddy` aún no existe |
> | Rol `storage` (verificación de montajes) | 2 | Aplicar al host; rol `backup` (restic) aún no existe |
> | Stack `ai` (Ollama, Wyoming whisper/piper) | 3, 6 | Acceso a GPU, benchmark real |
> | Stack `core` (PostgreSQL, `api`, docker-socket-proxy) | 4, 7 | Imagen `jarvis/api` (Fase 4) |
> | Stacks `home`, `notify`, `media`, `cameras` | 6, 7, 9, 10 | Arranque en el host real con `/srv/*` |
> | `apps/api` (NestJS + Prisma, [ADR-0023](./decisions/0023-orm-prisma.md)): MVP backend (incrementos 1–9) e imagen Docker (`jarvis/api` + `jarvis/api-migrate`) | 4–8 | Despliegue en el servidor, frontend, TOTP, ntfy, agente de host; ver [apps/api/README.md](../apps/api/README.md) |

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
- **Salida:** "apagá la luz X" por voz desde el navegador funciona y queda auditado.

## Fase 7 — Panel homelab, notificaciones y jobs
- `docker-socket-proxy` RO, módulos `homelab`, `storage`, `notification`, `automation`.
- Jobs: estado de backups, SMART semanal, espacio en disco, "reboot required", contenedores unhealthy.
- **Salida:** dashboard de estado y alertas ntfy ante condiciones simuladas no destructivas.

## Fase 8 — Acciones administrativas controladas
- `apps/agent` con catálogo estático; TOTP para admin; confirmación firmada; auditoría.
- Catálogo inicial: reiniciar contenedores de una lista, disparar backup, `restic check`,
  `apt` en modo simulación (listar actualizaciones).
- **Salida:** revisión de seguridad del agente; intento de acción fuera de catálogo rechazado.

## Fase 9 — Multimedia
- Jellyfin (NVENC), Samba con usuarios propios; excepción LAN documentada.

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
