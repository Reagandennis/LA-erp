import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const sendEmail = vi.fn(async () => ({ messageId: 'm1' }));
vi.mock('@/lib/email', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/email')>()),
  sendEmail,
  isEmailConfigured: () => true,
}));
vi.mock('@/lib/organization', () => ({ getOrganizationSettings: async () => ({ companyName: null }) }));
vi.mock('@/lib/document-pdf', () => ({}));

const findMany = vi.fn();
const count = vi.fn();
const findUnique = vi.fn();
vi.mock('@/lib/prisma', () => ({
  prisma: {
    user: { findMany },
    tripLogEntry: { count },
    tripCloseout: { findUnique },
  },
}));

const { notifyTripCompleted, summarizeCompletedTrip, tripPageUrl } = await import('@/lib/trip-completed-notify');
type Trip = Parameters<typeof summarizeCompletedTrip>[0];

const item = (over: Record<string, unknown>) => ({ completedAt: null, driver: null, officer: null, vehicle: null, ...over });

const trip = {
  id: 42,
  reference: 'BRG-KEN-DEC-0042',
  title: 'Nairobi delegation',
  status: 'Completed',
  country: 'Kenya',
  startDate: '2026-11-20T00:00:00.000Z',
  endDate: '2026-11-23T00:00:00.000Z',
  customer: { id: 1, name: 'Jane Client', company: 'Acme <Ltd>', email: null },
  travelers: [{ id: 1, name: 'A', isPrimary: true }, { id: 2, name: 'B', isPrimary: false }],
  createdBy: { id: 5, name: 'Planner', email: 'p@example.com' },
  owner: { id: 6, name: 'Owner', email: 'o@example.com' },
  sourceQuote: { id: 3, reference: 'Q-0003' },
  logCount: 7,
  days: [{}, {}, {}, {}],
  items: [
    item({ completedAt: '2026-11-20T10:00:00Z', driver: { name: 'Driver One' }, vehicle: { registration: 'KDA 123A' } }),
    item({ completedAt: '2026-11-21T10:00:00Z', driver: { name: 'Driver One' }, officer: { name: 'Officer Two' } }),
    item({}),
  ],
  dayLogs: [
    { kind: 'vehicle', startOdometer: 1000, endOdometer: 1120 },
    { kind: 'vehicle', startOdometer: 1120, endOdometer: 1200 },
    { kind: 'driver', startOdometer: null, endOdometer: null },
  ],
} as unknown as Trip;

describe('trip completed notification', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    findMany.mockResolvedValue([
      { name: 'Admin A', email: 'a@example.com' },
      { name: 'Admin B', email: null },
    ]);
    count.mockResolvedValue(1);
    findUnique.mockResolvedValue(null);
  });

  it('summarises crew, events and kilometres', () => {
    expect(summarizeCompletedTrip(trip)).toEqual({
      days: 4,
      events: 3,
      eventsDone: 2,
      travellers: 2,
      logEntries: 7,
      drivers: ['Driver One'],
      officers: ['Officer Two'],
      vehicles: ['KDA 123A'],
      kilometres: 200,
    });
  });

  it('links to the trip page', () => {
    expect(tripPageUrl(42, 'https://erp.example.com')).toBe('https://erp.example.com/modules/trip-planning/42');
  });

  it('emails active admins other than the actor, with a link to the trip', async () => {
    await notifyTripCompleted({ trip, actor: { id: 9, name: 'Ops <Lead>' }, origin: 'https://erp.example.com' });

    expect(findMany.mock.calls[0][0].where.id).toEqual({ not: 9 });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const sent = (sendEmail.mock.calls[0] as unknown as [{ to: string[]; subject: string; html: string }])[0];
    expect(sent.to).toEqual(['a@example.com']);
    expect(sent.subject).toContain('BRG-KEN-DEC-0042');
    expect(sent.html).toContain('https://erp.example.com/modules/trip-planning/42');
    expect(sent.html).toContain('Ops &lt;Lead&gt;');
    expect(sent.html).toContain('Acme &lt;Ltd&gt;');
    expect(sent.html).toContain('2/3');
    expect(sent.html).toContain('GeoSecure Travel');
    expect(sent.html).toContain('closeout report has not been filed');
    if (process.env.EMAIL_PREVIEW_OUT) (await import('node:fs')).writeFileSync(process.env.EMAIL_PREVIEW_OUT, sent.html);
  });

  it('never throws when sending fails', async () => {
    sendEmail.mockRejectedValueOnce(new Error('smtp down'));
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(notifyTripCompleted({ trip, actor: { id: 9, name: 'X' }, origin: 'https://erp.example.com' })).resolves.toBeUndefined();
    spy.mockRestore();
  });
});
