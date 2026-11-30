'use client';

import { useEffect } from 'react';
import Link from 'next/link';

/** Shown when a page crashes. The bag and any placed order are not affected: they live in the browser and the database. */
export default function Error({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  const digest = error instanceof Error ? (error as Error & { digest?: string }).digest : undefined;

  return (
    <main className="min-h-[70vh] flex flex-col items-center justify-center px-6 pt-32 pb-24 text-center bg-[#F8F8F6] text-black">
      <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-neutral-500 mb-3">Something went wrong</p>
      <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight mb-3">We could not load this page</h1>
      <p className="max-w-md text-sm text-neutral-600 leading-relaxed mb-7">
        This is a problem on our side, not yours. Your bag and any order you already placed are safe. Please try again.
        {digest ? (
          <>
            {' '}
            If it keeps happening, quote reference <span className="font-mono">{digest}</span> when you contact us.
          </>
        ) : null}
      </p>
      <div className="flex flex-wrap gap-3 justify-center">
        <button
          type="button"
          onClick={() => retry()}
          className="px-6 py-3 bg-black text-white text-xs font-mono font-bold uppercase tracking-wider cursor-pointer hover:bg-neutral-800"
        >
          Try again
        </button>
        <Link href="/" className="px-6 py-3 border border-black text-xs font-mono font-bold uppercase tracking-wider hover:bg-neutral-100">
          Back to home
        </Link>
      </div>
    </main>
  );
}
