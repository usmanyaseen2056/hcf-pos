import { testDatabaseUrl } from './test-database.js';

// Every test worker talks to the test database, never to the one with your sample data.
process.env.DATABASE_URL = testDatabaseUrl();
