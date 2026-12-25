# Procedimiento: AdGuard Home (stack `dns`)

**Stack:** `dns` (`adguard/adguardhome:v0.107.73`). **Riesgo:** medio (afecta la resolución DNS de los dispositivos del tailnet que lo usen; nunca se expone a la LAN ni a `0.0.0.0`).
Base: [ADR-0021](../../../../docs/decisions/0021-dns-adblocker-adguard-home.md), [network-architecture.md](../../../../docs/architecture/network-architecture.md).

## Alcance y excepción de red

Según [ADR-0021](../../../../docs/decisions/0021-dns-adblocker-adguard-home.md), AdGuard Home es la única excepción documentada a la regla `127.0.0.1` en Docker (habilitada mediante `deploy_tailscale_dns_allowlist` en `playbooks/deploy.yml`):

- **DNS (`53/tcp` y `53/udp`):** enlazado **exclusivamente** a la IP IPv4 de `tailscale0` (`ADGUARD_TS_BIND_IP`, ej. `100.x.y.z`), nunca a `0.0.0.0` ni a la IP LAN. Si el homelab se reinicia o entra en mantenimiento, la LAN doméstica conserva el DNS del router.
- **Asistente inicial (wizard):** enlazado a `127.0.0.1:3001` (`-> :3000` del contenedor); acceso solo por túnel SSH, nunca por Caddy ni UFW.
- **Panel web tras el wizard:** enlazado a `127.0.0.1:3002` (`-> :80` del contenedor) y publicado por Caddy únicamente en Tailscale con HTTPS (`https://jarvis.tail698388.ts.net:8445`, `caddy_adguard_upstream: 127.0.0.1:3002`).
- **UFW:** permitir `53/tcp`, `8445/tcp` (`firewall_tailscale_tcp_ports`) y `53/udp` (`firewall_tailscale_udp_ports`) solo en la interfaz `tailscale0`.

## Requisitos

- [remote-access](./remote-access.md), [caddy](./caddy.md) y [deploy](./deploy.md) aplicados en `jarvis`.
- En `infra/ansible/inventories/homelab/group_vars/all/main.yml`:
  - Agregar `dns` a `deploy_stacks`.
  - Habilitar `caddy_enable_adguard: true`.
  - Agregar `53` y `8445` a `firewall_tailscale_tcp_ports`, y configurar `firewall_tailscale_udp_ports: [53]`.

## 1. Obtener la IP de Tailscale y verificar que no haya colisión en `:53`

En el servidor `jarvis`:

```bash
# Obtener la IPv4 de tailscale0 (ej. 100.112.88.56)
tailscale ip -4

# Confirmar qué escucha actualmente en el puerto 53
sudo ss -tulpn | grep ':53 '
```

El resultado esperado es que `systemd-resolved` escuche **solo** en `127.0.0.53:53` (y opcionalmente `127.0.0.54:53`), sin ocupar `<IP_TAILSCALE>:53`:

- Si `systemd-resolved` escucha solo en loopback (`127.0.0.53` / `127.0.0.54`), **no hace falta tocar `systemd-resolved`**.
- Solo si algún proceso ocupa la IP de `tailscale0:53` o `0.0.0.0:53`, revisar qué servicio es antes de continuar.

## 2. Preparar directorios persistentes y configuración `.env`

En el servidor `jarvis`:

```bash
sudo install -d -o root -g root -m 0755 /srv/appdata/adguard/work /srv/appdata/adguard/conf
```

En WSL2, agregar la configuración del stack `dns` en Ansible Vault (`vault_deploy_stack_env.dns`):

```yaml
vault_deploy_stack_env:
  dns:
    COMPOSE_PROFILES: "dns"
    ADGUARD_TS_BIND_IP: "100.112.88.56"  # reemplazar por la salida real de `tailscale ip -4`
```

Aplicar los playbooks correspondientes desde WSL2 (`firewall.yml` si se actualizó UFW, `caddy.yml` y `deploy.yml`):

```bash
INV=inventories/homelab/hosts.yml
ansible-playbook -i $INV playbooks/firewall.yml --check --diff --ask-vault-pass
ansible-playbook -i $INV playbooks/firewall.yml --diff --ask-vault-pass
ansible-playbook -i $INV playbooks/caddy.yml --diff --ask-vault-pass
ansible-playbook -i $INV playbooks/deploy.yml --diff --ask-vault-pass
```

