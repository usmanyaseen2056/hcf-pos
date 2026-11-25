import { readFileSync } from 'node:fs';

/** The API version from apps/api/package.json (works from src/ and dist/). */
export const APP_VERSION: string = (
  JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
    version: string;
  }
).version;
