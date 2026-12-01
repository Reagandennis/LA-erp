import 'server-only';

import { Prisma } from '@prisma/client';

import { airportTimeZone } from './airports';
import { isPreviewableImage } from './attachment-types';
import { groupPeerIds, inGroupWith } from './user-groups';
import { crewGaps } from './crew-gaps';
import { addDays, dateKey, parseDateKey } from './date-grid';
import { prisma } from './prisma';
import { dayOrder, planDaySync } from './trip-day-sync';
import { syncCrewGapNotifications } from './trip-notifications';
import {
  type DayLogKind,
  type ResourceResolution,
  type TripDayLogSummary,
  type TripResourceSummary,
  resourceKind,
  unverifiedResources,
  verificationNotice,
} from './trip-resource-model';
import type { ServiceCountry } from './service-catalog';
import {
  buildTripReference,
  normalizeClientCode,
  referenceDefaults,
  referenceMonth,
  suggestClientCode,
} from './trip-reference';

export type TripStatus = 'Draft' | 'Planned' | 'Active' | 'Completed' | 'Cancelled';

export const TRIP_STATUSES: TripStatus[] = ['Draft', 'Planned', 'Active', 'Completed', 'Cancelled'];

export type TripItemType = 'flight' | 'car' | 'hotel' | 'location' | 'activity';

export interface TripItineraryItemDraft {
  category?: string;
  body?: string | null;
  timeLabel?: string | null;
  providerName?: string | null;
  bookingUrl?: string | null;
  phone?: string | null;
  placeName?: string | null;
  address?: string | null;
  details?: Record<string, string> | null;
  dayId?: number | null;
  itemType?: TripItemType;
  description: string;
  subtitle?: string | null;
  quantity: number;
  unitPrice?: number | null;
  sourceQuoteItemId?: number | null;
  scheduledAt?: string | null;
  endsAt?: string | null;
  durationMinutes?: number | null;
  reminderMinutesBefore?: number | null;
  imageUrl?: string | null;
  confirmationCode?: string | null;
  driverId?: number | null;
  officerId?: number | null;
  vehicleId?: number | null;
  /** Who the event is for; none means the whole party. */
  travelers?: TripTravelerInput[];
  /** The staged resources (the trip's pool) its services were picked from. */
  resourceIds?: number[];
}

export interface TripDaySummary {
  id: number;
  /** "YYYY-MM-DD", or null while the trip's dates are still TBD. */
  dateKey: string | null;
  /** Dense 1..N — the ordering key and the "Day 3" label. */
  dayNumber: number;
  title: string | null;
  summary: string | null;
}

export interface TripItineraryItemSummary {
  id: number;
  dayId: number | null;
  position: number;
  itemType: TripItemType;
  category: string;
  body: string | null;
  timeLabel: string | null;
  providerName: string | null;
  bookingUrl: string | null;
  phone: string | null;
  placeName: string | null;
  address: string | null;
  details: Record<string, string> | null;
  /** A flight's airports' time zones, from their codes. */
  airportZones?: { depart: string | null; arrive: string | null };
  description: string;
  subtitle: string | null;
  quantity: number;
  unitPrice: number | null;
  completedAt: string | null;
  sourceQuoteItemId: number | null;
  scheduledAt: string | null;
  endsAt: string | null;
  durationMinutes: number | null;
  reminderMinutesBefore: number | null;
  reminderAt: string | null;
  imageUrl: string | null;
  confirmationCode: string | null;
  /** Photos and documents, oldest first. */
  attachments: TripItemAttachmentSummary[];
  /** The crew on this movement, from Task Assignment's registers. */
  driver: { id: number; name: string; phone: string | null } | null;
  officer: { id: number; name: string; callSign: string | null; grade: string; phone: string | null } | null;
  vehicle: { id: number; registration: string; make: string | null; model: string | null; type: string } | null;
  /** The trip's travellers this event is for, lead first. Empty means the whole party. */
  travelers: Array<{ id: number; name: string }>;
  /** The staged resources this event draws on (ids into the trip's `resources`). */
  resourceIds: number[];
}

export interface TripItemAttachmentSummary {
  id: number;
  filename: string;
  mimeType: string;
  size: number;
  createdAt: string;
  /** Opens the file: inline for images, PDFs and text, otherwise a download. */
  url: string;
  /** A small preview for images; null for documents. */
  thumbnailUrl: string | null;
}

export interface TripSummary {
  id: number;
  reference: string;
  trackingCode: string;
  title: string;
  /** Null in list responses: the long text is only loaded with a trip's detail. */
  description: string | null;
  status: TripStatus;
  /** One of the Standardized Naming Master's markets; null on older trips without one. */
  country: string | null;
  currency: string;
  startDate: string | null;
  endDate: string | null;
  /** Null in list responses, like `description`. */
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  customer: { id: number; name: string; company: string | null; email: string | null };
  /** The client's travellers on this trip, lead first. */
  travelers: TripTravelerSummary[];
  createdBy: { id: number; name: string; email: string };
  owner: { id: number; name: string; email: string } | null;
  sourceQuote: { id: number; reference: string } | null;
  itemCount: number;
  assignmentCount: number;
  logCount: number;
}

export interface TripTravelerSummary {
  id: number;
  name: string;
  isPrimary: boolean;
}

/** What the trip planner may know about a client's travellers: no PII beyond the name. */
export interface TravelerOption {
  id: number;
  name: string;
  customerId: number;
}

export interface TripDetail extends TripSummary {
  items: TripItineraryItemSummary[];
  days: TripDaySummary[];
  /** The staged resource pool, in the order it was staged (lib/trip-resources.ts). */
  resources: TripResourceSummary[];
  /** Each day's shift and odometer lines. */
  dayLogs: TripDayLogSummary[];
  /** Set when item costs were left out because the viewer can't see quotes (see lib/trip-costs.ts). */
  costsHidden?: boolean;
}

interface TripRecord {
  id: number;
  reference: string;
  trackingCode: string;
  customerId: number;
  sourceQuoteId: number | null;
  createdById: number;
  ownerId: number | null;
  title: string;
  description: string | null;
  status: string;
  country?: string | null;
  startDate: Date | null;
  endDate: Date | null;
  currency: string;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
  customer: { id: number; name: string; company: string | null; email: string | null };
  /** `id` is the TripTraveler link's, which an event's travellers point at. */
  travelers?: Array<{ id: number; isPrimary: boolean; traveler: { id: number; name: string } }>;
  createdBy: { id: number; name: string; email: string };
  owner: { id: number; name: string; email: string } | null;
  sourceQuote: { id: number; reference: string } | null;
  items: TripItineraryItemRecord[];
  days: TripDayRecord[];
  resources?: TripResourceRecord[];
  dayLogs?: TripDayLogRecord[];
  _count?: { assignments: number; logEntries?: number; items?: number };
}

interface TripResourceRecord {
  id: number;
  vendorId: number | null;
  productId: number | null;
  vendorName: string;
  serviceName: string;
  serviceCode: string | null;
  category: string | null;
  serviceClass: string | null;
  unitOfMeasure: string | null;
  startDate: string | null;
  endDate: string | null;
  quantity: number;
  resolution: string | null;
  billableHours: Prisma.Decimal | null;
  startOdometer: number | null;
  endOdometer: number | null;
  resolvedAt: Date | null;
  resolvedBy: { id: number; name: string } | null;
  product: { subCategory: string | null } | null;
}

interface TripDayLogRecord {
  id: number;
  dayId: number;
  kind: string;
  driverId: number | null;
  officerId: number | null;
  vehicleId: number | null;
  label: string;
  shiftStart: string | null;
  shiftEnd: string | null;
  startOdometer: number | null;
  endOdometer: number | null;
}

/** What the list query returns: counts in place of the itinerary. */
type TripListRecord = Omit<TripRecord, 'items' | 'days' | 'description' | 'notes'> & {
  items?: undefined;
  description?: string | null;
  notes?: string | null;
};

interface TripDayRecord {
  id: number;
  tripId: number;
  dateKey: string | null;
  dayNumber: number;
  title: string | null;
  summary: string | null;
}

interface TripItineraryItemRecord {
  id: number;
  tripId: number;
  dayId: number | null;
  position: number;
  itemType: string;
  category: string;
  body: string | null;
  timeLabel: string | null;
  providerName: string | null;
  bookingUrl: string | null;
  phone: string | null;
  placeName: string | null;
  address: string | null;
  details: unknown;
  description: string;
  subtitle: string | null;
  quantity: Prisma.Decimal;
  unitPrice: Prisma.Decimal | null;
  completedAt: Date | null;
  sourceQuoteItemId: number | null;
  scheduledAt: Date | null;
  endsAt: Date | null;
  durationMinutes: number | null;
  reminderMinutesBefore: number | null;
  reminderAt: Date | null;
  reminderSentAt: Date | null;
  imageUrl: string | null;
  confirmationCode: string | null;
  attachments?: Array<{ id: number; filename: string; mimeType: string; size: number; createdAt: Date }>;
  driverId: number | null;
  officerId: number | null;
  vehicleId: number | null;
  driver?: TripItineraryItemSummary['driver'];
  officer?: TripItineraryItemSummary['officer'];
  vehicle?: TripItineraryItemSummary['vehicle'];
  travelers?: Array<{ tripTravelerId: number; tripTraveler: { traveler: { id: number; name: string } } }>;
  resources?: Array<{ resourceId: number }>;
}

