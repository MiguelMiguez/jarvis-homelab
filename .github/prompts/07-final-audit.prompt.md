---
description: "Auditoría final de arquitectura, seguridad y almacenamiento"
agent: "agent"
---

Actuá como Principal Engineer y auditor técnico.

Revisá integralmente el repositorio JARVIS HOMELAB.

Tu objetivo es encontrar problemas antes de desplegar
el sistema en el hardware real.

REVISAR:

- Arquitectura.
- Backend.
- Frontend.
- Seguridad.
- Ansible.
- Docker Compose.
- Persistencia.
- Gestión de secretos.
- Permisos de agentes.
- Consumo de recursos.
- Recuperación y backups.
- Documentación.

HARDWARE OBJETIVO:
Ryzen 5 1500X, 16 GB DDR4, RTX 2060 12 GB,
M.2 256 GB, SSD 120 GB, HDD 1 TB y HDD 500 GB.

BUSCAR ESPECIALMENTE:

- Servicios que consuman demasiada RAM.
- Conflictos de puertos.
- Contenedores con permisos excesivos.
- Secretos dentro de Git.
- Volúmenes sin persistencia.
- Riesgos de pérdida de datos.
- Dependencias innecesarias.
- Operaciones de almacenamiento peligrosas.
- Problemas con aceleración NVIDIA.
- Servicios expuestos fuera de la LAN.
- Errores de integración entre frontend y backend.

No modifiques configuraciones destructivas.
No elimines funcionalidades sin justificarlo.

Entregar:

1. Problemas críticos.
2. Problemas importantes.
3. Mejoras opcionales.
4. Compatibilidad con el hardware.
5. Checklist previo a la instalación.
6. Checklist de validación posterior.

Ejecutar todas las pruebas disponibles y distinguir
claramente lo que fue verificado de lo que no se pudo probar.

## Contexto obligatorio

- [Instrucciones del repo](../copilot-instructions.md)
- [CLAUDE.md](../../CLAUDE.md)
- [Modelo de seguridad](../../docs/architecture/security-model.md)
- [Plan de despliegue](../../docs/deployment-plan.md)
- [Decisiones (ADR)](../../docs/decisions/README.md)
