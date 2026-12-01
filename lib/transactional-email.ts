import { APP_LOCALE } from './locale';
import 'server-only';

import type { ClientItinerary } from '@/app/modules/trip-planning/[tripId]/client-itinerary';

import { buildInvoicePdf, buildQuotePdf, renderItineraryPdf, resolveDocumentBrand } from './document-pdf';
import { EmailError, escapeEmailHtml, renderEmailLayout, sendEmail } from './email';
import { entityLabel, formatKes } from './fuel-cards';
import type { InvoiceDetail } from './invoices';
import { getOrganizationSettings } from './organization';
import type { QuoteDetail } from './quotes';

function formatMoney(value: number, currency: string): string {
  try {
    return value.toLocaleString(APP_LOCALE, { style: 'currency', currency, maximumFractionDigits: 2 });
  } catch {
    return `${currency} ${value.toFixed(2)}`;
  }
}

function formatDate(value: string | null): string {
  if (!value) return '—';
  return new Date(value).toLocaleDateString(APP_LOCALE, { month: 'long', day: 'numeric', year: 'numeric' });
}

/**
 * Emails an invoice to its customer with the PDF attached.
 * Throws {@link EmailError} if the customer has no email or delivery fails.
 */
export async function emailInvoiceToCustomer(invoice: InvoiceDetail): Promise<{ to: string }> {
  const to = invoice.customer.email?.trim();
  if (!to) {
    throw new EmailError('This client has no email address on file.');
  }

  const organization = await getOrganizationSettings();
  const orgName = invoice.brandProfile?.companyName || organization.companyName || 'Our company';
  const accent = invoice.brandProfile?.primaryColor || '#03458f';
  const pdf = await buildInvoicePdf(invoice);

  const bodyHtml = `
    <p>Hi ${escapeEmailHtml(invoice.customer.name)},</p>
    <p>Please find attached invoice <strong>${escapeEmailHtml(invoice.number)}</strong> from ${escapeEmailHtml(orgName)}.</p>
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:14px 0;font-size:14px;color:#374151;">
      <tr><td style="padding:2px 16px 2px 0;color:#6b7280;">Amount due</td><td style="font-weight:700;">${escapeEmailHtml(formatMoney(invoice.balanceDue, invoice.currency))}</td></tr>
      <tr><td style="padding:2px 16px 2px 0;color:#6b7280;">Due date</td><td>${escapeEmailHtml(formatDate(invoice.dueDate))}</td></tr>
    </table>
    <p>The full invoice is attached as a PDF. If you have any questions, simply reply to this email.</p>
    <p>Thank you for your business.</p>`;

  const html = renderEmailLayout({
    title: `Invoice ${invoice.number}`,
    bodyHtml,
    organizationName: orgName,
    accentColor: accent,
  });

  await sendEmail({
    to,
    subject: `Invoice ${invoice.number} from ${orgName}`,
    html,
    attachments: [{ filename: `${invoice.number}.pdf`, content: pdf, contentType: 'application/pdf' }],
  });

  return { to };
}

/**
 * Emails a quote to its customer with the PDF attached.
 * Throws {@link EmailError} if the customer has no email or delivery fails.
 */
