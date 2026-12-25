import type { MetadataRoute } from 'next';
import { indexableOrigin } from '../lib/indexing';

// APP_ORIGIN dan SVARA_NOINDEX baru diketahui saat container berjalan, bukan saat build.
export const dynamic = 'force-dynamic';

/**
 * Halaman yang tidak boleh diindeks TIDAK ditulis di sini: daftar itu akan mengumumkan jalurnya, dan perayap yang
 * dilarang membuka halaman tidak pernah melihat header `noindex` dari `src/proxy.ts`. Gambar tidak melewati proxy,
 * jadi pada situs yang tidak diindeks hanya perayap gambar yang ditolak lewat berkas ini.
 */
export default function robots(): MetadataRoute.Robots {
  const origin = indexableOrigin();
  if (origin) return { rules: { userAgent: '*', allow: '/' }, sitemap: `${origin}/sitemap.xml` };
  return { rules: [{ userAgent: '*', allow: '/' }, { userAgent: 'Googlebot-Image', disallow: '/' }] };
}
