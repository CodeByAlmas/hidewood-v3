'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, ArrowRight, Loader2, LogIn, Minus, Plus, ShieldCheck, ShoppingBag, Tag, Trash2, Truck, X } from 'lucide-react';
import { useCartStore, findQuoteLineForItem } from '@/store/useCartStore';
import { useCartHydrated } from '@/hooks/useCartHydrated';
import { useRegion } from '@/context/RegionContext';
import { useAuth } from '@/context/AuthContext';
import CurrencySwitcher from '@/components/CurrencySwitcher';
import AddressSection, { type AddressValue } from '@/components/checkout/AddressSection';
import CodVerify from '@/components/checkout/CodVerify';
import { api, ApiError, loginUrl, newIdempotencyKey } from '@/lib/clientApi';
import { moneyMinor, sizeLabel } from '@/lib/clientFormat';

const MAX_QTY = 10; // mirrors config.maxQtyPerLine (the server enforces it too)

interface QuoteLine {
  productId: string;
  productSlug?: string;
  name: string;
  size: string;
  color: string | null;
  quantity: number;
  unitMinor: number;
  image: string;
  available: number | null;
}
interface Quote {
  currency: string;
  lines: QuoteLine[];
  subtotalMinor: number;
  discountMinor: number;
  coupon: { code: string } | null;
  couponError: string | null;
  shippingMinor: number;
  codFeeMinor: number;
  totalMinor: number;
  cod: { available: boolean; feeMinor: number; maxMinor: number };
}
interface LineIssue {
  kind: 'sold_out' | 'limit' | 'error';
  available: number;
  message: string;
}
type CartLine = { productKey: string; size: string; color?: string; quantity: number };

function loadRazorpay(): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') return resolve(false);
    if ((window as any).Razorpay) return resolve(true);
    const el = document.createElement('script');
    el.src = 'https://checkout.razorpay.com/v1/checkout.js';
    el.onload = () => resolve(true);
    el.onerror = () => resolve(false);
    document.body.appendChild(el);
  });
}

/** When the whole bag cannot be priced, ask about each line alone (summing duplicate keys) so the customer sees WHICH item is the problem. */
async function probeLines(lines: CartLine[], ctx: { currency: string; country: string }, signal: AbortSignal): Promise<Record<number, LineIssue>> {
  const out: Record<number, LineIssue> = {};
  const groupedQty = new Map<string, number>();
  for (const l of lines) {
    const gk = `${l.productKey}|${l.size.trim().toLowerCase()}|${(l.color || '').trim().toLowerCase()}`;
    groupedQty.set(gk, (groupedQty.get(gk) || 0) + l.quantity);
  }
  const one = (line: CartLine, quantity: number) =>
    api<Quote>('/api/checkout/quote', { body: { items: [{ ...line, quantity }], currency: ctx.currency, country: ctx.country, paymentMethod: 'ONLINE' }, signal });
  await Promise.all(
    lines.map(async (line, i) => {
      const gk = `${line.productKey}|${line.size.trim().toLowerCase()}|${(line.color || '').trim().toLowerCase()}`;
      const effectiveQty = groupedQty.get(gk) ?? line.quantity;
      try {
        await one(line, effectiveQty);
      } catch (e) {
        const ae = e as ApiError;
        if ((e as any)?.name === 'AbortError' || ae.status === 429 || ae.status === 0) return;
        if (ae.status === 409 && ae.code === 'SOLD_OUT') {
          try {
            const r = await one(line, 1);
            const n = r.lines?.[0]?.available ?? 0;
            out[i] = n > 0 ? { kind: 'limit', available: n, message: ae.message } : { kind: 'sold_out', available: 0, message: ae.message };
          } catch {
            out[i] = { kind: 'sold_out', available: 0, message: ae.message };
          }
        } else if (ae.status === 400 || ae.status === 409) {
          out[i] = { kind: 'error', available: 0, message: ae.message };
        }
      }
    })
  );
  return out;
}

