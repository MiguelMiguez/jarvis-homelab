# Modelo de seguridad

> Estado (2026-12-25): **desplegado y verificado en `jarvis`** (`apps/api` hasta `0.7.3`,
> `jarvis-agent`, Caddy, UFW, Tailscale, `ntfy`, AdGuard Home solo en `tailscale0` según ADR-0021).
> Implementados y activos en producción: validación de configuración y entradas, auditoría
> append-only, `L3` no representable en la base, sesiones argon2id + cookie
> `httpOnly`/`Secure`/`SameSite=Strict` revocables, RBAC, CSRF por header propio, límites de login
> y step-up; política de egreso a cloud (contexto sensible solo local, conversación sensible de un
> solo sentido), cloud apagado por defecto y presupuesto mensual; herramientas por lista permitida
> estática con validación estricta, lectura/escritura separadas y L2 nunca ejecutado sin aprobación
> humana (confirmación firmada, step-up ≤ 5 min, un solo uso, vencimiento a 10 min); **backend TOTP
> 2FA + códigos de recuperación** (migración `20261225000000_user_totp` aplicada en `0.7.0`).
> Pendientes: UI de alta/gestión TOTP en `apps/web`, aviso `ntfy` automático por cada solicitud L2
> y rol PostgreSQL de aplicación sin superusuario.

## 1. Activos

| Activo | Criticidad | Ubicación |
|---|---|---|
| Fotos y documentos personales | Alta | `/srv/data` |
| Base de datos JARVIS (conversaciones, auditoría) | Alta | `/srv/appdata/postgres` |
| Configuración y tokens de Home Assistant | Alta | `/srv/appdata/homeassistant` |
| Grabaciones de cámaras (futuro) | Alta (privacidad) | `/srv/data/frigate` |
| Claves API cloud, secretos | Alta | `.env` en servidor / Ansible Vault |
| Repositorio de backups | Alta | `/srv/backup` |
| Multimedia | Baja (re-obtenible) | `/srv/data/media` |
| Modelos de IA | Baja (re-descargable) | `/srv/fast` |

## 2. Actores y amenazas

| Actor / causa | Amenaza | Probabilidad |
|---|---|---|
| **El propio owner (error humano)** | Formatear disco equivocado, `rm -rf`, prune de volúmenes | **Alta** |
| LLM manipulado (prompt injection vía nombres de entidades, documentos, web) | Ejecutar acciones no deseadas | Media |
| Dispositivo IoT/cámara comprometido en la LAN plana | Movimiento lateral hacia el servidor | Media |
| Dispositivo personal robado con Tailscale | Acceso remoto | Baja–media |
| Fallo de hardware / corte de luz | Pérdida o corrupción de datos | **Alta** (sin UPS) |
| Atacante de Internet | Acceso directo | Baja (sin puertos expuestos) |
| Proveedor cloud | Retención de datos enviados | Media si se usa cloud |
| Imagen Docker maliciosa / supply chain | Código hostil en contenedor | Baja |

## 3. Zonas de confianza

```mermaid
flowchart LR
  A[Internet<br/>no confiable] -->|bloqueado| R[Router ISP]
  L[LAN plana<br/>semi-confiable] --> S
  T[Tailnet<br/>autenticado] --> S
  subgraph S[Servidor]
    C[Caddy<br/>borde] --> APP[Apps con login propio]
    APP --> D[(Datos)]
    APP -. catálogo .-> H[Agente de host<br/>privilegiado]
  end
```

Tailscale **no** reemplaza la autenticación de las aplicaciones (defensa en profundidad).

## 4. Niveles de privilegio de acciones

| Nivel | Descripción | Requisitos | Ejemplos |
|---|---|---|---|
| **L0** Lectura | Consultar estado | Sesión válida | Estado de servicios, uso de disco, estado de luces |
| **L1** Acción benigna | Reversible, sin impacto en el servidor | Sesión + rol permitido + dominio HA en allowlist | Prender/apagar luces, escenas |
| **L2** Operativa | Afecta servicios del homelab | Rol `admin` + confirmación en UI + re-autenticación ≤ 5 min + auditoría + aviso ntfy | Reiniciar un contenedor del catálogo, disparar backup, `apt` en modo simulación |
| **L3** Prohibida | Destructiva o de amplio alcance | **No se implementa** | Formatear, particionar, borrar datos, shell libre, modificar firewall/usuarios, abrir puertos, `docker prune --volumes`, cerraduras/alarmas sin confirmación física |

Reglas:
- El nivel lo determina el **servidor** según la tool, no el modelo.
- La confirmación L2 es un objeto firmado con expiración, aprobado en un componente de UI
  distinto del texto del chat. Un "sí" escrito en el chat no basta.
