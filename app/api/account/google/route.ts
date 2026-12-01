import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

import { recordAuditEvent } from '@/lib/audit';
import { getGoogleClientId, verifyGoogleIdToken } from '@/lib/google-identity';
import { prisma } from '@/lib/prisma';
import { enforceRateLimit } from '@/lib/rate-limit';
import { requireRequestAuth } from '@/lib/request-auth';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

/**
 * My account → Sign in with Google. A signed-in person links their Google
 * account to the account they already have, so "Sign in with Google" opens it
 * even when the Google address differs from the LA-ERP one. One Google account
 * links to one LA-ERP account.
 */

const linkSchema = z.object({ credential: z.string().min(1) });

export async function GET(request: NextRequest) {
  const { auth, response } = await requireRequestAuth(request);
  if (response || !auth) return response;
  const user = await prisma.user.findUnique({
    where: { id: auth.user.id },
    select: { googleEmail: true, googleLinkedAt: true },
  });
  return NextResponse.json({
    configured: Boolean(getGoogleClientId()),
    linked: user?.googleLinkedAt ? { email: user.googleEmail, linkedAt: user.googleLinkedAt.toISOString() } : null,
  });
}

export async function POST(request: NextRequest) {
  const { auth, response } = await requireRequestAuth(request);
  if (response || !auth) return response;
  if (!getGoogleClientId()) return NextResponse.json({ error: 'Google sign-in is not set up' }, { status: 503 });

  const rateLimit = await enforceRateLimit({ scope: 'account.google.link', key: String(auth.user.id), limit: 10, windowMs: 15 * 60 * 1000 });
  if (!rateLimit.allowed) return NextResponse.json({ error: 'Too many attempts. Try again shortly.' }, { status: 429 });

  const parsed = linkSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Missing Google credential' }, { status: 400 });

  const identity = await verifyGoogleIdToken(parsed.data.credential);
  if (!identity) {
    return NextResponse.json(
      { error: 'Could not verify that Google account. It may be outside the domains allowed to sign in.' },
      { status: 401 },
    );
  }
  if (!identity.emailVerified) return NextResponse.json({ error: 'That Google address is not verified' }, { status: 401 });

  const owner = await prisma.user.findFirst({
    where: { OR: [{ googleSub: identity.googleSub }, { email: identity.email }], NOT: { id: auth.user.id } },
    select: { id: true },
  });
  if (owner) {
    return NextResponse.json({ error: 'That Google account already belongs to another LA-ERP account.' }, { status: 409 });
  }

  const linkedAt = new Date();
  await prisma.user.update({
    where: { id: auth.user.id },
    data: { googleSub: identity.googleSub, googleEmail: identity.email, googleLinkedAt: linkedAt },
  });
  await recordAuditEvent({
    action: 'account.google.linked',
    entityType: 'user',
    entityId: String(auth.user.id),
    actorUserId: auth.user.id,
    targetUserId: auth.user.id,
    metadata: { googleEmail: identity.email },
    request,
  });
  return NextResponse.json({ linked: { email: identity.email, linkedAt: linkedAt.toISOString() } });
}

export async function DELETE(request: NextRequest) {
  const { auth, response } = await requireRequestAuth(request);
  if (response || !auth) return response;
  await prisma.user.update({
    where: { id: auth.user.id },
    data: { googleSub: null, googleEmail: null, googleLinkedAt: null },
  });
  await recordAuditEvent({
    action: 'account.google.unlinked',
    entityType: 'user',
    entityId: String(auth.user.id),
    actorUserId: auth.user.id,
    targetUserId: auth.user.id,
    request,
  });
  return NextResponse.json({ linked: null });
}
