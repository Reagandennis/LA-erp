import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';

import { getServerAuth } from '@/lib/auth';
import { getGoogleClientId } from '@/lib/google-identity';
import { prisma } from '@/lib/prisma';

import GoogleLinkPanel from './google-link-panel';

export const metadata: Metadata = { title: 'My account' };
export const dynamic = 'force-dynamic';

export default async function AccountPage() {
  const auth = await getServerAuth();
  if (!auth) redirect('/auth/login');

  const user = await prisma.user.findUnique({
    where: { id: auth.user.id },
    select: { name: true, email: true, googleEmail: true, googleLinkedAt: true },
  });
  if (!user) redirect('/auth/login');

  return (
    <main className="mx-auto w-full max-w-2xl space-y-6 px-4 py-8 sm:px-6">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wider text-primary">Settings</p>
        <h1 className="text-2xl font-bold tracking-tight text-gray-900">My account</h1>
      </header>

      <section className="rounded-2xl border border-gray-200 bg-white p-5">
        <h2 className="text-sm font-bold text-gray-900">Profile</h2>
        <dl className="mt-3 grid grid-cols-[7rem_1fr] gap-y-2 text-sm">
          <dt className="text-gray-500">Name</dt>
          <dd className="font-medium text-gray-900">{user.name}</dd>
          <dt className="text-gray-500">Email</dt>
          <dd className="font-medium text-gray-900">{user.email}</dd>
          <dt className="text-gray-500">Password</dt>
          <dd>
            <Link href="/auth/change-password" className="font-medium text-primary hover:underline">
              Change password
            </Link>
          </dd>
        </dl>
      </section>

      <GoogleLinkPanel
        configured={Boolean(getGoogleClientId())}
        accountEmail={user.email}
        initial={user.googleLinkedAt ? { email: user.googleEmail, linkedAt: user.googleLinkedAt.toISOString() } : null}
      />
    </main>
  );
}
