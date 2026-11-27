import { useQuery } from '@tanstack/react-query';
import { ServerUnreachableError } from './client';

export interface HealthReport {
  status: 'ok' | 'degraded';
  database: 'connected' | 'disconnected';
  version: string;
  time: string;
}

/**
 * GET /api/health. A 503 with a report means "API up, database down".
 * No answer, or an answer that is not a health report, means the API itself is unreachable.
 */
export async function fetchHealth(): Promise<HealthReport> {
  let res: Response;
  try {
    res = await fetch('/api/health', {
      headers: { accept: 'application/json', 'X-HCF-Background': '1' },
    });
  } catch {
    throw new ServerUnreachableError();
  }
  try {
    const report = (await res.json()) as Partial<HealthReport>;
    if (report.database === 'connected' || report.database === 'disconnected')
      return report as HealthReport;
  } catch {
    // fall through
  }
  throw new ServerUnreachableError();
}

/** How often the pill checks: every 5 seconds, every 2 while something is down. */
export const HEALTH_EVERY_MS = 5_000;
export const HEALTH_WHILE_DOWN_MS = 2_000;

/** Health of the shop server. Keeps checking while the window is behind another one. */
export function useHealth() {
  return useQuery({
    queryKey: ['health'],
    queryFn: fetchHealth,
    refetchInterval: (query) =>
      query.state.status === 'success' && query.state.data?.database === 'connected'
        ? HEALTH_EVERY_MS
        : HEALTH_WHILE_DOWN_MS,
    refetchIntervalInBackground: true,
    retry: 1,
    retryDelay: 1_000,
  });
}

export type ServerState = 'checking' | 'connected' | 'database-down' | 'unreachable';

/**
 * What the status pill says (owner request, Phase 03): "Shop server not reachable" only when the
 * API itself does not answer; "Database not connected" when the API answers but the database is down.
 */
export function serverState(health: {
  data?: HealthReport | undefined;
  isError: boolean;
  isPending: boolean;
}): ServerState {
  if (health.isError) return 'unreachable';
  if (health.isPending || !health.data) return 'checking';
  return health.data.database === 'connected' ? 'connected' : 'database-down';
}

export const SERVER_STATE_LABEL: Record<ServerState, string> = {
  checking: 'Checking shop server…',
  connected: 'Shop server connected',
  'database-down': 'Database not connected',
  unreachable: 'Shop server not reachable',
};