const tripInclude = {
  customer: { select: { id: true, name: true, company: true, email: true } },
  travelers: {
    select: { id: true, isPrimary: true, traveler: { select: { id: true, name: true } } },
    orderBy: [{ isPrimary: 'desc' as const }, { id: 'asc' as const }],
  },
  createdBy: { select: { id: true, name: true, email: true } },
  owner: { select: { id: true, name: true, email: true } },
  sourceQuote: { select: { id: true, reference: true } },
  items: {
    orderBy: [
      { scheduledAt: 'asc' as const },
      { position: 'asc' as const },
    ],
    include: {
      // Never the bytes: those are served one file at a time.
      attachments: {
        select: { id: true, filename: true, mimeType: true, size: true, createdAt: true },
        orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }],
      },
      driver: { select: { id: true, name: true, phone: true } },
      officer: { select: { id: true, name: true, callSign: true, grade: true, phone: true } },
      vehicle: { select: { id: true, registration: true, make: true, model: true, type: true } },
      travelers: {
        select: { tripTravelerId: true, tripTraveler: { select: { traveler: { select: { id: true, name: true } } } } },
        // The trip's order: lead first, then as they joined.
        orderBy: [{ tripTraveler: { isPrimary: 'desc' as const } }, { tripTravelerId: 'asc' as const }],
      },
      resources: { select: { resourceId: true }, orderBy: [{ resourceId: 'asc' as const }] },
    },
  },
  days: {
    orderBy: [{ dayNumber: 'asc' as const }],
  },
  resources: {
    orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }],
    include: {
      resolvedBy: { select: { id: true, name: true } },
      product: { select: { subCategory: true } },
    },
  },
  dayLogs: {
    orderBy: [{ id: 'asc' as const }],
  },
  _count: { select: { assignments: true, logEntries: true } },
};

/**
 * The list needs counts only; a FileMaker-sized history has thousands of stops.
 * Its long text (description, notes: ~800 KB across the imported trips) stays
 * on the detail page, so a list row is a few hundred bytes.
 */
const tripListOmit = { description: true, notes: true } as const;
const tripListInclude = {
  customer: tripInclude.customer,
  travelers: tripInclude.travelers,
  createdBy: tripInclude.createdBy,
  owner: tripInclude.owner,
  sourceQuote: tripInclude.sourceQuote,
  _count: { select: { assignments: true, logEntries: true, items: true } },
};

type TripCollectionClient = {
  findMany: (args: {
    where?: unknown;
    include?: typeof tripInclude | typeof tripListInclude;
    omit?: typeof tripListOmit;
    orderBy?: Array<{ createdAt?: 'asc' | 'desc'; updatedAt?: 'asc' | 'desc' }>;
  }) => Promise<Array<TripRecord | TripListRecord>>;
  findUnique: (args: { where: { id: number }; include?: typeof tripInclude }) => Promise<TripRecord | null>;
  create: (args: { data: Record<string, unknown>; include?: typeof tripInclude }) => Promise<TripRecord>;
  update: (args: { where: { id: number }; data: Record<string, unknown>; include?: typeof tripInclude }) => Promise<TripRecord>;
  delete: (args: { where: { id: number } }) => Promise<TripRecord>;
};

type TripItineraryItemCreateData = {
  tripId: number;
  dayId?: number | null;
  position: number;
  itemType?: string;
  category?: string;
  body?: string | null;
  timeLabel?: string | null;
  providerName?: string | null;
  bookingUrl?: string | null;
  phone?: string | null;
  placeName?: string | null;
  address?: string | null;
  details?: unknown;
  description: string;
  subtitle?: string | null;
  quantity: Prisma.Decimal;
  unitPrice: Prisma.Decimal | null;
  sourceQuoteItemId: number | null;
  scheduledAt?: Date | null;
  endsAt?: Date | null;
  durationMinutes?: number | null;
  reminderMinutesBefore?: number | null;
  reminderAt?: Date | null;
  imageUrl?: string | null;
  confirmationCode?: string | null;
  driverId?: number | null;
  officerId?: number | null;
  vehicleId?: number | null;
};

type TripItineraryItemCollectionClient = {
  createMany: (args: { data: TripItineraryItemCreateData[] }) => Promise<{ count: number }>;
  /** createMany that hands back each new event's id, to hang its travellers on. */
  createManyAndReturn: (args: {
    data: TripItineraryItemCreateData[];
    select: { id: true; position: true };
  }) => Promise<Array<{ id: number; position: number }>>;
  findUnique: (args: { where: { id: number } }) => Promise<TripItineraryItemRecord | null>;
  update: (args: {
    where: { id: number };
    data: Record<string, unknown>;
  }) => Promise<TripItineraryItemRecord>;
  updateMany: (args: {
    where: Record<string, unknown>;
    data: Record<string, unknown>;
  }) => Promise<{ count: number }>;
  delete: (args: { where: { id: number } }) => Promise<TripItineraryItemRecord>;
  deleteMany: (args: { where: Record<string, unknown> }) => Promise<{ count: number }>;
};

type TripDayCollectionClient = {
  findMany: (args: {
    where: { tripId: number };
    orderBy?: Array<{ dayNumber?: 'asc' | 'desc' }>;
  }) => Promise<TripDayRecord[]>;
  findUnique: (args: { where: { id: number } }) => Promise<TripDayRecord | null>;
  create: (args: { data: Record<string, unknown> }) => Promise<TripDayRecord>;
  createMany: (args: { data: Array<Record<string, unknown>> }) => Promise<{ count: number }>;
  update: (args: { where: { id: number }; data: Record<string, unknown> }) => Promise<TripDayRecord>;
  updateMany: (args: {
    where: Record<string, unknown>;
    data: Record<string, unknown>;
  }) => Promise<{ count: number }>;
  delete: (args: { where: { id: number } }) => Promise<TripDayRecord>;
};

type TripSequenceCollectionClient = {
  upsert: (args: {
    where: { year: number };
    create: { year: number; lastNumber: number };
    update: { lastNumber: { increment: number } };
  }) => Promise<{ year: number; lastNumber: number }>;
};

type TrackingSequenceCollectionClient = TripSequenceCollectionClient;

type QuoteForTripUpdateClient = {
  findUnique: (args: {
    where: { id: number };
    include: { items: true; trip: { select: { id: true } } };
  }) => Promise<
    | (Record<string, unknown> & {
        id: number;
        status: string;
        trackingCode: string | null;
        customerId: number;
        currency: string;
        subject: string;
        expiryDate: Date;
        items: Array<{ id: number; position: number; description: string; quantity: Prisma.Decimal; unitPrice: Prisma.Decimal }>;
        trip: { id: number } | null;
      })
    | null
  >;
  update: (args: { where: { id: number }; data: { trackingCode: string } }) => Promise<unknown>;
};

const tripClient = (prisma as unknown as { trip: TripCollectionClient }).trip;

function txClients(tx: unknown) {
  const handle = tx as unknown as {
    trip: TripCollectionClient;
    tripItineraryItem: TripItineraryItemCollectionClient;
    tripDay: TripDayCollectionClient;
    tripSequence: TripSequenceCollectionClient;
    trackingSequence: TrackingSequenceCollectionClient;
    quote: QuoteForTripUpdateClient;
  };
  return {
    trip: handle.trip,
    tripItineraryItem: handle.tripItineraryItem,
    tripDay: handle.tripDay,
    tripSequence: handle.tripSequence,
    trackingSequence: handle.trackingSequence,
    quote: handle.quote,
  };
}

function toNumber(value: Prisma.Decimal | number | null): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return value;
  return Number(value.toString());
}

function asDecimal(value: number | Prisma.Decimal): Prisma.Decimal {
  if (value instanceof Prisma.Decimal) return value;
  return new Prisma.Decimal(value);
}

/** A flight's airports' zones, so each end reads in its own clock (lib/flight-zones). */
function flightAirportZones(category: string | null, details: Record<string, string> | null) {
  if (category !== 'flight' || !details) return undefined;
  return { depart: airportTimeZone(details.departAirport), arrive: airportTimeZone(details.arriveAirport) };
}

function serializeItem(item: TripItineraryItemRecord): TripItineraryItemSummary {
  const details =
    item.details && typeof item.details === 'object' && !Array.isArray(item.details)
      ? (item.details as Record<string, string>)
      : null;
  return {
    id: item.id,
    dayId: item.dayId,
    position: item.position,
    itemType: (item.itemType as TripItemType) ?? 'activity',
    category: item.category ?? 'activity',
    body: item.body,
    timeLabel: item.timeLabel,
    providerName: item.providerName,
    bookingUrl: item.bookingUrl,
    phone: item.phone,
    placeName: item.placeName,
    address: item.address,
    details,
    airportZones: flightAirportZones(item.category, details),
    description: item.description,
    subtitle: item.subtitle,
    quantity: toNumber(item.quantity) ?? 0,
    unitPrice: toNumber(item.unitPrice),
    completedAt: item.completedAt?.toISOString() ?? null,
    sourceQuoteItemId: item.sourceQuoteItemId,
    scheduledAt: item.scheduledAt?.toISOString() ?? null,
    endsAt: item.endsAt?.toISOString() ?? null,
    durationMinutes: item.durationMinutes,
    reminderMinutesBefore: item.reminderMinutesBefore,
    reminderAt: item.reminderAt?.toISOString() ?? null,
    imageUrl: item.imageUrl,
    confirmationCode: item.confirmationCode,
    attachments: (item.attachments ?? []).map((attachment) => {
      const url = `/api/trips/${item.tripId}/items/${item.id}/attachments/${attachment.id}`;
      return {
        id: attachment.id,
        filename: attachment.filename,
        mimeType: attachment.mimeType,
        size: attachment.size,
        createdAt: attachment.createdAt.toISOString(),
        url,
        thumbnailUrl: isPreviewableImage(attachment.mimeType) ? `${url}?thumb=1` : null,
      };
    }),
    driver: item.driver ?? null,
    officer: item.officer ?? null,
    vehicle: item.vehicle ?? null,
    travelers: (item.travelers ?? []).map((link) => link.tripTraveler.traveler),
    resourceIds: (item.resources ?? []).map((link) => link.resourceId),
  };
}

function serializeResource(row: TripResourceRecord): TripResourceSummary {
  return {
    id: row.id,
    vendorId: row.vendorId,
    vendorName: row.vendorName,
    productId: row.productId,
    serviceName: row.serviceName,
    serviceCode: row.serviceCode,
    category: row.category,
    subCategory: row.product?.subCategory ?? null,
    serviceClass: row.serviceClass,
    unitOfMeasure: row.unitOfMeasure,
    kind: resourceKind(row.category),
    startDate: row.startDate,
    endDate: row.endDate,
    quantity: row.quantity,
    resolution: row.resolution === 'used' || row.resolution === 'unused' ? (row.resolution as ResourceResolution) : null,
    billableHours: toNumber(row.billableHours),
    startOdometer: row.startOdometer,
    endOdometer: row.endOdometer,
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    resolvedBy: row.resolvedBy,
  };
}

