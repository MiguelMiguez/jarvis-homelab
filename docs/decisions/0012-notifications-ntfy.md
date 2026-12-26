# ADR-0012: Notificaciones con ntfy

- Estado: Propuesta
- Fecha: 2026-12-18

## Contexto
Se requieren avisos push al teléfono (backups, discos, acciones administrativas, eventos del hogar).

## Decisión
- **ntfy** autoalojado en stack `notify`, accesible por Tailscale, con autenticación y
  tópicos privados.
- Puerto `Notifier` en el backend; adaptador `ntfy` inicial. HA y los scripts de systemd
  también publican a ntfy (vía `curl`), para que los avisos funcionen aunque la API esté caída.

## Alternativas consideradas
| Alternativa | Por qué no |
|---|---|
| Bot de Telegram | Fácil, pero el contenido pasa por un tercero; queda como adaptador futuro opcional |
| Email (SMTP) | Requiere proveedor; lento para alertas |
| Notificaciones de la app de HA | Atado a HA; no cubre bien eventos del homelab si HA está caído |
| Gotify | Similar; ntfy tiene mejor soporte de clientes |

## Ventajas
- Liviano (~decenas de MB), simple (HTTP POST), autoalojado.

## Desventajas / riesgos
- En Android sin Google Play/FCM la app mantiene conexión persistente (algo de batería).
- **iOS** requiere reenviar a través del servidor upstream público para el push (solo un
  aviso de "hay mensaje", según la documentación de ntfy: a verificar en la implementación).
- El teléfono necesita Tailscale activo para recibir.

## Evolución a app móvil propia (Fase 11)
`ntfy` cubre todo el ciclo hasta que el homelab esté completo y estable. Al construir la
app móvil propia al final del roadmap, se agregará un adaptador **FCM / Web Push** detrás
del mismo puerto `Notifier`, manteniendo `ntfy` como respaldo de infraestructura.

## Consecuencias
Mensajes sin datos sensibles en el cuerpo; enlace a JARVIS para el detalle.

## Estado de implementación
- **Verificado en vivo en `jarvis` (2026-12-25):** stack `notify` (`binwiederhier/ntfy:v2.38.4`)
  en `127.0.0.1:8090`, publicado por Caddy en `https://jarvis.tail698388.ts.net:8444` con
  `NTFY_AUTH_DEFAULT_ACCESS=deny-all`, usuario admin (`miguel`), usuario de servicio (`jarvis` con
  ACL `rw` y token) y soporte opcional de `NTFY_UPSTREAM_BASE_URL` para push en iOS. Tool
  `notify.send`, recordatorios, alertas de salud y resumen matutino operativos.
- **Pendiente:** tópicos `ntfy` por usuario (hoy el tópico `jarvis` es único y pertenece al admin).
- El **Estado** de este ADR sigue en *Propuesta*: aceptarlo es decisión del dueño.
