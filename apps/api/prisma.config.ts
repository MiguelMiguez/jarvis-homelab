import { defineConfig } from 'prisma/config';

// The CLI uses the same DB_* variables as the API (infra/compose/core). A local apps/api/.env
// is optional and never overrides variables already set in the environment.
try {
  process.loadEnvFile('.env');
} catch {
  // No .env file: rely on the environment.
}

function databaseUrl(): string {
  const env = process.env;
  const user = encodeURIComponent(env.DB_USER ?? 'jarvis');
  // Empty password only matters for commands that connect (migrate); generate does not.
  const password = encodeURIComponent(env.DB_PASSWORD ?? '');
  const host = env.DB_HOST ?? '127.0.0.1';
  const port = env.DB_PORT ?? '5432';
  const name = encodeURIComponent(env.DB_NAME ?? 'jarvis');
  return `postgresql://${user}:${password}@${host}:${port}/${name}`;
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url: databaseUrl(),
  },
});
