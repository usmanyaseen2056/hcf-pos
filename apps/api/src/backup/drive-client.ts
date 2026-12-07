/**
 * The Owner's Google Drive behind a small interface (Phase 10), so the tests and the browser tests
 * run without Google: GoogleDrive talks to Google over HTTPS (outbound only, SRS 18); FolderDrive
 * writes the same files into a folder on this computer.
 *
 * Sign-in is Google's "device" flow, made for computers without a browser of their own: the
 * screen shows a short code; the Owner opens google.com/device on his phone or PC, types it and
 * allows "See, edit, create and delete only the specific Google Drive files you use with this app"
 * (scope drive.file). The app never sees his password and can only see the files it made itself.
 */
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

export type DriveErrorKind = 'offline' | 'auth' | 'not_found' | 'quota' | 'other';

export class DriveError extends Error {
  constructor(
    readonly kind: DriveErrorKind,
    message: string,
  ) {
    super(message);
  }
}

export interface DeviceCode {
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  expiresIn: number;
  interval: number;
}

export type DevicePoll =
  | { status: 'waiting' | 'slow_down' | 'denied' | 'expired' }
  | { status: 'ok'; refreshToken: string };

export interface DriveFiles {
  /** The connected account's email address. */
  account(): Promise<string>;
  createFolder(name: string, parentId: string | null): Promise<string>;
  /** A new file, or new content for `replaceId` (same file, no copy). */
  upload(file: {
    name: string;
    parentId: string;
    mimeType: string;
    localPath: string;
    replaceId?: string;
  }): Promise<string>;
  remove(id: string): Promise<void>;
}

export interface DriveBackend {
  /** Set up enough to connect (Google: GOOGLE_CLIENT_ID and _SECRET in .env). */
  configured: boolean;
  startDevice(): Promise<DeviceCode>;
  pollDevice(deviceCode: string): Promise<DevicePoll>;
  files(refreshToken: string): DriveFiles;
  revoke(refreshToken: string): Promise<void>;
}

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const DEVICE_URL = 'https://oauth2.googleapis.com/device/code';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';

/** fetch, with "no internet" told apart from Google's answers. */
async function call(url: string, init: RequestInit & { duplex?: 'half' }): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: init.signal ?? AbortSignal.timeout(10 * 60_000) });
  } catch (error) {
    throw new DriveError('offline', `No connection to Google (${(error as Error).message}).`);
  }
}

async function failure(res: Response, what: string): Promise<DriveError> {
  const text = await res.text().catch(() => '');
  const reason = /"reason":\s*"(\w+)"/.exec(text)?.[1] ?? '';
  if (res.status === 401) return new DriveError('auth', 'Google needs the Owner to connect again.');
  if (res.status === 404) return new DriveError('not_found', `${what}: not found in Drive.`);
  if (/storageQuotaExceeded|quotaExceeded/.test(reason))
    return new DriveError('quota', 'The Google Drive is full.');
  if (res.status === 429 || res.status >= 500)
    return new DriveError('offline', `Google is busy (${res.status}); trying again later.`);
  return new DriveError('other', `${what} failed (${res.status} ${reason || text.slice(0, 200)}).`);
}

export class GoogleDrive implements DriveBackend {
  readonly configured: boolean;
  constructor(
    private readonly clientId: string | undefined,
    private readonly clientSecret: string | undefined,
  ) {
    this.configured = !!(clientId && clientSecret);
  }

  private form(body: Record<string, string>) {
    return {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(body).toString(),
    };
  }

  async startDevice(): Promise<DeviceCode> {
    const res = await call(
      DEVICE_URL,
      this.form({ client_id: this.clientId!, scope: DRIVE_SCOPE }),
    );
    if (!res.ok) throw await failure(res, 'Connecting to Google');
    const j = (await res.json()) as {
      device_code: string;
      user_code: string;
      verification_url: string;
      expires_in: number;
      interval?: number;
    };
    return {
      deviceCode: j.device_code,
      userCode: j.user_code,
      verificationUrl: j.verification_url,
      expiresIn: j.expires_in,
      interval: j.interval ?? 5,
    };
  }

  async pollDevice(deviceCode: string): Promise<DevicePoll> {
    const res = await call(
      TOKEN_URL,
      this.form({
        client_id: this.clientId!,
        client_secret: this.clientSecret!,
        device_code: deviceCode,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      }),
    );
    const j = (await res.json().catch(() => ({}))) as { error?: string; refresh_token?: string };
    if (res.ok && j.refresh_token) return { status: 'ok', refreshToken: j.refresh_token };
    if (j.error === 'authorization_pending') return { status: 'waiting' };
    if (j.error === 'slow_down') return { status: 'slow_down' };
    if (j.error === 'access_denied') return { status: 'denied' };
    if (j.error === 'expired_token') return { status: 'expired' };
    throw new DriveError('other', `Google answered: ${j.error ?? res.status}`);
  }

  async revoke(refreshToken: string) {
    await call('https://oauth2.googleapis.com/revoke', this.form({ token: refreshToken })).catch(
      () => undefined,
    );
  }

