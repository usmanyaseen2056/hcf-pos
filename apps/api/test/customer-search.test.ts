/**
 * Customer search (2026-12-13) with 50,000 customers, the number in SRS §15:
 *  - exactly the same customers in the same order as the search it replaced, which is kept here;
 *  - fast for every kind of search.
 */
import { phoneDigits } from '@hcf/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CustomersService } from '../src/sales/customers.service.js';
import { APP_HEADER, signIn, startTestApp, type TestApp } from './support/app.js';
import { testDatabaseUrl, useOwnTestDatabase } from './support/test-database.js';

const CUSTOMERS = 50_000;
const sharedDatabase = testDatabaseUrl();
let t: TestApp;

const FIRST = `Sarah Mark Maria Mohammed Priya John Jean Aisha Liam Olivia Noah Emma Daniel Grace
  Harpreet Wei Chen Fatima Ahmed David Susan Karen Ashley Tyler Kyle Amanda José Zoë Ivan Olga Raj
  Simran Peter Paul Anna Hannah Marcus Martin Megan Michelle Omar Usman Yusuf Ken Kim Lee Anh Minh
  Robert Roberta`.split(/\s+/);
const LAST = `Thompson Lee Smith Singh Khan Nguyen Chen Wong Brown MacDonald McKenzie Miller Morris
  Martin Tremblay Gagnon Roy Patel Sharma Ali Hussain Johnson Williams Jones Garcia Martinez Andersen
  Anderson Olson Peterson Petersen Kowalski Ivanov Friesen Wiebe Dueck Gill Dhillon Sandhu Cardinal
  Crowfoot O'Brien O'Neil St._Pierre Côté Bélanger Campbell Stewart Wilson Taylor`
  .split(/\s+/)
  .map((n) => n.replace('_', ' '));

