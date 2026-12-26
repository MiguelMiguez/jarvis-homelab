# ADR-0021: DNS local con bloqueo de publicidad usando AdGuard Home

- Estado: Propuesta
- Fecha: 2026-12-18

## Contexto
Se desea bloqueo de publicidad y rastreadores a nivel DNS para los dispositivos del tailnet
(y eventualmente la LAN doméstica), además de resolución de nombres locales. Esto entra en
conflicto directo con la regla general de publicar contenedores solo en `127.0.0.1`, ya que
un servidor DNS (`53/udp` y `53/tcp`) debe escuchar en una interfaz alcanzable por los clientes.

## Decisión
- Desplegar **AdGuard Home** recién en **Fase 11** (o cuando el host esté estable), con
  imagen oficial fijada y configuración en `/srv/appdata/adguard/`.
- **Excepción documentada de red (política `127.0.0.1`):**
  - El panel web de administración escucha únicamente en `127.0.0.1:3001` detrás de Caddy
    (accesible solo por Tailscale con HTTPS).
  - El servicio DNS (`53/udp` y `53/tcp`) escucha **únicamente en la IP de `tailscale0`**
    (nunca en `0.0.0.0` ni expuesto a Internet). De este modo se evita dejar sin DNS a la LAN
    si el homelab se reinicia o entra en mantenimiento.
- Deshabilitar el stub listener de `systemd-resolved` solo si se vincula el puerto 53 en la
  interfaz donde colisione (a verificar en Ubuntu 26.04.1 LTS).
- `mem_limit: 256m`, `no-new-privileges:true`, capacidades mínimas (`NET_BIND_SERVICE`).

## Alternativas consideradas
| Alternativa | Por qué no |
|---|---|
| Pi-hole | Muy maduro, pero más pesado en componentes; AdGuard Home es un binario único con DoH/DoT nativo |
| NextDNS / Control D (cloud) | Cero mantenimiento y sin riesgo de punto único de fallo, pero delega logs DNS a un tercero |
| DNS en toda la LAN desde el inicio | Si el servidor cae o reinicia, toda la casa pierde resolución de nombres hasta que vuelva |

## Ventajas
- Bloqueo de trackers y anuncios en celular/notebook desde cualquier lugar vía Tailscale.
- Bajo consumo de RAM (~80–150 MB estimados) y soporte nativo de DNS-over-HTTPS / DNS-over-TLS.

## Desventajas / riesgos
- Requiere una **excepción explícita** en `validate_stack.yml` y en el rol `firewall` (UFW:
  permitir `53/udp` y `53/tcp` solo desde `tailscale0`).
- Punto único de fallo DNS para los clientes que lo usen (mitigado limitándolo inicialmente
  al tailnet y configurando DNS de respaldo en Tailscale si aplica).

## Consecuencias
- Si se aprueba, actualizar `network-architecture.md` (regla UFW + puerto de panel en Caddy),
  `validate_stack.yml` (whitelist explícita de la interfaz `tailscale0:53`) y la consola de
  Tailscale (Nameservers).

## Estado de implementación
- **Verificado en vivo en `jarvis` (2026-12-25):** stack `dns` (`adguard/adguardhome:v0.107.73`)
  con DNS (`53/tcp` y `53/udp`) enlazado **únicamente** a `100.112.88.56` (`tailscale0`, allowlisted
  en `validate_stack.yml`), asistente inicial en `127.0.0.1:3001` (túnel SSH) y panel web en
  `127.0.0.1:3002` publicado por Caddy en `https://jarvis.tail698388.ts.net:8445`.
  `systemd-resolved` no se modificó (sigue en `127.0.0.53/54:53`). Configurado como *Global
  Nameserver* + *Override local DNS* en Tailscale; verificado con `nslookup` (`doubleclick.net` →
  `0.0.0.0` / `::`, `jarvis.tail698388.ts.net` → `100.112.88.56`). Procedimiento:
  [adguard.md](../../infra/ansible/docs/procedures/adguard.md).
- El **Estado** de este ADR sigue en *Propuesta*: aceptarlo es decisión del dueño.
