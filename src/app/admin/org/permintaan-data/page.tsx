import type { Metadata } from 'next';
import { OrgDataRequestsPage } from '../../../../screens/OrgDataRequests';
import { AccessDenied } from '../../../../components/AccessDenied';
import { requireOrgAdmin } from '../../../../lib/server/guards';

export const metadata: Metadata = { title: 'Permintaan data' };

/** Guard server: hanya org_admin yang terikat organisasi dapat menangani permintaan data responden. */
export default async function Page() {
  const account = await requireOrgAdmin();
  if (!account) {
    return <AccessDenied detail="Halaman ini hanya tersedia untuk admin organisasi." />;
  }
  return <OrgDataRequestsPage />;
}
