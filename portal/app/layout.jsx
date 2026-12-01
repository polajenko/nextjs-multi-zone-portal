import { cookies } from 'next/headers';
import './globals.css';
import { BAR_SRC } from '../lib/portal-bar.js';
import { lookFromStore } from '../lib/theme.js';

export const metadata = { title: 'Company Portal' };

// The menu comes from the same script the portal adds to team app pages, so
// there is exactly one menu implementation. The theme and mode cookies are read
// here, so the first paint already has the right colours.
export default async function RootLayout({ children }) {
  const { theme, mode } = lookFromStore(await cookies());
  return (
    <html lang="en" data-theme={theme} data-mode={mode}>
      <head>
        <link rel="stylesheet" href="/portal-theme.css" />
        <script src={BAR_SRC} defer />
      </head>
      <body className="bg-canvas font-sans leading-normal text-ink">
        <main className="mx-auto max-w-5xl px-4 py-6">{children}</main>
      </body>
    </html>
  );
}
