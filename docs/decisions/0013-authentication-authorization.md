# ADR-0013: Autenticación local y RBAC

- Estado: Propuesta
- Fecha: 2026-12-18

## Contexto
Pocos usuarios (owner + familia). Tailscale ya autentica dispositivos, pero no debe ser la
única barrera: un dispositivo compartido o robado tendría acceso total.

## Decisión
- Cuentas locales en PostgreSQL: contraseña **argon2id**, sesión en cookie `httpOnly`,
  `Secure`, `SameSite=Strict`, sesiones revocables en DB (no JWT de larga vida).
- Roles: `admin`, `member` (y `guest` futuro). Autorización por guard en NestJS.
- **TOTP** obligatorio para `admin` antes de habilitar acciones L2 (Fase 8).
- **Step-up**: acciones L2 exigen re-autenticación en los últimos 5 minutos.
- Rate limiting y bloqueo temporal ante fallos de login.

## Alternativas consideradas
| Alternativa | Por qué no |
|---|---|
| Solo identidad de Tailscale (headers de `tailscale serve`) | Ata la app a un modo de proxy; sin defensa en profundidad |
| Authelia / Authentik / Keycloak | Otro servicio con RAM y mantenimiento para 2–4 usuarios |
| JWT stateless | Revocación difícil; no se necesita escalar horizontalmente |
| Passkeys/WebAuthn | Deseable; se evalúa como mejora futura |

## Ventajas
- Simple, sin dependencias externas, revocable.

## Desventajas / riesgos
- Cada servicio (HA, Jellyfin, ntfy) mantiene su propio login: sin SSO.
- Implementar auth propia exige cuidado (usar librerías probadas para argon2 y TOTP).

## Consecuencias
Revisar SSO si el número de servicios con login crece.

## Estado de implementación
- **Verificado en vivo en `jarvis`:** cuentas locales con `argon2id`, sesiones en cookie
  `httpOnly`/`Secure`/`SameSite=Strict` revocables (HMAC-SHA256 en DB), RBAC (`admin`/`member`),
  CSRF por header `X-Jarvis-CSRF: 1`, rate limiting y step-up (`reauthenticate`, 5 min).
- **TOTP 2FA (backend en producción desde `0.7.0`, UI pendiente):** implementado con `node:crypto`
  (RFC 6238, secreto cifrado AES-256-GCM en DB) + 8 códigos de recuperación de un solo uso
  (migración `20261225000000_user_totp` aplicada). Endpoints: `GET/POST /api/v1/auth/totp/*`.
  Compatible hacia atrás mientras `totpEnabledAt` sea `null`. Pendiente: UI de inscripción en
  `apps/web`.
- El **Estado** de este ADR sigue en *Propuesta*: aceptarlo es decisión del dueño.