function serializeDayLog(row: TripDayLogRecord): TripDayLogSummary {
  const kind: DayLogKind = row.kind === 'vehicle' ? 'vehicle' : row.kind === 'officer' ? 'officer' : 'driver';
  return {
    id: row.id,
    dayId: row.dayId,
    kind,
    subjectId: kind === 'vehicle' ? row.vehicleId : kind === 'officer' ? row.officerId : row.driverId,
    label: row.label,
    shiftStart: row.shiftStart,
    shiftEnd: row.shiftEnd,
    startOdometer: row.startOdometer,
    endOdometer: row.endOdometer,
  };
}

/** The staged resources an event names must be in this trip's pool. */
function resourceProblem(trip: TripRecord, lists: Array<number[] | undefined>): string | null {
  const pool = new Set((trip.resources ?? []).map((resource) => resource.id));
  return lists.some((ids) => (ids ?? []).some((id) => !pool.has(id)))
    ? 'That staged resource is no longer in the trip\'s pool'
    : null;
}

/**
 * Crew must come from Task Assignment's registers, and no one retired — except
 * someone already on the event, who can stay on it.
 */
async function crewProblem(
  picks: Array<{ driverId?: number | null; officerId?: number | null; vehicleId?: number | null }>,
  current: { driverId: number | null; officerId: number | null; vehicleId: number | null } | null = null,
): Promise<string | null> {
  const fresh = (key: 'driverId' | 'officerId' | 'vehicleId') => [
    ...new Set(picks.flatMap((pick) => (pick[key] && pick[key] !== current?.[key] ? [pick[key]!] : []))),
  ];
  const [driverIds, officerIds, vehicleIds] = [fresh('driverId'), fresh('officerId'), fresh('vehicleId')];
  const [drivers, officers, vehicles] = await Promise.all([
    driverIds.length ? prisma.driver.count({ where: { id: { in: driverIds }, retiredAt: null } }) : 0,
    officerIds.length ? prisma.officer.count({ where: { id: { in: officerIds }, retiredAt: null } }) : 0,
    vehicleIds.length ? prisma.vehicle.count({ where: { id: { in: vehicleIds } } }) : 0,
  ]);
  if (drivers !== driverIds.length) return 'That driver is no longer on the Task Assignment register';
  if (officers !== officerIds.length) return 'That CPO is no longer on the Task Assignment register';
  if (vehicles !== vehicleIds.length) return 'That vehicle is no longer on the Task Assignment register';
  return null;
}

function computeReminderAt(
  scheduledAt: Date | null,
  reminderMinutesBefore: number | null,
): Date | null {
  if (!scheduledAt || reminderMinutesBefore == null) return null;
  return new Date(scheduledAt.getTime() - reminderMinutesBefore * 60_000);
}

