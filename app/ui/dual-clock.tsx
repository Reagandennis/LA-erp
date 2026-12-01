'use client';

import { createContext, type ReactNode, useContext, useSyncExternalStore } from 'react';

import { APP_LOCALE } from '@/lib/locale';
import { countryTimeZone } from '@/lib/service-catalog';
import { localTimeZone, offsetLabel } from '@/lib/zoned-time';

// One shared ticker for every clock on the page, aligned to the minute.
const listeners = new Set<() => void>();
let now = 0;
let timer: ReturnType<typeof setTimeout> | null = null;

function tick() {
  now = Date.now();
  for (const listener of listeners) listener();
  timer = setTimeout(tick, 60_000 - (now % 60_000) + 50);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!timer) tick();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer) {
      clearTimeout(timer);
      timer = null;
    }
  };
}

/** "Nairobi" from "Africa/Nairobi", "Dar es Salaam" from "Africa/Dar_es_Salaam". */
function cityOf(timeZone: string): string {
  return (timeZone.split('/').pop() ?? timeZone).replace(/_/g, ' ');
}

function timeIn(instant: number, timeZone: string): string {
  return new Date(instant).toLocaleTimeString(APP_LOCALE, { timeZone, hour: 'numeric', minute: '2-digit' });
}

function dayIn(instant: number, timeZone: string): string {
  return new Date(instant).toLocaleDateString(APP_LOCALE, { timeZone, weekday: 'short' });
}

/** Minutes the zone is ahead of UTC at `instant`. */
function offsetMinutes(instant: number, timeZone: string): number {
  const label = offsetLabel(timeZone, instant); // "GMT+3", "GMT-4:30", "GMT"
  const match = /GMT([+-])(\d+)(?::(\d+))?/.exec(label);
  if (!match) return 0;
  const minutes = Number(match[2]) * 60 + Number(match[3] ?? 0);
  return match[1] === '-' ? -minutes : minutes;
}

function differenceLabel(minutes: number): string {
  if (minutes === 0) return 'Same time';
  const h = Math.floor(Math.abs(minutes) / 60);
  const m = Math.abs(minutes) % 60;
  const amount = `${h ? `${h} h` : ''}${h && m ? ' ' : ''}${m ? `${m} min` : ''}`;
  return `${amount} ${minutes > 0 ? 'ahead' : 'behind'}`;
}

/**
 * The viewer's own time beside the trip country's, so whoever plans a trip
 * for Nigeria from Nairobi sees both clocks at once. Renders nothing until it
 * is in the browser (the server can't know the viewer's zone) and nothing for
 * a country without a known zone.
 */
export default function DualClock({ country, compact = false }: { country: string | null | undefined; compact?: boolean }) {
  const instant = useSyncExternalStore(subscribe, () => now, () => 0);
  const tripZone = countryTimeZone(country);
  if (!instant || !tripZone || !country) return null;

  const myZone = localTimeZone();
  const diff = offsetMinutes(instant, tripZone) - offsetMinutes(instant, myZone);
  const otherDay = dayIn(instant, tripZone) !== dayIn(instant, myZone);

  if (compact) {
    return (
      <span className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-gray-50 px-2.5 py-1 text-xs text-gray-600" title={`Your time (${myZone}) and ${country} time (${tripZone})`}>
        <span>
          <span className="text-gray-400">You</span> <span className="font-semibold tabular-nums text-gray-800">{timeIn(instant, myZone)}</span>
        </span>
        <span className="text-gray-300">|</span>
        <span>
          <span className="text-gray-400">{country}</span>{' '}
          <span className="font-semibold tabular-nums text-primary">{timeIn(instant, tripZone)}</span>
          {otherDay && <span className="text-gray-400"> {dayIn(instant, tripZone)}</span>}
        </span>
      </span>
    );
  }

  return (
    <div className="mt-2 grid grid-cols-2 gap-2">
      <div className="rounded-xl bg-gray-50 px-3 py-2">
        <p className="text-[10px] font-black uppercase tracking-widest text-gray-400">Your time</p>
        <p className="text-lg font-bold tabular-nums text-gray-900">{timeIn(instant, myZone)}</p>
        <p className="text-[11px] text-gray-500">
          {cityOf(myZone)} · {offsetLabel(myZone, instant)}
        </p>
      </div>
      <div className="rounded-xl bg-primary/5 px-3 py-2 ring-1 ring-primary/15">
        <p className="text-[10px] font-black uppercase tracking-widest text-primary/70">{country} time</p>
        <p className="text-lg font-bold tabular-nums text-primary">
          {timeIn(instant, tripZone)}
          {otherDay && <span className="ml-1 text-xs font-semibold text-gray-500">{dayIn(instant, tripZone)}</span>}
        </p>
        <p className="text-[11px] text-gray-500">
          {cityOf(tripZone)} · {offsetLabel(tripZone, instant)} · {differenceLabel(diff)}
        </p>
      </div>
    </div>
  );
}

// ── Per-event times ─────────────────────────────────────────────────────────

const TripCountryContext = createContext<string | null>(null);

/** Gives every event card and editor under it the trip's country. */
export function TripCountryProvider({ country, children }: { country: string | null; children: ReactNode }) {
  return <TripCountryContext.Provider value={country}>{children}</TripCountryContext.Provider>;
}

const noop = () => () => {};

/** The trip country's zone, when it reads differently from the viewer's clock. Null on the server. */
function useCountryZone(at: number): { country: string; zone: string } | null {
  const country = useContext(TripCountryContext);
  const mounted = useSyncExternalStore(noop, () => true, () => false);
  const zone = countryTimeZone(country);
  if (!mounted || !zone || !country) return null;
  return offsetMinutes(at, zone) === offsetMinutes(at, localTimeZone()) ? null : { country, zone };
}

/** "· Nigeria 12:00 PM – 1:00 PM" beside an event's time, in the viewer's clock otherwise. */
export function EventCountryTime({ iso, endIso }: { iso: string | null; endIso?: string | null }) {
  const at = iso ? Date.parse(iso) : NaN;
  const found = useCountryZone(Number.isNaN(at) ? 0 : at);
  if (!found || Number.isNaN(at)) return null;
  const end = endIso ? Date.parse(endIso) : NaN;
  const otherDay = dayIn(at, found.zone) !== dayIn(at, localTimeZone());
  return (
    <span className="text-[11px] font-semibold normal-case tracking-normal text-primary/80" title={`${found.country} time (${found.zone})`}>
      · {found.country} {timeIn(at, found.zone)}
      {!Number.isNaN(end) && ` – ${timeIn(end, found.zone)}`}
      {otherDay && ` ${dayIn(at, found.zone)}`}
    </span>
  );
}

/** Under a date + time input (the viewer's clock): what that is in the trip's country. */
export function CountryTimeHint({ date, time }: { date: string; time: string }) {
  const at = date && time ? new Date(`${date}T${time}`).getTime() : NaN;
  const found = useCountryZone(Number.isNaN(at) ? 0 : at);
  if (!found || Number.isNaN(at)) return null;
  return (
    <p className="mt-1 text-[11px] text-gray-500">
      {timeIn(at, localTimeZone())} your time is{' '}
      <span className="font-semibold text-primary">
        {timeIn(at, found.zone)} {dayIn(at, found.zone) !== dayIn(at, localTimeZone()) ? `${dayIn(at, found.zone)} ` : ''}in {found.country}
      </span>{' '}
      ({cityOf(found.zone)})
    </p>
  );
}
