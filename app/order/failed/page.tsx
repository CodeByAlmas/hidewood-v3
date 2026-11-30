'use client';

import React, { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertCircle, Loader2, Mail, MessageCircle, RotateCcw } from 'lucide-react';

const CONFIRMED = ['PAID', 'COD_PLACED', 'CRAFTING', 'IN_TRANSIT', 'DELIVERED'];
const SUPPORT_EMAIL = process.env.NEXT_PUBLIC_SUPPORT_EMAIL || '';
const SUPPORT_WHATSAPP = (process.env.NEXT_PUBLIC_SUPPORT_WHATSAPP || '').replace(/\D/g, '');

/**
 * Where Stripe sends a customer who closes / cancels the card page. It does NOT assume the payment failed:
 * the customer may have paid a second before closing the tab, so we ask our own server first.
 */
function FailedContent() {
  const router = useRouter();
  const params = useSearchParams();
  const orderId = useMemo(() => (params.get('orderId') || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 40).toLowerCase(), [params]);
  const [checking, setChecking] = useState(!!orderId);
  const [status, setStatus] = useState('');

  useEffect(() => {
    if (!orderId) return;
    let alive = true;
    (async () => {
      try {
        const res = await fetch(`/api/orders/verify?orderId=${encodeURIComponent(orderId)}`, { cache: 'no-store' });
        const data = await res.json().catch(() => ({}));
        if (!alive) return;
        if (res.ok && CONFIRMED.includes(data.status)) {
          router.replace(`/order/success?orderId=${orderId}`);
          return;
        }
        setStatus(res.ok ? data.status : '');
      } catch {
        /* show the generic message */
      } finally {
        if (alive) setChecking(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [orderId, router]);

  const ref = orderId ? orderId.slice(-8).toUpperCase() : '';
  const mailto = SUPPORT_EMAIL ? `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(`Payment problem${ref ? ` - ref ${ref}` : ''}`)}` : '';
  const wa = SUPPORT_WHATSAPP ? `https://wa.me/${SUPPORT_WHATSAPP}?text=${encodeURIComponent(`Hello, I had a problem with my payment${ref ? ` (ref ${ref})` : ''}. Please help.`)}` : '';

  if (checking) {
    return (
      <div className="flex flex-col items-center gap-3 font-mono text-xs uppercase text-neutral-500">
        <Loader2 className="w-7 h-7 animate-spin text-black" />
        <span>Checking your payment status...</span>
      </div>
    );
  }

  return (
    <div className="max-w-xl mx-auto border-2 border-black bg-white p-6 sm:p-12 shadow-[8px_8px_0px_0px_rgba(0,0,0,1)] text-center font-mono">
      <div className="w-12 h-12 bg-red-100 border border-red-500 rounded-full flex items-center justify-center mx-auto mb-4">
        <AlertCircle className="w-6 h-6 text-red-600" />
      </div>
      <span className="text-[10px] uppercase text-neutral-400 font-bold block mb-1">Payment not completed</span>
      <h1 className="text-2xl sm:text-4xl font-black uppercase text-black font-sans mb-3">Your order is not paid yet</h1>

      <p className="text-xs sm:text-sm text-neutral-600 leading-relaxed font-sans mb-3">
        The payment was cancelled or did not go through. Your bag is saved, and you can try again in one tap. You will not be charged twice.
      </p>
      <p className="text-xs text-neutral-500 leading-relaxed font-sans mb-6">
        If your bank shows a deduction anyway, please do not pay again: it is returned to your original payment method automatically, usually within 5&ndash;7 business days.
        If the payment did reach us, we confirm your order by e-mail.
      </p>

      {ref && (
        <div className="p-3 bg-[#F8F8F6] border border-black/10 text-xs mb-6">
          Reference: <strong className="text-black font-bold">{ref}</strong>
          {status === 'CANCELLED' ? <span className="block mt-1 text-neutral-500">This payment window has expired - please place the order again.</span> : null}
        </div>
      )}

      <div className="flex flex-col sm:flex-row gap-3">
        <Link href="/cart" className="flex-1 bg-black text-white hover:bg-neutral-800 py-3.5 px-4 text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2">
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Try payment again</span>
        </Link>
        {wa ? (
          <a href={wa} target="_blank" rel="noopener noreferrer" className="border border-black bg-white hover:bg-neutral-100 py-3.5 px-4 text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2 text-black">
            <MessageCircle className="w-3.5 h-3.5 text-emerald-600" />
            <span>Help on WhatsApp</span>
          </a>
        ) : mailto ? (
          <a href={mailto} className="border border-black bg-white hover:bg-neutral-100 py-3.5 px-4 text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2 text-black">
            <Mail className="w-3.5 h-3.5" />
            <span>E-mail support</span>
          </a>
        ) : null}
      </div>
    </div>
  );
}

export default function OrderFailedPage() {
  return (
    <main className="min-h-screen bg-[#F8F8F6] text-[#111111] antialiased pt-24 sm:pt-32 pb-20 px-4 flex items-start justify-center">
      <Suspense fallback={<div className="font-mono text-xs uppercase text-neutral-400">Loading...</div>}>
        <FailedContent />
      </Suspense>
    </main>
  );
}