- Cerraduras, alarmas y portones (si existen en el futuro) quedan fuera del alcance de JARVIS
  hasta un ADR específico.

## 5. Controles

### Red
- Sin port-forwarding, Funnel bloqueado, ACLs de Tailscale por grupo.
- UFW deny-by-default; contenedores solo en `127.0.0.1`.
- SSH: solo claves, sin root, sin password; `AllowUsers` explícito; `AllowTcpForwarding local` y `GatewayPorts no` (necesario para Antigravity Connect over SSH).

### Host
- Usuario admin con sudo; usuarios de servicio sin login.
- `unattended-upgrades` solo para seguridad; **sin reinicio automático** (se notifica "reboot required").
- Ansible como única vía de cambios de configuración (reproducible, con `--check --diff`).

### Contenedores
- Imágenes con versión fijada y de origen oficial/verificado.
- `security_opt: no-new-privileges:true`, `cap_drop: [ALL]` + capacidades mínimas.
- Usuario no-root cuando la imagen lo soporte; `read_only: true` donde sea viable.
- Montajes mínimos; multimedia montada `:ro` en Jellyfin.
- Ningún contenedor recibe dispositivos de bloque (`/dev/sd*`) ni `privileged: true`. Excepción puntual documentada: passthrough de `/dev/video*` (webcam Logitech 720p USB) solo al contenedor de visión local.
- `docker.sock` solo a través de `docker-socket-proxy` con `CONTAINERS=1`, `POST=0`.

### Aplicación (jarvis-api)
- Contraseñas argon2id, sesiones en cookie `httpOnly`, `Secure`, `SameSite=Strict`.
- Protección CSRF para métodos mutantes; rate limiting en login.
- RBAC: `admin`, `member` (y `guest` futuro).
- Validación de toda entrada (DTOs). Respuestas de error sin detalles internos.
- `audit_events` append-only: triggers de PostgreSQL rechazan `UPDATE`, `DELETE` y `TRUNCATE`
  para cualquier rol, incluido el dueño de la tabla (migración `audit_append_only`, verificado con
  tests de integración). **Limitación:** la app se conecta hoy como `POSTGRES_USER`, que es
  superusuario y podría deshabilitar triggers a propósito. Endurecimiento pendiente: rol de
  aplicación sin superusuario ni ownership de las tablas.
- Metadata de auditoría saneada antes de guardar (claves secretas redactadas, tamaño acotado) y
  `X-Request-Id` generado por el servidor para correlacionar logs y eventos.
- TOTP para `admin`: backend implementado y migrado en `0.7.0+` (compatible hacia atrás mientras
  `totpEnabledAt` sea `null`); UI de inscripción en `apps/web` pendiente.

### LLM
- System prompt no es un control de seguridad; los controles están en código.
- Contenido externo (estados de HA, documentos, respuestas web) se trata como dato no confiable.
- Política de egreso: contexto marcado como sensible (webcam USB, cámaras futuras, domótica, documentos
  personales) **nunca** se envía a proveedores cloud (**visión 100 % local**). Cloud deshabilitado por defecto.
- Límite de gasto mensual por proveedor cloud; claves solo en el backend.

### Secretos
- `.env` en el servidor con permisos `600`, propietario `root` o usuario del stack.
- Ansible Vault para secretos de infraestructura.
- Token de larga duración de HA dedicado para JARVIS, con usuario HA no-admin si alcanza.
- Rotación manual documentada.

## 6. Protección del almacenamiento (resumen)

Detalle en [ADR-0004](../decisions/0004-filesystem-and-storage-safety.md).

1. Ninguna automatización formatea, particiona ni borra (lista negra en CLAUDE.md).
2. Discos referenciados por UUID/by-id, nunca `/dev/sdX`.
3. Archivo centinela `.jarvis-disk-id` en cada disco de datos; jobs verifican antes de escribir.
4. Puntos de montaje vacíos marcados inmutables (`chattr +i`) para que nada escriba en el
   disco del sistema si el HDD no montó.
5. Backups versionados y cifrados en disco físico distinto (restic).
6. API de almacenamiento solo lectura.
7. Futuro: copia offsite de datos críticos (regla 3-2-1).

## 7. Respuesta ante incidentes (básica)

| Situación | Acción |
|---|---|
| Dispositivo con Tailscale perdido | Revocar el nodo en la consola de Tailscale; cerrar sesiones JARVIS del usuario |
| Clave API filtrada | Revocar en el proveedor, rotar `.env`, reiniciar `core` |
| Sospecha de contenedor comprometido | `docker compose stop` del stack, preservar logs, revisar auditoría |
| Disco con SMART degradado | Aviso ntfy; verificar backup reciente; reemplazar (procedimiento manual) |
