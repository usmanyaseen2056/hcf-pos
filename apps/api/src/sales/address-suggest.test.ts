import { describe, expect, it } from 'vitest';
import { suggestAddresses, suggestUrl, toSuggestions } from './address-suggest.js';

const BASE = 'https://photon.komoot.io';

const place = (p: Record<string, string>) => ({ properties: { countrycode: 'CA', ...p } });

/** Photon's answer for "123 Main"-type searches: mixed towns, provinces and countries. */
const answer = {
  features: [
    place({ housenumber: '123', street: 'Main Street', city: 'Winnipeg', state: 'Manitoba' }),
    { properties: { countrycode: 'MT', housenumber: '123', street: 'Triq il-Kbira' } },
    place({ housenumber: '123', street: 'Main Street', city: 'Acme', state: 'Alberta' }),
    { properties: { countrycode: 'US', housenumber: '123', street: 'Main St', state: 'Montana' } },
    place({
      housenumber: '123',
      street: 'Main Street NE',
      city: 'Calgary',
      state: 'Alberta',
      postcode: 'T2E 0A1',
    }),
    place({
      housenumber: '123',
      street: 'Main Street',
      city: 'Penticton',
      state: 'British Columbia',
    }),
  ],
};

const fakeFetch = (body: unknown, ok = true) =>
  (() => Promise.resolve({ ok, json: () => Promise.resolve(body) })) as unknown as typeof fetch;

describe('address suggestions', () => {
  it('asks Photon for Canada only, near Calgary', () => {
    const url = suggestUrl(BASE, '123 Main');
    expect(url.origin + url.pathname).toBe('https://photon.komoot.io/api/');
    expect(url.searchParams.get('q')).toBe('123 Main');
    expect(url.searchParams.get('countrycode')).toBe('CA');
    expect(url.searchParams.get('lat')).toBe('51.0447');
    expect(url.searchParams.get('lon')).toBe('-114.0719');
  });

  it('puts Calgary first, then Alberta, then the rest of Canada; drops other countries', async () => {
    const r = await suggestAddresses(BASE, '123 Main', fakeFetch(answer));
    expect(r.enabled).toBe(true);
    expect(r.offline).toBeUndefined();
    expect(r.attribution).toBe('© OpenStreetMap contributors');
    expect(r.suggestions).toEqual([
      { line1: '123 Main Street NE', city: 'Calgary', province: 'AB', postalCode: 'T2E 0A1' },
      { line1: '123 Main Street', city: 'Acme', province: 'AB', postalCode: '' },
      { line1: '123 Main Street', city: 'Winnipeg', province: 'MB', postalCode: '' },
      { line1: '123 Main Street', city: 'Penticton', province: 'BC', postalCode: '' },
    ]);
  });

  it('shows the same address once', () => {
    const twice = place({
      housenumber: '123',
      street: '1st Avenue',
      city: 'Spruce Grove',
      state: 'Alberta',
    });
    expect(toSuggestions([twice, twice])).toHaveLength(1);
  });

  it('shows at most five', () => {
    const many = Array.from({ length: 9 }, (_, i) =>
      place({ housenumber: String(i), street: 'Centre Street', city: 'Calgary', state: 'Alberta' }),
    );
    expect(toSuggestions(many)).toHaveLength(5);
  });

  it('no internet: says offline, no suggestions, never throws (the address is typed by hand)', async () => {
    const down = (() => Promise.reject(new TypeError('fetch failed'))) as unknown as typeof fetch;
    await expect(suggestAddresses(BASE, '123 Main', down)).resolves.toEqual({
      enabled: true,
      offline: true,
      suggestions: [],
    });
    await expect(suggestAddresses(BASE, '123 Main', fakeFetch({}, false))).resolves.toEqual({
      enabled: true,
      offline: true,
      suggestions: [],
    });
  });

  it('off when no URL is set; nothing asked for fewer than 4 letters', async () => {
    const never = (() =>
      Promise.reject(new Error('must not be called'))) as unknown as typeof fetch;
    expect(await suggestAddresses(undefined, '123 Main', never)).toEqual({
      enabled: false,
      suggestions: [],
    });
    expect(await suggestAddresses(BASE, '12 ', never)).toEqual({ enabled: true, suggestions: [] });
  });
});
