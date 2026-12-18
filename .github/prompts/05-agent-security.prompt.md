---
description: "Agente de host y seguridad de operaciones administrativas (apps/agent)"
agent: "agent"
---

Actuá como Senior AI Engineer especializado en agentes,
tool calling, autorización y seguridad de sistemas.

Necesito diseñar el sistema de ejecución de herramientas
de JARVIS.

El agente debe poder entender solicitudes del usuario,
seleccionar herramientas disponibles, validar parámetros
y solicitar aprobación cuando la operación lo requiera.

Diseñar las siguientes capas:

1. Intent detection.
2. Tool selection.
3. Schema validation.
4. Policy engine.
5. Approval workflow.
6. Tool execution.
7. Result validation.
8. Audit logging.

CLASIFICACIÓN DE OPERACIONES:

READ:
Consultar información del servidor, métricas, discos,
estado de servicios y sensores.

SAFE:
Enviar notificaciones, consultar integraciones o activar
automatizaciones previamente autorizadas.

APPROVAL_REQUIRED:
Instalar servicios, actualizar contenedores, reiniciar
servicios, modificar configuraciones y ejecutar tareas
administrativas previamente definidas.

BLOCKED:
Ejecución arbitraria de shell como root, borrado de discos,
alteraciones destructivas y desactivación de medidas
de seguridad.

REQUISITOS:

- Todas las herramientas deben estar registradas.
- El agente no debe inventar herramientas.
- Las herramientas deben validar sus propios parámetros.
- Una aprobación debe estar vinculada a una operación concreta.
- No reutilizar aprobaciones para operaciones diferentes.
- Las aprobaciones deben expirar.
- Registrar quién autorizó y qué ocurrió.
- No considerar una respuesta del modelo como autorización.
- Prevenir duplicación de acciones.
- Manejar timeout y fallos parciales.
- Diseñar un mecanismo seguro de cancelación.

Preparar una matriz de permisos, contratos de herramientas,
tests y documentación.

No implementar ejecución de comandos arbitrarios.
No utilizar Docker socket directamente.

## Contexto obligatorio

- [Instrucciones del repo](../copilot-instructions.md)
- [Modelo de seguridad](../../docs/architecture/security-model.md)
- [ADR-0010 Operaciones por catálogo](../../docs/decisions/0010-controlled-admin-operations.md)
- [ADR-0004 Protección de almacenamiento](../../docs/decisions/0004-filesystem-and-storage-safety.md)