export async function emailQuoteToCustomer(quote: QuoteDetail): Promise<{ to: string }> {
  const to = quote.customer.email?.trim();
  if (!to) {
    throw new EmailError('This client has no email address on file.');
  }

  const organization = await getOrganizationSettings();
  const orgName = quote.brandProfile?.companyName || organization.companyName || 'Our company';
  const accent = quote.brandProfile?.primaryColor || '#03458f';
  const pdf = await buildQuotePdf(quote);

  const bodyHtml = `
    <p>Hi ${escapeEmailHtml(quote.customer.name)},</p>
    <p>Please find attached quotation <strong>${escapeEmailHtml(quote.reference)}</strong>${quote.subject ? ` — ${escapeEmailHtml(quote.subject)}` : ''} from ${escapeEmailHtml(orgName)}.</p>
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:14px 0;font-size:14px;color:#374151;">
      <tr><td style="padding:2px 16px 2px 0;color:#6b7280;">Total</td><td style="font-weight:700;">${escapeEmailHtml(formatMoney(quote.total, quote.currency))}</td></tr>
      <tr><td style="padding:2px 16px 2px 0;color:#6b7280;">Valid until</td><td>${escapeEmailHtml(formatDate(quote.expiryDate))}</td></tr>
    </table>
    <p>The full quotation is attached as a PDF. If you'd like to proceed or have any questions, simply reply to this email.</p>`;

  const html = renderEmailLayout({
    title: `Quotation ${quote.reference}`,
    bodyHtml,
    organizationName: orgName,
    accentColor: accent,
  });

  await sendEmail({
    to,
    subject: `Quotation ${quote.reference} from ${orgName}`,
    html,
    attachments: [{ filename: `${quote.reference}.pdf`, content: pdf, contentType: 'application/pdf' }],
  });

  return { to };
}

/**
 * Asks an approver to review a submitted invoice. Attaches the invoice PDF so
 * they can review straight from their inbox. Best-effort: callers must not
 * fail the submission if this throws.
 */
export async function emailInvoiceApprovalRequest(params: {
  invoice: InvoiceDetail;
  approver: { name: string; email: string };
  submitterName: string;
  reviewUrl: string;
}): Promise<{ to: string }> {
  const { invoice } = params;
  const organization = await getOrganizationSettings();
  const orgName = invoice.brandProfile?.companyName || organization.companyName || 'Our company';
  const pdf = await buildInvoicePdf(invoice);

  const bodyHtml = `
    <p>Hi ${escapeEmailHtml(params.approver.name)},</p>
    <p><strong>${escapeEmailHtml(params.submitterName)}</strong> submitted invoice <strong>${escapeEmailHtml(invoice.number)}</strong> for your approval.</p>
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:14px 0;font-size:14px;color:#374151;">
      <tr><td style="padding:2px 16px 2px 0;color:#6b7280;">Client</td><td>${escapeEmailHtml(invoice.customer.name)}</td></tr>
      <tr><td style="padding:2px 16px 2px 0;color:#6b7280;">Total</td><td style="font-weight:700;">${escapeEmailHtml(formatMoney(invoice.total, invoice.currency))}</td></tr>
      <tr><td style="padding:2px 16px 2px 0;color:#6b7280;">Due date</td><td>${escapeEmailHtml(formatDate(invoice.dueDate))}</td></tr>
    </table>
    <p>The invoice is attached as a PDF. It cannot be sent to the client, and no payments can be recorded against it, until you approve it.</p>`;

  const html = renderEmailLayout({
    title: `Approval needed: invoice ${invoice.number}`,
    bodyHtml,
    organizationName: orgName,
    cta: { label: 'Review in LA-ERP', url: params.reviewUrl },
  });

  await sendEmail({
    to: params.approver.email,
    subject: `Approval needed: invoice ${invoice.number} (${formatMoney(invoice.total, invoice.currency)})`,
    html,
    attachments: [{ filename: `${invoice.number}.pdf`, content: pdf, contentType: 'application/pdf' }],
  });

  return { to: params.approver.email };
}

/**
 * Tells the invoice's creator the approval decision. Best-effort: callers must
 * not fail the decision if this throws.
 */
