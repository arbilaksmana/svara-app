import type { Metadata } from 'next';
import { AccountDeletionConfirmPage } from '../../../../screens/AccountDeletion';

export const metadata: Metadata = { title: 'Konfirmasi hapus akun' };

export default function Page() {
  return <AccountDeletionConfirmPage />;
}
