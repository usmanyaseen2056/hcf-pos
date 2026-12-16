import { describe, expect, it } from 'vitest';
import {
  cleanPostalCode,
  suggestAddresses,
  suggestUrl,
  toSuggestions,
  typedHouseNumber,
} from './address-suggest.js';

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

  describe('postal code accuracy (owner 2026-12-16)', () => {
    const calgary = { city: 'Calgary', state: 'Alberta' };

    it('a piece of the street (no house number): no guessed code, the typed number is kept', () => {
      // What Photon answers for "1001 Macleod Trail SE": five street pieces, five codes.
      const pieces = ['T2G 0R7', 'T2G 2M7', 'T2G 2M1', 'T2G 5R1'].map((postcode) =>
        place({ osm_key: 'highway', street: 'Macleod Trail SE', ...calgary, postcode }),
      );
      expect(toSuggestions(pieces, '1001 Macleod Trail SE')).toEqual([
        { line1: '1001 Macleod Trail SE', city: 'Calgary', province: 'AB', postalCode: '' },
      ]);
    });

    it('a typed number is a house number only on the street typed after it', () => {
      const street = place({ osm_key: 'highway', name: '4 Avenue SW', ...calgary });
      const other = place({ osm_key: 'highway', name: '17 Avenue SW', ...calgary });
      expect(toSuggestions([street, other], '4 Ave SW').map((s) => s.line1)).toEqual([
        '4 Avenue SW',
        '17 Avenue SW',
      ]);
      expect(toSuggestions([street], '220 4 Ave SW')[0]!.line1).toBe('220 4 Avenue SW');
      // The street typed comes before the ones the map adds ("8 Ave SE Calgary").
      const eight = place({ osm_key: 'highway', name: '8 Avenue SE', ...calgary });
      const ogden = place({ osm_key: 'highway', name: 'Ogden Road SE', ...calgary });
      expect(toSuggestions([ogden, eight], '8th Ave SE, Calgary')[0]!.line1).toBe('8 Avenue SE');
      expect(typedHouseNumber('10 10th St NW', '10 Street NW')).toBe('10');
      expect(typedHouseNumber('1001 Mac', 'Macleod Trail SE')).toBe('1001');
      expect(typedHouseNumber('12B Elm St', 'Elm Street')).toBe('12B');
      expect(typedHouseNumber('12 Elm St')).toBe('12');
      expect(typedHouseNumber('Macleod Trail')).toBeNull();
      expect(typedHouseNumber('1001')).toBeNull();
      expect(typedHouseNumber('4 Ave', '')).toBeNull();
    });

    it('"Avenue" and "Ave" are the same address: shown once', () => {
      const at = (street: string) =>
        place({ osm_key: 'shop', housenumber: '1632', street, ...calgary, postcode: 'T2N 1M7' });
      expect(toSuggestions([at('14 Ave NW'), at('14 Avenue NW'), at('14 Avenue N.W.')])).toEqual([
        { line1: '1632 14 Ave NW', city: 'Calgary', province: 'AB', postalCode: 'T2N 1M7' },
      ]);
    });

    it('the same address seen several times: the building’s own code, not the post office’s', () => {
      const at = (osm_key: string, postcode: string) =>
        place({ osm_key, housenumber: '100', street: 'Anderson Road SE', ...calgary, postcode });
      const mall = [
        at('shop', 'T2J 3V1'),
        at('amenity', 'T2J 3V0'), // the post office inside
        at('amenity', 'T2J 3V0'),
        at('building', 'T2J 3V1'),
      ];
      expect(toSuggestions(mall, '100 Anderson Rd SE')).toEqual([
        { line1: '100 Anderson Road SE', city: 'Calgary', province: 'AB', postalCode: 'T2J 3V1' },
      ]);
      // No home or building among them: the code most of them give.
      expect(toSuggestions(mall.slice(0, 3))[0]!.postalCode).toBe('T2J 3V0');
    });

    it('the house number and street that were typed come first', () => {
      const house = (housenumber: string, street: string) =>
        place({ osm_key: 'building', housenumber, street, ...calgary, postcode: 'T2S 0M4' });
      const r = toSuggestions(
        [house('220', '26 Avenue SW'), house('22', '4 Avenue SW'), house('220', '4 Avenue SW')],
        '220 4 Ave SW',
      );
      expect(r.map((s) => s.line1)).toEqual([
        '220 4 Avenue SW',
        '220 26 Avenue SW',
        '22 4 Avenue SW',
      ]);
    });

    it('only full Canadian codes of the right province; written A1A 1A1', () => {
      expect(cleanPostalCode('t2g0r7', 'AB')).toBe('T2G 0R7');
      expect(cleanPostalCode(' T2G  0R7 ', 'AB')).toBe('T2G 0R7');
      expect(cleanPostalCode('T2G', 'AB')).toBe(''); // only the first half
      expect(cleanPostalCode('V5K 0A1', 'AB')).toBe(''); // a BC code in Alberta
      expect(cleanPostalCode('V5K 0A1', 'BC')).toBe('V5K 0A1');
      expect(cleanPostalCode('T2D 0A1', 'AB')).toBe(''); // no D, F, I, O, Q, U
      expect(cleanPostalCode('W1A 1A1', '')).toBe(''); // no W or Z first
      expect(cleanPostalCode('90210', 'AB')).toBe('');
      expect(cleanPostalCode(undefined, 'AB')).toBe('');
      expect(cleanPostalCode('K1A 0B1', 'XX')).toBe('K1A 0B1'); // unknown province: format only
      const wrong = place({ housenumber: '5', street: 'Elm St', ...calgary, postcode: 'V5K 0A1' });
      expect(toSuggestions([wrong])[0]!.postalCode).toBe('');
    });
  });
});