export async function emailInvoiceDecisionToCreator(params: {
  invoice: InvoiceDetail;
  decision: 'approved' | 'declined';
  note: string | null;
  reviewUrl: string;
}): Promise<{ to: string }> {
  const { invoice } = params;
  const organization = await getOrganizationSettings();
  const orgName = invoice.brandProfile?.companyName || organization.companyName || 'Our company';
  const approved = params.decision === 'approved';

  const bodyHtml = `
    <p>Hi ${escapeEmailHtml(invoice.createdBy.name)},</p>
    <p>Invoice <strong>${escapeEmailHtml(invoice.number)}</strong> (${escapeEmailHtml(invoice.customer.name)}, ${escapeEmailHtml(formatMoney(invoice.total, invoice.currency))}) was <strong>${approved ? 'approved' : 'declined'}</strong>${invoice.approver ? ` by ${escapeEmailHtml(invoice.approver.name)}` : ''}.</p>
    ${params.note ? `<p style="color:#6b7280;">Note: “${escapeEmailHtml(params.note)}”</p>` : ''}
    <p>${approved ? 'You can now send it to the client.' : 'Revise the invoice and resubmit it for approval.'}</p>`;

  const html = renderEmailLayout({
    title: `Invoice ${invoice.number} ${approved ? 'approved' : 'declined'}`,
    bodyHtml,
    organizationName: orgName,
    cta: { label: approved ? 'Open invoice' : 'Revise invoice', url: params.reviewUrl },
    accentColor: approved ? '#059669' : '#e11d48',
  });

  await sendEmail({
    to: invoice.createdBy.email,
    subject: `Invoice ${invoice.number} ${approved ? 'approved ✓' : 'declined'}`,
    html,
  });

  return { to: invoice.createdBy.email };
}

/**
 * Sends a welcome email to a newly created user. Does not include a password —
 * the administrator shares credentials separately. Best-effort: callers should
 * not fail account creation if this throws.
 */
export async function emailWelcomeToUser(params: {
  name: string;
  email: string;
  loginUrl: string;
}): Promise<{ to: string }> {
  const organization = await getOrganizationSettings();
  const orgName = organization.companyName || 'the team';

  const bodyHtml = `
    <p>Hi ${escapeEmailHtml(params.name)},</p>
    <p>An account has been created for you on the ${escapeEmailHtml(orgName)} platform.</p>
    <p>Sign in with your email address <strong>${escapeEmailHtml(params.email)}</strong>. Your administrator will share your password separately.</p>`;

  const html = renderEmailLayout({
    title: `Welcome to ${orgName}`,
    bodyHtml,
    organizationName: orgName,
    cta: { label: 'Sign in', url: params.loginUrl },
  });

  await sendEmail({
    to: params.email,
    subject: `Your ${orgName} account is ready`,
    html,
  });

  return { to: params.email };
}

/**
 * Sends a client their trip: the live link, with the itinerary PDF attached.
 * Throws {@link EmailError} if the customer has no email or delivery fails.
 */
export async function emailTripItineraryToCustomer(params: {
  itinerary: ClientItinerary;
  customer: { name: string; email: string | null };
  shareUrl: string;
  brandProfileId: number | null;
}): Promise<{ to: string }> {
  const to = params.customer.email?.trim();
  if (!to) {
    throw new EmailError('This client has no email address on file.');
  }

  const { itinerary } = params;
  const { brand, logo } = await resolveDocumentBrand(params.brandProfileId);
  const orgName = brand.companyName || 'Our company';
  const pdf = await renderItineraryPdf({ itinerary, brand, logo });
  const dates =
    itinerary.startDate || itinerary.endDate
      ? `${formatDate(itinerary.startDate)} – ${formatDate(itinerary.endDate)}`
      : 'To be confirmed';

  const bodyHtml = `
    <p>Hi ${escapeEmailHtml(params.customer.name)},</p>
    <p>Here is the itinerary for <strong>${escapeEmailHtml(itinerary.title)}</strong> (${escapeEmailHtml(itinerary.reference)}).</p>
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:14px 0;font-size:14px;color:#374151;">
      <tr><td style="padding:2px 16px 2px 0;color:#6b7280;">Dates</td><td>${escapeEmailHtml(dates)}</td></tr>
      ${itinerary.travelers.length > 0 ? `<tr><td style="padding:2px 16px 2px 0;color:#6b7280;">Travellers</td><td>${escapeEmailHtml(itinerary.travelers.join(', '))}</td></tr>` : ''}
    </table>
    <p>The link below always shows the latest plan while the trip is under way, and the PDF attached is a copy to keep. Please don't forward the link: anyone who has it can see the itinerary.</p>`;

  const html = renderEmailLayout({
    title: `Your itinerary: ${itinerary.title}`,
    bodyHtml,
    organizationName: orgName,
    accentColor: brand.primaryColor,
    cta: { label: 'View your itinerary', url: params.shareUrl },
  });

  await sendEmail({
    to,
    subject: `Your itinerary for ${itinerary.title} (${itinerary.reference})`,
    html,
    attachments: [{ filename: `${itinerary.reference}-itinerary.pdf`, content: pdf, contentType: 'application/pdf' }],
  });

  return { to };
}

