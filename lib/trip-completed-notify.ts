import 'server-only';

import { isEmailConfigured } from './email';
import { prisma } from './prisma';
import { ADMIN_ROLE_NAME } from './rbac';
import { emailTripCompleted, type TripCompletedSummary } from './transactional-email';
import type { TripDetail } from './trips';

/**
 * When a trip is marked Completed, every active admin (except whoever marked
 * it) gets one email summarising the trip, with a button to open it.
 */

/** The trip's page. WEBAUTHN_ORIGIN (the public address) wins over the request's own host. */
export function tripPageUrl(tripId: number, origin: string | undefined): string | null {
  for (const base of [process.env.WEBAUTHN_ORIGIN?.trim(), origin]) {
    if (!base) continue;
    try {
      return new URL(`/modules/trip-planning/${tripId}`, base).toString();
    } catch {
      // Not a usable address; try the next one.
    }
  }
  return null;
}

/** The numbers and names the email shows, worked out from the trip's detail. */
export function summarizeCompletedTrip(trip: TripDetail): Omit<TripCompletedSummary, 'escalations' | 'closeoutFiled'> {
  const drivers = new Set<string>();
  const officers = new Set<string>();
  const vehicles = new Set<string>();
  for (const item of trip.items) {
    if (item.driver) drivers.add(item.driver.name);
    if (item.officer) officers.add(item.officer.name);
    if (item.vehicle) vehicles.add(item.vehicle.registration);
  }

  let kilometres = 0;
  let hasOdometer = false;
  for (const log of trip.dayLogs) {
    if (log.kind !== 'vehicle' || log.startOdometer == null || log.endOdometer == null) continue;
    const driven = log.endOdometer - log.startOdometer;
    if (driven > 0) {
      kilometres += driven;
      hasOdometer = true;
    }
  }

  return {
    days: trip.days.length,
    events: trip.items.length,
    eventsDone: trip.items.filter((i) => i.completedAt).length,
    travellers: trip.travelers.length,
    logEntries: trip.logCount,
    drivers: [...drivers],
    officers: [...officers],
    vehicles: [...vehicles],
    kilometres: hasOdometer ? kilometres : null,
  };
}

/**
 * Emails the admins that a trip was completed. Never throws and is meant to be
 * called without awaiting: the trip is already saved, and a slow mail server
 * must not hold up the person who completed it.
 */
export async function notifyTripCompleted(params: {
  trip: TripDetail;
  actor: { id: number; name: string };
  origin: string | undefined;
}): Promise<void> {
  try {
    if (!isEmailConfigured()) return;
    const { trip } = params;

    const admins = await prisma.user.findMany({
      where: { status: 'active', id: { not: params.actor.id }, userRoles: { some: { role: { name: ADMIN_ROLE_NAME } } } },
      select: { name: true, email: true },
    });
    const recipients = admins.filter((a) => a.email?.trim()).map((a) => ({ name: a.name, email: a.email! }));
    if (recipients.length === 0) return;

    const [escalations, closeout] = await Promise.all([
      prisma.tripLogEntry.count({ where: { tripId: trip.id, escalated: true } }),
      prisma.tripCloseout.findUnique({ where: { tripId: trip.id }, select: { closedAt: true } }),
    ]);

    const tripUrl = tripPageUrl(trip.id, params.origin);
    if (!tripUrl) {
      console.error('[trip-completed] no public address for the trip link; set WEBAUTHN_ORIGIN.');
      return;
    }

    await emailTripCompleted({
      recipients,
      trip: {
        reference: trip.reference,
        title: trip.title,
        customer: trip.customer.company ? `${trip.customer.name} (${trip.customer.company})` : trip.customer.name,
        country: trip.country,
        startDate: trip.startDate,
        endDate: trip.endDate,
        owner: trip.owner?.name ?? null,
        createdBy: trip.createdBy.name,
        sourceQuote: trip.sourceQuote?.reference ?? null,
      },
      summary: { ...summarizeCompletedTrip(trip), escalations, closeoutFiled: Boolean(closeout?.closedAt) },
      completedBy: params.actor.name,
      completedAt: new Date(),
      tripUrl,
    });
  } catch (error) {
    console.error('[trip-completed] notifying admins failed:', error);
  }
}
