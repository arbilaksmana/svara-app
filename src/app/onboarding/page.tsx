import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { OnboardingPage } from '../../screens/Onboarding';
import { optionalAccount } from '../../lib/server/guards';
import { homeForRole, loginRedirectForOnboarding, type OnboardingSearchParams } from '../../lib/routes';

export const metadata: Metadata = { title: 'Bergabung ke organisasi' };

export default async function Page({ searchParams }: { searchParams: Promise<OnboardingSearchParams> }) {
  const account = await optionalAccount();
  if (!account) redirect(loginRedirectForOnboarding(await searchParams));
  if (account.role !== 'creator' || account.organization_id) {
    redirect(homeForRole(account.role));
  }
  return <OnboardingPage />;
}
