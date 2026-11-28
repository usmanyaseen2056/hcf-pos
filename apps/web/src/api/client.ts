/** Error from the API: always `{ code, message }`. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: { path: string; message: string }[],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** The API itself did not answer (main PC off, cable out, API stopped). */
export class ServerUnreachableError extends Error {
  constructor() {
    super('Cannot reach the shop server.');
    this.name = 'ServerUnreachableError';
  }
}

export interface ApiOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** Background checks (status pill) do not keep the screen from locking. */
  background?: boolean;
}

/**
 * Call the API. Every request carries X-HCF-Request (the API refuses changes without it, so other
 * websites cannot forge them). The session cookie is sent automatically and is never readable here.
 */
export async function api<T>(path: string, options: ApiOptions = {}): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json', 'X-HCF-Request': '1' };
  if (options.background) headers['X-HCF-Background'] = '1';
  let body: BodyInit | undefined;
  if (options.body instanceof FormData) body = options.body;
  else if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(options.body);
  }

  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: options.method ?? 'GET',
      headers,
      body,
      credentials: 'same-origin',
    });
  } catch {
    throw new ServerUnreachableError();
  }
  const text = await res.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // Not JSON: something between us and the API answered (e.g. the dev proxy with the API down).
    throw new ServerUnreachableError();
  }
  if (!res.ok) {
    const e = (data ?? {}) as { code?: string; message?: string; details?: ApiError['details'] };
    throw new ApiError(
      res.status,
      e.code ?? `HTTP_${res.status}`,
      e.message ?? 'Something went wrong.',
      e.details,
    );
  }
  return data as T;
}

/** Codes that mean "show a different screen" (sign-in, lock, change password). */
export const SESSION_CODES = new Set([
  'NOT_SIGNED_IN',
  'SCREEN_LOCKED',
  'PASSWORD_CHANGE_REQUIRED',
]);

/** A short message to show people. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    const field = error.details?.[0];
    return field ? `${error.message} (${field.path}: ${field.message})` : error.message;
  }
  if (error instanceof ServerUnreachableError) return error.message;
  return 'Something went wrong. Please try again.';
}

/**
 * "The shop server or its database is away for now" — not a sign-out and not a mistake by the
 * person. Screens keep what they show and re-read everything when the connection is back.
 */
export function isOutage(error: unknown): boolean {
  return (
    error instanceof ServerUnreachableError ||
    (error instanceof ApiError && error.code === 'DATABASE_UNAVAILABLE')
  );
}

/** POST and save the answer as a file (Excel exports that carry what is on screen). */
export async function downloadFile(path: string, body: unknown, filename: string): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-HCF-Request': '1' },
      body: JSON.stringify(body),
      credentials: 'same-origin',
    });
  } catch {
    throw new ServerUnreachableError();
  }
  if (!res.ok) {
    const e = (await res.json().catch(() => ({}))) as { code?: string; message?: string };
    throw new ApiError(
      res.status,
      e.code ?? `HTTP_${res.status}`,
      e.message ?? 'Something went wrong.',
    );
  }
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
