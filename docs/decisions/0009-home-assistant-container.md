# ADR-0009: Home Assistant en contenedor como hub domótico

- Estado: Propuesta
- Fecha: 2026-12-18

## Contexto
Se necesita domótica e integración con cámaras. Home Assistant es el estándar de facto.
Hay que decidir cómo ejecutarlo y quién es dueño de las automatizaciones del hogar.

## Decisión
- **Home Assistant Container** (imagen oficial, versión fijada) con `network_mode: host`,
  config en `/srv/appdata/homeassistant`, stack propio `home`.
- **HA es dueño de las automatizaciones del hogar** (luces, sensores, escenas).
  El backend JARVIS es dueño de las automatizaciones del homelab (backups, discos, servicios).
- JARVIS se integra vía API REST/WebSocket con un token de larga duración dedicado y una
  **allowlist de dominios/entidades** controlables.
- HA mantiene su base SQLite por defecto (no se comparte PostgreSQL).

## Alternativas consideradas
| Alternativa | Por qué no |
|---|---|
| HA OS en VM | Requiere virtualización (ADR-0002); más RAM |
| HA Supervised | Requisitos estrictos del sistema; soporte desaconsejado |
| Automatizaciones del hogar en JARVIS | Reinventar HA |
| n8n / Node-RED | Tecnología extra sin necesidad actual |
| HA con PostgreSQL de JARVIS | Acopla ciclos de vida y backups |

## Ventajas
- HA sigue funcionando si JARVIS falla.
- Responsabilidades claras.

## Desventajas / riesgos
- Sin add-ons de HA OS: los servicios equivalentes (Wyoming, Frigate) se despliegan como
  contenedores propios en Compose.
- Red del host: HA queda en la LAN plana; se protege con UFW.
- Prompt injection vía nombres/atributos de entidades: tratarlos como datos no confiables.

## Consecuencias
Dispositivos críticos (cerraduras, alarmas) fuera de la allowlist hasta un ADR específico.