function parseScheduledAt(value: string | null | undefined): Date | null {
  if (value == null) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function serializeSummary(record: TripRecord | TripListRecord): TripSummary {
  return {
    id: record.id,
    reference: record.reference,
    trackingCode: record.trackingCode,
    title: record.title,
    description: record.description ?? null,
    status: record.status as TripStatus,
    country: record.country ?? null,
    currency: record.currency,
    startDate: record.startDate?.toISOString() ?? null,
    endDate: record.endDate?.toISOString() ?? null,
    notes: record.notes ?? null,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    customer: record.customer,
    travelers: (record.travelers ?? []).map((link) => ({
      id: link.traveler.id,
      name: link.traveler.name,
      isPrimary: link.isPrimary,
    })),
    createdBy: record.createdBy,
    owner: record.owner,
    sourceQuote: record.sourceQuote,
    itemCount: record.items?.length ?? record._count?.items ?? 0,
    assignmentCount: record._count?.assignments ?? 0,
    logCount: record._count?.logEntries ?? 0,
  };
}

function serializeDay(day: TripDayRecord): TripDaySummary {
  return {
    id: day.id,
    dateKey: day.dateKey,
    dayNumber: day.dayNumber,
    title: day.title,
    summary: day.summary,
  };
}

function serializeDetail(record: TripRecord): TripDetail {
  return {
    ...serializeSummary(record),
    items: record.items.map(serializeItem),
    days: (record.days ?? []).map(serializeDay),
    resources: (record.resources ?? []).map(serializeResource),
    dayLogs: (record.dayLogs ?? []).map(serializeDayLog),
  };
}

async function reserveSequence(
  client: TripSequenceCollectionClient | TrackingSequenceCollectionClient,
  year: number,
): Promise<number> {
  const next = await client.upsert({
    where: { year },
    create: { year, lastNumber: 1 },
    update: { lastNumber: { increment: 1 } },
  });
  return next.lastNumber;
}

/**
 * The running number every trip reference ends with: one counter for all
 * trips, kept in TripSequence's row 0 (the other rows are years). It never
 * falls behind the highest number already on a reference, so it carries on
 * from FileMaker's numbering and survives a later import.
 */
const RUNNING_NUMBER_KEY = 0;

type RawQueryClient = Pick<Prisma.TransactionClient, '$queryRaw'>;

async function highestReferenceNumber(db: RawQueryClient): Promise<number> {
  const [row] = await db.$queryRaw<Array<{ n: number }>>`
    SELECT COALESCE(MAX((regexp_match("reference", '-([0-9]{1,7})$'))[1]::int), 0)::int AS n FROM "Trip"`;
  return row?.n ?? 0;
}

async function reserveReferenceNumber(db: RawQueryClient): Promise<number> {
  const floor = await highestReferenceNumber(db);
  // The row lock on conflict makes concurrent trips take turns.
  const [row] = await db.$queryRaw<Array<{ lastNumber: number }>>`
    INSERT INTO "TripSequence" ("year", "lastNumber") VALUES (${RUNNING_NUMBER_KEY}::int, ${floor + 1}::int)
    ON CONFLICT ("year") DO UPDATE SET "lastNumber" = GREATEST("TripSequence"."lastNumber", ${floor}::int) + 1
    RETURNING "lastNumber"`;
  return row!.lastNumber;
}

/** What the next reference will end with, for the trip form's preview. Not reserved. */
export async function peekNextReferenceNumber(): Promise<number> {
  const [floor, sequence] = await Promise.all([
    highestReferenceNumber(prisma),
    prisma.tripSequence.findUnique({ where: { year: RUNNING_NUMBER_KEY } }),
  ]);
  return Math.max(floor, sequence?.lastNumber ?? 0) + 1;
}

/** Every client's usual reference code and country, from their trips so far. */
export async function listReferenceDefaults() {
  const rows = await prisma.trip.findMany({ select: { customerId: true, reference: true }, orderBy: { id: 'desc' } });
  return referenceDefaults(rows);
}

/** "MCF-KEN-OCT-2661": the client's code (theirs as given, else their usual one), country, start month, next number. */
async function nextTripReference(
  tx: Prisma.TransactionClient,
  params: { customerId: number; country: ServiceCountry; clientCode?: string | null; startDate?: string | null },
): Promise<string> {
  let clientCode = normalizeClientCode(params.clientCode ?? '');
  if (!clientCode) {
    const rows = await tx.trip.findMany({
      where: { customerId: params.customerId },
      select: { customerId: true, reference: true },
      orderBy: { id: 'desc' },
    });
    clientCode = referenceDefaults(rows).get(params.customerId)?.clientCode ?? '';
  }
  if (!clientCode) {
    const customer = await tx.customer.findUnique({ where: { id: params.customerId }, select: { name: true } });
    clientCode = suggestClientCode(customer?.name ?? '');
  }
  const number = await reserveReferenceNumber(tx);
  return buildTripReference({
    clientCode,
    country: params.country,
    month: referenceMonth(params.startDate, dateKey(new Date())),
    number,
  });
}

function pad4(n: number): string {
  return String(n).padStart(4, '0');
}

/**
 * Who may see a trip: admins everything; others their own, and those created
 * or owned by anyone in one of their groups (lib/user-groups.ts). Shared with
 * global search.
 */
export function buildAccessFilter(userId: number, isAdmin: boolean): Prisma.TripWhereInput {
  if (isAdmin) return {};
  const team = inGroupWith(userId);
  return { OR: [{ createdById: userId }, { ownerId: userId }, { createdBy: team }, { owner: team }] };
}

/** The people whose trips this user may work on as their own: their group-mates. None for an admin, who needs none. */
export async function tripPeers(userId: number, isAdmin: boolean): Promise<ReadonlySet<number> | undefined> {
  return isAdmin ? undefined : groupPeerIds(userId);
}

/** Whether a trip is the user's, or a group-mate's. */
export function isTeamTrip(record: Pick<TripRecord, 'ownerId' | 'createdById'>, userId: number, peers?: ReadonlySet<number>): boolean {
  if (record.createdById === userId || record.ownerId === userId) return true;
  if (!peers) return false;
  return peers.has(record.createdById) || (record.ownerId !== null && peers.has(record.ownerId));
}

export async function listTripsForUser(params: {
  userId: number;
  isAdmin: boolean;
}): Promise<TripSummary[]> {
  const records = await tripClient.findMany({
    where: buildAccessFilter(params.userId, params.isAdmin),
    include: tripListInclude,
    omit: tripListOmit,
    orderBy: [{ updatedAt: 'desc' }],
  });
  return records.map(serializeSummary);
}

export const TRIP_PAGE_SIZE = 50;
export const TRIP_PAGE_SIZE_MAX = 200;

/** How the list is ordered: most recently updated, or by start date either way. */
export type TripSort = 'updated' | 'start-asc' | 'start-desc';

export const TRIP_SORTS: TripSort[] = ['updated', 'start-asc', 'start-desc'];

export interface TripSearchInput {
  userId: number;
  isAdmin: boolean;
  /** Free text over reference, tracking code, client task number (the title), client and traveller names. */
  q?: string | null;
  status?: TripStatus | null;
  /** Defaults to most recently updated first. */
  sort?: TripSort | null;
  /** 1-based. */
  page?: number;
  pageSize?: number;
}

export interface TripPage {
  trips: TripSummary[];
  /** Rows matching the search and status filter, across all pages. */
  total: number;
  page: number;
  pageSize: number;
}

/** The list's filter: the viewer's access, then the status pill, then the search box. */
export function buildTripSearchWhere(params: Pick<TripSearchInput, 'userId' | 'isAdmin' | 'q' | 'status'>): Prisma.TripWhereInput {
  const and: Prisma.TripWhereInput[] = [buildAccessFilter(params.userId, params.isAdmin)];
  if (params.status) and.push({ status: params.status });
  const q = params.q?.trim();
  if (q) {
    const contains = { contains: q, mode: 'insensitive' as const };
    and.push({
      OR: [
        { reference: contains },
        { trackingCode: contains },
        { title: contains },
        { customer: { name: contains } },
        { customer: { company: contains } },
        { travelers: { some: { traveler: { name: contains } } } },
      ],
    });
  }
  return { AND: and };
}

/**
 * The list's order. Trips without dates sort last either way, so a planner
 * looking at what starts next sees dated trips first; id breaks ties so pages
 * never overlap.
 */
export function tripSearchOrderBy(sort?: TripSort | null): Prisma.TripOrderByWithRelationInput[] {
  switch (sort) {
    case 'start-asc':
      return [{ startDate: { sort: 'asc', nulls: 'last' } }, { id: 'desc' }];
    case 'start-desc':
      return [{ startDate: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }];
    default:
      return [{ updatedAt: 'desc' }, { id: 'desc' }];
  }
}

export function normalizeTripPaging(params: Pick<TripSearchInput, 'page' | 'pageSize'>): { page: number; pageSize: number } {
  const page = Number.isInteger(params.page) && (params.page as number) > 0 ? (params.page as number) : 1;
  const requested = Number.isInteger(params.pageSize) && (params.pageSize as number) > 0 ? (params.pageSize as number) : TRIP_PAGE_SIZE;
  return { page, pageSize: Math.min(requested, TRIP_PAGE_SIZE_MAX) };
}

/**
 * One page of the trips list, searched and filtered in the database. The
 * full list (`listTripsForUser`) stays for reports and other whole-table
 * readers; the screen itself only ever needs a page.
 */
export async function searchTrips(params: TripSearchInput): Promise<TripPage> {
  const { page, pageSize } = normalizeTripPaging(params);
  const where = buildTripSearchWhere(params);
  const [records, total] = await Promise.all([
    prisma.trip.findMany({
      where,
      include: tripListInclude,
      omit: tripListOmit,
      orderBy: tripSearchOrderBy(params.sort),
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.trip.count({ where }),
  ]);
  return { trips: records.map((record) => serializeSummary(record as TripListRecord)), total, page, pageSize };
}

export type TripStatusCounts = Record<TripStatus, number> & { total: number };

/** How many trips the viewer has in each status, for the list's summary cards. */
export async function countTripsByStatus(userId: number, isAdmin: boolean): Promise<TripStatusCounts> {
  const rows = await prisma.trip.groupBy({
    by: ['status'],
    where: buildAccessFilter(userId, isAdmin),
    _count: { _all: true },
  });
  const counts: TripStatusCounts = { Draft: 0, Planned: 0, Active: 0, Completed: 0, Cancelled: 0, total: 0 };
  for (const row of rows) {
    const status = row.status as TripStatus;
    if (status in counts) counts[status] = row._count._all;
    counts.total += row._count._all;
  }
  return counts;
}

export async function getTripForUser(params: {
  id: number;
  userId: number;
  isAdmin: boolean;
}): Promise<TripDetail | null> {
  const record = await tripClient.findUnique({ where: { id: params.id }, include: tripInclude });
  if (!record) return null;
  const isParticipant = params.isAdmin || isTeamTrip(record, params.userId, await tripPeers(params.userId, params.isAdmin));
  if (!isParticipant) return null;
  return serializeDetail(record);
}

/** No access check: only for callers that established access another way (a client's share link). */
export async function getTripDetail(id: number): Promise<TripDetail | null> {
  const record = await tripClient.findUnique({ where: { id }, include: tripInclude });
  return record ? serializeDetail(record) : null;
}

/**
 * The trip, when this user may change it; otherwise why not. For the modules
 * that hang their own records on a trip (lib/trip-resources.ts).
 */
export async function getEditableTrip(params: {
  id: number;
  userId: number;
  isAdmin: boolean;
}): Promise<{ trip: TripDetail } | { error: string; status: number }> {
  const record = await tripClient.findUnique({ where: { id: params.id }, include: tripInclude });
  if (!record) return { error: 'Trip not found', status: 404 };
  if (!canEditTrip(record, params.userId, params.isAdmin, await tripPeers(params.userId, params.isAdmin))) {
    return { error: `Cannot edit a trip in status "${record.status}"`, status: 400 };
  }
  return { trip: serializeDetail(record) };
}

/** Who may change a trip and its itinerary. Shared with the attachment routes. */
export function canEditTrip(
  record: Pick<TripRecord, 'status' | 'ownerId' | 'createdById'>,
  userId: number,
  isAdmin: boolean,
  /** The user's group-mates (tripPeers): they edit each other's trips as their own. */
  peers?: ReadonlySet<number>,
): boolean {
  if (isAdmin) return true;
  if (record.status === 'Completed') {
    // mirror approver-revise-after-Approved: only owner can revise after completion
    return record.ownerId === userId;
  }
  if (record.status === 'Cancelled') return false;
  return isTeamTrip(record, userId, peers);
}

/** An existing traveller of the trip's client, or the name of a new one to add to that client. */
export type TripTravelerInput = { travelerId: number } | { name: string };

/** A picked traveller isn't one of the trip's client's travellers. */
export class TripTravelerError extends Error {}

/** Active travellers of every client, or of just the one. */
export async function listTravelerOptions(customerId?: number): Promise<TravelerOption[]> {
  const rows = await prisma.traveler.findMany({
    where: { customerId: customerId ?? { not: null }, status: 'Active' },
    select: { id: true, name: true, customerId: true },
    orderBy: [{ name: 'asc' }],
  });
  return rows.map((row) => ({ id: row.id, name: row.name, customerId: row.customerId! }));
}

/**
 * Turns the picked travellers into Traveler ids, one per input and in order
 * (the first is the lead). Existing travellers must belong to the trip's
 * client, unless they're already on the trip; new names become travellers of
 * that client, once per name.
 */
async function resolveTripTravelers(
  tx: Prisma.TransactionClient,
  inputs: TripTravelerInput[],
  customerId: number,
  createdById: number,
  onTrip: ReadonlySet<number> = new Set(),
): Promise<number[]> {
  const existingIds = [
    ...new Set(inputs.flatMap((t) => ('travelerId' in t && !onTrip.has(t.travelerId) ? [t.travelerId] : []))),
  ];
  if (existingIds.length > 0) {
    const owned = await tx.traveler.count({ where: { id: { in: existingIds }, customerId } });
    if (owned !== existingIds.length) {
      throw new TripTravelerError("Every traveller must belong to the trip's client");
    }
  }

  const ids: number[] = [];
  const createdByName = new Map<string, number>();
  for (const input of inputs) {
    let id: number;
    if ('travelerId' in input) {
      id = input.travelerId;
    } else {
      const key = input.name.toLowerCase();
      id =
        createdByName.get(key) ??
        (await tx.traveler.create({ data: { name: input.name, customerId, createdById }, select: { id: true } })).id;
      createdByName.set(key, id);
    }
    ids.push(id);
  }
  return ids;
}

/**
 * Puts each event's picked travellers on it. Anyone not on the trip yet joins
 * it first: an existing traveller of the trip's client, or a new name created
 * for that client. Throws TripTravelerError for someone else's traveller.
 */
async function linkEventTravelers(
  tx: Prisma.TransactionClient,
  trip: TripRecord,
  events: Array<{ itemId: number; travelers: TripTravelerInput[] }>,
  createdById: number,
): Promise<void> {
  const linkIds = new Map((trip.travelers ?? []).map((link) => [link.traveler.id, link.id]));
  const travelerIds = await resolveTripTravelers(
    tx,
    events.flatMap((event) => event.travelers),
    trip.customerId,
    createdById,
    new Set(linkIds.keys()),
  );
  for (const travelerId of travelerIds) {
    if (linkIds.has(travelerId)) continue;
    const link = await tx.tripTraveler.create({
      // A trip with no one on it yet takes its first traveller as the lead.
      data: { tripId: trip.id, travelerId, isPrimary: linkIds.size === 0 },
      select: { id: true },
    });
    linkIds.set(travelerId, link.id);
  }

  let next = 0;
  const data = events.flatMap((event) => {
    const ids = travelerIds.slice(next, (next += event.travelers.length));
    return [...new Set(ids)].map((travelerId) => ({ itemId: event.itemId, tripTravelerId: linkIds.get(travelerId)! }));
  });
  if (data.length > 0) await tx.tripItemTraveler.createMany({ data });
}

export interface TripCreateInput {
  customerId: number;
  /** Lead first. */
  travelers?: TripTravelerInput[];
  ownerId: number | null;
  title: string;
  description: string | null;
  status?: TripStatus;
  startDate: string | null;
  endDate: string | null;
  currency: string;
  notes: string | null;
  /** One of the master's markets; its code goes in the reference. */
  country: ServiceCountry;
  /** The client's code for the reference; left out, their usual one. */
  clientCode?: string | null;
  items: TripItineraryItemDraft[];
  createdById: number;
}

export async function createTrip(input: TripCreateInput): Promise<TripDetail> {
  const year = input.startDate
    ? new Date(input.startDate).getUTCFullYear()
    : new Date().getUTCFullYear();

  return prisma.$transaction(async (tx) => {
    const { trip, tripItineraryItem, tripDay, trackingSequence } = txClients(tx);

    // Before the sequences, so a rejected traveller doesn't burn a reference.
    const travelerIds = [
      ...new Set(await resolveTripTravelers(tx, input.travelers ?? [], input.customerId, input.createdById)),
    ];

    const reference = await nextTripReference(tx, {
      customerId: input.customerId,
      country: input.country,
      clientCode: input.clientCode,
      startDate: input.startDate,
    });
    const trackingSeq = await reserveSequence(trackingSequence, year);
    const trackingCode = `LA-${year}-${pad4(trackingSeq)}`;

    const created = await trip.create({
      data: {
        reference,
        trackingCode,
        customerId: input.customerId,
        createdById: input.createdById,
        ownerId: input.ownerId,
        title: input.title,
        description: input.description,
        status: input.status ?? 'Draft',
        country: input.country,
        startDate: input.startDate ? new Date(input.startDate) : null,
        endDate: input.endDate ? new Date(input.endDate) : null,
        currency: input.currency,
        notes: input.notes,
      },
      include: tripInclude,
    });

    if (travelerIds.length > 0) {
      await tx.tripTraveler.createMany({
        data: travelerIds.map((travelerId, index) => ({
          tripId: created.id,
          travelerId,
          isPrimary: index === 0,
        })),
      });
    }

    await createDaysForDates(tripDay, created.id, input.startDate, input.endDate);

    if (input.items.length > 0) {
      await tripItineraryItem.createMany({
        data: input.items.map((item, index) => {
          const scheduledAt = parseScheduledAt(item.scheduledAt);
          const endsAt = parseScheduledAt(item.endsAt);
          const reminderMinutesBefore = item.reminderMinutesBefore ?? null;
          return {
            tripId: created.id,
            position: index,
            itemType: item.itemType ?? 'activity',
            description: item.description,
            subtitle: item.subtitle ?? null,
            quantity: asDecimal(item.quantity),
            unitPrice: item.unitPrice == null ? null : asDecimal(item.unitPrice),
            sourceQuoteItemId: item.sourceQuoteItemId ?? null,
            scheduledAt,
            endsAt,
            durationMinutes: item.durationMinutes ?? null,
            reminderMinutesBefore,
            reminderAt: computeReminderAt(scheduledAt, reminderMinutesBefore),
            imageUrl: item.imageUrl ?? null,
            confirmationCode: item.confirmationCode ?? null,
          };
        }),
      });
    }

    const fresh = await trip.findUnique({ where: { id: created.id }, include: tripInclude });
    return serializeDetail(fresh!);
  });
}

export interface TripUpdateInput {
  customerId?: number;
  ownerId?: number | null;
  title?: string;
  description?: string | null;
  status?: TripStatus;
  startDate?: string | null;
  endDate?: string | null;
  currency?: string;
  notes?: string | null;
  /** The reference keeps the country it was made with; this is what the trip is now. */
  country?: ServiceCountry | null;
  /** Replaces who's on the trip, lead first. Someone taken off leaves its events too. */
  travelers?: TripTravelerInput[];
}

/**
 * Makes the trip's travellers exactly `inputs`, lead first. Anyone already on
 * the trip may stay whoever's client they are (imported trips mix them); anyone
 * added must be the trip's client's, or a new name created for that client.
 */
async function replaceTripTravelers(
  tx: Prisma.TransactionClient,
  trip: TripRecord,
  inputs: TripTravelerInput[],
  customerId: number,
  createdById: number,
): Promise<void> {
  const links = new Map((trip.travelers ?? []).map((link) => [link.traveler.id, link]));
  const travelerIds = [
    ...new Set(await resolveTripTravelers(tx, inputs, customerId, createdById, new Set(links.keys()))),
  ];
  const keep = new Set(travelerIds);

  const removed = [...links.values()].filter((link) => !keep.has(link.traveler.id)).map((link) => link.id);
  if (removed.length > 0) await tx.tripTraveler.deleteMany({ where: { id: { in: removed } } });

  for (const [index, travelerId] of travelerIds.entries()) {
    const isPrimary = index === 0;
    const link = links.get(travelerId);
    if (!link) {
      await tx.tripTraveler.create({ data: { tripId: trip.id, travelerId, isPrimary } });
    } else if (link.isPrimary !== isPrimary) {
      await tx.tripTraveler.update({ where: { id: link.id }, data: { isPrimary } });
    }
  }
}

export async function updateTrip(params: {
  id: number;
  userId: number;
  isAdmin: boolean;
  input: TripUpdateInput;
}): Promise<TripDetail | { error: string; status?: number }> {
  const existing = await tripClient.findUnique({ where: { id: params.id }, include: tripInclude });
  if (!existing) return { error: 'Trip not found', status: 404 };
  if (!canEditTrip(existing, params.userId, params.isAdmin, await tripPeers(params.userId, params.isAdmin))) {
    return { error: `Cannot edit a trip in status "${existing.status}"`, status: 400 };
  }
  // A staged resource no event used is verified (billed or not) before the
  // trip closes; the trip page does that and completes it in one step.
  if (params.input.status === 'Completed' && existing.status !== 'Completed') {
    const detail = serializeDetail(existing);
    const pending = unverifiedResources(detail.resources, detail.items);
    if (pending.length > 0) {
      return { error: `${verificationNotice(pending.length)} before this trip can be completed`, status: 409 };
    }
  }

  const customerId = params.input.customerId ?? existing.customerId;
  try {
    await prisma.$transaction(async (tx) => {
      const { trip } = txClients(tx);
      await trip.update({
        where: { id: params.id },
        data: {
          customerId,
          ownerId: params.input.ownerId === undefined ? existing.ownerId : params.input.ownerId,
          title: params.input.title ?? existing.title,
          description: params.input.description === undefined ? existing.description : params.input.description,
          status: params.input.status ?? existing.status,
          country: params.input.country === undefined ? (existing.country ?? null) : params.input.country,
          startDate:
            params.input.startDate === undefined
              ? existing.startDate
              : !params.input.startDate
                ? null
                : new Date(params.input.startDate),
          endDate:
            params.input.endDate === undefined
              ? existing.endDate
              : !params.input.endDate
                ? null
                : new Date(params.input.endDate),
          currency: params.input.currency ?? existing.currency,
          notes: params.input.notes === undefined ? existing.notes : params.input.notes,
        },
      });
      if (params.input.travelers) {
        await replaceTripTravelers(tx, existing, params.input.travelers, customerId, params.userId);
      }
      await syncDaysToDates(tx, existing, {
        start: params.input.startDate === undefined ? existing.startDate : params.input.startDate,
        end: params.input.endDate === undefined ? existing.endDate : params.input.endDate,
      });
    });
  } catch (error) {
    if (error instanceof TripTravelerError) return { error: error.message, status: 400 };
    throw error;
  }

  const refreshed = await tripClient.findUnique({ where: { id: params.id }, include: tripInclude });
  return serializeDetail(refreshed!);
}

export async function deleteTrip(params: {
  id: number;
  userId: number;
  isAdmin: boolean;
}): Promise<true | { error: string; status?: number }> {
  const existing = await tripClient.findUnique({ where: { id: params.id }, include: tripInclude });
  if (!existing) return { error: 'Trip not found', status: 404 };
  // The creator, or anyone in a group with them (peers include the user).
  const peers = await tripPeers(params.userId, params.isAdmin);
  if (!params.isAdmin && !peers?.has(existing.createdById)) {
    return { error: 'Only the creator or someone in their group can delete this trip', status: 403 };
  }
  if (existing.status !== 'Draft' && existing.status !== 'Cancelled') {
    return { error: `Cannot delete a trip in status "${existing.status}"`, status: 400 };
  }
  await tripClient.delete({ where: { id: params.id } });
  return true;
}

export async function addTripItems(params: {
  tripId: number;
  userId: number;
  isAdmin: boolean;
  items: TripItineraryItemDraft[];
}): Promise<TripDetail | { error: string; status?: number }> {
  const existing = await tripClient.findUnique({ where: { id: params.tripId }, include: tripInclude });
  if (!existing) return { error: 'Trip not found', status: 404 };
  if (!canEditTrip(existing, params.userId, params.isAdmin, await tripPeers(params.userId, params.isAdmin))) {
    return { error: `Cannot edit a trip in status "${existing.status}"`, status: 400 };
  }

  const dayIds = new Set((existing.days ?? []).map((day) => day.id));
  if (params.items.some((item) => item.dayId != null && !dayIds.has(item.dayId))) {
    return { error: 'Day not found on this trip', status: 400 };
  }
  const crewError = await crewProblem(params.items);
  if (crewError) return { error: crewError, status: 400 };
  const resourceError = resourceProblem(existing, params.items.map((item) => item.resourceIds));
  if (resourceError) return { error: resourceError, status: 400 };

  let outcome: { detail: TripDetail; createdIds: number[] };
  try {
    outcome = await prisma.$transaction(async (tx) => {
      const { trip, tripItineraryItem } = txClients(tx);
      // One past the highest position in use, not the item count. Deleting an
      // item leaves a gap, so counting would hand the new item a position that
      // an existing one already holds.
      const startPosition = existing.items.reduce(
        (highest, item) => Math.max(highest, item.position + 1),
        0,
      );
      const created = await tripItineraryItem.createManyAndReturn({
        select: { id: true, position: true },
        data: params.items.map((item, idx) => {
          const scheduledAt = parseScheduledAt(item.scheduledAt);
          const endsAt = parseScheduledAt(item.endsAt);
          const reminderMinutesBefore = item.reminderMinutesBefore ?? null;
          return {
            tripId: params.tripId,
            dayId: item.dayId ?? null,
            position: startPosition + idx,
            itemType: item.itemType ?? 'activity',
            category: item.category ?? 'activity',
            body: item.body ?? null,
            timeLabel: item.timeLabel ?? null,
            providerName: item.providerName ?? null,
            bookingUrl: item.bookingUrl ?? null,
            phone: item.phone ?? null,
            placeName: item.placeName ?? null,
            address: item.address ?? null,
            details: item.details ?? undefined,
            description: item.description,
            subtitle: item.subtitle ?? null,
            quantity: asDecimal(item.quantity),
            unitPrice: item.unitPrice == null ? null : asDecimal(item.unitPrice),
            sourceQuoteItemId: item.sourceQuoteItemId ?? null,
            scheduledAt,
            endsAt,
            durationMinutes: item.durationMinutes ?? null,
            reminderMinutesBefore,
            reminderAt: computeReminderAt(scheduledAt, reminderMinutesBefore),
            imageUrl: item.imageUrl ?? null,
            confirmationCode: item.confirmationCode ?? null,
            driverId: item.driverId ?? null,
            officerId: item.officerId ?? null,
            vehicleId: item.vehicleId ?? null,
          };
        }),
      });
      const idAt = new Map(created.map((row) => [row.position, row.id]));
      const createdIds = params.items.map((_, idx) => idAt.get(startPosition + idx)!);
      await linkEventTravelers(
        tx,
        existing,
        createdIds.map((itemId, idx) => ({ itemId, travelers: params.items[idx].travelers ?? [] })),
        params.userId,
      );
      const resourceLinks = createdIds.flatMap((itemId, idx) =>
        [...new Set(params.items[idx].resourceIds ?? [])].map((resourceId) => ({ itemId, resourceId })),
      );
      if (resourceLinks.length > 0) await tx.tripItemResource.createMany({ data: resourceLinks });
      const fresh = await trip.findUnique({ where: { id: params.tripId }, include: tripInclude });
      return { detail: serializeDetail(fresh!), createdIds };
    });
  } catch (error) {
    if (error instanceof TripTravelerError) return { error: error.message, status: 400 };
    throw error;
  }

  // A movement may be saved without its crew; the desk is told what's missing.
  for (const [idx, item] of params.items.entries()) {
    const gaps = crewGaps(item);
    if (gaps.length > 0) {
      await syncCrewGapNotifications({
        trip: existing,
        item: { id: outcome.createdIds[idx], description: item.description },
        gaps,
      });
    }
  }
  return outcome.detail;
}

export interface TripItineraryItemUpdateInput {
  category?: string;
  body?: string | null;
  timeLabel?: string | null;
  providerName?: string | null;
  bookingUrl?: string | null;
  phone?: string | null;
  placeName?: string | null;
  address?: string | null;
  details?: Record<string, string> | null;
  dayId?: number | null;
  itemType?: TripItemType;
  description?: string;
  subtitle?: string | null;
  quantity?: number;
  unitPrice?: number | null;
  completed?: boolean;
  scheduledAt?: string | null;
  endsAt?: string | null;
  durationMinutes?: number | null;
  reminderMinutesBefore?: number | null;
  imageUrl?: string | null;
  confirmationCode?: string | null;
  driverId?: number | null;
  officerId?: number | null;
  vehicleId?: number | null;
  /** Replaces the event's travellers; left out, they stay as they are. */
  travelers?: TripTravelerInput[];
  /** Replaces the staged resources it draws on; left out, they stay as they are. */
  resourceIds?: number[];
}

export async function updateTripItem(params: {
  tripId: number;
  itemId: number;
  userId: number;
  isAdmin: boolean;
  input: TripItineraryItemUpdateInput;
}): Promise<TripDetail | { error: string; status?: number }> {
  const existing = await tripClient.findUnique({ where: { id: params.tripId }, include: tripInclude });
  if (!existing) return { error: 'Trip not found', status: 404 };
  if (!canEditTrip(existing, params.userId, params.isAdmin, await tripPeers(params.userId, params.isAdmin))) {
    return { error: `Cannot edit a trip in status "${existing.status}"`, status: 400 };
  }
  const item = existing.items.find((i) => i.id === params.itemId);
  if (!item) return { error: 'Item not found', status: 404 };

  const nextDayId = params.input.dayId;
  if (nextDayId != null && !(existing.days ?? []).some((day) => day.id === nextDayId)) {
    return { error: 'Day not found on this trip', status: 400 };
  }
  const crewError = await crewProblem([params.input], item);
  if (crewError) return { error: crewError, status: 400 };
  const resourceError = resourceProblem(existing, [params.input.resourceIds]);
  if (resourceError) return { error: resourceError, status: 400 };

  // Crew before and after the edit, so the gap note can follow it.
  const pick = <K extends 'category' | 'driverId' | 'officerId' | 'vehicleId' | 'details'>(key: K) =>
    params.input[key] !== undefined ? params.input[key] : item[key];
  const gapsBefore = crewGaps(item);
  const gapsAfter = crewGaps({
    category: pick('category'),
    driverId: pick('driverId'),
    officerId: pick('officerId'),
    vehicleId: pick('vehicleId'),
    details: pick('details'),
  });

  let detail: TripDetail;
  try {
    detail = await prisma.$transaction(async (tx) => {
      const { trip, tripItineraryItem } = txClients(tx);
      const data: Record<string, unknown> = {};
      if (params.input.dayId !== undefined) data.dayId = params.input.dayId;
      if (params.input.itemType !== undefined) data.itemType = params.input.itemType;
      if (params.input.category !== undefined) data.category = params.input.category;
      if (params.input.body !== undefined) data.body = params.input.body;
      if (params.input.timeLabel !== undefined) data.timeLabel = params.input.timeLabel;
      if (params.input.providerName !== undefined) data.providerName = params.input.providerName;
      if (params.input.bookingUrl !== undefined) data.bookingUrl = params.input.bookingUrl;
      if (params.input.phone !== undefined) data.phone = params.input.phone;
      if (params.input.placeName !== undefined) data.placeName = params.input.placeName;
      if (params.input.address !== undefined) data.address = params.input.address;
      if (params.input.details !== undefined) data.details = params.input.details ?? null;
      if (params.input.description !== undefined) data.description = params.input.description;
      if (params.input.subtitle !== undefined) data.subtitle = params.input.subtitle;
      if (params.input.quantity !== undefined) data.quantity = asDecimal(params.input.quantity);
      if (params.input.unitPrice !== undefined) {
        data.unitPrice = params.input.unitPrice == null ? null : asDecimal(params.input.unitPrice);
      }
      if (params.input.completed !== undefined) {
        data.completedAt = params.input.completed ? new Date() : null;
      }
      if (params.input.imageUrl !== undefined) data.imageUrl = params.input.imageUrl;
      if (params.input.confirmationCode !== undefined) {
        data.confirmationCode = params.input.confirmationCode;
      }
      if (params.input.driverId !== undefined) data.driverId = params.input.driverId;
      if (params.input.officerId !== undefined) data.officerId = params.input.officerId;
      if (params.input.vehicleId !== undefined) data.vehicleId = params.input.vehicleId;
      if (params.input.endsAt !== undefined) {
        data.endsAt = parseScheduledAt(params.input.endsAt);
      }

      // Schedule + reminder are coupled: any change recomputes reminderAt and clears reminderSentAt.
      const scheduleChanged =
        params.input.scheduledAt !== undefined ||
        params.input.reminderMinutesBefore !== undefined;

      const nextScheduledAt =
        params.input.scheduledAt !== undefined
          ? parseScheduledAt(params.input.scheduledAt)
          : item.scheduledAt;
      const nextReminderMinutes =
        params.input.reminderMinutesBefore !== undefined
          ? params.input.reminderMinutesBefore
          : item.reminderMinutesBefore;

      if (params.input.scheduledAt !== undefined) {
        data.scheduledAt = nextScheduledAt;
      }
      if (params.input.durationMinutes !== undefined) {
        data.durationMinutes = params.input.durationMinutes;
      }
      if (params.input.reminderMinutesBefore !== undefined) {
        data.reminderMinutesBefore = nextReminderMinutes;
      }
      if (scheduleChanged) {
        data.reminderAt = computeReminderAt(nextScheduledAt, nextReminderMinutes);
        data.reminderSentAt = null;
      }

      await tripItineraryItem.update({ where: { id: params.itemId }, data });
      if (params.input.travelers !== undefined) {
        await tx.tripItemTraveler.deleteMany({ where: { itemId: params.itemId } });
        await linkEventTravelers(
          tx,
          existing,
          [{ itemId: params.itemId, travelers: params.input.travelers }],
          params.userId,
        );
      }
      if (params.input.resourceIds !== undefined) {
        await tx.tripItemResource.deleteMany({ where: { itemId: params.itemId } });
        const resourceIds = [...new Set(params.input.resourceIds)];
        if (resourceIds.length > 0) {
          await tx.tripItemResource.createMany({
            data: resourceIds.map((resourceId) => ({ itemId: params.itemId, resourceId })),
          });
        }
      }
      const fresh = await trip.findUnique({ where: { id: params.tripId }, include: tripInclude });
      return serializeDetail(fresh!);
    });
  } catch (error) {
    if (error instanceof TripTravelerError) return { error: error.message, status: 400 };
    throw error;
  }

  await syncCrewGapNotifications({
    trip: existing,
    item: { id: params.itemId, description: params.input.description ?? item.description },
    gaps: gapsAfter,
    before: gapsBefore,
  });
  return detail;
}

export async function deleteTripItem(params: {
  tripId: number;
  itemId: number;
  userId: number;
  isAdmin: boolean;
}): Promise<TripDetail | { error: string; status?: number }> {
  const existing = await tripClient.findUnique({ where: { id: params.tripId }, include: tripInclude });
  if (!existing) return { error: 'Trip not found', status: 404 };
  if (!canEditTrip(existing, params.userId, params.isAdmin, await tripPeers(params.userId, params.isAdmin))) {
    return { error: `Cannot edit a trip in status "${existing.status}"`, status: 400 };
  }
  const item = existing.items.find((i) => i.id === params.itemId);
  if (!item) return { error: 'Item not found', status: 404 };

  return prisma.$transaction(async (tx) => {
    const { trip, tripItineraryItem } = txClients(tx);
    await tripItineraryItem.delete({ where: { id: params.itemId } });
    const fresh = await trip.findUnique({ where: { id: params.tripId }, include: tripInclude });
    return serializeDetail(fresh!);
  });
}

export interface CreateTripFromQuoteInput {
  quoteId: number;
  actorUserId: number;
  ownerId?: number | null;
  title?: string;
  description?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  notes?: string | null;
  /** One of the master's markets; its code goes in the reference. */
  country: ServiceCountry;
}

export async function createTripFromQuote(input: CreateTripFromQuoteInput): Promise<
  | { trip: TripDetail; trackingCode: string; quoteCustomerId: number; quoteCurrency: string }
  | { error: string; status?: number }
> {
  // Outer transaction: re-read the quote inside the tx, then build the trip.
  const result = await prisma.$transaction(async (tx) => {
    const { quote, trip, tripItineraryItem, tripDay, trackingSequence } = txClients(tx);

    const quoteRecord = await quote.findUnique({
      where: { id: input.quoteId },
      include: { items: true, trip: { select: { id: true } } },
    });

    if (!quoteRecord) {
      return { error: 'Quote not found', status: 404 } as const;
    }
    if (quoteRecord.status !== 'Approved') {
      return {
        error: `Only Approved quotes can spawn a trip (current: ${quoteRecord.status})`,
        status: 400,
      } as const;
    }
    if (quoteRecord.trip) {
      return { error: 'A trip already exists for this quote', status: 409 } as const;
    }

    // Generate or reuse the trackingCode
    const year = new Date().getUTCFullYear();
    let trackingCode = quoteRecord.trackingCode;
    if (!trackingCode) {
      const trackingSeq = await reserveSequence(trackingSequence, year);
      trackingCode = `LA-${year}-${pad4(trackingSeq)}`;
      await quote.update({ where: { id: quoteRecord.id }, data: { trackingCode } });
    }

    const reference = await nextTripReference(tx, {
      customerId: quoteRecord.customerId,
      country: input.country,
      startDate: input.startDate,
    });

    const startDate = input.startDate ? new Date(input.startDate) : new Date();
    const endDate = input.endDate
      ? new Date(input.endDate)
      : quoteRecord.expiryDate ?? null;

    const created = await trip.create({
      data: {
        reference,
        trackingCode,
        customerId: quoteRecord.customerId,
        sourceQuoteId: quoteRecord.id,
        createdById: input.actorUserId,
        ownerId: input.ownerId ?? input.actorUserId,
        title: input.title?.trim() || quoteRecord.subject,
        description: input.description ?? null,
        status: 'Planned',
        country: input.country,
        startDate,
        endDate,
        currency: quoteRecord.currency,
        notes: input.notes ?? null,
      },
      include: tripInclude,
    });

    await createDaysForDates(tripDay, created.id, startDate, endDate);

    if (quoteRecord.items.length > 0) {
      await tripItineraryItem.createMany({
        data: quoteRecord.items
          .sort((a, b) => a.position - b.position)
          .map((item, idx) => ({
            tripId: created.id,
            position: idx,
            description: item.description,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            sourceQuoteItemId: item.id,
          })),
      });
    }

    const fresh = await trip.findUnique({ where: { id: created.id }, include: tripInclude });
    return {
      trip: serializeDetail(fresh!),
      trackingCode,
      quoteCustomerId: quoteRecord.customerId,
      quoteCurrency: quoteRecord.currency,
    } as const;
  });

  return result;
}

export async function listOwnerCandidates(excludeUserId: number) {
  return prisma.user.findMany({
    where: { status: 'active', id: { not: excludeUserId } },
    select: { id: true, name: true, email: true },
    orderBy: { name: 'asc' },
  });
}

// ── Itinerary days ─────────────────────────────────────────────────────────
//
// Days are first-class rows now. They used to be derived on the client by
// bucketing items on `scheduledAt`, which meant a day with no events could not
// exist — "Add another day" lived in React state and vanished on refresh.

const MAX_TRIP_DAYS = 60;

/**
 * "YYYY-MM-DD" of every date from `start` to `end` inclusive, read in UTC the
 * way the trip's own dates are. None when either date is missing or the end
 * comes first; never more than MAX_TRIP_DAYS.
 */
export function tripDayKeys(
  start: string | Date | null | undefined,
  end: string | Date | null | undefined,
): string[] {
  if (!start || !end) return [];
  const first = new Date(start);
  const last = new Date(end);
  if (Number.isNaN(first.getTime()) || Number.isNaN(last.getTime())) return [];
  const from = Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), first.getUTCDate());
  const to = Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), last.getUTCDate());
  const keys: string[] = [];
  for (let at = from; at <= to && keys.length < MAX_TRIP_DAYS; at += 86_400_000) {
    keys.push(new Date(at).toISOString().slice(0, 10));
  }
  return keys;
}

