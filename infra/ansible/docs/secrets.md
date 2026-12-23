# Secretos con Ansible Vault

Según [ADR-0016](../../../docs/decisions/0016-ansible-host-config-secrets.md): ningún secreto
en texto plano en el repo. Los vaults reales están en `.gitignore`.

## Qué va en el vault

Las claves esperadas están en `inventories/<env>/vault.example.yml` (sin valores):

| Clave | Uso |
|---|---|
| `ansible_become_password` | Contraseña de `sudo` del admin (alternativa: `-K`) |
| `vault_users_admin_password_hash` | Hash SHA-512 opcional de la contraseña local del admin |
| `vault_tailscale_authkey` | Auth key con tag `tag:homelab`, usada solo en el primer join |
| `vault_deploy_stack_env` | Contenido de los `.env` por stack (deploy.yml, permisos 600) |
| `vault_sunshine_user` / `vault_sunshine_password` | Usuario y contraseña (≥ 16 caracteres) de la web UI de Sunshine; obligatorios solo con `gaming_enable_sunshine: true` (gaming.yml) |

Las **claves públicas SSH no son secretos** y viven en `group_vars/all/main.yml`.

## Crear y editar

```bash
# Archivo de contraseña FUERA del repo
mkdir -p ~/.config/jarvis && chmod 700 ~/.config/jarvis
read -rs VP && printf '%s' "$VP" > ~/.config/jarvis/vault_pass && unset VP
chmod 600 ~/.config/jarvis/vault_pass
export ANSIBLE_VAULT_PASSWORD_FILE=~/.config/jarvis/vault_pass

ansible-vault create inventories/homelab/group_vars/all/vault.yml
ansible-vault edit   inventories/homelab/group_vars/all/vault.yml
ansible-vault view   inventories/homelab/group_vars/all/vault.yml
```

Hash de contraseña (paquete `whois`): `mkpasswd --method=sha-512`.

## Verificar que el vault está cifrado

```bash
head -1 inventories/homelab/group_vars/all/vault.yml   # debe empezar con $ANSIBLE_VAULT;1.1;AES256
git check-ignore -v inventories/homelab/group_vars/all/vault.yml   # debe estar ignorado
```

## Respaldo y rotación

- Guardar la contraseña del vault y una copia del `vault.yml` cifrado en el gestor de
  contraseñas (fuera del servidor y del repo). Sin ellos no se puede reconstruir el host.
- Rotar la contraseña del vault: `ansible-vault rekey <archivo>`.
- Auth key de Tailscale: es de un solo uso; tras el join se puede revocar en la consola.
- Si un secreto se filtró: revocarlo en el origen, actualizar el vault y re-aplicar.
