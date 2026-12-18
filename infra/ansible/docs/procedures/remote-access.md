# Procedimiento: remote-access.yml

**Roles:** `tailscale` → `firewall`. **Riesgo:** bajo.

## Requisitos

- [base](./base.md) aplicado.
- En la consola de Tailscale: HTTPS y MagicDNS habilitados, `tag:homelab` definido en la
  política, Funnel bloqueado.
- Auth key **con tag `tag:homelab`**, pre-aprobada, no reutilizable, en el vault como
  `vault_tailscale_authkey` (ver [secrets.md](../secrets.md)).

## Ejecución

```bash
INV=inventories/homelab/hosts.yml
ansible-playbook -i $INV playbooks/remote-access.yml --check --diff
ansible-playbook -i $INV playbooks/remote-access.yml
```

## Comportamiento

- Instala `tailscale` desde el repo oficial (supuesto: publicado para el codename de 26.04;
  si no, `tailscale_apt_release`).
- Si `BackendState` es `Running`, **no** vuelve a ejecutar `tailscale up` (no resetea).
- Si no está logueado: `tailscale up --auth-key=… --hostname=… --advertise-tags=tag:homelab --ssh=false`
  con `no_log`.
- Re-aplica las reglas de UFW para `tailscale0` (idempotente).
- Nunca habilita Funnel ni `tailscale serve`.

## Verificación

```bash
ssh jarvis@<ip> 'tailscale status && tailscale ip -4'
ssh jarvis@jarvis.<tailnet>.ts.net true      # SSH por Tailscale
```

Luego se puede cambiar `ansible_host` del inventario al nombre de Tailscale. El SSH por LAN
queda como acceso de rescate.

## Si algo sale mal

Ver [recovery.md](../recovery.md#tailscale-no-conecta).