/**
 * The trip's dates once `removed` is gone. Deleting the first or last dated
 * day pulls the trip's start or end in to the next dated day, so the dates on
 * the trip keep matching its itinerary. A middle day changes nothing, and so
 * does the last dated day of all: the trip keeps the dates it had.
 */
export function tripDatesWithoutDay(
  trip: { startDate: Date | null; endDate: Date | null },
  removed: { dateKey: string | null },
  remaining: Array<{ dateKey: string | null }>,
): { startDate?: Date; endDate?: Date } | null {
  if (!removed.dateKey) return null;
  const keys = remaining.flatMap((day) => (day.dateKey ? [day.dateKey] : [])).sort();
  if (keys.length === 0) return null;
  const startKey = trip.startDate?.toISOString().slice(0, 10) ?? null;
  const endKey = trip.endDate?.toISOString().slice(0, 10) ?? null;
  const change: { startDate?: Date; endDate?: Date } = {};
  if (startKey && removed.dateKey <= startKey && keys[0] > startKey) change.startDate = new Date(keys[0]);
  const last = keys[keys.length - 1];
  if (endKey && removed.dateKey >= endKey && last < endKey) change.endDate = new Date(last);
  return change.startDate || change.endDate ? change : null;
}

/**
 * A new trip's itinerary opens with one day per date between its start and
 * end, so the planner fills the days in rather than adding them one by one.
 */
