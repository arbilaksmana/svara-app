import { permanentRedirect } from 'next/navigation';
import { ROUTES } from '../../../../../lib/routes';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  permanentRedirect(ROUTES.creatorSusun(id));
}
