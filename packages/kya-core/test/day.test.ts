import { describe, expect, it } from 'vitest';
import { dayOf, isTimeZone, loadConfig } from '../src/index.js';

describe('dayOf', () => {
  it('puts 14:59 UTC on the same JST day and 15:00 UTC on the next', () => {
    expect(dayOf('2026-12-03T14:59:59.999Z', 'Asia/Tokyo')).toBe('2026-12-03');
    expect(dayOf('2026-12-03T15:00:00.000Z', 'Asia/Tokyo')).toBe('2026-12-04');
    expect(dayOf(new Date('2026-12-03T15:00:00.000Z'), 'UTC')).toBe('2026-12-03');
  });
});

describe('config.dayTimeZone', () => {
  it('defaults to Asia/Tokyo and takes a valid KYA_DAY_TIME_ZONE', () => {
    expect(loadConfig({}).dayTimeZone).toBe('Asia/Tokyo');
    expect(loadConfig({ KYA_DAY_TIME_ZONE: 'UTC' }).dayTimeZone).toBe('UTC');
  });

  it('refuses a name that is not a time zone', () => {
    expect(isTimeZone('Mars/Olympus')).toBe(false);
    expect(() => loadConfig({ KYA_DAY_TIME_ZONE: 'Mars/Olympus' })).toThrow(/IANA time zone/);
  });
});
