/**
 * Address suggestions from a Photon-type service (SRS 21). Optional and internet-only: when the
 * service cannot be reached, the answer says "offline" and the address is simply typed by hand.
 */

/** Calgary city centre: suggestions near the shop come first. */
const CALGARY = { lat: '51.0447', lon: '-114.0719' };

export interface AddressSuggestion {
  line1: string;
  city: string;
  province: string;
  postalCode: string;
}

export interface SuggestResult {
  enabled: boolean;
  offline?: boolean;
  suggestions: AddressSuggestion[];
  attribution?: string;
}

/** Canada only (countrycode=CA), biased to Calgary; more results than shown, for our own sort. */
export function suggestUrl(base: string, text: string): URL {
  const url = new URL('/api/', base);
  url.searchParams.set('q', text);
  url.searchParams.set('limit', '15');
  url.searchParams.set('lang', 'en');
  url.searchParams.set('countrycode', 'CA');
  url.searchParams.set('lat', CALGARY.lat);
  url.searchParams.set('lon', CALGARY.lon);
  url.searchParams.set('zoom', '12');
  url.searchParams.set('location_bias_scale', '0.1');
  return url;
}

const PROVINCES: Record<string, string> = {
  Alberta: 'AB',
  'British Columbia': 'BC',
  Manitoba: 'MB',
  'New Brunswick': 'NB',
  'Newfoundland and Labrador': 'NL',
  'Northwest Territories': 'NT',
  'Nova Scotia': 'NS',
  Nunavut: 'NU',
  Ontario: 'ON',
  'Prince Edward Island': 'PE',
  Quebec: 'QC',
  Québec: 'QC',
  Saskatchewan: 'SK',
  Yukon: 'YT',
};

type Properties = Record<string, string | undefined>;

/** The first letter(s) a postal code may start with, per province (Canada Post). */
const POSTAL_FIRST: Record<string, string> = {
  NL: 'A',
  NS: 'B',
  PE: 'C',
  NB: 'E',
  QC: 'GHJ',
  ON: 'KLMNP',
  MB: 'R',
  SK: 'S',
  AB: 'T',
  BC: 'V',
  NT: 'X',
  NU: 'X',
  YT: 'Y',
};

/**
 * A full Canadian postal code written "A1A 1A1", or '' when the map's code is only part of one,
 * not a real code, or belongs to another province (owner 2026-12-16: wrong codes were filled in).
 */
export function cleanPostalCode(raw: string | undefined, province: string): string {
  const m = /^([A-Z]\d[A-Z])\s*(\d[A-Z]\d)$/.exec((raw ?? '').trim().toUpperCase());
  if (!m) return '';
  const [, first, last] = m as unknown as [string, string, string];
  if (/[DFIOQU]/.test(first + last) || /^[WZ]/.test(first)) return '';
  const allowed = POSTAL_FIRST[province];
  return allowed && !allowed.includes(first[0]!) ? '' : `${first} ${last}`;
}

/**
 * The house number the person typed ("1001 Macleod Trail" → "1001"), or null. It is kept only on
 * the street that was typed after it: "4 Ave SW" is 4 Avenue, not house 4 on 17 Avenue.
 */
export function typedHouseNumber(typed: string, street?: string): string | null {
  const [first, second] = typed.trim().split(/\s+/);
  if (!first || !/^\d+[A-Za-z]?$/.test(first) || !second) return null;
  if (street === undefined) return first;
  const word = (w = '') => w.toLowerCase().replace(/^(\d+)(st|nd|rd|th)$/, '$1');
  const streetWord = word(street.trim().split(/\s+/)[0]);
  return streetWord.length > 0 && streetWord.startsWith(word(second)) ? first : null;
}

const SHORT: Record<string, string> = {
  avenue: 'ave',
  street: 'st',
  road: 'rd',
  drive: 'dr',
  boulevard: 'blvd',
  crescent: 'cres',
  court: 'crt',
  place: 'pl',
  trail: 'tr',
  close: 'cl',
  terrace: 'terr',
  gardens: 'gdns',
  heights: 'hts',
  park: 'pk',
  point: 'pt',
  square: 'sq',
  circle: 'cir',
  lane: 'ln',
  gate: 'gt',
  way: 'way',
};
/** "1632 14 Avenue NW" and "1632 14 Ave NW" are the same address. */
const plainWords = (text: string) =>
  text
    .toLowerCase()
    .replace(/\./g, '')
    .replace(/,/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => SHORT[w] ?? w.replace(/^(\d+)(st|nd|rd|th)$/, '$1'))
    .join(' ');