/**
 * Tells the escalation list (Admin → Organization) that a trip log entry was
 * escalated: what happened, who reported it, what is being done, and a button
 * to the trip. One email to everyone on the list. Throws when delivery fails.
 */
export async function emailTripEscalation(params: {
  recipients: { name: string; email: string }[];
  trip: { reference: string; title: string; customer: string; country: string | null };
  entry: { detail: string; receivedFrom: string | null; actionItem: string | null; loggedAt: string; dutyController: string | null };
  escalatedBy: string;
  tripUrl: string;
}): Promise<{ to: string[] }> {
  const { trip, entry } = params;
  const to = params.recipients.map((r) => r.email.trim()).filter(Boolean);
  if (to.length === 0) throw new EmailError('No one on the escalation list has an email address.');

  const organization = await getOrganizationSettings();
  const orgName = organization.companyName || 'Our company';
  const loggedAt = new Date(entry.loggedAt).toLocaleString(APP_LOCALE, { dateStyle: 'medium', timeStyle: 'short' });
  const row = (label: string, value: string | null) =>
    value
      ? `<tr><td style="padding:3px 16px 3px 0;color:#6b7280;vertical-align:top;white-space:nowrap;">${escapeEmailHtml(label)}</td><td style="color:#111827;">${escapeEmailHtml(value)}</td></tr>`
      : '';

  const bodyHtml = `
    <p><strong>${escapeEmailHtml(params.escalatedBy)}</strong> escalated an entry on the log of trip <strong>${escapeEmailHtml(trip.reference)}</strong>.</p>
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:14px 0;font-size:14px;color:#374151;">
      ${row('Trip', `${trip.reference} · ${trip.title}`)}
      ${row('Client', trip.customer)}
      ${row('Country', trip.country)}
      ${row('What happened', entry.detail)}
      ${row('Reported by', entry.receivedFrom)}
      ${row('Action', entry.actionItem)}
      ${row('Logged', `${loggedAt}${entry.dutyController ? ` by ${entry.dutyController}` : ''}`)}
    </table>
    <p>Open the trip to see the full log and respond.</p>`;

  const html = renderEmailLayout({
    title: `Escalation: ${trip.reference}`,
    bodyHtml,
    organizationName: orgName,
    accentColor: '#e11d48',
    cta: { label: 'Open the trip in LA-ERP', url: params.tripUrl },
  });

  await sendEmail({ to, subject: `Escalation on ${trip.reference} · ${trip.customer}`, html });
  return { to };
}

/**
 * Tells admins a fuel card has fallen below its alert level (lib/fuel-cards-server.ts).
 * Throws {@link EmailError} when nobody has an address or delivery fails.
 */
export async function emailFuelCardLow(params: {
  recipients: { name: string; email: string }[];
  card: { name: string; entity: string };
  balance: number;
  threshold: number;
  cardUrl: string | null;
}): Promise<{ to: string[] }> {
  const to = params.recipients.map((r) => r.email.trim()).filter(Boolean);
  if (to.length === 0) throw new EmailError('No admin has an email address.');

  const organization = await getOrganizationSettings();
  const orgName = organization.companyName || 'Our company';
  const entity = entityLabel(params.card.entity);
  const bodyHtml = `
    <p>The fuel card <strong>${escapeEmailHtml(params.card.name)}</strong> (${escapeEmailHtml(entity)}) is down to
    <strong>${escapeEmailHtml(formatKes(params.balance))}</strong>, below its alert level of ${escapeEmailHtml(formatKes(params.threshold))}.</p>
    <p>Top it up before the next fill-up, then record the top-up in Fuel Cards so the balance stays right.</p>`;

  const html = renderEmailLayout({
    title: `Fuel card low: ${params.card.name}`,
    bodyHtml,
    organizationName: orgName,
    accentColor: '#d97706',
    cta: params.cardUrl ? { label: 'Open Fuel Cards', url: params.cardUrl } : undefined,
  });

  await sendEmail({ to, subject: `Fuel card low: ${params.card.name} at ${formatKes(params.balance)}`, html });
  return { to };
}

