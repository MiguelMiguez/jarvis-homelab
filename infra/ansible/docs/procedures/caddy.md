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
  - Desactiva redirecciones automáticas en puerto 80 (`auto_https disable_redirects`).
  - Opcionales para fases futuras: `:8443` (Home Assistant) y `:8444` (ntfy), desactivados por defecto.
- Si `/var/www/jarvis/index.html` no existe, coloca una página mínima de verificación (sin pisar nunca un build desplegado de `apps/web/dist`).

## Verificación

```bash
# Desde un dispositivo dentro de tu tailnet (PC o celular):
curl -sS https://jarvis.<tailnet>.ts.net/api/health
# Abrir https://jarvis.<tailnet>.ts.net en el navegador y verificar candado TLS válido.
```
