import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Agentic Checkout Bot',
  description: 'Telegram + WooCommerce demo for agentic B2B ordering',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: 'system-ui, sans-serif', margin: '2rem', lineHeight: 1.5 }}>
        {children}
      </body>
    </html>
  );
}
