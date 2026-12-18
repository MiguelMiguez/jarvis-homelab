---
description: "Frontend React + TypeScript + Vite (apps/web)"
agent: "agent"
---

Actuá como Senior Frontend Engineer y Product Designer.

Desarrollar el frontend de JARVIS utilizando React,
TypeScript y Vite.

OBJETIVO:
Crear una interfaz moderna de administración del homelab
y conversación con el asistente JARVIS.

PANTALLAS:

1. Dashboard.
2. Chat.
3. Servicios.
4. IA y modelos.
5. Domótica.
6. Cámaras.
7. Almacenamiento.
8. Historial.
9. Aprobaciones pendientes.
10. Configuración.

DASHBOARD:
Mostrar:

- CPU.
- RAM.
- GPU.
- Temperatura disponible.
- Almacenamiento.
- Estado de servicios.
- Alertas.
- Actividad reciente.

CHAT:

- Mensajes del usuario.
- Respuestas de JARVIS.
- Streaming.
- Estado de procesamiento.
- Herramientas utilizadas.
- Confirmaciones de acciones.
- Historial de conversaciones.
- Preparar estructura para entrada y salida de voz.

DISEÑO:

- Interfaz dark.
- Estética tecnológica pero sobria.
- Responsive.
- Desktop como experiencia principal.
- Componentes reutilizables.
- Navegación clara.
- Accesibilidad.
- Estados de carga, error y vacío.

ARQUITECTURA:

- Separar features.
- Separar componentes de presentación y lógica.
- Crear cliente API tipado.
- Utilizar los contratos OpenAPI del backend.
- Manejar autenticación y errores.
- No duplicar lógica de negocio en frontend.

No conectar directamente el frontend con Docker,
Ollama ni servicios internos.

Primero crear la estructura y los componentes principales.
Después implementar cada pantalla por separado.
Documentar cómo ejecutar y probar la aplicación.

## Contexto obligatorio

- [Instrucciones del repo](../copilot-instructions.md)
- [Arquitectura del sistema](../../docs/architecture/system-architecture.md)
- [Modelo de seguridad](../../docs/architecture/security-model.md)
- [ADR-0008 Voz](../../docs/decisions/0008-voice-pipeline-wyoming.md)
