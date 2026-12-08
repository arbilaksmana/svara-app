import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { OnboardingPage } from '../../screens/Onboarding';
import { optionalAccount } from '../../lib/server/guards';
import { homeForRole, ROUTES } from '../../lib/routes';

export const metadata: Metadata = { title: 'Bergabung ke organisasi' };

export default async function Page() {
  const account = await optionalAccount();
  if (!account) redirect(`${ROUTES.login}?next=${ROUTES.onboarding}`);
  if (account.role !== 'creator' || account.organization_id) {
    redirect(homeForRole(account.role));
  }
  return <OnboardingPage />;
}
