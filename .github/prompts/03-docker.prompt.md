---
description: "Stacks Docker Compose (infra/compose)"
agent: "agent"
---

Actuá como Senior DevOps Engineer especializado en Docker.

Quiero implementar la infraestructura Docker del proyecto JARVIS.

Crear stacks independientes para:

1. core
2. ai
3. home
4. network
5. media
6. workflows
7. cameras

SERVICIOS:

CORE:

- JARVIS API.
- JARVIS frontend.
- PostgreSQL.

AI:

- Ollama con soporte NVIDIA.
- Open WebUI opcional, únicamente como interfaz alternativa
  para probar modelos.

HOME:

- Home Assistant Container.
- Mosquitto MQTT cuando sea necesario.

NETWORK:

- AdGuard Home.

MEDIA:

- Jellyfin.

WORKFLOWS:

- n8n.

CAMERAS:

- Frigate.

REQUISITOS:

- Separar los archivos Compose por responsabilidad.
- Utilizar Docker Compose profiles.
- Crear redes privadas entre servicios.
- Persistir los datos necesarios.
- Definir healthchecks.
- Configurar restart policies adecuadas.
- Usar variables de entorno documentadas.
- Mantener secretos fuera del repositorio.
- No utilizar privileged salvo justificación técnica.
- No publicar bases de datos en interfaces públicas.
- No exponer puertos innecesarios.
- No usar imágenes latest indiscriminadamente.
- Documentar los volúmenes y las rutas de almacenamiento.
- Preparar una configuración de desarrollo diferente
  de la configuración de producción.

RECURSOS:
El servidor dispone de 16 GB de RAM, CPU de 4 cores y
RTX 2060 de 12 GB.

El diseño debe permitir iniciar solamente los servicios
necesarios para evitar saturar recursos.

No desplegar todos los servicios por defecto.

Crear documentación con:

- Qué hace cada stack.
- Cómo iniciarlo.
- Cómo detenerlo.
- Cómo actualizarlo.
- Cómo recuperar sus datos.
- Qué dependencias tiene.

No inventes rutas de discos ni configuraciones de GPU
que no estén verificadas.

Validar los Compose y documentar los resultados.

## Contexto obligatorio

- [Instrucciones del repo](../copilot-instructions.md)
- [Arquitectura del sistema](../../docs/architecture/system-architecture.md)
- [Arquitectura de red](../../docs/architecture/network-architecture.md)
- [ADR-0002 Bare metal + Compose](../../docs/decisions/0002-bare-metal-ubuntu-docker-compose.md)
- [ADR-0005 Tailscale + Caddy](../../docs/decisions/0005-network-access-tailscale-caddy.md)