  files(refreshToken: string): DriveFiles {
    let access: { token: string; until: number } | null = null;
    const token = async () => {
      if (access && access.until > Date.now() + 60_000) return access.token;
      const res = await call(
        TOKEN_URL,
        this.form({
          client_id: this.clientId!,
          client_secret: this.clientSecret!,
          refresh_token: refreshToken,
          grant_type: 'refresh_token',
        }),
      );
      const j = (await res.json().catch(() => ({}))) as {
        access_token?: string;
        expires_in?: number;
        error?: string;
      };
      // invalid_grant: the Owner removed access, changed his password, or the token expired.
      if (j.error === 'invalid_grant' || res.status === 401)
        throw new DriveError('auth', 'Google needs the Owner to connect again.');
      if (!res.ok || !j.access_token) throw await failure(res, 'Signing in to Google');
      access = { token: j.access_token, until: Date.now() + (j.expires_in ?? 3600) * 1000 };
      return access.token;
    };
    const auth = async () => ({ Authorization: `Bearer ${await token()}` });

    return {
      async account() {
        const res = await call(`${API}/about?fields=user(emailAddress)`, { headers: await auth() });
        if (!res.ok) throw await failure(res, 'Reading the account');
        return ((await res.json()) as { user: { emailAddress: string } }).user.emailAddress;
      },
      async createFolder(name, parentId) {
        const res = await call(`${API}/files?fields=id`, {
          method: 'POST',
          headers: { ...(await auth()), 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name,
            mimeType: 'application/vnd.google-apps.folder',
            ...(parentId ? { parents: [parentId] } : {}),
          }),
        });
        if (!res.ok) throw await failure(res, `Making the folder ${name}`);
        return ((await res.json()) as { id: string }).id;
      },
      async upload({ name, parentId, mimeType, localPath, replaceId }) {
        // Resumable upload: one request for the details, one with the bytes (large backups too).
        const size = (await stat(localPath)).size;
        const start = await call(
          replaceId
            ? `${UPLOAD}/files/${replaceId}?uploadType=resumable&fields=id`
            : `${UPLOAD}/files?uploadType=resumable&fields=id`,
          {
            method: replaceId ? 'PATCH' : 'POST',
            headers: {
              ...(await auth()),
              'Content-Type': 'application/json; charset=UTF-8',
              'X-Upload-Content-Type': mimeType,
              'X-Upload-Content-Length': String(size),
            },
            body: JSON.stringify(replaceId ? { name } : { name, parents: [parentId] }),
          },
        );
        if (!start.ok) throw await failure(start, `Uploading ${name}`);
        const location = start.headers.get('location');
        if (!location) throw new DriveError('other', 'Google did not give an upload address.');
        const res = await call(location, {
          method: 'PUT',
          headers: { 'Content-Length': String(size), 'Content-Type': mimeType },
          body: Readable.toWeb(createReadStream(localPath)) as ReadableStream,
          duplex: 'half',
        });
        if (!res.ok) throw await failure(res, `Uploading ${name}`);
        return ((await res.json()) as { id: string }).id;
      },
      async remove(id) {
        const res = await call(`${API}/files/${id}`, { method: 'DELETE', headers: await auth() });
        if (!res.ok && res.status !== 404) throw await failure(res, 'Removing an old backup');
      },
    };
  }
}

/**
 * Drive stand-in: a folder on this computer (DRIVE_MODE=folder). Connecting needs no code typed:
 * the first check succeeds. `offline` makes every call fail as if the internet were down.
 */
export class FolderDrive implements DriveBackend {
  readonly configured = true;
  offline = false;
  constructor(readonly root: string) {}

  private check() {
    if (this.offline) throw new DriveError('offline', 'No connection to Google (test: offline).');
  }
  startDevice(): Promise<DeviceCode> {
    this.check();
    return Promise.resolve({
      deviceCode: 'folder-device-code',
      userCode: 'TEST-CODE',
      verificationUrl: 'https://www.google.com/device',
      expiresIn: 1800,
      interval: 1,
    });
  }
  pollDevice(): Promise<DevicePoll> {
    this.check();
    return Promise.resolve({ status: 'ok', refreshToken: 'folder-refresh-token' });
  }
  revoke() {
    return Promise.resolve();
  }
  files(): DriveFiles {
    // Ids are paths below the root, so a "replace" writes over the same file.
    const full = (id: string) => join(this.root, ...id.split('/'));
    return {
      account: () => {
        this.check();
        return Promise.resolve('owner@example.com (folder on this computer)');
      },
      createFolder: async (name, parentId) => {
        this.check();
        const id = parentId ? `${parentId}/${name}` : name;
        await mkdir(full(id), { recursive: true });
        return id;
      },
      upload: async ({ name, parentId, localPath, replaceId }) => {
        this.check();
        const id = replaceId ?? `${parentId}/${name}`;
        await stat(dirname(full(id))).catch(() => {
          throw new DriveError('not_found', `${name}: folder not found.`);
        });
        await copyFile(localPath, full(id));
        return id;
      },
      remove: async (id) => {
        this.check();
        await rm(full(id), { force: true });
      },
    };
  }
}
