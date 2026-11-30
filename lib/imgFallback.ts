import type { SyntheticEvent } from 'react';

/**
 * onError handler for <img>: switch to the fallback picture ONCE. If the fallback fails too the image is
 * hidden and nothing is retried. (A handler that only sets `src` again loops forever, and floods the
 * network, when the fallback is missing or blocked.)
 */
export function imgFallback(fallbackSrc: string) {
  return (e: SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    if (img.dataset.fallbackUsed === '1' || img.getAttribute('src') === fallbackSrc) {
      img.style.visibility = 'hidden';
      return;
    }
    img.dataset.fallbackUsed = '1';
    img.src = fallbackSrc;
  };
}
