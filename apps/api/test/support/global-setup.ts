import { recreateTestDatabase } from './test-database.js';

/** Runs once before all API tests: a fresh, fully migrated test database. */
export default async function setup(): Promise<void> {
  await recreateTestDatabase();
}
