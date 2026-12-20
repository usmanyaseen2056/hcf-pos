/** The tests never reach Google, even when the root .env holds real Google Drive keys. */
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

describe('Google Drive in the tests', () => {
  it('uses a folder, never Google, and never the keys from .env', () => {
    const c = loadConfig();
    expect(c.DRIVE_MODE).toBe('folder');
    expect(c.DRIVE_FOLDER).toMatch(/test-drive$/);
    // Only "empty or not": a failure must never print a key.
    expect(!c.GOOGLE_CLIENT_ID, 'GOOGLE_CLIENT_ID is empty in tests').toBe(true);
    expect(!c.GOOGLE_CLIENT_SECRET, 'GOOGLE_CLIENT_SECRET is empty in tests').toBe(true);
  });
});
