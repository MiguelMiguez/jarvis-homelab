# Arquitectura de red

> Estado (2026-12-25): **desplegado y verificado en `jarvis`** (`enp7s0` `192.168.0.200`,
> `tailscale0` `100.112.88.56`, `jarvis.tail698388.ts.net`). Pendientes: Frigate (Fase 10) y
> router/AP propio con VLANs (futuro).

## 1. Topología

```mermaid
flowchart LR
  INET((Internet))
  ROUTER[Router ISP<br/>NAT, DHCP, Wi-Fi<br/>sin port-forwarding]
  SRV[Servidor JARVIS<br/>IP LAN fija<br/>tailscale0 100.x.y.z]
  IOT[IoT / cámaras]
  LANC[Clientes LAN]
  PHONE[Celular / notebook<br/>con Tailscale]

  INET --- ROUTER
  ROUTER --- SRV
  ROUTER --- IOT
  ROUTER --- LANC
  PHONE -. WireGuard / DERP .- SRV
```

- Red plana (el router del ISP no permite VLANs): servidor, IoT y clientes comparten segmento.
- **Sin puertos abiertos en el router.** Acceso remoto exclusivamente por Tailscale.
- Tailscale Funnel: **deshabilitado** (bloqueado en la política del tailnet).

## 2. Direccionamiento

| Elemento | Valor | Nota |
|---|---|---|
| IP LAN del servidor | `192.168.0.200` (reserva DHCP) | Enlace en `enp7s0` |
| Nombre Tailscale | `jarvis.tail698388.ts.net` | MagicDNS activado |
| IP Tailscale | `100.112.88.56` | Asignada por Tailscale, estable (`tailscale0`) |
| Interfaz física | Realtek RTL8111H (1 GbE) | `enp7s0` (confirmada en `jarvis`) |

## 3. Puntos de entrada y puertos

**Regla:** los contenedores publican solo en `127.0.0.1`. Caddy (host) es el único que
escucha en interfaces externas, y UFW decide qué interfaz puede llegar a cada puerto.

| Servicio | Escucha interna | Entrada externa (Caddy) | Desde Tailscale | Desde LAN |
|---|---|---|---|---|
| JARVIS web + API | `127.0.0.1:3000` (api) | `:443` | ✔ | ✖ (opcional futuro) |
| Home Assistant | `0.0.0.0:8123` (host network) | `:8443` → 8123 | ✔ | ✖ (8123 bloqueado por UFW) |
| ntfy | `127.0.0.1:8090` | `:8444` | ✔ | ✖ |
| Jellyfin | `127.0.0.1:8096` | `:8920` (TLS) / LAN `:8096` (HTTP) | ✔ | ✔ (excepción documentada) |
| Radarr / Sonarr / Prowlarr / qBittorrent | `127.0.0.1:7878` / `8989` / `9696` / `8085` | — (túnel SSH local) | ✖ (solo loopback) | ✖ |
| AdGuard Home (panel web) | `127.0.0.1:3002` (wizard: `127.0.0.1:3001` por túnel SSH) | `:8445` → 3002 | ✔ | ✖ |
| AdGuard Home (DNS) | `100.112.88.56:53` (TCP/UDP) | — (directo en `tailscale0`, excepción ADR-0021) | ✔ | ✖ |
| SearXNG | `127.0.0.1:8888` | — (red `jarvis-ai`) | ✖ | ✖ |
| Frigate (futuro) | `127.0.0.1:8971` (UI autenticada) | a definir en Fase 10 | ✔ | ✖ |
| Sunshine (opcional, solo durante Gaming Mode) | proceso del host, TCP 47984/47989/48010, UDP 47998–48000 | — (directo, no pasa por Caddy) | ✔ | ✔ (excepción documentada, solo streaming) |
| Sunshine web UI (emparejamiento) | proceso del host, TCP 47990 | — (túnel SSH a `127.0.0.1:47990`) | ✖ por defecto; ✔ solo desde `gaming_sunshine_admin_ips` | ✖ |
| Ollama | `127.0.0.1:11434` | — | ✖ | ✖ |
| Wyoming STT / TTS | `127.0.0.1:10300` / `10200` | — | ✖ | ✖ |
| PostgreSQL | red Docker interna | — | ✖ | ✖ |
| SSH | `0.0.0.0:22` | — | ✔ | ✔ (rescate si Tailscale falla) |

Home Assistant usa `network_mode: host` porque el descubrimiento (mDNS/SSDP) lo requiere.
Al estar en la red del host, **sí** queda sujeto a UFW (a diferencia de los puertos
publicados por Docker, que lo evitan).

Sunshine ([ADR-0017](../decisions/0017-gaming-mode-and-tv-output.md)) tampoco es un contenedor:
es un proceso del host que solo existe mientras corre `jarvis-gaming.service`, escucha en todas
las interfaces y depende de UFW para quedar limitado a `tailscale0` y la LAN. Tiene `upnp = disabled`
(nunca pide al router abrir puertos) y su web UI acepta solo orígenes privados
(`origin_web_ui_allowed = lan`). La web UI (47990) no tiene regla UFW por defecto: se usa por túnel
SSH a loopback, u opcionalmente solo desde las IP Tailscale listadas en `gaming_sunshine_admin_ips`;
sus credenciales vienen de Ansible Vault (revisión de seguridad de ADR-0010, M4).