/**
 * New trip dates reshape the itinerary (lib/trip-day-sync.ts): days now outside
 * the range go, their events drop into Unscheduled, and each date the range
 * gained gets a day. Then the days are renumbered in date order.
 */
async function syncDaysToDates(
  tx: Prisma.TransactionClient,
  existing: TripRecord,
  after: { start: string | Date | null | undefined; end: string | Date | null | undefined },
): Promise<void> {
  const days = existing.days ?? [];
  const plan = planDaySync({ days, before: { start: existing.startDate, end: existing.endDate }, after });
  if (!plan) return;
  const { tripDay } = txClients(tx);
  for (const day of plan.remove) await tripDay.delete({ where: { id: day.id } });
  if (plan.add.length > 0) {
    await tripDay.createMany({
      data: plan.add.map((dateKey, index) => ({ tripId: existing.id, dateKey, dayNumber: days.length + index + 1 })),
    });
  }
  const current = await tripDay.findMany({ where: { tripId: existing.id }, orderBy: [{ dayNumber: 'asc' }] });
  await renumberDays(tripDay, dayOrder(current));
}

async function createDaysForDates(
  tripDay: TripDayCollectionClient,
  tripId: number,
  start: string | Date | null | undefined,
  end: string | Date | null | undefined,
): Promise<void> {
  const keys = tripDayKeys(start, end);
  if (keys.length === 0) return;
  await tripDay.createMany({
    data: keys.map((dateKey, index) => ({ tripId, dateKey, dayNumber: index + 1 })),
  });
}

