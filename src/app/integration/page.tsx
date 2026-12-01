import type { Metadata } from 'next';
import { IntegrationDocsPage } from '../../screens/IntegrationDocs';

export const metadata: Metadata = {
  title: 'Integrasi API untuk mitra',
  description: 'Kontrak partner preview /integration/v1 untuk integrasi server-to-server Svara.',
};

export default function Page() {
  return <IntegrationDocsPage />;
}
