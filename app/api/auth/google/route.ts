import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

import { createSession } from '@/lib/auth';
import { recordAuditEvent } from '@/lib/audit';
import { getGoogleClientId, verifyGoogleIdToken } from '@/lib/google-identity';
import { prisma } from '@/lib/prisma';
import { isPrismaDatabaseUnavailableError } from '@/lib/prisma-errors';
import { enforceRateLimit } from '@/lib/rate-limit';
import { getSessionCookieOptions } from '@/lib/session-token';
import { getUserByEmail, getUserByGoogleSub } from '@/lib/user';
import { deviceGateResponse } from '@/lib/work-devices';

const googleSignInSchema = z.object({
  credential: z.string().min(1, 'Missing Google credential'),
});

function getRequestIp(request: NextRequest) {
  // Caddy (our only trusted proxy, on localhost) appends the real client IP to
  // the END of X-Forwarded-For. Read the last hop so a client-supplied XFF
  // header can't spoof the IP used for rate limiting / audit logging.
  const xff = request.headers.get('x-forwarded-for');
  if (!xff) return null;
  const hops = xff.split(',').map((part) => part.trim()).filter(Boolean);
  return hops.length ? hops[hops.length - 1] : null;
}

export async function POST(request: NextRequest) {
  if (!getGoogleClientId()) {
    return NextResponse.json(
      { error: 'Google sign-in is not configured' },
      { status: 503 },
    );
  }

  const body = await request.json().catch(() => null);
  const validation = googleSignInSchema.safeParse(body);

  if (!validation.success) {
    return NextResponse.json({ error: 'Invalid credentials' }, { status: 400 });
  }

  const ipAddress = getRequestIp(request);
  const userAgent = request.headers.get('user-agent');

  try {
    const rateLimit = await enforceRateLimit({
      scope: 'auth.login.google',
      key: ipAddress ?? 'unknown',
      limit: 10,
      windowMs: 15 * 60 * 1000,
    });

    if (!rateLimit.allowed) {
      return NextResponse.json(
        {
          error: 'Too many login attempts. Try again shortly.',
          retryAfterSeconds: rateLimit.retryAfterSeconds,
        },
        {
          status: 429,
          headers: {
            'Retry-After': String(rateLimit.retryAfterSeconds),
          },
        },
      );
    }

    const identity = await verifyGoogleIdToken(validation.data.credential);

    if (!identity) {
      await recordAuditEvent({
        action: 'auth.login.failed',
        entityType: 'session',
        metadata: { reason: 'google-token-rejected', method: 'google' },
        request,
      });

      return NextResponse.json(
        { error: 'Could not verify your Google account' },
        { status: 401 },
      );
    }

    if (!identity.emailVerified) {
      await recordAuditEvent({
        action: 'auth.login.failed',
        entityType: 'session',
        metadata: {
          reason: 'google-email-unverified',
          method: 'google',
          email: identity.email,
        },
        request,
      });

      return NextResponse.json(
        { error: 'Your Google email address is not verified' },
        { status: 401 },
      );
    }

    // Accounts are provisioned by administrators only — a valid Google identity
    // never creates a user here.
    // A Google account linked on My account first, then the same address.
    const user = (await getUserByGoogleSub(identity.googleSub)) ?? (await getUserByEmail(identity.email));

    if (!user) {
      await recordAuditEvent({
        action: 'auth.login.failed',
        entityType: 'session',
        metadata: {
          reason: 'unknown-user',
          method: 'google',
          email: identity.email,
        },
        request,
      });

      return NextResponse.json(
        { error: 'No account exists for this Google address. Ask an administrator to create one.' },
        { status: 401 },
      );
    }

    if (user.status !== 'active') {
      await recordAuditEvent({
        action: 'auth.login.failed',
        entityType: 'session',
        actorUserId: user.id,
        targetUserId: user.id,
        metadata: {
          reason: 'inactive-status',
          method: 'google',
          status: user.status,
        },
        request,
      });

      return NextResponse.json(
        { error: 'Account access has been restricted' },
        { status: 403 },
      );
    }

    // Limited to approved work devices: the Google identity only earns the device
    // check. The session is opened by /api/auth/device/verify once this
    // machine has proved it is an approved one.
    if (user.requireApprovedDevice) {
      return await deviceGateResponse(user, 'google');
    }

    // Signing in by address links the Google account, so it shows on My account.
    if (!user.googleSub) {
      await prisma.user
        .update({
          where: { id: user.id },
          data: { googleSub: identity.googleSub, googleEmail: identity.email, googleLinkedAt: new Date() },
        })
        .catch((error: unknown) => console.error('[auth/google] linking on sign-in failed:', error));
    }

    const { session, token } = await createSession({
      userId: user.id,
      email: user.email,
      sessionVersion: user.sessionVersion,
      ipAddress,
      userAgent,
    });

    await recordAuditEvent({
      action: 'auth.login.succeeded',
      entityType: 'session',
      entityId: session.id,
      actorUserId: user.id,
      targetUserId: user.id,
      metadata: { method: 'google', googleSub: identity.googleSub },
      request,
    });

    const response = NextResponse.json({
      success: true,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        status: user.status,
      },
    });

    response.cookies.set(getSessionCookieOptions(token));
    return response;
  } catch (error) {
    if (isPrismaDatabaseUnavailableError(error)) {
      return NextResponse.json(
        {
          error:
            'Authentication is temporarily unavailable. Make sure PostgreSQL is running, then try again.',
        },
        { status: 503 },
      );
    }

    throw error;
  }
}
