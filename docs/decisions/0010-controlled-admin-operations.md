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
- ~~El agente necesita permisos sobre Docker (grupo `docker`)~~ (resuelto en la revisión de seguridad:
  los reinicios pasan por una unidad root endurecida, `jarvis-restart@<id>.service`; el agente ya no
  está en `docker`). Los helpers root de reinicio y de Gaming Mode son ahora la superficie a revisar.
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
  - Host (rol Ansible `agent`): usuario de sistema `jarvis-agent` (grupo `docker` hasta la revisión
    de seguridad, ver abajo), Node 24 fijado con SHA-256, build no-root con `--frozen-lockfile
    --ignore-scripts` (hoy en el control node), código instalado como `root`
    (el agente no puede reescribirse), unidad systemd endurecida y regla polkit que permite **solo**
    `start`/`stop` de `jarvis-backup.service`, `jarvis-backup-check.service` y `jarvis-gaming.service`.
  - El contenedor `api` monta `/run/jarvis-agent` en solo lectura y se suma al grupo `jarvis-agent`
    (`group_add`, gid renderizado por `deploy.yml`). Procedimiento:
    [agent.md](../../infra/ansible/docs/procedures/agent.md).
- **Pendiente (Wave 4):** ejecutar `agent.yml` en el host y verificar polkit, el reinicio y el acceso
  desde el contenedor. Re-autenticación reciente (TOTP), rate limit específico de acciones y lockout
  no se revisaron en esta ola.
- **Gaming Mode completo (2026-12-23, ADR-0017):** el catálogo suma `gaming:status`
  (`systemctl is-active jarvis-gaming.service`, solo lectura, sin polkit; `okExitCodes: [0, 3]` permite
  que "no activo" sea una respuesta y no un error, y solo se admite en consultas `is-active`, verificado
  por test) y `gaming:stop` pasa a `--no-block`. El agente **no** gana permisos: detener/restaurar
  contenedores y ajustar la CPU lo hacen helpers root de la propia unidad (`ExecStartPre=+`/`ExecStopPost=+`).
- **Revisión de seguridad (2026-12-23): hecha; hallazgos corregidos en el repo, pendiente la
  verificación en el host** ([agent.md › Verificación](../../infra/ansible/docs/procedures/agent.md#verificación-criterio-de-salida-fase-8),
  [gaming.md › Verificación](../../infra/ansible/docs/procedures/gaming.md#verificación)):
  - **H1 (cuenta de juego privilegiada / build manipulable):** Gaming Mode corre como la cuenta
    dedicada `jarvis-gaming` (contraseña bloqueada, solo `video`/`render`/`audio`, nunca
    `sudo`/`docker`/`jarvis-agent`/`input`, `DenyUsers` en sshd; el rol lo verifica con `getent` y
    `sshd -T`) y se saca al admin de `input`. El agente se construye **en el control node** desde
    `git archive HEAD` en un directorio temporal (`--frozen-lockfile --ignore-scripts`) y se copia a
    `/opt/jarvis/agent` (`root:root`, `0644`) verificado contra un manifiesto SHA-256; el servidor
    ya no compila nada. `/opt/jarvis` pasa a `root:root 0755` y `/opt/jarvis/compose` a `root:root 0750`.
  - **H2 (reroute de Gaming Mode con contexto personal):** la ruta se decide una vez por mensaje y
    todas las llamadas de esa respuesta van con `pinnedRoute` (nunca cambian de proveedor: un local
    fijado espera si arranca Gaming Mode). Defensa en profundidad: `ToolsService` rechaza tools
    `personal` propuestas por un modelo si el proveedor no es local (`forbidden`).
  - **M1 (grupo `docker`):** eliminado. `restart:<id>` = `systemctl --no-ask-password start
    jarvis-restart@<id>.service` (oneshot root sin capabilities, solo `AF_UNIX`, red privada, FS de solo
    lectura; helper con lista cerrada renderizada de `agent_restartable_containers`). polkit pasa a un
    mapa unidad → verbos (backups solo `start`, gaming `start`/`stop`, reinicios solo `start`) con
    `hasOwnProperty`. Test de paridad agente ↔ API ↔ Ansible ↔ polkit. Timeouts: agente 65 s, cliente
    del API 70 s, tool 75 s.
  - **M2:** auditoría JSON por stdout (journal) de cada resultado, sin secretos ni salida de
    comandos; máximo 4 acciones en curso y lock por acción (`gaming:start`/`stop` comparten uno) →
    `429`; límites HTTP (`headersTimeout` 5 s, `requestTimeout` 10 s, `keepAliveTimeout` 1 s,
    `maxConnections` 16).
  - **M3:** reglas udev del DualSense y `/dev/uinput` solo con `uaccess` (sin grupo `input`).
  - **M4:** credenciales de la web UI de Sunshine desde Vault (`sunshine --creds`, `no_log`); 47990
    sin regla UFW por defecto (túnel SSH) u opcionalmente solo desde `gaming_sunshine_admin_ips`.
  - **Bajos:** unidad `jarvis-agent.service` con sandbox completo (sin capabilities, solo `AF_UNIX`,
    `SystemCallFilter`, `ProtectProc=invisible`, `MemoryMax=256M`, sin `MemoryDenyWriteExecute`);
    polkit niega `login1.*`/`udisks2.*` a `jarvis-gaming`; aviso ntfy al pausar/restaurar cámaras;
    PCSX2 fijado por commit recomendado en el runbook; binario de Sunshine `root:jarvis-gaming 0750`
    con `cap_sys_admin+p` re-aplicada después del `chown`.
- El **Estado** de este ADR sigue en *Propuesta*: aceptarlo es decisión del dueño tras verificar en el host.
