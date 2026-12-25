import type { MetadataRoute } from 'next';
import { INDEXABLE_PATHS, indexableOrigin } from '../lib/indexing';

export const dynamic = 'force-dynamic';

export default function sitemap(): MetadataRoute.Sitemap {
  const origin = indexableOrigin();
  return origin ? INDEXABLE_PATHS.map((path) => ({ url: `${origin}${path}` })) : [];
}
