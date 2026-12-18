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
