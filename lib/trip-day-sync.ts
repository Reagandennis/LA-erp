/**
 * Keeping a trip's itinerary days in step with its dates when someone edits
 * the start or end. Client-safe and pure: the trip form uses it to warn before
 * saving, and lib/trips.ts applies it.
 *
 * - A dated day that falls outside the new range is removed. Its events are
 *   not lost: they drop into the Unscheduled tray (the event's day link is
 *   SetNull). Its shift and odometer lines go with it.
 * - Each date the new range gained (dates that weren't in the old range) gets
 *   a fresh day. A day someone deleted from the middle of an unchanged span is
 *   not brought back.
 * - Days without a date are left alone.
 */

const DAY_MS = 86_400_000;
const MAX_DAYS = 366;

function dayKey(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  const date = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
}

/** Every "YYYY-MM-DD" from start to end inclusive; empty unless both are set and in order. */
export function dateKeysBetween(start: string | Date | null | undefined, end: string | Date | null | undefined): string[] {
  const from = dayKey(start);
  const to = dayKey(end);
  if (!from || !to || to < from) return [];
  const keys: string[] = [];
  for (let at = Date.parse(`${from}T00:00:00Z`); keys.length < MAX_DAYS; at += DAY_MS) {
    const key = new Date(at).toISOString().slice(0, 10);
    if (key > to) break;
    keys.push(key);
  }
  return keys;
}

export interface DaySyncPlan<Day> {
  /** Dated days outside the new range. */
  remove: Day[];
  /** New dates to add a day for, in order. */
  add: string[];
}

/**
 * What changing the trip's dates does to its days. Null when the dates didn't
 * change, or either new date is missing (then the days are left as they are).
 */
export function planDaySync<Day extends { dateKey: string | null }>(params: {
  days: readonly Day[];
  before: { start: string | Date | null | undefined; end: string | Date | null | undefined };
  after: { start: string | Date | null | undefined; end: string | Date | null | undefined };
}): DaySyncPlan<Day> | null {
  const { before, after } = params;
  const newKeys = dateKeysBetween(after.start, after.end);
  if (newKeys.length === 0) return null;
  if (dayKey(before.start) === dayKey(after.start) && dayKey(before.end) === dayKey(after.end)) return null;

  const inNew = new Set(newKeys);
  const inOld = new Set(dateKeysBetween(before.start, before.end));
  const remove = params.days.filter((day) => day.dateKey !== null && !inNew.has(day.dateKey));
  const present = new Set(params.days.flatMap((day) => (day.dateKey && inNew.has(day.dateKey) ? [day.dateKey] : [])));
  // A trip with no old range gets every day; otherwise only the dates it gained.
  const add = newKeys.filter((key) => !present.has(key) && (inOld.size === 0 || !inOld.has(key)));
  return remove.length === 0 && add.length === 0 ? null : { remove, add };
}

/** Dated days by date, then undated ones in their existing order. */
export function dayOrder<Day extends { dateKey: string | null; dayNumber: number }>(days: readonly Day[]): Day[] {
  return [...days].sort((a, b) => {
    if (a.dateKey && b.dateKey) return a.dateKey === b.dateKey ? a.dayNumber - b.dayNumber : a.dateKey < b.dateKey ? -1 : 1;
    if (a.dateKey) return -1;
    if (b.dateKey) return 1;
    return a.dayNumber - b.dayNumber;
  });
}
