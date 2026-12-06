import { redirect } from 'next/navigation';
import { HomePage } from '../screens/Landing';
import { optionalAccount } from '../lib/server/guards';
import { homeForRole } from '../lib/routes';

export default async function Page() {
  const account = await optionalAccount();
  if (account) redirect(homeForRole(account.role));
  return <HomePage />;
}
