import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';

export type PermissionCode =
  | 'SALE_CREATE'
  | 'CUSTOMER_MANAGE'
  | 'SET_PIECE_REMOVE'
  | 'DISCOUNT_WITHIN_LIMIT'
  | 'APPROVE_DISCOUNT'
  | 'RETURNS'
  | 'SEE_COST_PROFIT'
  | 'EXPENSE_ADD'
  | 'DELIVERY_MANAGE'
  | 'STOCK_MANAGE'
  | 'PURCHASING'
  | 'SETTINGS_MANAGE'
  | 'REPORTS_ALL'
  | 'REPORTS_OWN';

export interface Me {
  user: { id: string; fullName: string; initials: string; role: string };
  workstation: string | null;
  permissions: PermissionCode[];
  locked: boolean;
  mustChangePassword: boolean;
  allPermissions: Record<PermissionCode, string>;
}

export interface PublicSettings {
  businessName: string;
  timeZone: string;
  hasLogo: boolean;
}

/** Who is signed in. `null` = nobody (sign-in screen). */
export function useMe() {
  return useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      try {
        return await api<Me>('/me', { background: true });
      } catch (error) {
        if (error instanceof ApiError && error.code === 'NOT_SIGNED_IN') return null;
        throw error;
      }
    },
    retry: false,
    staleTime: 30_000,
  });
}

export function usePublicSettings() {
  return useQuery({
    queryKey: ['settings', 'public'],
    queryFn: () => api<PublicSettings>('/settings/public', { background: true }),
    staleTime: 5 * 60_000,
    retry: false,
  });
}

/** Re-read "who am I" after anything that changes the session. */
function useRefreshMe() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['me'] });
}

export function useSignIn() {
  const refresh = useRefreshMe();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { username: string; password: string; workstationId: string | null }) =>
      api('/auth/sign-in', { method: 'POST', body: input }),
    onSuccess: async () => {
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' && q.queryKey[0] !== 'health' });
      await refresh();
    },
  });
}

export function useSignOut() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api('/auth/sign-out', { method: 'POST' }),
    onSettled: () => {
      // Forget everything this person saw, and show the sign-in screen straight away.
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' && q.queryKey[0] !== 'health' });
      qc.setQueryData(['me'], null);
    },
  });
}

export function useUnlock() {
  const refresh = useRefreshMe();
  return useMutation({
    mutationFn: (password: string) => api('/auth/unlock', { method: 'POST', body: { password } }),
    onSuccess: refresh,
  });
}

export function useChangePassword() {
  const refresh = useRefreshMe();
  return useMutation({
    mutationFn: (input: { currentPassword: string; newPassword: string }) =>
      api('/auth/change-password', { method: 'POST', body: input }),
    onSuccess: refresh,
  });
}

export const can = (me: Me | null | undefined, code: PermissionCode) =>
  !!me?.permissions.includes(code);
