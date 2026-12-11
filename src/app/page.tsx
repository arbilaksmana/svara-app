import { redirect } from 'next/navigation';
import { HomePage } from '../screens/Landing';
import { optionalAccount } from '../lib/server/guards';
import { postLoginDestination } from '../lib/routes';

export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const account = await optionalAccount();
  if (account) {
    const { next } = await searchParams;
    redirect(postLoginDestination(account, typeof next === 'string' ? next : null));
  }
  return <HomePage feedbackToken={process.env.FEEDBACK_SURVEY_TOKEN ?? null} />;
}