/** Shift a "YYYY-MM-DD" key by whole days, staying in local calendar terms. */
function shiftDateKey(key: string, days: number): string | null {
  const parsed = parseDateKey(key);
  return parsed ? dateKey(addDays(parsed, days)) : null;
}

type DayGuard =
  | { error: string; status: number }
  | { trip: TripRecord; days: TripDayRecord[] };

async function loadTripForDayEdit(
  tripId: number,
  userId: number,
  isAdmin: boolean,
): Promise<DayGuard> {
  const trip = await tripClient.findUnique({ where: { id: tripId }, include: tripInclude });
  if (!trip) return { error: 'Trip not found', status: 404 };
  if (!canEditTrip(trip, userId, isAdmin, await tripPeers(userId, isAdmin))) {
    return { error: `Cannot edit a trip in status "${trip.status}"`, status: 400 };
  }
  const days = [...(trip.days ?? [])].sort((a, b) => a.dayNumber - b.dayNumber);
  return { trip, days };
}

/**
 * Rewrite `dayNumber` to a dense 1..N in the given order.
 *
 * Deliberately not a unique constraint on `(tripId, dayNumber)`: Postgres
 * checks uniqueness per row, so any bulk shift would transiently collide and
 * force a two-phase negative-offset dance. Renumbering after the fact is
 * simpler and idempotent.
 */
async function renumberDays(
  client: TripDayCollectionClient,
  ordered: Array<{ id: number; dayNumber: number }>,
): Promise<void> {
  for (let index = 0; index < ordered.length; index += 1) {
    const target = index + 1;
    if (ordered[index].dayNumber !== target) {
      await client.update({ where: { id: ordered[index].id }, data: { dayNumber: target } });
    }
  }
}

async function refreshDetail(client: TripCollectionClient, tripId: number): Promise<TripDetail> {
  const fresh = await client.findUnique({ where: { id: tripId }, include: tripInclude });
  return serializeDetail(fresh!);
}

