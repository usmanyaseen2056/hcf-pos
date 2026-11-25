import { useQuery } from '@tanstack/react-query';

export interface HealthReport {
  status: 'ok' | 'degraded';
  database: 'connected' | 'disconnected';
  version: string;
  time: string;
}

/** GET /api/health. A 503 still carries a health report (database down). */
export async function fetchHealth(): Promise<HealthReport> {
  const res = await fetch('/api/health', { headers: { accept: 'application/json' } });
  if (!res.ok && res.status !== 503) throw new Error(`Server answered ${res.status}`);
  return (await res.json()) as HealthReport;
}

/** Health of the shop server, refreshed every 15 seconds. */
export function useHealth() {
  return useQuery({
    queryKey: ['health'],
    queryFn: fetchHealth,
    refetchInterval: 15_000,
    retry: false,
  });
}
