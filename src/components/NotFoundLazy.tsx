'use client';

import { lazy } from 'react';

const LazyNotFoundPage = lazy(() => import('../screens/Public').then((module) => ({ default: module.NotFoundPage })));

/**
 * Next.js menyertakan not-found akar di setiap halaman, termasuk formulir responden. Lewat berkas ini
 * bingkai dan layar publiknya baru diunduh ketika halaman tidak ditemukan benar-benar tampil; HTML-nya
 * tetap dirender server. Yang diekspor harus fungsi: komponen klien dari server sudah dibungkus lazy oleh
 * React, dan browser menolak lazy di dalam lazy.
 */
export function NotFoundPage() {
  return <LazyNotFoundPage />;
}
