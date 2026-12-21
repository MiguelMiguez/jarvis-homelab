# ADR-0023: Prisma como ORM del backend

- Estado: Propuesta
- Fecha: 2026-12-21

## Contexto
[ADR-0006](./0006-monorepo-modular-monolith.md) dejó pendiente el ORM de `apps/api`
(TypeORM o Prisma, uno solo). El backend persiste en PostgreSQL usuarios, sesiones,
conversaciones, configuración, invocaciones de herramientas, aprobaciones y auditoría.
Requisitos:

- Migraciones versionadas desde el primer día, revisables en git.
- Tipado fuerte de punta a punta (TypeScript `strict`).
- Poder escribir SQL a mano en migraciones: la tabla de auditoría es append-only
  (`REVOKE UPDATE, DELETE` y/o trigger), según el [modelo de seguridad](../architecture/security-model.md).
- Poco consumo de RAM (API con `mem_limit` de 512 MB) y contenedor `read_only`.
- NestJS 12 es ESM.

## Decisión
- **Prisma ORM 7** (última versión estable al 2026-12-21: 7.10.1). No se usa la 8 mientras
  esté en RC.
- Cliente generado con el generador `prisma-client` (ESM, código en el repo de la app,
  no en `node_modules`) y **driver adapter `@prisma/adapter-pg`** (driver `pg` en JavaScript,
  sin motor binario de consultas).
- Esquema en `apps/api/prisma/schema.prisma`, configuración en `apps/api/prisma.config.ts`.
- Migraciones con `prisma migrate dev` en desarrollo y `prisma migrate deploy` en
  producción, como paso explícito antes de levantar la API (no al arrancar el proceso).
- SQL específico de PostgreSQL (permisos, triggers, índices parciales) se agrega editando
  la migración generada (`--create-only`) y se revisa en el commit.
- Un `PrismaService` inyectable es el único punto de acceso a la base; los módulos de
  dominio no importan el cliente directamente fuera de sus repositorios/servicios.

## Alternativas consideradas
| Alternativa | Por qué no |
|---|---|
| TypeORM | Integración nativa con Nest, pero tipado más débil en consultas, decoradores en entidades y migraciones generadas menos predecibles |
| Drizzle ORM | Liviano y con buen tipado; fuera del stack aprobado y con menos convención para un solo mantenedor |
| Kysely / `pg` directo | Máximo control, pero sin migraciones declarativas: más código propio |
| Prisma 8 (RC) | No es estable todavía; se reevalúa al salir la versión final |

## Ventajas
- Esquema declarativo legible como documentación del modelo de datos.
- Migraciones SQL planas, revisables y editables.
- Tipos generados para cada consulta; errores de esquema detectados al compilar.
- Sin motor binario: menos RAM y compatible con contenedor `read_only`.

## Desventajas / riesgos
- Paso de generación (`prisma generate`) en el build y en los tests.
- El CLI de Prisma se necesita para `migrate deploy` en producción (imagen o paso one-shot).
- Algunas funciones de PostgreSQL (permisos por rol, triggers) quedan fuera del esquema
  declarativo y viven solo en SQL de migraciones.
- Cambios de versión mayor de Prisma suelen exigir ajustes de configuración.

## Consecuencias
- Se agregan `prisma`, `@prisma/client`, `@prisma/adapter-pg` y `pg` a `apps/api`.
- El procedimiento de despliegue documenta `prisma migrate deploy` antes de `docker compose up`.
- Los tests de integración usan una base PostgreSQL real (contenedor de desarrollo), no mocks del ORM.