## 3. Levantar `jarvis-dns`

En el servidor `jarvis`:

```bash
sudo docker compose --project-directory /opt/jarvis/compose/dns --profile dns up -d
sudo docker compose --project-directory /opt/jarvis/compose/dns ps
```

Confirmar que el contenedor esté activo y que el puerto `53` esté enlazado **únicamente** a `<ADGUARD_TS_BIND_IP>` (no a `0.0.0.0`), y que el wizard/panel estén en `127.0.0.1`:

```bash
sudo ss -tulpn | grep ':53 '
sudo ss -tlnp | grep -E ':3001 |:3002 '
```

## 4. Asistente inicial mediante túnel SSH

Para completar el wizard inicial de AdGuard Home sin exponerlo a la red:

1. Desde tu notebook/PC principal, abrir un túnel SSH local al puerto del wizard:

```bash
ssh -N -L 3001:127.0.0.1:3001 mkz2@jarvis.tail698388.ts.net
```

2. Abrir `http://127.0.0.1:3001` en el navegador y completar el asistente:
   - **Admin Web Interface:** escuchar en todas las interfaces dentro del contenedor, **puerto `80`** (el host lo publica únicamente en `127.0.0.1:3002`, detrás de Caddy `:8445`).
   - **DNS Server:** dejar **Todas las interfaces (`0.0.0.0`)**, puerto **`53`** dentro del asistente del contenedor (Docker ya restringe el enlace en el host exclusivamente a `ADGUARD_TS_BIND_IP:53`, nunca a la LAN ni a `0.0.0.0`).
   - **Usuario y contraseña:** elegir credenciales robustas y guardarlas en tu gestor de contraseñas.
3. Cerrar el túnel SSH (`Ctrl+C`).
4. Verificar que el panel sea accesible por HTTPS a través de Caddy en el tailnet:
   - `https://jarvis.tail698388.ts.net:8445`
5. *(Opcional recomendado)* Configurar upstreams cifrados en *Settings → DNS settings* (ej. DNS-over-HTTPS de Quad9/Cloudflare) y ajustar listas de bloqueo según necesidad.

## 5. Configurar DNS en la consola de Tailscale

1. Abrir **Tailscale Admin Console → DNS**.
2. En **Nameservers → Global nameservers → Add nameserver → Custom**:
   - Agregar la IP IPv4 de Tailscale del servidor (ej. `100.112.88.56`).
3. Activar **Override local DNS** para que los dispositivos del tailnet resuelvan vía AdGuard Home.
4. *(Nota sobre MagicDNS)* Mantener **MagicDNS** habilitado para que los nombres `*.ts.net` sigan resolviéndose.

> **Advertencia (punto único de fallo):** mientras *Override local DNS* esté activo y `jarvis` sea el único nameserver global, si el servidor o `jarvis-dns` están caídos los clientes del tailnet perderán resolución DNS hasta desactivar la opción en la consola de Tailscale.

## 6. Verificación

Desde un dispositivo conectado al tailnet:

```bash
# Linux / macOS / WSL2 — resolución normal contra AdGuard Home
dig @100.112.88.56 example.com +short

# Verificar bloqueo de dominio de publicidad / tracker conocido
dig @100.112.88.56 doubleclick.net +short

# Verificar resolución de MagicDNS
dig jarvis.tail698388.ts.net +short
```

En Windows (PowerShell):

```powershell
nslookup example.com 100.112.88.56
nslookup doubleclick.net 100.112.88.56
```

Un dominio bloqueado debe responder `0.0.0.0` (o quedar registrado como *Blocked* en el **Query Log** de AdGuard Home en `https://jarvis.tail698388.ts.net:8445`).

## 7. Rollback (si algún cliente pierde DNS)

1. En **Tailscale Admin Console → DNS**:
   - Desactivar **Override local DNS** y quitar la IP `100.112.88.56` de *Global nameservers*.
2. En el servidor `jarvis`, detener el stack:

```bash
sudo docker compose --project-directory /opt/jarvis/compose/dns --profile dns down
```

3. Si se desea revertir por completo, poner `caddy_enable_adguard: false` (y quitar `dns` de `deploy_stacks`) y volver a aplicar `caddy.yml`. Los datos en `/srv/appdata/adguard/` se conservan intactos.
