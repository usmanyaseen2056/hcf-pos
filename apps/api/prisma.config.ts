import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

// Settings live in the repository-root .env file (copied from .env.example).
// In CI and production the variables come from the environment instead.
const rootEnv = new URL('../../.env', import.meta.url);
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    url: process.env.DATABASE_URL ?? '',
  },
});
