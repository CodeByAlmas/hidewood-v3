'use client';

import { useEffect } from 'react';

/** Last-resort screen when even the root layout fails. It must bring its own <html> and <body>. */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <html lang="en">
      <body style={{ margin: 0, fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif', background: '#F8F8F6', color: '#111' }}>
        <main style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 24, textAlign: 'center' }}>
          <h1 style={{ fontSize: 26, margin: '0 0 12px' }}>Something went wrong</h1>
          <p style={{ maxWidth: 420, lineHeight: 1.6, color: '#555', margin: '0 0 24px', fontSize: 14 }}>
            The store could not load. This is a problem on our side. Any order you already placed is safe. Please try again in a moment.
          </p>
          <button
            type="button"
            onClick={() => retry()}
            style={{ padding: '12px 24px', background: '#111', color: '#fff', border: 0, fontSize: 12, letterSpacing: 1.5, textTransform: 'uppercase', cursor: 'pointer' }}
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
