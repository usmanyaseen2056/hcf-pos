import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { FieldError } from 'react-hook-form';
import { errorMessage } from '../api/client';

/** A save button's mutation: refresh the listed queries afterwards and show a short message. */
export function useSave<T>(fn: (input: T) => Promise<unknown>, refresh: QueryKey[]) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async () => {
      await Promise.all(refresh.map((queryKey) => qc.invalidateQueries({ queryKey })));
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
