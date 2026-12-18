# ADR-0020: Orquestador de flujos visuales con n8n

- Estado: Propuesta
- Fecha: 2026-12-18

## Contexto
El homelab ya cuenta con automatizaciones domóticas en Home Assistant y jobs programados en
`jarvis-api` (NestJS). Se evalúa incorporar **n8n** para prototipar integraciones externas
complejas, webhooks y flujos multi-paso sin escribir boilerplate en el backend para cada prueba.

## Decisión
- Evaluar **n8n** como servicio opcional en un stack aislado (`automation` o dentro de `core`
  solo si se aprueba), con imagen fijada, puerto publicado exclusivamente en `127.0.0.1:5678`
  y acceso externo solo vía Caddy sobre Tailscale (`https://jarvis.<tailnet>.ts.net:<puerto>`).
- Persistencia en base de datos separada dentro de la instancia existente de PostgreSQL (o
  SQLite en `/srv/appdata/n8n/`) para no sumar motores nuevos.
- **Límites estrictos de seguridad y recursos:**
  - `mem_limit: 512m` (a validar bajo carga en los 16 GB totales del host).
  - Sin acceso a `/var/run/docker.sock`, sin shell libre sobre el host y sin capacidades L2/L3.
  - Si n8n dispara acciones sobre el homelab, debe pasar por los endpoints autenticados de
    `jarvis-api` o Home Assistant respetando los niveles L0/L1.
  - Contexto sensible (cámaras, datos privados del hogar) no se envía a nodos cloud sin
    decisión explícita.

## Alternativas consideradas
| Alternativa | Por qué no |
|---|---|
| Solo `@nestjs/schedule` + Home Assistant | Menos RAM y todo versionado en Git/TypeScript; sigue siendo la opción recomendada para lógica estable |
| Node-RED | Más liviano para eventos IoT, pero ecosistema más acotado para integraciones API/IA que n8n |
| Activepieces | Alternativa moderna, pero con menor madurez de conectores self-hosted que n8n |

## Ventajas
- Velocidad para prototipar flujos con webhooks, APIs externas y agentes sin redesplegar `jarvis-api`.
- Interfaz visual con historial de ejecuciones y reintentos.

## Desventajas / riesgos
- **Consumo de RAM (~300–500 MB estimados)** en un host acotado a 16 GB donde compite con
  Ollama, PostgreSQL, Home Assistant, Whisper y futuro stack multimedia.
- Duplica responsabilidades con el módulo `automation` de NestJS y las automatizaciones de HA;
  los flujos quedan en base de datos en lugar de código versionado en Git salvo exportación manual.

## Consecuencias
- Mientras permanezca en estado `Propuesta`, **no** se despliega en el MVP.
- Si se acepta, requiere actualizar `network-architecture.md` (puerto en Caddy), el presupuesto
  de RAM en `system-architecture.md` y el backup de `/srv/appdata/n8n` (y su clave de cifrado
  `N8N_ENCRYPTION_KEY` en Ansible Vault).
