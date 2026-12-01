import './globals.css';

export const metadata = { title: 'Billing' };

// This app knows nothing about any portal. A host that serves it may add its own
// navigation around it; the app itself only renders its own pages.
export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        <main>{children}</main>
      </body>
    </html>
  );
}
