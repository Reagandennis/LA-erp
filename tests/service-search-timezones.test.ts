import { describe, expect, it } from 'vitest';

import { SERVICE_COUNTRIES, countryTimeZone, matchesSearch } from '@/lib/service-catalog';
import { isValidTimeZone } from '@/lib/zoned-time';

describe('matchesSearch', () => {
  const fields = ['Airport Transfer - SUV Executive - Nairobi (NBO)', 'KEN-TRN-SUV-EXE-NBO', 'Vendor X'];

  it('matches every word in any order, case-insensitively', () => {
    expect(matchesSearch(fields, 'nbo suv')).toBe(true);
    expect(matchesSearch(fields, '  Executive   vendor ')).toBe(true);
  });

  it('fails when one word is missing', () => {
    expect(matchesSearch(fields, 'suv lagos')).toBe(false);
  });

  it('matches everything for an empty search and ignores missing fields', () => {
    expect(matchesSearch([null, undefined], '')).toBe(true);
    expect(matchesSearch([null, 'Meet and greet'], 'greet')).toBe(true);
  });
});

describe('countryTimeZone', () => {
  it('knows a valid zone for every service country', () => {
    for (const country of SERVICE_COUNTRIES) {
      const zone = countryTimeZone(country);
      expect(zone && isValidTimeZone(zone)).toBeTruthy();
    }
    expect(countryTimeZone('Nigeria')).toBe('Africa/Lagos');
  });

  it('is null for an unknown or missing country', () => {
    expect(countryTimeZone('Atlantis')).toBeNull();
    expect(countryTimeZone(null)).toBeNull();
  });
});
