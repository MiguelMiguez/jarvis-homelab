# ADR-0016: Ansible para el host y Ansible Vault para secretos

- Estado: Propuesta
- Fecha: 2026-12-18

## Contexto
La configuración del host debe ser reproducible (reinstalación tras falla del M.2) y revisable.

## Decisión
- **Ansible** gestiona todo lo del host: paquetes, usuarios, SSH, UFW, Tailscale, Docker,
  NVIDIA, Caddy, montajes (solo verificación), restic y timers.
- **Docker Compose** gestiona los servicios; Ansible solo copia/plantilla archivos y `.env`,
  pero los `up` se hacen manualmente por stack en las primeras fases.
- Secretos en **Ansible Vault** (`group_vars/all/vault.yml`); contraseña del vault fuera del repo.
- Roles idempotentes; ejecución siempre con `--check --diff` primero.
- Ansible se ejecuta desde la notebook del owner por SSH sobre Tailscale (o local en el servidor).

## Alternativas consideradas
| Alternativa | Por qué no |
|---|---|
| Scripts bash | Poco idempotentes; difíciles de revisar |
| NixOS | Reproducible, pero cambia el SO base elegido y curva alta |
| cloud-init | Solo primer arranque |
| SOPS + age | Otra herramienta; Vault ya viene con Ansible |
| Terraform | Orientado a infraestructura cloud |

## Ventajas
- Reinstalar el servidor = instalar Ubuntu + correr un playbook + restaurar backups.
- Cambios versionados y revisables.

## Desventajas / riesgos
- Mantener roles sincronizados con cambios manuales (regla: no cambiar el host a mano).
- Un playbook es un vector de daño: de ahí la prohibición de módulos destructivos (ADR-0004).

## Consecuencias
Un `make`/script de conveniencia podrá envolver los comandos de Ansible cuando exista `infra/`.
