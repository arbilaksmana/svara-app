import type { Metadata, Viewport } from 'next';
import { GeistSans } from 'geist/font/sans';
import { GeistMono } from 'geist/font/mono';
import localFont from 'next/font/local';
import './globals.css';
import { AppProviders } from '../components/AppProviders';

/* Aksen editorial landing (OFL, self-host): hanya dipakai lewat `font-serif` di halaman publik. */
const instrumentSerif = localFont({
  src: [
    { path: '../assets/fonts/instrument-serif-normal.woff2', weight: '400', style: 'normal' },
    { path: '../assets/fonts/instrument-serif-italic.woff2', weight: '400', style: 'italic' },
  ],
  variable: '--font-instrument-serif',
  display: 'swap',
});

// Guards and session bootstrap need Node APIs; nonce CSP needs per-request rendering.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: {
    default: 'Svara · Pembuat Survei',
    template: '%s · Svara',
  },
  description:
    'Svara, pembuat survei untuk menyusun instrumen, membagikan tautan, dan membaca hasil per versi.',
  icons: { icon: '/favicon.svg' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#ffffff',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id" className={`${GeistSans.variable} ${GeistMono.variable} ${instrumentSerif.variable}`}>
      <body>
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
