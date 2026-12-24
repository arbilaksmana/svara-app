'use client';

import { lazy } from 'react';

/**
 * Next.js menyertakan not-found akar di setiap halaman, termasuk formulir responden. Lewat berkas ini
 * bingkai dan layar publiknya baru diunduh ketika halaman tidak ditemukan benar-benar tampil; HTML-nya
 * tetap dirender server.
 */
export const NotFoundPage = lazy(() => import('../screens/Public').then((module) => ({ default: module.NotFoundPage })));
