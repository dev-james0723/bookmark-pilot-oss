import './globals.css';
import './mail-workspace.css';
import './secondary-workspace.css';
import type { Metadata } from 'next';
import { OfflineRuntime } from './offline-runtime';
import { IBM_Plex_Mono, Manrope } from 'next/font/google';

const manrope = Manrope({
  subsets: ['latin'],
  variable: '--font-sans',
  display: 'swap',
});

const mono = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: {
    default: 'Bookmark Pilot',
    template: '%s · Bookmark Pilot',
  },
  description: 'A smarter way to keep what matters.',
  applicationName: 'Bookmark Pilot',
  icons: {
    icon: [
      { url: '/favicon-32.png', sizes: '32x32', type: 'image/png' },
      { url: '/icon.png', sizes: '256x256', type: 'image/png' },
    ],
    apple: [{ url: '/apple-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  manifest: '/site.webmanifest',
  appleWebApp: {
    capable: true,
    title: 'Bookmark Pilot',
    statusBarStyle: 'black-translucent',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-Hant">
      <body className={`${manrope.variable} ${mono.variable}`}>
        {children}
        <OfflineRuntime />
      </body>
    </html>
  );
}
