import { describe, expect, it } from 'vitest';

import { dateKeysBetween, dayOrder, planDaySync } from '@/lib/trip-day-sync';

const day = (id: number, dateKey: string | null, dayNumber = id) => ({ id, dateKey, dayNumber });
const days = [day(1, '2026-12-01'), day(2, '2026-12-02'), day(3, '2026-12-03'), day(4, '2026-12-04')];
const before = { start: '2026-12-01', end: '2026-12-04' };

describe('dateKeysBetween', () => {
  it('lists every date inclusive, and nothing for a missing or backwards range', () => {
    expect(dateKeysBetween('2026-12-30', '2027-01-02')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
    expect(dateKeysBetween(null, '2026-12-01')).toEqual([]);
    expect(dateKeysBetween('2026-12-05', '2026-12-01')).toEqual([]);
  });

  it('reads stored UTC-midnight dates', () => {
    expect(dateKeysBetween(new Date('2026-12-01T00:00:00Z'), new Date('2026-12-02T00:00:00Z'))).toEqual(['2026-12-01', '2026-12-02']);
  });
});

describe('planDaySync', () => {
  it('removes the days a shorter trip no longer covers', () => {
    const plan = planDaySync({ days, before, after: { start: '2026-12-02', end: '2026-12-03' } });
    expect(plan?.remove.map((d) => d.id)).toEqual([1, 4]);
    expect(plan?.add).toEqual([]);
  });

  it('adds the dates a longer trip gained', () => {
    const plan = planDaySync({ days, before, after: { start: '2026-11-30', end: '2026-12-06' } });
    expect(plan?.remove).toEqual([]);
    expect(plan?.add).toEqual(['2026-11-30', '2026-12-05', '2026-12-06']);
  });

  it('shifts a trip: drops the old days and adds the new ones', () => {
    const plan = planDaySync({ days, before, after: { start: '2026-12-03', end: '2026-12-06' } });
    expect(plan?.remove.map((d) => d.id)).toEqual([1, 2]);
    expect(plan?.add).toEqual(['2026-12-05', '2026-12-06']);
  });

  it('does not bring back a middle day someone deleted', () => {
    const gap = days.filter((d) => d.id !== 2);
    const plan = planDaySync({ days: gap, before, after: { start: '2026-12-01', end: '2026-12-05' } });
    expect(plan?.add).toEqual(['2026-12-05']);
  });

  it('gives a trip that had no dates every day', () => {
    const plan = planDaySync({ days: [], before: { start: null, end: null }, after: { start: '2026-12-01', end: '2026-12-02' } });
    expect(plan?.add).toEqual(['2026-12-01', '2026-12-02']);
  });

  it('leaves undated days and unchanged or cleared dates alone', () => {
    const withUndated = [...days, day(5, null)];
    expect(planDaySync({ days: withUndated, before, after: before })).toBeNull();
    expect(planDaySync({ days: withUndated, before, after: { start: null, end: null } })).toBeNull();
    const plan = planDaySync({ days: withUndated, before, after: { start: '2026-12-01', end: '2026-12-02' } });
    expect(plan?.remove.map((d) => d.id)).toEqual([3, 4]);
  });
});

describe('dayOrder', () => {
  it('orders dated days by date, then undated ones', () => {
    const ordered = dayOrder([day(1, null, 1), day(2, '2026-12-03', 2), day(3, '2026-12-01', 3)]);
    expect(ordered.map((d) => d.id)).toEqual([3, 2, 1]);
  });
});
