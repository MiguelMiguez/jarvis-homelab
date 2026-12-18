# ADR-0010: Operaciones administrativas por catálogo cerrado

- Estado: Propuesta
- Fecha: 2026-12-18

## Contexto
Objetivo 8: permitir operaciones administrativas desde JARVIS sin darle al backend (ni al
LLM) control total del host. Montar `docker.sock` en un contenedor equivale a root en el host.

## Decisión
- **Lectura**: `docker-socket-proxy` con `CONTAINERS=1`, `INFO=1`, `POST=0`, en red interna,
  consumido por `jarvis-api`.
- **Acciones** (Fase 8): `jarvis-agent`, proceso TypeScript pequeño en el host (systemd,
  usuario dedicado), escuchando en un **socket Unix** accesible solo por el grupo del API.
  - Recibe únicamente `{ actionId, requestId }`. **Sin parámetros libres.**
  - Catálogo estático versionado en el repo: cada `actionId` → comando fijo con argumentos fijos.
  - Catálogo inicial: `restart:<contenedor>` para una lista explícita, `backup:run`,
    `backup:check`, `apt:list-upgrades` (simulación).
  - Nunca: formateo, borrado, prune, cambios de firewall/usuarios, shell, actualizaciones reales.
- En el API: nivel L2 → rol `admin`, re-autenticación reciente (TOTP), confirmación firmada
  con expiración, auditoría y aviso ntfy.
- Rate limit de acciones y lockout tras fallos.

## Alternativas consideradas
| Alternativa | Por qué no |
|---|---|
| `docker.sock` montado en el API | Compromiso del API = root del host |
| Proxy de socket con `POST=1` | Permite crear contenedores privilegiados ⇒ equivale a root |
| SSH desde el API al host con `sudo` limitado | Gestión de claves y sudoers frágil; parámetros difíciles de acotar |
| Portainer | Interfaz completa con poder total; no es "controlado" |
| Ansible AWX/Semaphore | Pesado para el alcance |

## Ventajas
- El peor caso de un API comprometido o un LLM manipulado se limita a las acciones del catálogo.
- Fácil de auditar: el catálogo es un archivo legible.

## Desventajas / riesgos
- Un componente más para mantener (pequeño, mismo lenguaje).
- El agente necesita permisos sobre Docker (grupo `docker`) ⇒ debe ser mínimo y revisado.
- Agregar acciones requiere cambio de código y despliegue (intencional).

## Consecuencias
Revisión de seguridad del agente obligatoria antes de habilitarlo.
