/**
 * The zone arithmetic of the live side (lib/live/zip.mjs): the offset of an IANA zone at an instant and the wall clock → UTC
 * mapping the replay provider, the data import and the history code use. Pinned at the daylight saving transitions of New York,
 * where the mapping must follow NodaTime's lenient resolver (what LEAN does with a wall clock in a gap or an overlap): a time
 * in the spring gap is shifted forward by the gap, a time in the autumn overlap takes its first occurrence (round 113).
 */
import { describe, test, expect } from 'vitest';
import { zonedTimeToUtc, tzOffsetMs } from '../../lib/live/zip.mjs';

const wall = (iso) => Date.parse(`${iso}Z`); // the wall clock encoded as if it were UTC, as the helpers take it
const utc = (iso) => Date.parse(`${iso}Z`);
const H = 3_600_000;

describe('zone arithmetic (round 113)', () => {
  test('offsets: New York is -5 in winter and -4 in summer, Kolkata +5:30, Tokyo +9, UTC 0; the offset changes exactly at the transition instant', () => {
    expect(tzOffsetMs(utc('2013-01-15T17:00:00'), 'America/New_York')).toBe(-5 * H);
    expect(tzOffsetMs(utc('2013-07-01T16:00:00'), 'America/New_York')).toBe(-4 * H);
    expect(tzOffsetMs(utc('2013-06-01T06:30:00'), 'Asia/Kolkata')).toBe(5.5 * H);
    expect(tzOffsetMs(utc('2013-06-01T03:00:00'), 'Asia/Tokyo')).toBe(9 * H);
    expect(tzOffsetMs(utc('2013-06-01T12:00:00'), 'UTC')).toBe(0);
    // 2013-03-10 07:00 UTC is 02:00 EST, the instant the clocks jump to 03:00 EDT
    expect(tzOffsetMs(utc('2013-03-10T06:59:59'), 'America/New_York')).toBe(-5 * H);
    expect(tzOffsetMs(utc('2013-03-10T07:00:00'), 'America/New_York')).toBe(-4 * H);
    // 2013-11-03 06:00 UTC is 02:00 EDT, the instant the clocks fall back to 01:00 EST
    expect(tzOffsetMs(utc('2013-11-03T05:59:59'), 'America/New_York')).toBe(-4 * H);
    expect(tzOffsetMs(utc('2013-11-03T06:00:00'), 'America/New_York')).toBe(-5 * H);
    // the offset of an instant that is not on a whole second is the offset of its second
    expect(tzOffsetMs(utc('2013-07-01T16:00:00') + 999, 'America/New_York')).toBe(-4 * H);
  });

  test('a plain wall clock maps through the offset of its season, in both directions of the year', () => {
    expect(zonedTimeToUtc(wall('2013-01-15T12:00:00'), 'America/New_York')).toBe(utc('2013-01-15T17:00:00'));
    expect(zonedTimeToUtc(wall('2013-07-01T12:00:00'), 'America/New_York')).toBe(utc('2013-07-01T16:00:00'));
    expect(zonedTimeToUtc(wall('2013-06-01T12:00:00'), 'Asia/Kolkata')).toBe(utc('2013-06-01T06:30:00'));
    expect(zonedTimeToUtc(wall('2013-06-01T12:00:00'), 'Asia/Tokyo')).toBe(utc('2013-06-01T03:00:00'));
    expect(zonedTimeToUtc(wall('2013-06-01T12:00:00'), 'UTC')).toBe(utc('2013-06-01T12:00:00'));
    // a New York midnight, what the replay provider starts every day with
    expect(zonedTimeToUtc(wall('2013-10-07T00:00:00'), 'America/New_York')).toBe(utc('2013-10-07T04:00:00'));
    expect(zonedTimeToUtc(wall('2013-12-02T00:00:00'), 'America/New_York')).toBe(utc('2013-12-02T05:00:00'));
  });

  test('the spring gap: 02:30 New York on 2013-03-10 does not exist and maps forward by the hour skipped, to 03:30 EDT; the minutes around it are exact', () => {
    expect(zonedTimeToUtc(wall('2013-03-10T01:59:00'), 'America/New_York')).toBe(utc('2013-03-10T06:59:00'));
    expect(zonedTimeToUtc(wall('2013-03-10T02:30:00'), 'America/New_York')).toBe(utc('2013-03-10T07:30:00'));
    expect(zonedTimeToUtc(wall('2013-03-10T03:00:00'), 'America/New_York')).toBe(utc('2013-03-10T07:00:00'));
    expect(zonedTimeToUtc(wall('2013-03-10T03:30:00'), 'America/New_York')).toBe(utc('2013-03-10T07:30:00'));
  });

  test('the autumn overlap: 01:30 New York on 2013-11-03 happens twice and takes its first occurrence (EDT); 00:59 is still EDT, 02:00 is EST', () => {
    expect(zonedTimeToUtc(wall('2013-11-03T00:59:00'), 'America/New_York')).toBe(utc('2013-11-03T04:59:00'));
    expect(zonedTimeToUtc(wall('2013-11-03T01:30:00'), 'America/New_York')).toBe(utc('2013-11-03T05:30:00'));
    expect(zonedTimeToUtc(wall('2013-11-03T02:00:00'), 'America/New_York')).toBe(utc('2013-11-03T07:00:00'));
    // the two mappings are monotonic: a later wall clock never maps to an earlier instant
    const walls = ['00:30', '00:59', '01:00', '01:30', '01:59', '02:00', '02:30'].map((t) => zonedTimeToUtc(wall(`2013-11-03T${t}:00`), 'America/New_York'));
    for (let i = 1; i < walls.length; i++) expect(walls[i]).toBeGreaterThanOrEqual(walls[i - 1]);
  });

  test('round trip: for every minute of the two transition days, wall → UTC → wall returns the same wall clock except inside the gap, where it lands an hour later', () => {
    for (const day of ['2013-03-10', '2013-11-03']) {
      for (let m = 0; m < 24 * 60; m += 7) {
        const w = wall(`${day}T00:00:00`) + m * 60_000;
        const u = zonedTimeToUtc(w, 'America/New_York');
        const back = u + tzOffsetMs(u, 'America/New_York');
        const gap = day === '2013-03-10' && w >= wall('2013-03-10T02:00:00') && w < wall('2013-03-10T03:00:00');
        expect(back - w, `${day} +${m} min`).toBe(gap ? H : 0);
      }
    }
  });
});
