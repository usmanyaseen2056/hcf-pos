/**
 * ONLINE DEMO for the client to review (branch "demo" only, owner 2026-12-23). Off unless
 * DEMO_MODE=true. The shop's Windows install never sets it.
 *
 * In the demo: test data only, three sign-ins (owner / maria / ayesha) whose passwords come from
 * the environment, HTTPS-only cookies, and everything that needs the shop's own PC or accounts
 * turned off: Google Drive, backups, email, background jobs, keep-awake and the shop-LAN guard.
 */
import { z } from 'zod';

/** The local test passwords of the sample data: never accepted in the demo. */
const TEST_PASSWORDS = ['owner123', 'maria123', 'ayesha123', 'bilal123'];

const demoPassword = z.string().optional();

/** Extra settings read from the environment (added to the app's settings in config.ts). */
export const DEMO_FIELDS = {
  DEMO_MODE: z.enum(['true', 'false']).default('false'),
  DEMO_OWNER_PASSWORD: demoPassword,
  DEMO_MANAGER_PASSWORD: demoPassword,
  DEMO_CASHIER_PASSWORD: demoPassword,
  /**
   * What the demo starts with on its FIRST start (an empty database): "sample" = the sample shop,
   * "empty" = no products, sales or customers, only the settings (client 2027-01-01). Later starts
   * always keep the client's data.
   */
  DEMO_START: z.enum(['sample', 'empty']).default('sample'),
  /** Render (and most hosts) give the port to listen on in PORT. */
  PORT: z.coerce.number().int().positive().optional(),
  /** Proxies in front of the demo (Render: 1), so the sign-in limit counts each visitor's own IP. */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
};

interface DemoInput {
  DEMO_MODE: 'true' | 'false';
  DEMO_OWNER_PASSWORD?: string | undefined;
  DEMO_MANAGER_PASSWORD?: string | undefined;
  DEMO_CASHIER_PASSWORD?: string | undefined;
}

/** The demo's sign-ins: username → the environment variable holding its password. */
export const DEMO_SIGN_INS = [
  { username: 'owner', variable: 'DEMO_OWNER_PASSWORD' },
  { username: 'maria', variable: 'DEMO_MANAGER_PASSWORD' },
  { username: 'ayesha', variable: 'DEMO_CASHIER_PASSWORD' },
] as const;

/** Problems with the demo settings (empty when DEMO_MODE is off or all is well). */
export function demoProblems(c: DemoInput): { path: string; message: string }[] {
  if (c.DEMO_MODE !== 'true') return [];
  const problems: { path: string; message: string }[] = [];
  for (const { variable } of DEMO_SIGN_INS) {
    const value = c[variable];
    if (!value || value.length < 10)
      problems.push({
        path: variable,
        message: 'The demo needs a password of 10 characters or more.',
      });
    else if (TEST_PASSWORDS.includes(value.toLowerCase()))
      problems.push({ path: variable, message: 'Do not use a test password in the online demo.' });
  }
  return problems;
}

/** What DEMO_MODE=true changes in the settings: everything that needs the shop's PC is off. */
export function demoOverrides<
  T extends DemoInput & { PORT?: number | undefined; API_PORT: number },
>(c: T) {
  if (c.DEMO_MODE !== 'true') return {};
  return {
    API_PORT: c.PORT ?? c.API_PORT,
    // Secure when the visit came over HTTPS (the tunnel / Render: X-Forwarded-Proto, trusted through
    // TRUST_PROXY_HOPS). "always" would make browsers drop the cookie on http://localhost.
    COOKIE_SECURE: 'https-only' as const,
    JOBS_ENABLED: false,
    SMTP_HOST: undefined,
    SMTP_USER: undefined,
    SMTP_PASS: undefined,
    GOOGLE_CLIENT_ID: undefined,
    GOOGLE_CLIENT_SECRET: undefined,
    SHOP_LAN_CIDRS: '',
  };
}
