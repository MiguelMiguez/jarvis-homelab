---
description: "Backend NestJS (apps/api)"
agent: "agent"
---

Actuá como Senior Backend Engineer y Software Architect.
Tu modelo es Claude Opus 5.5.

Quiero desarrollar el backend de JARVIS utilizando
NestJS y TypeScript.

OBJETIVO:
Crear una API central que permita conversar con modelos
de IA, administrar herramientas, ejecutar automatizaciones
controladas e integrarse con los servicios del homelab.

ARQUITECTURA MODULAR:

- AuthModule.
- ChatModule.
- AIProviderModule.
- AgentModule.
- ToolsModule.
- ApprovalModule.
- IntegrationModule.
- SystemModule.
- AuditModule.
- NotificationModule.
- SettingsModule.

IA:
Crear una interfaz común para proveedores de IA.

Implementar inicialmente:

- Ollama local.
- Adaptador cloud extensible.
- Selección de proveedor configurable.
- Streaming de respuestas.
- Manejo de errores y timeouts.
- Límite de consumo y métricas.

HERRAMIENTAS:
Crear un sistema de herramientas tipadas con:

- Identificador.
- Descripción.
- Esquema de parámetros.
- Categoría de riesgo.
- Permisos requeridos.
- Validador de entrada.
- Ejecutor.
- Registro de resultados.

SEGURIDAD:

- Nunca permitir que el LLM ejecute shell arbitrario.
- Nunca entregar acceso root al agente.
- No montar Docker socket en el backend.
- Usar una lista permitida de herramientas.
- Validar cada argumento.
- Implementar aprobaciones.
- Registrar todas las acciones.
- Separar acciones de lectura y escritura.

PERSISTENCIA:
Utilizar PostgreSQL para:

- Usuarios.
- Conversaciones.
- Configuración.
- Historial de acciones.
- Aprobaciones.
- Auditoría.

API:
Diseñar endpoints REST versionados.
Implementar streaming mediante SSE donde corresponda.
Documentar contratos mediante OpenAPI.

PRIMER MVP:

1. Healthcheck de la API.
2. Chat.
3. Conexión a Ollama.
4. Proveedor cloud abstracto.
5. Consulta de estado del servidor.
6. Registro de auditoría.
7. Sistema de aprobación básico.

No implementar todavía voz ni agentes autónomos complejos.

Crear tests unitarios e integración.
Implementar por módulos pequeños, sin generar todo
el backend en una sola modificación.
Documentar cada módulo.

## Contexto obligatorio

- [Instrucciones del repo](../copilot-instructions.md)
- [Arquitectura del sistema](../../docs/architecture/system-architecture.md)
- [Modelo de seguridad](../../docs/architecture/security-model.md)
- [ADR-0006 Monorepo y monolito modular](../../docs/decisions/0006-monorepo-modular-monolith.md)
- [ADR-0007 Adaptadores LLM](../../docs/decisions/0007-llm-provider-adapters-local-first.md)
- [ADR-0013 Autenticación y RBAC](../../docs/decisions/0013-authentication-authorization.md)
