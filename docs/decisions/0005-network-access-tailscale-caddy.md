# ADR-0005: Acceso por Tailscale con Caddy como único borde

- Estado: Propuesta
- Fecha: 2026-12-18

## Contexto
Router del ISP sin VLANs; se requiere acceso local y remoto seguro, HTTPS válido (micrófono
del navegador) y evitar que Docker exponga puertos saltándose el firewall.

## Decisión
- Acceso remoto **solo** por Tailscale; sin port-forwarding; Funnel bloqueado.
- **Caddy instalado en el host** (systemd), único proceso que escucha HTTP(S) fuera de
  loopback. Certificado `jarvis.<tailnet>.ts.net` obtenido de tailscaled.
- **Un puerto por aplicación** con el mismo certificado (443 JARVIS, 8443 HA, 8444 ntfy…).
- Contenedores publican solo en `127.0.0.1`. HA usa red del host y queda filtrado por UFW.
- UFW deny-by-default con reglas por interfaz.

## Alternativas consideradas
| Alternativa | Por qué no |
|---|---|
| Port-forwarding + Let's Encrypt | Expone el servidor a Internet |
| Cloudflare Tunnel | Tráfico (incl. cámaras) pasa por un tercero; agrega dependencia |
| Dominio propio + DNS-01 wildcard apuntando a IP de Tailscale | Subdominios limpios, pero requiere dominio y token DNS. Buena evolución futura |
| `tailscale serve` en lugar de Caddy | Menos control (headers, estáticos, LAN); Caddy igual se necesita para LAN |
| Traefik | Configuración por labels más compleja; sin beneficio en un host |
| Nginx | TLS manual; Caddy integra certificados de Tailscale |
| WireGuard propio | Requiere abrir un puerto UDP y gestionar claves |

## Ventajas
- Superficie de ataque desde Internet prácticamente nula.
- HTTPS válido sin dominio propio.
- Un solo lugar para TLS, headers de seguridad y logs de acceso.

## Desventajas / riesgos
- Dependencia del control plane de Tailscale (si cae, conexiones nuevas pueden fallar;
  SSH por LAN queda como acceso de rescate).
- URLs con puertos son menos elegantes.
- Si alguien publica un puerto en `0.0.0.0` en Compose, UFW no lo protege: requiere revisión
  (`ss -tlnp`) en cada despliegue.

## Consecuencias
Dispositivos sin Tailscale solo acceden a excepciones LAN explícitas (Jellyfin/Samba, futuro).
