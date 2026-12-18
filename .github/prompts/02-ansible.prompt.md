---
description: "Configuración del host con Ansible (infra/ansible)"
agent: "agent"
---

Actuá como Senior Linux Systems Engineer y DevOps Engineer.

Trabajá sobre el repositorio JARVIS HOMELAB.

Quiero implementar la infraestructura de configuración automática
del servidor utilizando Ansible.

REQUISITOS:

1. Crear la estructura completa de Ansible.
2. Crear inventarios separados para desarrollo y homelab.
3. Crear variables configurables por entorno.
4. Separar las tareas en roles reutilizables.
5. Crear playbooks independientes.
6. Utilizar handlers y tareas idempotentes.
7. Crear documentación para cada procedimiento.

ROLES:

- common
- users
- ssh
- firewall
- docker
- nvidia
- storage
- tailscale
- directories
- monitoring

PLAYBOOKS:

- preflight.yml
- base.yml
- docker.yml
- nvidia.yml
- storage.yml
- remote-access.yml
- deploy.yml
- site.yml

CONDICIONES DE SEGURIDAD:

- El preflight debe ser exclusivamente de lectura.
- No identificar discos por nombres variables como /dev/sda.
- Identificar discos mediante modelo, serie y referencias estables.
- No ejecutar mkfs, parted, wipefs ni operaciones destructivas
  sin una confirmación explícita.
- La variable de autorización de almacenamiento debe estar
  deshabilitada por defecto.
- Verificar el disco objetivo antes de cualquier modificación.
- No almacenar claves ni contraseñas en texto plano.
- No modificar SSH de forma que pueda bloquear el acceso.
- No abrir puertos públicos innecesarios.
- No deshabilitar el firewall.
- No usar Docker socket dentro de las aplicaciones de JARVIS.

El proyecto debe poder ejecutarse desde WSL2 Ubuntu como
control node, conectándose al servidor mediante SSH.

Agregar:

- ansible.cfg.
- requirements.yml si corresponde.
- inventario de ejemplo.
- variables de ejemplo.
- README para instalar y ejecutar Ansible.
- documentación de recuperación ante errores.

Antes de crear los archivos, proponé un plan de implementación.
Después implementá solamente lo necesario para el alcance aprobado.

Al terminar, ejecutá los validadores disponibles y reportá
qué pruebas se ejecutaron y cuáles no.

## Contexto obligatorio

- [Instrucciones del repo](../copilot-instructions.md)
- [Plan de despliegue](../../docs/deployment-plan.md)
- [Arquitectura de red](../../docs/architecture/network-architecture.md)
- [ADR-0004 Protección de almacenamiento](../../docs/decisions/0004-filesystem-and-storage-safety.md)
- [ADR-0016 Ansible y Vault](../../docs/decisions/0016-ansible-host-config-secrets.md)
