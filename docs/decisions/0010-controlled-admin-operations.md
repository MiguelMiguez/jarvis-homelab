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

## Estado de implementación
- **Wave 4 (2026-12-23):** implementada en el repo y probada solo en desarrollo (tests unitarios;
  los que usan socket Unix se omiten en Windows y corren en Linux):
  - `apps/agent`: servidor HTTP solo sobre socket Unix (`/run/jarvis-agent/agent.sock`, `0660`),
    cuerpo exacto `{ actionId, requestId }` (otros campos → `400`, fuera de catálogo → `404`),
    `execFile` sin shell, salida recortada a 8 KiB.
  - Catálogo: `restart:<id>` para `ollama`, `whisper`, `piper`, `searxng`, `homeassistant`, `ntfy`,
    `jellyfin`, `radarr`, `sonarr`, `prowlarr`, `qbittorrent`; `backup:run`, `backup:check`,
    `apt:list-upgrades` (simulación) y `gaming:start` / `gaming:stop` (ADR-0017). **`api` quedó fuera**:
    reiniciarse a sí misma perdería el resultado de la aprobación. Un test del API exige que su enum
    y el catálogo del agente sean idénticos.
  - API: tools `host.*` y `gaming.*` L2, solo `admin`, con aprobación humana y marcadas
    `personal` (nunca se ofrecen a LLMs cloud, ADR-0007). `HostAgentClient` valida la forma de la
    respuesta, la limita a 64 KiB y convierte un `500` con resultado de ejecución en
    `execution_failed` con `exitCode` y un extracto de `stderr` (≤ 500 caracteres).
  - Host (rol Ansible `agent`): usuario de sistema `jarvis-agent` (grupo `docker`), Node 24 fijado
    con SHA-256, build no-root con `--frozen-lockfile --ignore-scripts`, código instalado como `root`
    (el agente no puede reescribirse), unidad systemd endurecida y regla polkit que permite **solo**
    `start`/`stop` de `jarvis-backup.service`, `jarvis-backup-check.service` y `jarvis-gaming.service`.
  - El contenedor `api` monta `/run/jarvis-agent` en solo lectura y se suma al grupo `jarvis-agent`
    (`group_add`, gid renderizado por `deploy.yml`). Procedimiento:
    [agent.md](../../infra/ansible/docs/procedures/agent.md).
- **Pendiente:** ejecutar `agent.yml` en el host y verificar polkit, `docker restart` y el acceso
  desde el contenedor; **la revisión de seguridad del agente sigue pendiente** (requisito de este
  ADR). Re-autenticación reciente (TOTP), rate limit específico de acciones y lockout no se
  revisaron en esta ola.
- **Gaming Mode completo (2026-12-23, ADR-0017):** el catálogo suma `gaming:status`
  (`systemctl is-active jarvis-gaming.service`, solo lectura, sin polkit; `okExitCodes: [0, 3]` permite
  que "no activo" sea una respuesta y no un error, y solo se admite en consultas `is-active`, verificado
  por test) y `gaming:stop` pasa a `--no-block`. El agente **no** gana permisos: detener/restaurar
  contenedores y ajustar la CPU lo hacen helpers root de la propia unidad (`ExecStartPre=+`/`ExecStopPost=+`).
- El **Estado** de este ADR sigue en *Propuesta*: aceptarlo es decisión del dueño tras la revisión.
