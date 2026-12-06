import type { Metadata } from 'next';
import { CreatorPage } from '../../../../../components/CreatorPage';
import { SusunPage } from '../../../../../screens/CreatorSusun';

export const metadata: Metadata = { title: 'Susun survei' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CreatorPage><SusunPage id={id} /></CreatorPage>;
}