### Por qué puertos y no subdominios
Tailscale emite un certificado por máquina (`jarvis.<tailnet>.ts.net`), sin subdominios.
Home Assistant no soporta servirse bajo una subruta. Por eso se usa **un puerto por
aplicación** con el mismo certificado. Alternativas evaluadas en
[ADR-0005](../decisions/0005-network-access-tailscale-caddy.md).

## 4. Firewall (UFW / nftables)

Política por defecto: `deny incoming`, `allow outgoing`.

| Regla | Origen | Puerto |
|---|---|---|
| Permitir | `tailscale0` | TCP 22, 53, 443, 8443, 8444, 8445, 8920; UDP 53 |
| Permitir | Subred LAN | TCP 22, 8096 (Jellyfin) |
| Permitir (Fase 6) | Subred LAN | UDP 5353 (mDNS), UDP 1900 (SSDP) — autodescubrimiento HA (Samsung Tizen, IoT) |
| Permitir (futuro) | Subred LAN | TCP 445 (Samba) |
| Permitir (opcional, `gaming_enable_sunshine`) | `tailscale0` | TCP 47984, 47989, 48010; UDP 47998–48000 — Sunshine/Moonlight (rol `gaming`, reglas `jarvis-sunshine-ts-*`) |
| Permitir (opcional, `gaming_enable_sunshine` + `gaming_sunshine_admin_ips` no vacío) | `tailscale0`, solo desde esas IP Tailscale | TCP 47990 (web UI de Sunshine, reglas `jarvis-sunshine-webui-*`). Por defecto no existe: túnel SSH |
| Permitir (opcional, `gaming_enable_sunshine` + `gaming_sunshine_allow_lan`) | Subred LAN | TCP 47984, 47989, 48010; UDP 47998–48000 — **sin** la web UI 47990 (reglas `jarvis-sunshine-lan-*`) |
| Permitir | UDP 41641 entrante | Conexión directa WireGuard de Tailscale (opcional; sin él usa DERP) |
| Denegar | Todo lo demás | — |

Las reglas de Sunshine las crea el rol `gaming` (no el rol `firewall`) reutilizando
`firewall_lan_subnet` y la interfaz `tailscale0`; exige que UFW ya esté activo y las **borra** si se
deshabilita Sunshine. Nunca hay reglas desde "any" ni salida por el router.

**Riesgo Docker + UFW:** Docker inserta reglas propias y los puertos publicados en
`0.0.0.0` se saltean UFW. Mitigación: nunca publicar en `0.0.0.0` (regla en CLAUDE.md),
verificación con `ss -tlnp` tras cada despliegue y escaneo desde otro equipo de la LAN.

## 5. Tailscale

- Servidor con tag `tag:homelab` (clave de autenticación sin expiración para el nodo
  etiquetado; las claves de los dispositivos personales sí expiran).
- Política de acceso (ACL/grants) propuesta:

| Grupo | Acceso a `tag:homelab` |
|---|---|
| `owner` | 22, 443, 8443, 8444 (+ futuros; Sunshine 47984/47989/48010 TCP y 47998–48000 UDP si se habilita; 47990 solo si se usa `gaming_sunshine_admin_ips`) |
| `family` | 443, 8443, 8920 (futuro) |
| resto | nada |

- Tailscale SSH: opcional; se mantiene OpenSSH con claves como base.
- **Antigravity Remote SSH:** OpenSSH mantiene `AllowTcpForwarding local` (con `GatewayPorts no`) para permitir la conexión remota desde Antigravity App en la PC principal sin `FORWARDING_PROHIBITED`.
- DNS del tailnet: **MagicDNS** + **AdGuard Home** (`100.112.88.56:53`, ADR-0021) configurado como
  *Global Nameserver* con **Override local DNS** (verificado con `nslookup` desde Windows:
  `doubleclick.net` → `0.0.0.0` / `::`, `jarvis.tail698388.ts.net` → `100.112.88.56`).
  La LAN doméstica mantiene el DNS del router: si `jarvis` se apaga, solo los clientes con
  Tailscale activo pierden resolución DNS hasta desactivar el override.

## 6. TLS

- Caddy obtiene el certificado de `jarvis.<tailnet>.ts.net` desde `tailscaled`
  (requiere HTTPS habilitado en el tailnet y permiso para el usuario de Caddy
  vía `TS_PERMIT_CERT_UID`).
- HTTPS es obligatorio para el micrófono del navegador (voz).
- Acceso LAN sin Tailscale (futuro, solo Jellyfin): HTTP plano en LAN, sin datos sensibles.

## 7. Tráfico saliente

| Destino | Motivo |
|---|---|
| Repositorios Ubuntu, Docker, NVIDIA, registros de imágenes | Actualizaciones |
| Tailscale (control plane, DERP) | Conectividad |
| Proveedores LLM cloud | Solo si están habilitados |
| `ollama.com` | Descarga de modelos (manual) |
| ntfy upstream (solo si se usa iOS) | Push en iOS |

## 8. Futuro

- Router propio / AP con VLANs: aislar IoT y cámaras, bloquear salida a Internet de cámaras.
- Hasta entonces: bloquear Internet a las cámaras desde el router del ISP si lo permite
  (control parental / filtro MAC) y no exponer el NVR fuera de Tailscale.
