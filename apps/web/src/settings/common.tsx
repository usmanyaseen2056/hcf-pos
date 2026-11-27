import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { FieldError } from 'react-hook-form';
import { errorMessage, isOutage } from '../api/client';

/** Every settings change writes an Activity log line, so the log is always refreshed too. */
const ALWAYS_REFRESH: QueryKey[] = [['activity']];

/**
 * A save button's mutation: afterwards every list showing what changed is re-read, so the screen
 * never needs a reload (owner bug 2), and a short message is shown.
 */
export function useSave<T>(fn: (input: T) => Promise<unknown>, refresh: QueryKey[]) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async () => {
      await Promise.all(
        [...refresh, ...ALWAYS_REFRESH].map((queryKey) => qc.invalidateQueries({ queryKey })),
      );
    },
  });
}

export function Status({
  mutation,
}: {
  mutation: { isError: boolean; isSuccess: boolean; error: unknown };
}) {
  if (mutation.isError) {
    return (
      <p className="alert alert--danger" role="alert">
        {errorMessage(mutation.error)}
      </p>
    );
  }
  if (mutation.isSuccess) {
    return (
      <p className="alert alert--ok" role="status">
        Saved.
      </p>
    );
  }
  return null;
}

export function FormField({
  label,
  htmlFor,
  error,
  hint,
  children,
}: {
  label: string;
  htmlFor: string;
  error?: FieldError | undefined;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="field">
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      {hint && <span className="muted small">{hint}</span>}
      {error && (
        <span className="field__error" role="alert">
          {error.message}
        </span>
      )}
    </div>
  );
}

/**
 * While a form's saved values are loading or could not be loaded, show that instead of an empty
 * form — an empty form could be saved over the real settings (owner bug 4). Returns null when
 * the data is there.
 */
export function LoadState({
  query,
}: {
  query: { isPending: boolean; isError: boolean; error: unknown };
}) {
  if (query.isPending) return <p className="muted">Loading…</p>;
  if (query.isError) {
    return (
      <p className="alert alert--danger" role="alert">
        {errorMessage(query.error)}
        {isOutage(query.error) ? ' This fills in again by itself when the connection is back.' : ''}
      </p>
    );
  }
  return null;
}
