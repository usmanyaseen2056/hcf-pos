import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { DEMO_FIELDS, demoOverrides, demoProblems } from './demo/demo-config.js';

/** apps/api/data — files such as the logo (git-ignored). Works from src/ and dist/. */
export const DEFAULT_DATA_DIR = fileURLToPath(new URL('../data', import.meta.url));
/** apps/api/backups — the backup folder on the main PC (git-ignored). Never inside DATA_DIR. */
export const DEFAULT_BACKUP_DIR = fileURLToPath(new URL('../backups', import.meta.url));
/** apps/api/secrets — the main PC's own key (git-ignored, not in backups). */
export const DEFAULT_SECRETS_DIR = fileURLToPath(new URL('../secrets', import.meta.url));

const ConfigSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    DATABASE_URL: z
      .string()
      .min(1, 'DATABASE_URL is missing. Copy .env.example to .env (cp .env.example .env).'),
    API_PORT: z.coerce.number().int().positive().default(3000),
    /** Exact production shop-LAN subnets; never include guest Wi-Fi. */
    SHOP_LAN_CIDRS: z.string().trim().optional().default(''),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    /**
     * The ONE place that decides the session cookie's "Secure" flag:
     *  - https-only: Secure only when the request came over HTTPS (default everywhere). The shop runs
     *                plain http:// on its LAN (client decision 27 Nov 2026: no certificate, no
     *                domain), so the cookie must not be Secure there or nobody could sign in;
     *  - always:     only ever sent over HTTPS (only if the shop ever moves to HTTPS).
     */
    COOKIE_SECURE: z.enum(['always', 'https-only']).optional(),
    /** Folder for uploaded files (logo, later receipts). Not readable by normal users in production. */
    DATA_DIR: z.string().min(1).default(DEFAULT_DATA_DIR),
    /**
     * Email (optional, SRS 21). Without SMTP_HOST, emails stay queued with "Email is not set up".
     * The password lives only in .env on the main PC, never in the database or in git.
     */
    SMTP_HOST: z.string().trim().optional(),
    SMTP_PORT: z.coerce.number().int().positive().default(587),
    SMTP_SECURE: z.enum(['true', 'false']).default('false'),
    SMTP_USER: z.string().optional(),
    SMTP_PASS: z.string().optional(),
    SMTP_FROM: z.string().optional(),
    /**
     * Address suggestions (optional, SRS 21): a Photon-type service, e.g. https://photon.komoot.io.
     * Empty = no suggestions (addresses are typed by hand, which always works).
     */
    ADDRESS_SUGGEST_URL: z.url().optional(),
    /** Background jobs (pg-boss): email sending, quotation expiry. Off in tests. */
    JOBS_ENABLED: z.enum(['true', 'false']).optional(),
    /** Phase 10: the backup folder on the main PC (database + DATA_DIR, 30 daily + monthly). */
    BACKUP_DIR: z.string().min(1).default(DEFAULT_BACKUP_DIR),
    /**
     * The main PC's own key, which locks the Google token and the backup key in the database.
     * Not in git and not in the backups; readable only by the app's Windows service (Phase 11).
     */
    SECRETS_DIR: z.string().min(1).default(DEFAULT_SECRETS_DIR),
    /**
     * Where pg_dump / pg_restore are, e.g. C:\Program Files\PostgreSQL\16\bin. Empty = on the PATH.
     * On a development Mac without them, the Docker container PG_DOCKER_CONTAINER is used.
     */
    PG_BIN_DIR: z.string().trim().optional(),
    PG_DOCKER_CONTAINER: z.string().trim().optional(),
    /**
     * The Owner's own Google Cloud project, OAuth client of type "TVs and Limited Input devices"
     * (Phase 10 guide). Without them, "Connect Google Drive" explains what is missing.
     */
    GOOGLE_CLIENT_ID: z.string().trim().optional(),
    GOOGLE_CLIENT_SECRET: z.string().trim().optional(),
    /**
     * google (default) = the Owner's Google Drive; folder = a folder on this computer that stands in
     * for Drive (browser tests and trying the screens without Google). DRIVE_FOLDER is that folder.
     */
    DRIVE_MODE: z.enum(['google', 'folder']).default('google'),
    DRIVE_FOLDER: z.string().trim().optional(),
    /**
     * Sign-in limit (10 tries a minute per computer, 5 first-Owner setups an hour). Always on in
     * production. "off" is only for the browser tests, which sign in many times a minute.
     */
    SIGN_IN_LIMIT: z.enum(['on', 'off']).default('on'),
    /** The online demo (branch "demo" only): see demo/demo-config.ts. */
    ...DEMO_FIELDS,
  })
  .superRefine((c, ctx) => {
    if (c.NODE_ENV === 'production' && c.SIGN_IN_LIMIT === 'off') {
      ctx.addIssue({
        code: 'custom',
        path: ['SIGN_IN_LIMIT'],
        message: 'The sign-in limit is always on in production. Remove SIGN_IN_LIMIT from .env.',
      });
    }
    for (const p of demoProblems(c))
      ctx.addIssue({ code: 'custom', path: [p.path], message: p.message });
    const cidrs = c.SHOP_LAN_CIDRS.split(',').map((part) => part.trim());
    const validCidr =
      /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\/(?:[0-9]|[12]\d|3[0-2])$/;
    // The online demo is reached over the internet: no shop network.
    const lanOnly = c.NODE_ENV === 'production' && c.DEMO_MODE !== 'true';
    if (lanOnly && (!cidrs[0] || cidrs.some((part) => !validCidr.test(part)))) {
      ctx.addIssue({
        code: 'custom',
        path: ['SHOP_LAN_CIDRS'],
        message:
          'Production must set exact shop-LAN CIDRs (for example 192.168.1.0/24); do not use guest Wi-Fi ranges.',
      });
    } else if (c.SHOP_LAN_CIDRS && cidrs.some((part) => !validCidr.test(part))) {
      ctx.addIssue({
        code: 'custom',
        path: ['SHOP_LAN_CIDRS'],
        message: 'Use comma-separated IPv4 CIDRs such as 192.168.1.0/24.',
      });
    }
  })
  .transform((c) => ({
    ...c,
    COOKIE_SECURE: c.COOKIE_SECURE ?? 'https-only',
    JOBS_ENABLED: (c.JOBS_ENABLED ?? (c.NODE_ENV === 'test' ? 'false' : 'true')) === 'true',
    // Development only: the Docker database of docker-compose.yml has pg_dump inside it.
    PG_DOCKER_CONTAINER:
      c.PG_DOCKER_CONTAINER || (c.NODE_ENV === 'production' ? undefined : 'hcf-pos-db'),
    ...demoOverrides(c),
  }));

export type AppConfig = z.infer<typeof ConfigSchema>;

let envLoaded = false;

/** Load the repository-root .env once (if present). Real environment variables win. */
export function loadEnvFile(): void {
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
