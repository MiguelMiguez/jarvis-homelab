# Procedimiento: caddy.yml

**Rol:** `caddy`. **Riesgo:** bajo.
Base: [ADR-0005](../../../../docs/decisions/0005-network-access-tailscale-caddy.md), [network-architecture.md](../../../../docs/architecture/network-architecture.md).

## Requisitos

- [base](./base.md) y [remote-access](./remote-access.md) aplicados (Tailscale unido con MagicDNS + HTTPS habilitados en el tailnet).
- `caddy_ts_domain` fijado en `group_vars/all/main.yml` al FQDN real (`jarvis.<tailnet>.ts.net`).

## Ejecución

```bash
INV=inventories/homelab/hosts.yml
ansible-playbook -i $INV playbooks/caddy.yml --check --diff --ask-vault-pass
ansible-playbook -i $INV playbooks/caddy.yml --diff --ask-vault-pass
```

## Qué instala y configura

- Instala `caddy` desde los repositorios de Ubuntu.
- Configura `TS_PERMIT_CERT_UID=caddy` en `/etc/default/tailscaled` (y reinicia `tailscaled`) para que Caddy pueda pedir el certificado TLS de `*.ts.net` automáticamente sin correr como `root`.
- Crea drop-in `/etc/systemd/system/caddy.service.d/10-tailscale.conf` (`After=tailscaled.service`).
- Despliega `/etc/caddy/Caddyfile` validado con `caddy validate`:
  - `https://<caddy_ts_domain>` (`:443`): `/api/*` → `127.0.0.1:3000` (con `flush_interval -1` para streaming SSE) y estáticos desde `/var/www/jarvis` (SPA fallback `try_files {path} /index.html`).
  - Cabeceras de seguridad **solo en el sitio JARVIS** (`:443`, SPA + `/api`):
    - `Content-Security-Policy`: `default-src 'self'`, `script-src 'self'` (sin inline/eval), `style-src 'self' 'unsafe-inline'` (requerido por MUI/Emotion, que inyecta `<style>` en runtime sin nonce), `img-src 'self' data: blob:`, `media-src 'self' blob:`, `connect-src 'self'`, `font-src 'self' data:`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`.
    - `Strict-Transport-Security: max-age=31536000` (sin `includeSubDomains`/`preload`: el nombre `*.ts.net` es del tailnet).
    - `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin` (no `no-referrer`: con esa política el navegador envía `Origin: null` en POST same-origin).
    - `Permissions-Policy: microphone=(self), camera=(), geolocation=()` (micrófono reservado para la futura UI de voz).
    - Los sitios opcionales de Home Assistant y ntfy tienen UIs propias y mantienen solo `nosniff`; la CSP de JARVIS no se les aplica.
    - El build de `apps/web` (Vite) no usa scripts inline, así que es compatible con `script-src 'self'`. Swagger UI (`/api/docs`) está desactivado por defecto en producción.
  - Desactiva redirecciones automáticas en puerto 80 (`auto_https disable_redirects`).
  - Sitios opcionales (desactivados por defecto): `:8443` (Home Assistant, `caddy_enable_homeassistant`), `:8444` (ntfy, `caddy_enable_ntfy`), `:8920` (Jellyfin TLS en tailnet, `caddy_enable_jellyfin`) y `:8096` HTTP en LAN (excepción documentada en `network-architecture.md` §3, `caddy_enable_jellyfin_lan` + `caddy_jellyfin_lan_bind` con la IP LAN fija para no colisionar con el bind `127.0.0.1:8096` del contenedor).
- Si `/var/www/jarvis/index.html` no existe, coloca una página mínima de verificación (sin pisar nunca un build desplegado de `apps/web/dist`).

## Verificación

```bash
# Desde un dispositivo dentro de tu tailnet (PC o celular):
curl -sS https://jarvis.<tailnet>.ts.net/api/health
# Abrir https://jarvis.<tailnet>.ts.net en el navegador y verificar candado TLS válido.
# Cabeceras de seguridad (CSP, HSTS, Permissions-Policy, nosniff, Referrer-Policy):
curl -sSI https://jarvis.<tailnet>.ts.net/ | grep -iE 'content-security|strict-transport|permissions-policy|nosniff|referrer-policy'
```

## Despliegue de `apps/web`

Este rol solo crea `caddy_web_root` (`/var/www/jarvis`, dueño `jarvis_admin_user`, grupo `caddy`,
`0755`) y la página placeholder. El build se publica desde la notebook con el comando del monorepo
(detalle completo en [apps/web/README.md](../../../../apps/web/README.md#despliegue)):

```powershell
pnpm deploy:web --dry-run       # build + validaciones locales y remotas (solo lectura)
pnpm deploy:web                 # typecheck, lint, test, build, backup, publicación y verificación
pnpm deploy:web:rollback        # restaura el backup más reciente
```

- Por SSH con clave como `jarvis_admin_user` (sin `sudo`): prueba `jarvis.<tailnet>.ts.net` y,
  si no responde, la IP LAN. Requiere `rsync` en el servidor (rol `common`); localmente solo
  `ssh`, `scp` y `tar`.
- Backup previo del web root en `~/.cache/jarvis-deploy/backups/<timestamp>` del servidor (se
  conservan 5). Publica primero los assets con hash e `index.html` al final; permisos `D755,F644`.
- Verifica que `https://<caddy_ts_domain>/` sirva el nuevo bundle, que `/api/health` responda
  (solo advierte si la API está caída) y que esté la cabecera CSP.
- **Tras desplegar, abrir la app y revisar la consola del navegador por violaciones de CSP.**