export default function CartCheckoutPage() {
  const router = useRouter();
  const hydrated = useCartHydrated();
  const { info, ready: regionReady, currency } = useRegion();
  const { user, ready: authReady, captchaSiteKey, refresh } = useAuth();
  const isIndia = !info || info.region === 'IN';

  const { items, updateQuantity, removeItem } = useCartStore();
  const activeItems = useMemo(() => (hydrated ? items : []), [hydrated, items]);

  const [paymentMethod, setPaymentMethod] = useState<'ONLINE' | 'COD'>('ONLINE');
  const [addr, setAddr] = useState<AddressValue | null>(null);
  const [showErrors, setShowErrors] = useState(false);

  const [couponInput, setCouponInput] = useState('');
  const [couponApplied, setCouponApplied] = useState<string | null>(null);

  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteError, setQuoteError] = useState('');
  const [issues, setIssues] = useState<Record<number, LineIssue>>({});
  const [quoting, setQuoting] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false); // blocks double click / double tap before React re-renders
  const [errorMessage, setErrorMessage] = useState('');
  const [notice, setNotice] = useState('');
  const [panelVisible, setPanelVisible] = useState(true);
  const [slowRegion, setSlowRegion] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  // --- bag -> what the server needs (the server looks up prices itself; we never send any) ---
  const cartPayload: CartLine[] = useMemo(
    () =>
      activeItems.map((it) => ({
        productKey: it.productKey || String(it.id).split('::')[0],
        size: it.size,
        ...(it.color ? { color: it.color } : {}),
        quantity: Math.min(it.quantity, MAX_QTY),
      })),
    [activeItems]
  );
  const cartSig = JSON.stringify(cartPayload);

  // old bags may hold more than the per-item limit: trim them once
  useEffect(() => {
    if (!hydrated) return;
    items.forEach((it) => {
      if (it.quantity > MAX_QTY) updateQuantity(it.id, it.size, MAX_QTY - it.quantity);
    });
  }, [hydrated, items, updateQuantity]);

  const defaultCountry = info?.countries.find((c) => c !== 'IN') || 'US';
  const country = isIndia ? 'IN' : addr?.country || defaultCountry;

  // --- authoritative totals (same engine as checkout) ---
  useEffect(() => {
    if (!regionReady || cartPayload.length === 0) {
      setQuote(null);
      setQuoteError('');
      setIssues({});
      setQuoting(false);
      return;
    }
    const ctl = new AbortController();
    setQuoting(true);
    const t = setTimeout(async () => {
      try {
        const q = await api<Quote>('/api/checkout/quote', {
          body: { items: cartPayload, currency, country, paymentMethod: isIndia ? paymentMethod : 'ONLINE', ...(couponApplied ? { couponCode: couponApplied } : {}) },
          signal: ctl.signal,
        });
        if (ctl.signal.aborted) return;
        setQuote(q);
        setQuoteError('');
        setIssues({});
      } catch (e) {
        if ((e as any)?.name === 'AbortError') return;
        const ae = e as ApiError;
        setQuote(null);
        setQuoteError(ae.message);
        if (isIndia && paymentMethod === 'COD' && ae.status === 400 && /cash on delivery/i.test(ae.message)) {
          setPaymentMethod('ONLINE');
          setNotice(ae.message);
        } else if (ae.status === 400 || ae.status === 409) {
          const found = await probeLines(cartPayload, { currency, country }, ctl.signal);
          if (!ctl.signal.aborted) setIssues(found);
        }
      } finally {
        if (!ctl.signal.aborted) setQuoting(false);
      }
    }, 250);
    return () => {
      ctl.abort();
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [regionReady, cartSig, currency, country, paymentMethod, couponApplied, isIndia, refreshTick]);

  // "Checkout" shortcut bar on phones: only while the checkout panel is off screen
  useEffect(() => {
    const el = panelRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setPanelVisible(e.isIntersecting), { threshold: 0.05 });
    io.observe(el);
    return () => io.disconnect();
  }, [authReady, activeItems.length]);

  // store settings failed to load? say so instead of spinning forever
  useEffect(() => {
    if (regionReady) return;
    const t = setTimeout(() => setSlowRegion(true), 8000);
    return () => clearTimeout(t);
  }, [regionReady]);

  // coming back from the payment page with the browser's back button: unlock the form
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) {
        submittingRef.current = false;
        setSubmitting(false);
      }
    };
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, []);

  const codVerified = !!addr?.phoneE164 && !!user?.verifiedPhones?.includes(addr.phoneE164);
  const codOffered = isIndia && !!quote?.cod.available && user?.codAllowed !== false && addr?.pinInfo?.codAvailable !== false;

  // COD stops being possible (bigger bag, other PIN...): fall back to online payment and say why
  useEffect(() => {
    if (paymentMethod === 'COD' && quote && !codOffered) {
      setPaymentMethod('ONLINE');
      setNotice('Cash on Delivery is not available for this order, so we switched you to online payment.');
    }
  }, [paymentMethod, quote, codOffered]);

  const hasIssues = Object.keys(issues).length > 0;
  const money = (minor: number) => moneyMinor(minor, quote?.currency || currency);

  const applyCoupon = (e: React.FormEvent) => {
    e.preventDefault();
    const code = couponInput.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 40);
    if (!code) return;
    setCouponApplied(code);
    setCouponInput('');
  };
  const removeCoupon = () => {
    setCouponApplied(null);
    setCouponInput('');
  };

  const fail = (msg: string) => {
    setErrorMessage(msg);
    submittingRef.current = false;
    setSubmitting(false);
  };

  const placeOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;
    setShowErrors(true);
    setErrorMessage('');
    setNotice('');
    if (!user) return router.push(loginUrl('/cart'));
    if (!quote || hasIssues) return setErrorMessage('Please fix the items in your bag first.');
    if (!addr || !addr.ready) {
      setErrorMessage(addr?.problem || 'Please complete your delivery address.');
      document.getElementById('delivery')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    const method = isIndia ? paymentMethod : 'ONLINE';
    if (method === 'COD' && !codVerified) return setErrorMessage('Please verify your mobile number to use Cash on Delivery.');

    submittingRef.current = true;
    setSubmitting(true);

    const body = {
      items: cartPayload,
      currency,
      paymentMethod: method,
      ...(quote.coupon ? { couponCode: quote.coupon.code } : {}),
      ...(addr.addressId ? { addressId: addr.addressId } : { shippingDetails: addr.shipping, saveAddress: addr.save }),
    };

    // One idempotency key per exact checkout. Same details + same key => the server returns the SAME order,
    // so a double click, a retry after a network drop, or coming back from the payment page never creates a 2nd order.
    const sig = JSON.stringify(body);
    let key = '';
    try {
      const saved = JSON.parse(sessionStorage.getItem('hw_idem') || 'null');
      key = saved && saved.sig === sig ? saved.key : '';
    } catch {}
    if (!key) {
      key = newIdempotencyKey();
      try {
        sessionStorage.setItem('hw_idem', JSON.stringify({ sig, key }));
      } catch {}
    }
    const forgetKey = () => {
      try {
        sessionStorage.removeItem('hw_idem');
      } catch {}
    };

    try {
      const data = await api<any>('/api/checkout', { body, headers: { 'Idempotency-Key': key } });

      if (data.alreadyPlaced) return void router.push(`/order/success?orderId=${data.orderId}`);
      if (data.gateway === 'COD') {
        forgetKey();
        return void router.push(`/order/success?orderId=${data.orderId}`);
      }
      if (data.gateway === 'STRIPE' && data.sessionUrl) {
        window.location.href = data.sessionUrl; // the bag stays until the payment is confirmed
        return;
      }
      if (data.gateway === 'RAZORPAY') {
        const loaded = await loadRazorpay();
        if (!loaded) return fail('Could not load the payment window. Please check your internet (or disable ad-blockers for this site) and press the button again - you will not be charged twice.');

        const rzp = new (window as any).Razorpay({
          key: data.keyId,
          amount: data.amount,
          currency: data.currency,
          order_id: data.razorpayOrderId,
          name: 'Hidewood',
          description: 'Handcrafted leather goods',
          prefill: { name: data.prefill?.name, email: data.prefill?.email, contact: data.prefill?.contact },
          theme: { color: '#111111' },
          modal: {
            // closing the window is NOT a failure: the same order stays open and can be paid on retry
            ondismiss: () => {
              submittingRef.current = false;
              setSubmitting(false);
            },
          },
          handler: async (resp: any) => {
            let note = '';
            try {
              const r = await api<{ status?: string }>('/api/payment/razorpay/verify', { body: { orderId: data.orderId, ...resp } });
              if (r.status === 'REFUNDING') note = '&note=refunding';
            } catch {
              /* the Razorpay webhook confirms it anyway; the success page keeps checking */
            }
            forgetKey();
            router.push(`/order/success?orderId=${data.orderId}${note}`);
          },
        });
        rzp.on('payment.failed', (r: any) => {
          setErrorMessage(`Payment failed${r?.error?.description ? `: ${r.error.description}` : ''}. You can try again in the payment window - you will not be charged twice.`);
        });
        rzp.open();
        return;
      }
      fail('Unexpected response from the payment service. Please try again.');
    } catch (err) {
      const ae = err as ApiError;
      if (ae.status === 401) {
        submittingRef.current = false;
        setSubmitting(false);
        return void router.push(loginUrl('/cart'));
      }
      if (ae.data?.retry) forgetKey();
      switch (ae.code) {
        case 'SOLD_OUT':
          setRefreshTick((n) => n + 1); // re-price so the sold-out line is marked
          return fail(ae.message);
        case 'COD_PHONE_UNVERIFIED':
          void refresh();
          return fail(ae.message);
        case 'COD_LIMIT':
        case 'COD_BLOCKED':
        case 'COD_UNSERVICEABLE':
          setPaymentMethod('ONLINE');
          return fail(`${ae.message} We switched you to online payment - press the button again.`);
        default:
          if (ae.status === 0) return fail('Network problem. Please check your connection and press the button again - you will not be charged twice.');
          if (ae.status === 429) return fail('Too many attempts. Please wait a minute and try again.');
          return fail(ae.message || 'Could not start your payment. You have not been charged. Please try again.');
      }
    }
  };

  const setQty = (id: string, size: string, from: number, to: number) => updateQuantity(id, size, to - from);

  const empty = hydrated && activeItems.length === 0;

  return (
    <main className="min-h-screen bg-[#F8F8F6] text-[#111111] pt-24 pb-28 lg:pb-20 px-4 sm:px-8 lg:px-12 antialiased">
      <div className="max-w-[1500px] mx-auto">
        <div className="flex items-center justify-between gap-3 mb-8">
          <h1 className="text-2xl sm:text-3xl font-black uppercase tracking-tight font-sans">Secure Cart &amp; Checkout</h1>
          <CurrencySwitcher />
        </div>

        {!hydrated || (!regionReady && !slowRegion) ? (
          <div className="flex items-center justify-center gap-2 py-24 font-mono text-xs uppercase text-neutral-500">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading your bag...
          </div>
        ) : !regionReady ? (
          <div className="max-w-md mx-auto bg-white border border-black/10 p-8 text-center font-mono text-xs">
            <p className="mb-4">We could not load the store settings. Please check your connection.</p>
            <button type="button" onClick={() => window.location.reload()} className="bg-black text-white px-5 py-3 uppercase font-bold tracking-wider cursor-pointer">
              Reload
            </button>
          </div>
        ) : empty ? (
          <div className="bg-white border border-black/10 p-12 text-center max-w-xl mx-auto my-12">
            <ShoppingBag className="w-12 h-12 mx-auto stroke-[1] text-neutral-400 mb-4" />
            <h2 className="text-base font-bold uppercase tracking-tight mb-2">Your bag is empty</h2>
            <p className="text-xs text-neutral-500 font-mono mb-6">Explore the collection to add full-grain leather pieces.</p>
            <Link href="/products" className="inline-block bg-black text-white px-6 py-3 text-xs uppercase font-mono font-semibold tracking-wider hover:bg-neutral-800 transition-colors">
              Explore collection
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start">
            {/* LEFT: BAG */}
            <div className="lg:col-span-7 bg-white border border-black/10 p-5 sm:p-8">
              <div className="flex items-center justify-between pb-4 mb-6 border-b border-black/10 font-mono text-xs uppercase">
                <span className="font-bold">01 // Your bag ({activeItems.reduce((n, i) => n + i.quantity, 0)})</span>
                <span className="text-neutral-500">100% pure leather</span>
              </div>

              <div className="space-y-6 divide-y divide-black/10">
                {activeItems.map((item, i) => {
                  const line = quote ? findQuoteLineForItem(quote.lines, item) : null;
                  const issue = issues[i];
                  const cap = Math.min(MAX_QTY, line?.available ?? MAX_QTY);
                  const img = line?.image || item.image;
                  return (
                    <div key={`${item.id}::${item.size}::${i}`} className={`pt-6 first:pt-0 flex gap-4 sm:gap-6 ${issue ? 'bg-red-50/40' : ''}`}>
                      <div className="w-20 h-24 sm:w-24 sm:h-28 bg-neutral-100 border border-black/10 shrink-0 overflow-hidden">
                        {img ? <img src={img} alt={item.name} loading="lazy" className="w-full h-full object-cover" /> : null}
                      </div>

                      <div className="flex-1 min-w-0 flex flex-col justify-between">
                        <div>
                          <div className="flex justify-between items-start gap-3">
                            <h3 className="text-sm font-bold uppercase tracking-tight">{line?.name || item.name}</h3>
                            <span className="font-mono text-xs sm:text-sm font-bold whitespace-nowrap">{line ? money(line.unitMinor * item.quantity) : quoting ? '...' : '-'}</span>
                          </div>
                          <p className="text-[11px] font-mono text-neutral-500 mt-0.5">{item.category}</p>
                          {(item.size || item.color) ? (
                            <div className="mt-1 flex flex-wrap gap-1.5">
                              {item.size ? (
                                <span className="inline-block bg-neutral-100 border border-black/10 px-2 py-0.5 text-[10px] font-mono">
                                  Size: <span className="font-bold">{sizeLabel(item.size)}</span>
                                </span>
                              ) : null}
                              {item.color ? (
                                <span className="inline-block bg-neutral-100 border border-black/10 px-2 py-0.5 text-[10px] font-mono">
                                  Color: <span className="font-bold">{item.color}</span>
                                </span>
                              ) : null}
                            </div>
                          ) : null}
                          {line && item.quantity > 1 ? <p className="text-[11px] font-mono text-neutral-500 mt-1">{money(line.unitMinor)} each</p> : null}

                          {issue?.kind === 'sold_out' && <p role="alert" className="mt-2 text-[11px] font-mono text-red-600 font-semibold">This size is sold out. Please remove it to continue.</p>}
                          {issue?.kind === 'limit' && (
                            <p role="alert" className="mt-2 text-[11px] font-mono text-red-600">
                              Only {issue.available} left.{' '}
                              <button type="button" onClick={() => setQty(item.id, item.size, item.quantity, issue.available)} className="underline font-bold cursor-pointer">
                                Set quantity to {issue.available}
                              </button>
                            </p>
                          )}
                          {issue?.kind === 'error' && <p role="alert" className="mt-2 text-[11px] font-mono text-red-600">{issue.message}</p>}
                          {!issue && line && line.available !== null && line.available <= 3 && (
                            <p className="mt-2 text-[11px] font-mono text-amber-700 font-semibold">Only {line.available} left</p>
                          )}
                        </div>

                        <div className="flex items-center justify-between pt-3">
                          <div className="flex items-center border border-black/20">
                            <button type="button" aria-label="Decrease quantity" onClick={() => updateQuantity(item.id, item.size, -1)} className="p-2 hover:bg-neutral-100 cursor-pointer">
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="px-3 text-xs font-mono font-bold min-w-[2rem] text-center">{item.quantity}</span>
                            <button
                              type="button"
                              aria-label="Increase quantity"
                              disabled={item.quantity >= cap}
                              onClick={() => updateQuantity(item.id, item.size, 1)}
                              className="p-2 hover:bg-neutral-100 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <button type="button" onClick={() => removeItem(item.id, item.size)} className="text-[11px] font-mono text-neutral-500 hover:text-red-600 flex items-center gap-1 cursor-pointer p-1">
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Remove</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="mt-8 p-4 bg-[#F8F8F6] border border-black/10 font-mono text-xs flex items-center gap-3">
                <Truck className="w-5 h-5 text-black shrink-0" />
                <div>
                  <span className="font-bold block text-black">{isIndia ? 'Delivery across India' : 'Worldwide delivery'}</span>
                  <span className="text-neutral-500 text-[11px]">
                    Dispatched from our Kanpur atelier. Shipping is shown in your total. See our <Link href="/shipping-policy" className="underline">shipping policy</Link>.
                  </span>
                </div>
              </div>
            </div>

            {/* RIGHT: CHECKOUT */}
            <div id="checkout-panel" ref={panelRef} className="lg:col-span-5 bg-white border border-black/10 p-5 sm:p-8 lg:sticky lg:top-28 scroll-mt-24">
              {!authReady ? (
                <div className="flex items-center gap-2 font-mono text-xs text-neutral-500 py-6">
                  <Loader2 className="w-4 h-4 animate-spin" /> Checking your sign-in...
                </div>
              ) : !user ? (
                <div className="space-y-5">
                  <div className="pb-4 border-b border-black/10 font-mono text-xs uppercase font-bold">02 // Sign in to continue</div>
                  <p className="text-xs text-neutral-600 font-sans leading-relaxed">
                    Sign in with a one-time code sent to your e-mail - no password needed. Your bag is saved, and you will come straight back here.
                  </p>
                  <Link href={loginUrl('/cart')} className="w-full bg-black text-white py-4 px-6 text-xs uppercase font-mono font-bold tracking-widest hover:bg-neutral-800 transition-colors flex items-center justify-center gap-2">
                    <LogIn className="w-4 h-4" /> <span>Sign in / create account</span>
                  </Link>
                  <Summary quote={quote} quoteError={quoteError} quoting={quoting} paymentMethod="ONLINE" isIndia={isIndia} money={money} />
                </div>
              ) : (
                <form onSubmit={placeOrder} className="space-y-6" noValidate>
                  <div className="text-[11px] font-mono text-neutral-500 flex justify-between gap-3">
                    <span className="truncate">Signed in as {user.email}</span>
                  </div>

                  <section id="delivery" className="scroll-mt-28">
                    <div className="pb-3 mb-4 border-b border-black/10 font-mono text-xs uppercase font-bold">02 // Delivery address</div>
                    <AddressSection isIndia={isIndia} countries={info?.countries || []} defaultName={user.name || ''} showErrors={showErrors} disabled={submitting} onChange={setAddr} />
                  </section>

                  {isIndia && (
                    <section>
                      <div className="pb-3 mb-4 border-b border-black/10 font-mono text-xs uppercase font-bold">03 // Payment method</div>
                      <div className="space-y-2" role="radiogroup" aria-label="Payment method">
                        <label className={`flex items-center gap-2 border p-3 text-xs font-mono cursor-pointer ${paymentMethod === 'ONLINE' ? 'border-black bg-neutral-50' : 'border-black/20'}`}>
                          <input type="radio" name="pm" checked={paymentMethod === 'ONLINE'} onChange={() => setPaymentMethod('ONLINE')} disabled={submitting} />
                          <span>Pay online - UPI, cards, netbanking, wallets</span>
                        </label>
                        {codOffered && (
                          <label className={`flex items-center gap-2 border p-3 text-xs font-mono cursor-pointer ${paymentMethod === 'COD' ? 'border-black bg-neutral-50' : 'border-black/20'}`}>
                            <input type="radio" name="pm" checked={paymentMethod === 'COD'} onChange={() => setPaymentMethod('COD')} disabled={submitting} />
                            <span>
                              Cash on Delivery
                              {quote && quote.cod.feeMinor > 0 ? ` (+${money(quote.cod.feeMinor)} handling)` : ''}
                            </span>
                          </label>
                        )}
                      </div>
                      {paymentMethod === 'COD' && (
                        <div className="mt-3">
                          <CodVerify phone={addr?.phoneE164 ?? null} verified={codVerified} captchaSiteKey={captchaSiteKey} onVerified={refresh} />
                        </div>
                      )}
                    </section>
                  )}

                  <section>
                    <div className="pb-3 mb-4 border-b border-black/10 font-mono text-xs uppercase font-bold">{`${isIndia ? '04' : '03'} // Order summary`}</div>

                    <div className="mb-4">
                      {quote?.coupon ? (
                        <div className="flex items-center justify-between gap-2 border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-mono text-emerald-800">
                          <span className="flex items-center gap-1.5">
                            <Tag className="w-3.5 h-3.5" /> <strong>{quote.coupon.code}</strong> applied
                          </span>
                          <button type="button" onClick={removeCoupon} aria-label="Remove coupon" className="p-1 cursor-pointer">
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <>
                          <div className="flex gap-2">
                            <input
                              value={couponInput}
                              onChange={(e) => setCouponInput(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') applyCoupon(e as unknown as React.FormEvent);
                              }}
                              placeholder="Coupon code"
                              maxLength={40}
                              autoCapitalize="characters"
                              aria-label="Coupon code"
                              className="flex-1 border border-black/20 p-2.5 text-sm sm:text-xs font-mono uppercase focus:outline-none focus:border-black"
                            />
                            <button type="button" onClick={applyCoupon} disabled={!couponInput.trim()} className="border border-black px-4 text-xs font-mono font-bold uppercase hover:bg-black hover:text-white disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-black cursor-pointer">
                              Apply
                            </button>
                          </div>
                          {couponApplied && quote?.couponError && (
                            <p role="alert" className="mt-1.5 text-[11px] font-mono text-red-600">
                              {couponApplied}: {quote.couponError}{' '}
                              <button type="button" onClick={removeCoupon} className="underline cursor-pointer">
                                Clear
                              </button>
                            </p>
                          )}
                        </>
                      )}
                    </div>

                    <Summary quote={quote} quoteError={quoteError} quoting={quoting} paymentMethod={isIndia ? paymentMethod : 'ONLINE'} isIndia={isIndia} money={money} />
                  </section>

                  {notice && !errorMessage && (
                    <div role="status" className="p-3 bg-amber-50 border border-amber-200 text-amber-900 text-xs font-mono">
                      {notice}
                    </div>
                  )}
                  {errorMessage && (
                    <div role="alert" className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs font-mono flex gap-2 items-start">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-px" />
                      <span>{errorMessage}</span>
                    </div>
                  )}

                  <div className="p-3 bg-neutral-50 border border-black/10 flex items-center gap-2 text-[10px] font-mono text-neutral-600">
                    <ShieldCheck className="w-4 h-4 text-black shrink-0" />
                    <span>{isIndia ? 'Online payments are processed by Razorpay. We never see your card or UPI details.' : 'Online payments are processed by Razorpay. We never see your card details.'}</span>
                  </div>

                  <button
                    id="pay"
                    type="submit"
                    disabled={submitting || quoting || !quote || hasIssues}
                    className="w-full bg-black text-white py-4 px-6 text-xs uppercase font-mono font-bold tracking-widest hover:bg-neutral-800 transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shadow-md"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Processing securely...</span>
                      </>
                    ) : (
                      <>
                        <span>{isIndia && paymentMethod === 'COD' ? 'Place COD order' : 'Place order & pay securely'}</span>
                        {quote ? <span>- {money(quote.totalMinor)}</span> : null}
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>

                  <p className="text-[10px] font-mono text-neutral-500 leading-relaxed text-center">
                    By placing your order you agree to our <Link href="/terms" className="underline">Terms</Link>, <Link href="/privacy" className="underline">Privacy Policy</Link> and{' '}
                    <Link href="/returns" className="underline">Return &amp; Refund Policy</Link>. Need help? <Link href="/contact" className="underline">Contact us</Link>.
                  </p>
                </form>
              )}
            </div>
          </div>
        )}
      </div>

      {/* phones: always-visible total + shortcut to the checkout panel */}
      {quote && !empty && !panelVisible && (
        <div className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-white border-t-2 border-black px-4 py-3 flex items-center justify-between gap-3">
          <div>
            <span className="block text-[10px] font-mono uppercase text-neutral-500">Total</span>
            <span className="font-mono font-black">{money(quote.totalMinor)}</span>
          </div>
          <button
            type="button"
            onClick={() => document.getElementById('checkout-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
            className="bg-black text-white px-5 py-3 text-xs uppercase font-mono font-bold tracking-wider cursor-pointer"
          >
            {user ? 'Checkout' : 'Sign in & checkout'}
          </button>
        </div>
      )}
    </main>
  );
}

function Summary({
  quote,
  quoteError,
  quoting,
  paymentMethod,
  isIndia,
  money,
}: {
  quote: Quote | null;
  quoteError: string;
  quoting: boolean;
  paymentMethod: 'ONLINE' | 'COD';
  isIndia: boolean;
  money: (minor: number) => string;
}) {
  return (
    <div className="space-y-2 font-mono text-xs" aria-live="polite">
      {quoteError ? (
        <p role="alert" className="text-red-600 font-semibold">
          {quoteError}
        </p>
      ) : quote ? (
        <>
          <div className="flex justify-between text-neutral-500">
            <span>Subtotal</span>
            <span className="font-bold text-black">{money(quote.subtotalMinor)}</span>
          </div>
          {quote.discountMinor > 0 && (
            <div className="flex justify-between text-emerald-700">
              <span>Discount{quote.coupon ? ` (${quote.coupon.code})` : ''}</span>
              <span className="font-bold">-{money(quote.discountMinor)}</span>
            </div>
          )}
          <div className="flex justify-between text-neutral-500">
            <span>Shipping</span>
            <span className="font-semibold text-black">{quote.shippingMinor === 0 ? 'FREE' : money(quote.shippingMinor)}</span>
          </div>
          {quote.codFeeMinor > 0 && (
            <div className="flex justify-between text-neutral-500">
              <span>COD handling fee</span>
              <span className="font-semibold text-black">{money(quote.codFeeMinor)}</span>
            </div>
          )}
          <div className="pt-2 border-t border-black/10 flex justify-between text-sm font-sans font-black text-black">
            <span className="uppercase tracking-tight">{paymentMethod === 'COD' && isIndia ? 'Pay on delivery' : 'Total'}</span>
            <span className="font-mono">{money(quote.totalMinor)}</span>
          </div>
          <p className="text-[10px] text-neutral-400 leading-relaxed">
            {isIndia ? 'Prices include GST.' : 'Import duties and taxes of your country, if any, are paid by the buyer on delivery.'}
          </p>
        </>
      ) : (
        <p className="text-neutral-400">{quoting ? 'Calculating your total...' : ' '}</p>
      )}
    </div>
  );
}
