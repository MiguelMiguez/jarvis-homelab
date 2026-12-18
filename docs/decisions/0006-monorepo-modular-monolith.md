# ADR-0006: Monorepo pnpm + monolito modular NestJS

- Estado: Propuesta
- Fecha: 2026-12-18

## Contexto
Frontend React/Vite y backend NestJS en TypeScript, mantenidos por una persona, que
comparten contratos (DTOs, tipos de eventos SSE). Recursos de RAM limitados.

## Decisión
- Monorepo con **pnpm workspaces**: `apps/web`, `apps/api`, `apps/agent` (Fase 8),
  `packages/shared`, `infra/`, `docs/`.
- Backend como **monolito modular**: un proceso NestJS con módulos por dominio y adaptadores
  para integraciones externas.
- Frontend compilado a estáticos servidos por Caddy.
- Comunicación en tiempo real por **SSE** (streaming de chat); WebSocket solo si aparece una
  necesidad bidireccional real.
- Jobs programados con `@nestjs/schedule`, estado en PostgreSQL (sin Redis ni colas).

## Alternativas consideradas
| Alternativa | Por qué no |
|---|---|
| Microservicios | Overhead de RAM, despliegue y observabilidad sin beneficio para un usuario |
| Nx / Turborepo | Útiles a escala; pnpm workspaces alcanza |
| Repos separados | Duplicación de contratos y versionado cruzado |
| Next.js para web | SSR innecesario; agrega un proceso Node en ejecución |
| BullMQ + Redis para jobs | Nueva tecnología; volumen de jobs muy bajo |

## Ventajas
- Un solo proceso backend (~300–500 MB), un solo deploy.
- Tipos compartidos de punta a punta.
- Límites de módulo permiten extraer un servicio a futuro si hiciera falta.

## Desventajas / riesgos
- Un bug grave en un módulo afecta a todo el backend (mitigación: HA y ntfy en stacks propios).
- Jobs en proceso: si la API está caída no corren (los backups críticos usan systemd, no la API).

## Consecuencias
ORM a decidir en un ADR en Fase 4 (TypeORM o Prisma; uno solo).
