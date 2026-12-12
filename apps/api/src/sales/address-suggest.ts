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

/**
 * Canadian results only, no repeats; Calgary first, then the rest of Alberta, then the rest of
 * Canada.
 */
export function toSuggestions(features: { properties?: Properties }[], max = 5) {
  const rank = (s: AddressSuggestion) =>
    s.city.toLowerCase() === 'calgary' ? 0 : s.province === 'AB' ? 1 : 2;
  return features
    .map((f) => f.properties ?? {})
    .filter((p) => p.countrycode?.toUpperCase() === 'CA' || p.country === 'Canada')
    .map((p) => {
      const state = (p.state ?? '').trim();
      return {
        line1: [p.housenumber, p.street ?? p.name].filter(Boolean).join(' '),
        city: p.city ?? p.town ?? p.village ?? '',
        province:
          Object.entries(PROVINCES).find(([n]) => n.toLowerCase() === state.toLowerCase())?.[1] ??
          state.slice(0, 2).toUpperCase(),
        postalCode: p.postcode ?? '',
      };
    })
    .filter((s) => s.line1)
    .filter((s, i, all) => all.findIndex((o) => JSON.stringify(o) === JSON.stringify(s)) === i)
    .map((s, i) => ({ s, i }))
    .sort((a, b) => rank(a.s) - rank(b.s) || a.i - b.i)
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
      suggestions: toSuggestions(data.features ?? []),
      attribution: '© OpenStreetMap contributors',
    };
  } catch {
    return { enabled: true, offline: true, suggestions: [] };
  }
}