export async function createTripDay(params: {
  tripId: number;
  userId: number;
  isAdmin: boolean;
  /** Insert directly after this day. Omit to append. */
  afterDayId?: number | null;
  /** Insert before every existing day. */
  atStart?: boolean;
  dateKey?: string | null;
  title?: string | null;
}): Promise<TripDetail | { error: string; status?: number }> {
  const guard = await loadTripForDayEdit(params.tripId, params.userId, params.isAdmin);
  if ('error' in guard) return guard;
  const { days } = guard;

  if (days.length >= MAX_TRIP_DAYS) {
    return { error: `A trip cannot have more than ${MAX_TRIP_DAYS} days`, status: 400 };
  }

  let index = days.length;
  if (params.atStart) {
    index = 0;
  } else if (params.afterDayId != null) {
    const at = days.findIndex((day) => day.id === params.afterDayId);
    if (at === -1) return { error: 'Day not found on this trip', status: 400 };
    index = at + 1;
  }

  // Suggest a date from whichever neighbour we can see. Other days keep their
  // own dates — an insert should not silently reschedule the rest of the trip.
  let dateKey = params.dateKey ?? null;
  if (dateKey === null) {
    const before = index > 0 ? days[index - 1] : null;
    const after = index < days.length ? days[index] : null;
    if (before?.dateKey) dateKey = shiftDateKey(before.dateKey, 1);
    else if (after?.dateKey) dateKey = shiftDateKey(after.dateKey, -1);
  }

  return prisma.$transaction(async (tx) => {
    const { trip, tripDay } = txClients(tx);
    const created = await tripDay.create({
      data: {
        tripId: params.tripId,
        dateKey,
        dayNumber: days.length + 1,
        title: params.title ?? null,
      },
    });
    const ordered = [...days];
    ordered.splice(index, 0, created);
    await renumberDays(tripDay, ordered);
    return refreshDetail(trip, params.tripId);
  });
}

export async function updateTripDay(params: {
  tripId: number;
  dayId: number;
  userId: number;
  isAdmin: boolean;
  title?: string | null;
  summary?: string | null;
  dateKey?: string | null;
}): Promise<TripDetail | { error: string; status?: number }> {
  const guard = await loadTripForDayEdit(params.tripId, params.userId, params.isAdmin);
  if ('error' in guard) return guard;
  if (!guard.days.some((day) => day.id === params.dayId)) {
    return { error: 'Day not found on this trip', status: 404 };
  }

  const data: Record<string, unknown> = {};
  if (params.title !== undefined) data.title = params.title;
  if (params.summary !== undefined) data.summary = params.summary;
  if (params.dateKey !== undefined) data.dateKey = params.dateKey;
  if (Object.keys(data).length === 0) return { error: 'Nothing to update', status: 400 };

  return prisma.$transaction(async (tx) => {
    const { trip, tripDay } = txClients(tx);
    await tripDay.update({ where: { id: params.dayId }, data });
    return refreshDetail(trip, params.tripId);
  });
}

export async function deleteTripDay(params: {
  tripId: number;
  dayId: number;
  userId: number;
  isAdmin: boolean;
  /** `unschedule` (default) keeps the events; `delete` removes them too. */
  mode?: 'unschedule' | 'delete';
}): Promise<TripDetail | { error: string; status?: number }> {
  const guard = await loadTripForDayEdit(params.tripId, params.userId, params.isAdmin);
  if ('error' in guard) return guard;
  if (!guard.days.some((day) => day.id === params.dayId)) {
    return { error: 'Day not found on this trip', status: 404 };
  }

  return prisma.$transaction(async (tx) => {
    const { trip, tripDay, tripItineraryItem } = txClients(tx);

    if (params.mode === 'delete') {
      await tripItineraryItem.deleteMany({ where: { tripId: params.tripId, dayId: params.dayId } });
    } else {
      // Default: events survive and drop into the Unscheduled tray. Deleting a
      // day should never silently destroy the work that was on it.
      await tripItineraryItem.updateMany({
        where: { tripId: params.tripId, dayId: params.dayId },
        data: { dayId: null },
      });
    }

    await tripDay.delete({ where: { id: params.dayId } });
    const remaining = guard.days.filter((day) => day.id !== params.dayId);
    await renumberDays(tripDay, remaining);
    // An edge day takes the trip's start or end with it.
    const removed = guard.days.find((day) => day.id === params.dayId)!;
    const dates = tripDatesWithoutDay(guard.trip, removed, remaining);
    if (dates) await trip.update({ where: { id: params.tripId }, data: dates });
    return refreshDetail(trip, params.tripId);
  });
}

export async function duplicateTripDay(params: {
  tripId: number;
  dayId: number;
  userId: number;
  isAdmin: boolean;
  includeEvents?: boolean;
}): Promise<TripDetail | { error: string; status?: number }> {
  const guard = await loadTripForDayEdit(params.tripId, params.userId, params.isAdmin);
  if ('error' in guard) return guard;
  const { trip: record, days } = guard;

  if (days.length >= MAX_TRIP_DAYS) {
    return { error: `A trip cannot have more than ${MAX_TRIP_DAYS} days`, status: 400 };
  }
  const index = days.findIndex((day) => day.id === params.dayId);
  if (index === -1) return { error: 'Day not found on this trip', status: 404 };
  const source = days[index];
  const sourceItems = record.items.filter((item) => item.dayId === params.dayId);

  return prisma.$transaction(async (tx) => {
    const { trip, tripDay, tripItineraryItem } = txClients(tx);
    const created = await tripDay.create({
      data: {
        tripId: params.tripId,
        dateKey: source.dateKey ? shiftDateKey(source.dateKey, 1) : null,
        dayNumber: days.length + 1,
        title: source.title ? `${source.title} (copy)` : null,
        summary: source.summary,
      },
    });

    if (params.includeEvents !== false && sourceItems.length > 0) {
      const copies = await tripItineraryItem.createManyAndReturn({
        select: { id: true, position: true },
        data: sourceItems.map((item, offset) => ({
          tripId: params.tripId,
          dayId: created.id,
          position: offset,
          itemType: item.itemType,
          category: item.category,
          body: item.body,
          timeLabel: item.timeLabel,
          providerName: item.providerName,
          bookingUrl: item.bookingUrl,
          phone: item.phone,
          placeName: item.placeName,
          address: item.address,
          details: item.details ?? undefined,
          description: item.description,
          subtitle: item.subtitle,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          sourceQuoteItemId: null,
          // The copy lands on a new date, so the old instant would be wrong.
          // It stays untimed until the user schedules it.
          scheduledAt: null,
          endsAt: null,
          durationMinutes: item.durationMinutes,
          reminderMinutesBefore: item.reminderMinutesBefore,
          reminderAt: null,
          imageUrl: item.imageUrl,
          confirmationCode: item.confirmationCode,
          // The same crew usually works the repeated day; easy to change per event.
          driverId: item.driverId,
          officerId: item.officerId,
          vehicleId: item.vehicleId,
        })),
      });
      // And the same travellers.
      const travelers = copies.flatMap((copy) =>
        (sourceItems[copy.position]?.travelers ?? []).map((link) => ({
          itemId: copy.id,
          tripTravelerId: link.tripTravelerId,
        })),
      );
      if (travelers.length > 0) await tx.tripItemTraveler.createMany({ data: travelers });
      // And the same staged resources: the repeated day draws on the same pool.
      const resources = copies.flatMap((copy) =>
        (sourceItems[copy.position]?.resources ?? []).map((link) => ({ itemId: copy.id, resourceId: link.resourceId })),
      );
      if (resources.length > 0) await tx.tripItemResource.createMany({ data: resources });
    }

    const ordered = [...days];
    ordered.splice(index + 1, 0, created);
    await renumberDays(tripDay, ordered);
    return refreshDetail(trip, params.tripId);
  });
}

export async function reorderTripDays(params: {
  tripId: number;
  userId: number;
  isAdmin: boolean;
  dayIds: number[];
}): Promise<TripDetail | { error: string; status?: number }> {
  const guard = await loadTripForDayEdit(params.tripId, params.userId, params.isAdmin);
  if ('error' in guard) return guard;
  const { days } = guard;

  const known = new Set(days.map((day) => day.id));
  if (params.dayIds.length !== days.length || params.dayIds.some((id) => !known.has(id))) {
    return { error: 'The day order must list every day on this trip exactly once', status: 400 };
  }
  if (new Set(params.dayIds).size !== params.dayIds.length) {
    return { error: 'The day order contains duplicates', status: 400 };
  }

  const byId = new Map(days.map((day) => [day.id, day]));
  const ordered = params.dayIds.map((id) => byId.get(id)!);

  return prisma.$transaction(async (tx) => {
    const { trip, tripDay } = txClients(tx);
    await renumberDays(tripDay, ordered);
    return refreshDetail(trip, params.tripId);
  });
}

/**
 * Set the day and order of items in one shot.
 *
 * Takes complete per-day orderings rather than a `{itemId, toDay, toIndex}`
 * delta: that shape is idempotent, so a lost response followed by a retry is
 * harmless, it validates trivially, and a single call covers a cross-day move.
 */
export async function reorderTripItems(params: {
  tripId: number;
  userId: number;
  isAdmin: boolean;
  days: Array<{ dayId: number | null; itemIds: number[] }>;
}): Promise<{ ok: true } | { error: string; status?: number }> {
  const existing = await tripClient.findUnique({
    where: { id: params.tripId },
    include: tripInclude,
  });
  if (!existing) return { error: 'Trip not found', status: 404 };
  if (!canEditTrip(existing, params.userId, params.isAdmin, await tripPeers(params.userId, params.isAdmin))) {
    return { error: `Cannot edit a trip in status "${existing.status}"`, status: 400 };
  }

  const tripItemIds = new Set(existing.items.map((item) => item.id));
  const tripDayIds = new Set((existing.days ?? []).map((day) => day.id));
  const seen = new Set<number>();

  for (const group of params.days) {
    if (group.dayId !== null && !tripDayIds.has(group.dayId)) {
      return { error: 'Day not found on this trip', status: 400 };
    }
    for (const itemId of group.itemIds) {
      // Never let a reorder reach across trips.
      if (!tripItemIds.has(itemId)) {
        return { error: 'Item not found on this trip', status: 400 };
      }
      if (seen.has(itemId)) {
        return { error: 'An item appears more than once in the new order', status: 400 };
      }
      seen.add(itemId);
    }
  }

  await prisma.$transaction(async (tx) => {
    const { tripItineraryItem } = txClients(tx);
    for (const group of params.days) {
      for (let index = 0; index < group.itemIds.length; index += 1) {
        await tripItineraryItem.update({
          where: { id: group.itemIds[index] },
          data: { dayId: group.dayId, position: index },
        });
      }
    }
  });

  // Deliberately not the refreshed trip: the client is mid-drag with its own
  // optimistic state, and re-hydrating would fight it and flash the list.
  return { ok: true };
}