/** What the trip-completed email reports (lib/trip-completed-notify.ts). */
export interface TripCompletedSummary {
  days: number;
  events: number;
  eventsDone: number;
  travellers: number;
  logEntries: number;
  escalations: number;
  drivers: string[];
  officers: string[];
  vehicles: string[];
  /** Summed from the vehicles' day odometers; null when none were logged. */
  kilometres: number | null;
  closeoutFiled: boolean;
}

/**
 * Tells the admins a trip was marked Completed: the trip's key facts, what was
 * delivered, anything that still needs them, and a button to the trip.
 * Throws {@link EmailError} when nobody has an address or delivery fails.
 */
export async function emailTripCompleted(params: {
  recipients: { name: string; email: string }[];
  trip: {
    reference: string;
    title: string;
    customer: string;
    country: string | null;
    startDate: string | null;
    endDate: string | null;
    owner: string | null;
    createdBy: string;
    sourceQuote: string | null;
  };
  summary: TripCompletedSummary;
  completedBy: string;
  completedAt: Date;
  tripUrl: string;
}): Promise<{ to: string[] }> {
  const { trip, summary } = params;
  const to = params.recipients.map((r) => r.email.trim()).filter(Boolean);
  if (to.length === 0) throw new EmailError('No admin has an email address.');

  const organization = await getOrganizationSettings();
  const orgName = organization.companyName || 'GeoSecure Travel';
  const green = '#059669';
  const e = escapeEmailHtml;

  const dates =
    trip.startDate || trip.endDate ? `${formatDate(trip.startDate)} – ${formatDate(trip.endDate)}` : 'Dates not set';
  const completedAt = params.completedAt.toLocaleString(APP_LOCALE, { dateStyle: 'medium', timeStyle: 'short' });

  const fact = (label: string, value: string | null) =>
    value
      ? `<tr>
          <td style="padding:7px 14px;border-top:1px solid #eef0f3;color:#6b7280;font-size:13px;white-space:nowrap;vertical-align:top;width:120px;">${e(label)}</td>
          <td style="padding:7px 14px;border-top:1px solid #eef0f3;color:#111827;font-size:13px;">${e(value)}</td>
        </tr>`
      : '';

  const tile = (value: string, label: string) => `
    <td width="25%" align="center" style="padding:4px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f0fdf4;border:1px solid #d1fae5;border-radius:10px;">
        <tr><td align="center" style="padding:12px 4px 2px;font-size:20px;font-weight:700;color:#065f46;">${e(value)}</td></tr>
        <tr><td align="center" style="padding:0 4px 11px;font-size:11px;color:#047857;text-transform:uppercase;letter-spacing:0.5px;">${e(label)}</td></tr>
      </table>
    </td>`;

  const fourth =
    summary.kilometres != null
      ? tile(summary.kilometres.toLocaleString(APP_LOCALE), 'Km driven')
      : tile(summary.logEntries.toLocaleString(APP_LOCALE), summary.logEntries === 1 ? 'Log entry' : 'Log entries');

  const crewLine = (label: string, names: string[]) =>
    names.length > 0
      ? `<tr><td style="padding:3px 14px 3px 0;color:#6b7280;font-size:13px;white-space:nowrap;vertical-align:top;">${e(label)}</td><td style="padding:3px 0;color:#111827;font-size:13px;">${e(names.join(', '))}</td></tr>`
      : '';
  const crew = [
    crewLine('Drivers', summary.drivers),
    crewLine('Officers', summary.officers),
    crewLine('Vehicles', summary.vehicles),
  ].join('');

  const attention: string[] = [];
  if (summary.events > summary.eventsDone) {
    const open = summary.events - summary.eventsDone;
    attention.push(`${open} itinerary ${open === 1 ? 'event was' : 'events were'} not ticked off as done.`);
  }
  if (summary.escalations > 0) {
    attention.push(
      `${summary.escalations} log ${summary.escalations === 1 ? 'entry was' : 'entries were'} escalated during the trip.`,
    );
  }
  if (!summary.closeoutFiled) attention.push('The closeout report has not been filed yet.');

  const attentionHtml =
    attention.length > 0
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:18px 0 6px;background:#fffbeb;border:1px solid #fde68a;border-radius:10px;">
          <tr><td style="padding:12px 16px 4px;font-size:13px;font-weight:700;color:#92400e;">Worth a look</td></tr>
          ${attention.map((line) => `<tr><td style="padding:2px 16px;font-size:13px;color:#78350f;">&bull;&nbsp; ${e(line)}</td></tr>`).join('')}
          <tr><td style="padding:0 0 10px;"></td></tr>
        </table>`
      : `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:18px 0 6px;background:#f0fdf4;border:1px solid #d1fae5;border-radius:10px;">
          <tr><td style="padding:12px 16px;font-size:13px;color:#065f46;">Every event was ticked off, nothing was escalated, and the closeout report is filed.</td></tr>
        </table>`;

  const bodyHtml = `
    <p style="margin:0 0 14px;">
      <span style="display:inline-block;background:#d1fae5;color:#065f46;font-size:12px;font-weight:700;padding:4px 10px;border-radius:999px;letter-spacing:0.3px;">&#10003; COMPLETED</span>
    </p>
    <p style="margin:0 0 16px;"><strong>${e(params.completedBy)}</strong> marked trip <strong>${e(trip.reference)}</strong> as completed on ${e(completedAt)}.</p>

    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e5e7eb;border-radius:10px;border-collapse:separate;overflow:hidden;">
      <tr><td colspan="2" style="padding:12px 14px;background:#f9fafb;">
        <div style="font-size:15px;font-weight:700;color:#111827;">${e(trip.title)}</div>
        <div style="font-size:12px;color:#6b7280;margin-top:2px;">${e(trip.reference)}${trip.country ? ` &middot; ${e(trip.country)}` : ''}</div>
      </td></tr>
      ${fact('Client', trip.customer)}
      ${fact('Dates', dates)}
      ${fact('Trip owner', trip.owner)}
      ${fact('Created by', trip.createdBy)}
      ${fact('From quote', trip.sourceQuote)}
      ${fact('Completed by', params.completedBy)}
    </table>

    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:16px 0 4px;">
      <tr>
        ${tile(String(summary.days), summary.days === 1 ? 'Day' : 'Days')}
        ${tile(`${summary.eventsDone}/${summary.events}`, 'Events done')}
        ${tile(String(summary.travellers), summary.travellers === 1 ? 'Traveller' : 'Travellers')}
        ${fourth}
      </tr>
    </table>

    ${crew ? `<p style="margin:16px 0 6px;font-size:13px;font-weight:700;color:#111827;">Crew on the trip</p><table role="presentation" cellpadding="0" cellspacing="0">${crew}</table>` : ''}

    ${attentionHtml}

    <p style="margin:16px 0 8px;">Open the trip to review the itinerary and trip log${summary.closeoutFiled ? '' : ', and to file the closeout report'}.</p>`;

  const html = renderEmailLayout({
    title: `Trip completed: ${trip.reference}`,
    bodyHtml,
    organizationName: orgName,
    accentColor: green,
    cta: { label: 'Open the trip in LA-ERP', url: params.tripUrl },
  });

  await sendEmail({ to, subject: `✓ Trip completed: ${trip.reference} · ${trip.customer}`, html });
  return { to };
}
