import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

/** apps/api/data — files such as the logo (git-ignored). Works from src/ and dist/. */
const DEFAULT_DATA_DIR = fileURLToPath(new URL('../data', import.meta.url));

const ConfigSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    DATABASE_URL: z
      .string()
      .min(1, 'DATABASE_URL is missing. Copy .env.example to .env (cp .env.example .env).'),
    API_PORT: z.coerce.number().int().positive().default(3000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    /**
     * The ONE place that decides the session cookie's "Secure" flag:
     *  - always:     only ever sent over HTTPS (production default; HTTPS arrives in Phase 11);
     *  - https-only: set when the request came over HTTPS, so sign-in can still be tried from
     *                another PC over plain http:// on the shop network before Phase 11.
     */
    COOKIE_SECURE: z.enum(['always', 'https-only']).optional(),
    /** Folder for uploaded files (logo, later receipts). Not readable by normal users in production. */
    DATA_DIR: z.string().min(1).default(DEFAULT_DATA_DIR),
  })
  .transform((c) => ({
    ...c,
    COOKIE_SECURE: c.COOKIE_SECURE ?? (c.NODE_ENV === 'production' ? 'always' : 'https-only'),
  }));

export type AppConfig = z.infer<typeof ConfigSchema>;

let envLoaded = false;

/** Load the repository-root .env once (if present). Real environment variables win. */
function loadEnvFile(): void {
  if (envLoaded) return;
  envLoaded = true;
  const rootEnv = new URL('../../../.env', import.meta.url);
  if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);
}

/** Read and validate settings. Stops the app with a clear message if something is wrong. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  if (env === process.env) loadEnvFile();
  const result = ConfigSchema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid settings in .env:\n${problems}`);
  }
  return result.data;
}