/** The search before 2026-12-13, word for word. */
async function oldSearch(q: string): Promise<string[]> {
  const term = q.trim().toLowerCase();
  const digits = phoneDigits(term);
  const like = term.replace(/[\\%_]/g, (ch) => `\\${ch}`);
  const rows = term
    ? await t.prisma.$queryRaw<{ id: string }[]>`
        WITH hits AS (
          SELECT id, 0 AS rank FROM "Customer"
          WHERE lower("firstName") LIKE ${`${like}%`} OR lower("lastName") LIKE ${`${like}%`}
            OR lower("firstName" || ' ' || coalesce("lastName",'')) LIKE ${`${like}%`}
          UNION ALL
          SELECT id, 1 FROM "Customer"
          WHERE (${digits.length >= 3} AND regexp_replace(coalesce(phone,''), '\\D', '', 'g') LIKE ${`%${digits}%`})
            OR (${term.length >= 3} AND lower(coalesce(email,'')) LIKE ${`%${like}%`})
          UNION ALL
          SELECT id, 2 FROM "Customer"
          WHERE ${term.length >= 3} AND (
            lower("firstName" || ' ' || coalesce("lastName",'')) LIKE ${`%${like}%`}
            OR similarity("firstName" || ' ' || coalesce("lastName",''), ${term}) > 0.3
            OR similarity("firstName", ${term}) > 0.3
            OR similarity(coalesce("lastName",''), ${term}) > 0.3)
        )
        SELECT c.id FROM (SELECT id, min(rank) AS rank FROM hits GROUP BY id) h
        JOIN "Customer" c ON c.id = h.id
        WHERE c."isActive" AND c."mergedIntoId" IS NULL AND c.type <> 'WALK_IN'
        ORDER BY h.rank, lower(c."firstName"), lower(coalesce(c."lastName",'')), c.id
        LIMIT 100`
    : await t.prisma.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Customer"
        WHERE "isActive" AND "mergedIntoId" IS NULL AND type <> 'WALK_IN'
        ORDER BY lower("firstName"), lower(coalesce("lastName",'')), id
        LIMIT 100`;
  return rows.map((r) => r.id);
}

beforeAll(async () => {
  await useOwnTestDatabase('customersearch');
  t = await startTestApp();
  // The same "random" customers every run: accents, no last name, no phone, odd characters,
  // inactive, merged and walk-in records. Every third last name is rare ("Smithqa").
  await t.prisma.$executeRaw`
    INSERT INTO "Customer" (id, "firstName", "lastName", phone, email, type, "isActive", "updatedAt")
    SELECT md5(g::text)::uuid,
      CASE WHEN g % 7 = 0 THEN upper(f) ELSE f END,
      CASE WHEN g % 40 = 0 THEN NULL
           WHEN g % 997 = 0 THEN l || ' 100%_\\'
           WHEN g % 3 = 0 THEN l || chr(97 + g % 26) || chr(97 + g / 26 % 26) ELSE l END,
      CASE WHEN g % 25 = 0 THEN NULL
           ELSE '(' || (ARRAY['403','587','825'])[1 + g % 3] || ') '
             || lpad((g * 7919 % 1000)::text, 3, '0') || '-' || lpad((g::bigint * 104729 % 10000)::text, 4, '0') END,
      CASE WHEN g % 2 = 0 THEN 'person' || g || '@example.com' END,
      (CASE WHEN g % 60 = 0 THEN 'WALK_IN' ELSE 'REGULAR' END)::"CustomerType",
      g % 50 <> 0, now()
    FROM (
      SELECT g, (${FIRST}::text[])[1 + g * 31 % ${FIRST.length}::int] f,
             (${LAST}::text[])[1 + g * 17 / 50 % ${LAST.length}::int] l
      FROM generate_series(1, ${CUSTOMERS}::int) g) x`;
  await t.prisma.$executeRaw`
    UPDATE "Customer" SET "mergedIntoId" = md5('1')::uuid
    WHERE id IN (SELECT md5(g::text)::uuid FROM generate_series(101, 5000, 101) g)`;
  await t.prisma.$executeRawUnsafe('ANALYZE "Customer"');
}, 120_000);
afterAll(async () => {
  await t.close();
  process.env.DATABASE_URL = sharedDatabase;
});

const TERMS = [
  ['nothing typed', ['', '   ']],
  ['one or two letters', ['m', 'M', 'sa', 'é', 'zz', "o'", '4']],
  ['names', ['mar', 'Sarah', 'sarah thompson', 'thompson sarah', 'st. pierre', 'lee', 'anh minh']],
  [
    'part of a name',
    ['ompso', 'dersen', 'ithq', 'n s', 'côt', 'josé', 'jose', 'BÉLANGER', "o'brien"],
  ],
  [
    'spelling mistakes',
    ['smiht', 'thomson', 'micheal', 'andersson', 'sarah tompson', 'harprit gil'],
  ],
  [
    'rare or unknown',
    ['smithqa', 'kowalskibb', 'xyzzy', 'qqq', 'a very long name nobody has at all'],
  ],
  ['phone', ['403', '555-7003', '(587) 91', '4035', '587 838', '0000', '1 403 919', '12']],
  ['email', ['person42', 'person4242@example.com', '@example', 'EXAMPLE.COM', 'n49998@']],
  ['odd characters', ['%', '_', '100%', '%_\\', '\\', "'; --", 'a%b', '100%_\\', '  mar  ', '---']],
] as const;

describe('customer search with 50,000 customers', () => {
  it.each(TERMS)(
    '%s: the same customers in the same order as before',
    async (_kind, terms) => {
      for (const term of terms) {
        const now = (await t.app.get(CustomersService).search(term)).map((c) => c.id);
        expect(now, `search "${term}"`).toEqual(await oldSearch(term));
      }
    },
    120_000,
  );

  it('the comparison covers full, short and empty lists', async () => {
    const count = async (term: string) => (await oldSearch(term)).length;
    expect(await count('mar')).toBe(100);
    expect(await count('xyzzy')).toBe(0);
    const few = await count('person4242@example.com');
    expect(few).toBeGreaterThan(0);
    expect(few).toBeLessThan(100);
  });

  it('every search answers in well under a second', async () => {
    const ayesha = t.browser();
    await signIn(ayesha, 'ayesha', 'ayesha123');
    const slow: string[] = [];
    let worst = 0;
    for (const [kind, term] of TERMS.flatMap(([k, terms]) => terms.map((x) => [k, x] as const))) {
      let best = Infinity;
      for (let i = 0; i < 3; i++) {
        const started = performance.now();
        const r = await ayesha
          .get(`/api/customers?search=${encodeURIComponent(term)}`)
          .set(APP_HEADER);
        best = Math.min(best, performance.now() - started);
        expect(r.status).toBe(200);
      }
      worst = Math.max(worst, best);
      // Only signs, no letters ("---"): no index can help. The shop's limit is 1 second (SRS §15).
      if (best > (kind === 'odd characters' ? 1000 : 500))
        slow.push(`"${term}" ${best.toFixed(0)} ms`);
    }
    console.log(`slowest customer search: ${worst.toFixed(0)} ms`);
    expect(slow).toEqual([]);
  }, 120_000);
});