const sameAddress = (s: AddressSuggestion) =>
  [plainWords(s.line1), s.city.toLowerCase(), s.province].join('|');
/** What was typed, without the town or province at the end ("8 Ave SE Calgary AB" → "8 ave se"). */
const typedStreet = (typed: string) =>
  plainWords(typed)
    .replace(/(\s(calgary|alberta|ab|canada))+$/, '')
    .trim();

/** Map points that are a home or a building (their postal code is the address's own). */
const isPlainAddress = (p: Properties) => p.osm_key === 'building' || p.osm_key === 'place';

/**
 * Canadian results only, one row per address; Calgary first, then the rest of Alberta, then the
 * rest of Canada, and in each the house number and street the person typed first, then the rows
 * that start as typed. Accuracy (owner 2026-12-16):
 * - a map point without a house number is a piece of the street: its postal code is a guess, so it
 *   is left for the person to type, and the house number they typed is kept;
 * - the same address seen several times (a mall, a post office in it …) gets the postal code of the
 *   home or building itself, else the one most of them give;
 * - a code that is not a full Canadian code of that province is left empty.
 */
export function toSuggestions(features: { properties?: Properties }[], typed = '', max = 5) {
  const rows = new Map<
    string,
    { s: AddressSuggestion; at: number; close: number; codes: { code: string; plain: boolean }[] }
  >();
  features
    .map((f) => f.properties ?? {})
    .filter((p) => p.countrycode?.toUpperCase() === 'CA' || p.country === 'Canada')
    .forEach((p, at) => {
      const state = (p.state ?? '').trim();
      const province =
        Object.entries(PROVINCES).find(([n]) => n.toLowerCase() === state.toLowerCase())?.[1] ??
        state.slice(0, 2).toUpperCase();
      const street = (p.street ?? p.name ?? '').trim();
      if (!street) return;
      const typedNumber = typedHouseNumber(typed, street);
      const number = p.housenumber?.trim() || typedNumber;
      const s: AddressSuggestion = {
        line1: [number, street].filter(Boolean).join(' '),
        city: p.city ?? p.town ?? p.village ?? '',
        province,
        postalCode: '',
      };
      const key = sameAddress(s);
      const row = rows.get(key) ?? {
        s,
        at,
        // 0: the house number and street typed; 1: starts as typed; 2: the rest.
        close:
          typedNumber && number?.toLowerCase() === typedNumber.toLowerCase()
            ? 0
            : typedStreet(typed) && plainWords(s.line1).startsWith(typedStreet(typed))
              ? 1
              : 2,
        codes: [],
      };
      rows.set(key, row);
      const code = p.housenumber?.trim() ? cleanPostalCode(p.postcode, province) : '';
      if (code) row.codes.push({ code, plain: isPlainAddress(p) });
    });
  const rank = (s: AddressSuggestion) =>
    s.city.toLowerCase() === 'calgary' ? 0 : s.province === 'AB' ? 1 : 2;
  return [...rows.values()]
    .map((r) => {
      const pool = r.codes.some((c) => c.plain) ? r.codes.filter((c) => c.plain) : r.codes;
      const count = (code: string) => pool.filter((c) => c.code === code).length;
      const best = pool.reduce<string>((b, c) => (count(c.code) > count(b) ? c.code : b), '');
      return { ...r, s: { ...r.s, postalCode: best } };
    })
    .sort((a, b) => rank(a.s) - rank(b.s) || a.close - b.close || a.at - b.at)
    .map(({ s }) => s)
    .slice(0, max);
}

export async function suggestAddresses(
  base: string | undefined,
  q: string | undefined,
  fetcher: typeof fetch = fetch,
): Promise<SuggestResult> {
  const text = (q ?? '').trim().slice(0, 120);
  if (!base) return { enabled: false, suggestions: [] };
  if (text.length < 4) return { enabled: true, suggestions: [] };
  try {
    const res = await fetcher(suggestUrl(base, text), { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return { enabled: true, offline: true, suggestions: [] };
    const data = (await res.json()) as { features?: { properties?: Properties }[] };
    return {
      enabled: true,
      suggestions: toSuggestions(data.features ?? [], text),
      attribution: '© OpenStreetMap contributors',
    };
  } catch {
    return { enabled: true, offline: true, suggestions: [] };
  }
}
