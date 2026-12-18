# Procedimiento: site.yml

Ejecuta todo en el orden de [deployment-plan.md, etapa 3](../../../../docs/deployment-plan.md):

`preflight` → `base` → `remote-access` → `storage` → `nvidia` → `docker` → `deploy`

## Cuándo usarlo

- Reinstalación del servidor (después de instalar Ubuntu y preparar los discos a mano).
- Verificación de deriva: `--check --diff` periódico debería mostrar `changed=0`.

En la **primera** instalación conviene correr los playbooks de a uno, siguiendo cada
procedimiento, porque algunos pasos requieren acciones manuales intermedias (reinicio tras
el driver NVIDIA, completar `storage_disks`, enrolar MOK).

## Ejecución

```bash
INV=inventories/homelab/hosts.yml
ansible-playbook -i $INV playbooks/site.yml --check --diff
ansible-playbook -i $INV playbooks/site.yml
```

`storage.yml` dentro de `site.yml` corre en modo verificación salvo que se pasen
`-e storage_allow_changes=true -e storage_confirm_host=<host>`. Si `storage_disks` tiene
`CHANGEME`, el rol falla a propósito y el resto del site no continúa para ese host.

## Validación estática

Última ejecución: 2026-12-18, en contenedores Docker locales (el código no se probó contra un
servidor ni una VM reales).

| Validación | Herramienta | Resultado |
|---|---|---|
| Estilo YAML | `yamllint` (config `.yamllint`) | OK, 0 errores |
| Buenas prácticas | `ansible-lint` 26.11.1, perfil `production` | OK, 0 fallas / 0 warnings |
| Sintaxis | `ansible-playbook --syntax-check` (ansible-core 2.21.7), 8 playbooks × 2 inventarios | OK, 16/16 |
| Lógica de `storage` | Playbook de prueba en contenedor Ubuntu 24.04 con `lsblk` simulado y symlinks `/dev/disk/by-id` falsos | OK, 8/8 casos (identidad válida; serie distinta; nombre `sdX`; `CHANGEME`; disco ausente; disco del sistema; cambios sin confirmación; plan de montaje en `--check`) + fstab y `/srv/data` intactos |
| Política de Compose (`deploy.yml`) | Fixtures en contenedor | OK, 5/5 casos (válido; `:latest`; puerto `0.0.0.0`; `docker.sock` en app; `privileged`) |
| `preflight.yml` solo lectura | Ejecución local en contenedor | OK, `changed=0` |

**No ejecutado (pendiente):**

- `--check --diff` y aplicación real contra la VM de desarrollo y contra el homelab.
- Roles `common`, `users`, `ssh`, `firewall`, `docker`, `nvidia`, `tailscale`, `monitoring`
  en un host con systemd (los contenedores de prueba no tienen systemd ni GPU).
- Idempotencia (segunda ejecución con `changed=0`) sobre un host real.
- Disponibilidad de los repos apt de Docker/Tailscale/NVIDIA para Ubuntu 26.04.
- Prueba de disco ausente y reinicio completo (deployment-plan.md, etapa 3).
