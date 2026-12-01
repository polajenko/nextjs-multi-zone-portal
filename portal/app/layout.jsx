import './globals.css';
import { BAR_SRC } from '../lib/portal-bar.js';

export const metadata = { title: 'Company Portal' };

// The menu comes from the same script the portal adds to team app pages, so
// there is exactly one menu implementation.
export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <head>
        <script src={BAR_SRC} defer />
      </head>
      <body>
        <main>{children}</main>
      </body>
    </html>
  );
}
