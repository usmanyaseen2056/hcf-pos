import { fileURLToPath } from 'node:url';
import { afterAll, vi } from 'vitest';
import { testDatabaseUrl } from './test-database.js';

// Every test worker talks to the test database, never to the one with your sample data.
process.env.DATABASE_URL = testDatabaseUrl();

// Uploaded files (logo, product photos) of the tests go to apps/api/test-data, never to your data folder.
process.env.DATA_DIR = fileURLToPath(new URL('../../test-data', import.meta.url));

// Google Drive: the tests never reach Google. Files go to apps/api/test-drive, and the real
// GOOGLE_CLIENT_ID / _SECRET in the root .env stay unread (set here first, so .env cannot fill them).
process.env.DRIVE_MODE = 'folder';
process.env.DRIVE_FOLDER = fileURLToPath(new URL('../../test-drive', import.meta.url));
process.env.GOOGLE_CLIENT_ID = '';
process.env.GOOGLE_CLIENT_SECRET = '';

// The test clock moves JavaScript's Date (support/app.ts); give the real time back after each file.
afterAll(() => {
  vi.useRealTimers();
});
