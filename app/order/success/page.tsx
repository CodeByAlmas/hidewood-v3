'use client';

import React, { useMemo, Suspense, useRef, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { motion, useMotionValue, useSpring, useTransform } from 'framer-motion';
import {
  ArrowLeft,
  ShieldCheck,
  CheckCircle,
  Package,
  Plane,
  Truck,
  ArrowUpRight,
  BadgeCheck,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import { useCartStore } from '@/store/useCartStore';
import { useRegion } from '@/context/RegionContext';
import { useAuth } from '@/context/AuthContext';
import { api } from '@/lib/clientApi';
import { money } from '@/lib/clientFormat';
import { statusInfo } from '@/lib/orderStatus';

function Certificate3DCard({
  orderId,
  dateIssued,
}: {
  orderId: string;
  dateIssued: string;
}) {
  const cardRef = useRef<HTMLDivElement>(null);

  const x = useMotionValue(0);
  const y = useMotionValue(0);

  const mouseX = useSpring(x, { stiffness: 160, damping: 22 });
  const mouseY = useSpring(y, { stiffness: 160, damping: 22 });

  const rotateX = useTransform(mouseY, [-0.5, 0.5], [10, -10]);
  const rotateY = useTransform(mouseX, [-0.5, 0.5], [-12, 12]);

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!cardRef.current) return;
    const rect = cardRef.current.getBoundingClientRect();
    const width = rect.width;
    const height = rect.height;
    x.set((e.clientX - rect.left) / width - 0.5);
    y.set((e.clientY - rect.top) / height - 0.5);
  };

  const handleMouseLeave = () => {
    x.set(0);
    y.set(0);
  };

  return (
    <div
      style={{ perspective: 1200 }}
      className="w-full flex items-center justify-center my-4 sm:my-6 select-none"
    >
      <motion.div
        ref={cardRef}
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
        style={{
          rotateX,
          rotateY,
          transformStyle: 'preserve-3d',
        }}
        className="w-full max-w-[620px] border-2 border-black bg-gradient-to-br from-neutral-900 via-black to-neutral-950 text-white p-6 sm:p-10 shadow-[14px_14px_0px_0px_rgba(0,0,0,1)] relative overflow-hidden group cursor-pointer transition-shadow"
      >
        <div
          className="absolute inset-0 opacity-20 pointer-events-none group-hover:opacity-35 transition-opacity duration-700"
          style={{
            backgroundImage: `radial-gradient(circle at 50% 50%, rgba(255,255,255,0.3) 0%, transparent 60%)`,
          }}
        />

        <div className="flex items-center justify-between z-10 font-mono text-[10px] sm:text-xs pb-4 border-b border-white/10">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            <span className="uppercase tracking-widest text-neutral-300 font-bold">
              GENUINE LEATHER CERTIFICATE
            </span>
          </div>
          <span className="border border-white/20 px-2 py-0.5 uppercase tracking-wider text-[9px] text-neutral-400">
            KANPUR FACTORY BENCH
          </span>
        </div>

        <div className="py-6 z-10">
          <div className="text-3xl sm:text-5xl font-black uppercase tracking-tight text-white leading-none mb-2 font-sans">
            HIDEWOOD
          </div>
          <div className="font-mono text-xs sm:text-sm text-neutral-300 uppercase tracking-widest">
            ORDER ID: <span className="text-emerald-400 font-bold">{orderId}</span>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 py-3 border-t border-white/10 font-mono text-[10px] uppercase text-neutral-400">
          <div>
            <span className="block text-neutral-500 text-[8px]">MATERIAL</span>
            <span className="text-white font-bold">100% Full-Grain Hide</span>
          </div>
          <div>
            <span className="block text-neutral-500 text-[8px]">HARDWARE</span>
            <span className="text-white font-bold">Solid Cast Brass</span>
          </div>
          <div className="col-span-2 sm:col-span-1">
            <span className="block text-neutral-500 text-[8px]">WARRANTY</span>
            <span className="text-emerald-400 font-bold">Craftsmanship Warranty</span>
          </div>
        </div>

        <div className="flex items-end justify-between z-10 border-t border-white/10 pt-4 font-mono text-[9px] sm:text-[10px] text-neutral-400 uppercase">
          <div>
            <span className="block text-neutral-500 text-[8px]">ISSUED DATE</span>
            <span className="text-white font-bold">{dateIssued}</span>
          </div>
          <div className="text-right">
            <span className="block text-neutral-500 text-[8px]">AUTHENTICITY</span>
            <span className="text-emerald-400 font-bold flex items-center justify-end gap-1">
              <BadgeCheck className="w-3.5 h-3.5" />
              100% VERIFIED
            </span>
          </div>
        </div>
      </motion.div>
    </div>
  );
}

const CONFIRMED = ['PAID', 'COD_PLACED', 'CRAFTING', 'IN_TRANSIT', 'DELIVERED'];
type View = 'loading' | 'confirmed' | 'pending' | 'slow' | 'review' | 'cancelled' | 'refunded' | 'other' | 'invalid' | 'error';

function StatusCard({
  icon,
  title,
  children,
  actions,
}: {
  icon: React.ReactNode;
  title: string;
  children: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="max-w-xl mx-auto border-2 border-black bg-white p-6 sm:p-10 shadow-[8px_8px_0px_0px_rgba(0,0,0,1)] text-center font-mono">
      <div className="flex justify-center mb-4">{icon}</div>
      <h1 className="text-xl sm:text-2xl font-black uppercase mb-3 font-sans text-black">{title}</h1>
      <div className="text-xs sm:text-sm text-neutral-600 font-sans leading-relaxed space-y-3 mb-6">{children}</div>
      {actions ? <div className="flex flex-col sm:flex-row gap-3 justify-center">{actions}</div> : null}
    </div>
  );
}

const btnDark = 'bg-black text-white hover:bg-neutral-800 px-6 py-3 text-xs uppercase font-bold tracking-widest cursor-pointer inline-flex items-center justify-center';
const btnLight = 'border border-black bg-white hover:bg-neutral-100 px-6 py-3 text-xs uppercase font-bold tracking-widest cursor-pointer inline-flex items-center justify-center text-black';

function OrderSuccessContent() {
  const searchParams = useSearchParams();
  const { info } = useRegion();
  const { user } = useAuth();
  const rawOrderId = searchParams.get('orderId') || '';
  const note = searchParams.get('note');

  // Order ids are lower-case. Keep the real id for the API and only upper-case it for display.
  const apiOrderId = rawOrderId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 40).toLowerCase();

  const [view, setView] = useState<View>(apiOrderId ? 'loading' : 'invalid');
  const [status, setStatus] = useState('');
  const [orderData, setOrderData] = useState<{ paymentMethod: string; totalAmount: number; currency: string; date: string } | null>(null);
  const [label, setLabel] = useState('');
  const [round, setRound] = useState(0);
  const shortId = apiOrderId ? apiOrderId.slice(-8).toUpperCase() : '';
  const clearCart = useCartStore((st) => st.clearCart);
  const isIndia = !info || info.region === 'IN';
  const retryVerification = () => {
    setView('loading');
    setRound((n) => n + 1);
  };

  // Ask OUR server (never trust the URL) what happened to this order. The payment webhook can arrive a few
  // seconds after the customer returns, so while the order is PENDING we keep checking for about two minutes.
  useEffect(() => {
    if (!apiOrderId) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    const MAX = 25; // 10 x 3 s, then 15 x 6 s

    const retryOrGiveUp = (finalView: View) => {
      attempts += 1;
      if (attempts >= MAX) return setView(finalView);
      timer = setTimeout(run, 4000);
    };

    const run = async () => {
      try {
        const res = await fetch(`/api/orders/verify?orderId=${encodeURIComponent(apiOrderId)}`, { cache: 'no-store' });
        const data = await res.json().catch(() => ({}));
        if (!alive) return;
        if (res.status === 400 || res.status === 404) return setView('invalid');
        if (!res.ok) return retryOrGiveUp('error'); // 429 / 5xx: temporary

        setStatus(data.status);
        if (data.order) setOrderData(data.order);
        if (CONFIRMED.includes(data.status)) {
          setView('confirmed');
          clearCart(); // only now, after the server confirmed the order
          return;
        }
        if (data.status === 'PAYMENT_REVIEW') {
          setView('review');
          clearCart(); // the money arrived; a person just double-checks it
          return;
        }
        if (data.status === 'CANCELLED') return setView('cancelled');
        if (data.status === 'REFUNDED') return setView('refunded');
        if (data.status !== 'PENDING') return setView('other');

        attempts += 1;
        if (attempts >= MAX) return setView('slow');
        setView('pending');
        timer = setTimeout(run, attempts < 10 ? 3000 : 6000);
      } catch {
        if (alive) retryOrGiveUp('error');
      }
    };

    run();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [apiOrderId, clearCart, round]);

  // The friendly order number ("HW-1042") is only shown to the signed-in owner of the order.
  useEffect(() => {
    if (!user || !apiOrderId || !['confirmed', 'review', 'pending', 'slow'].includes(view)) return;
    let alive = true;
    api<{ order?: { orderNumber?: string } }>(`/api/account/orders/${apiOrderId}`)
      .then((r) => alive && r.order?.orderNumber && setLabel(r.order.orderNumber))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [user, apiOrderId, view]);

  const issuedOn = useMemo(() => {
    const d = orderData?.date ? new Date(orderData.date) : new Date();
    return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }).format(Number.isNaN(d.getTime()) ? new Date() : d);
  }, [orderData]);

  const myOrder = user && apiOrderId ? `/account/orders/${apiOrderId}` : '/account/orders';
  const ordersBtn = (
    <Link href={myOrder} className={btnDark}>
      {user ? 'View my order' : 'Sign in to view my orders'}
    </Link>
  );

  if (view === 'loading') {
    return (
      <div className="max-w-[1400px] mx-auto px-4 py-28 text-center font-mono text-xs uppercase text-neutral-500 flex flex-col items-center justify-center gap-3">
        <Loader2 className="w-8 h-8 animate-spin text-black" />
        <span>Checking your order...</span>
      </div>
    );
  }

  if (view === 'pending') {
    return (
      <StatusCard icon={<Loader2 className="w-10 h-10 animate-spin text-black" />} title="Confirming your payment">
        <p>We are waiting for your bank to confirm the payment. This usually takes a few seconds. Please keep this page open and do not pay again.</p>
      </StatusCard>
    );
  }

  if (view === 'slow') {
    return (
      <StatusCard
        icon={<AlertCircle className="w-12 h-12 text-amber-500" />}
        title="Still confirming your payment"
        actions={
          <>
            <button type="button" onClick={retryVerification} className={btnDark}>
              Check again
            </button>
            {ordersBtn}
          </>
        }
      >
        <p>Your bank is taking longer than usual. Please do not pay again.</p>
        <p>If money was deducted, your order is confirmed automatically and we e-mail you. If the payment did not go through, any deducted amount returns to your account within 5-7 business days.</p>
        {shortId ? <p className="font-mono text-[11px] text-neutral-500">Reference: {shortId}</p> : null}
      </StatusCard>
    );
  }

  if (view === 'review') {
    return (
      <StatusCard
        icon={<ShieldCheck className="w-12 h-12 text-sky-600" />}
        title="Payment received - quick check"
        actions={
          <>
            {ordersBtn}
            <Link href="/products" className={btnLight}>
              Continue shopping
            </Link>
          </>
        }
      >
        <p>We received your payment, and one of our team members is double-checking the order details. Please do not pay again.</p>
        <p>You will get an e-mail shortly. If anything cannot be fulfilled, the full amount is refunded to your original payment method.</p>
        {shortId ? <p className="font-mono text-[11px] text-neutral-500">Reference: {label || shortId}</p> : null}
      </StatusCard>
    );
  }

  if (view === 'cancelled' || view === 'refunded') {
    const refunding = note === 'refunding';
    return (
      <StatusCard
        icon={<AlertCircle className="w-12 h-12 text-neutral-500" />}
        title={view === 'refunded' ? 'This order was refunded' : refunding ? 'Payment arrived too late - refund started' : 'This order was cancelled'}
        actions={
          <>
            <Link href="/cart" className={btnDark}>
              Back to my bag
            </Link>
            <Link href="/products" className={btnLight}>
              Continue shopping
            </Link>
          </>
        }
      >
        {view === 'refunded' ? (
          <p>The full amount was returned to your original payment method.</p>
        ) : refunding ? (
          <p>Your payment reached us after the payment window had closed, so the order could not be kept. Your money is being refunded automatically to your original payment method within 5-7 business days.</p>
        ) : (
          <p>The payment was not completed in time, so the order was cancelled and the items were released. If money was deducted anyway, it returns to your account automatically within 5-7 business days.</p>
        )}
        <p>Your bag is still saved, so you can place the order again in a minute.</p>
        {shortId ? <p className="font-mono text-[11px] text-neutral-500">Reference: {shortId}</p> : null}
      </StatusCard>
    );
  }

  if (view === 'other') {
    const s = statusInfo(status);
    return (
      <StatusCard icon={<Package className="w-12 h-12 text-black" />} title={s.label} actions={ordersBtn}>
        <p>{s.hint || 'You can follow this order from your account.'}</p>
      </StatusCard>
    );
  }

  if (view === 'invalid') {
    return (
      <StatusCard
        icon={<AlertCircle className="w-12 h-12 text-red-600" />}
        title="We could not find this order"
        actions={
          <>
            <Link href="/account/orders" className={btnDark}>
              My orders
            </Link>
            <Link href="/products" className={btnLight}>
              Back to the store
            </Link>
          </>
        }
      >
        <p>This link is incomplete or the order does not exist. If you just paid, please check your e-mail for the confirmation, or open your orders from your account.</p>
      </StatusCard>
    );
  }

  if (view === 'error') {
    return (
      <StatusCard
        icon={<AlertCircle className="w-12 h-12 text-amber-500" />}
        title="We could not reach the server"
        actions={
          <button type="button" onClick={retryVerification} className={btnDark}>
            Try again
          </button>
        }
      >
        <p>Your order is safe. This is only a connection problem on this page. If you paid, you will get a confirmation e-mail.</p>
      </StatusCard>
    );
  }

  // ---- confirmed ----
  const cod = orderData?.paymentMethod === 'COD';
  const displayId = label || shortId;
  const stepIcon = isIndia ? <Truck className="w-3.5 h-3.5 text-neutral-400" /> : <Plane className="w-3.5 h-3.5 text-neutral-400" />;

  return (
    <div className="max-w-[1400px] mx-auto px-4 sm:px-8 lg:px-12">
      <div className="flex items-center justify-between border-b border-black/10 pb-4 mb-8 sm:mb-12 font-mono text-[10px] sm:text-xs uppercase print:hidden">
        <Link href="/products" className="inline-flex items-center gap-1.5 text-neutral-600 hover:text-black transition-colors font-semibold">
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Continue Shopping</span>
        </Link>

        <span className="text-emerald-700 font-bold flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-emerald-600 animate-pulse" />
          {cod ? 'ORDER PLACED - PAY ON DELIVERY' : 'PAYMENT VERIFIED'}
        </span>
      </div>

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
        className="border-2 border-black bg-white p-6 sm:p-12 lg:p-16 mb-12 sm:mb-16 shadow-[8px_8px_0px_0px_rgba(0,0,0,1)] relative overflow-hidden"
      >
        <div className="absolute right-4 -bottom-10 select-none pointer-events-none opacity-[0.03] text-black font-black font-mono text-[160px] sm:text-[240px] leading-none">HW</div>

        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-8 mb-8 pb-8 border-b border-black/10">
          <div>
            <div className="flex items-center gap-2 mb-3 font-mono text-[10px] sm:text-xs uppercase text-neutral-500 font-bold">
              <CheckCircle className="w-4 h-4 text-emerald-600" />
              <span>Order placed successfully &bull; Handcrafted in Kanpur</span>
            </div>
            <h1 className="text-3xl sm:text-6xl font-black uppercase tracking-tighter text-black leading-none mb-3">ORDER CONFIRMED</h1>
            <p className="text-xs sm:text-sm text-neutral-600 font-mono">
              Order number: <strong className="text-black font-bold">{displayId}</strong>
            </p>
            {orderData ? (
              <p className="text-xs sm:text-sm text-neutral-600 font-mono mt-1">
                {cod ? 'Pay on delivery' : 'Amount paid'}: <strong className="text-black font-bold">{money(orderData.totalAmount, orderData.currency)}</strong>
              </p>
            ) : null}
            <p className="text-[11px] text-neutral-500 font-sans mt-3 max-w-md leading-relaxed">
              {cod
                ? 'Please keep the exact amount ready for the delivery partner. We have e-mailed you the details.'
                : 'We have e-mailed you the confirmation. You can follow every step of this order from your account.'}
            </p>
          </div>

          <div className="border border-black p-4 bg-[#F8F8F6] text-center font-mono shrink-0 self-start sm:self-auto">
            <span className="text-[9px] uppercase text-neutral-400 block mb-0.5">WORKSHOP STATUS</span>
            <span className="text-xs font-bold text-black uppercase block">{status === 'IN_TRANSIT' ? 'SHIPPED' : status === 'DELIVERED' ? 'DELIVERED' : 'QUEUED FOR PACKING'}</span>
            <span className="text-[9px] text-emerald-700 font-bold uppercase block mt-1">&#10003; 100% PURE LEATHER VERIFIED</span>
          </div>
        </div>

        <Certificate3DCard orderId={displayId} dateIssued={issuedOn} />

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 sm:gap-6 font-mono text-xs uppercase my-8">
          <div className="p-3.5 border border-black/10 bg-[#FAFAFA]">
            <span className="text-[10px] text-neutral-400 block mb-1">DATE OF ORDER</span>
            <span className="font-bold text-black">{issuedOn}</span>
          </div>
          <div className="p-3.5 border border-black/10 bg-[#FAFAFA]">
            <span className="text-[10px] text-neutral-400 block mb-1">LEATHER MATERIAL</span>
            <span className="font-bold text-black">100% Full-Grain Hide</span>
          </div>
          <div className="p-3.5 border border-black/10 bg-[#FAFAFA]">
            <span className="text-[10px] text-neutral-400 block mb-1">BUCKLE &amp; METAL</span>
            <span className="font-bold text-black">Solid Sand-Cast Brass</span>
          </div>
          <div className="p-3.5 border border-black/10 bg-[#FAFAFA]">
            <span className="text-[10px] text-neutral-400 block mb-1">WARRANTY PROMISE</span>
            <span className="font-bold text-black">Craftsmanship Warranty</span>
          </div>
        </div>

        <div className="border-t border-black/10 pt-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 font-mono text-[11px] text-neutral-500">
          <p className="max-w-xl leading-relaxed font-sans">
            This certificate confirms that your piece is handcrafted from 100% genuine full-grain leather directly at our Kanpur workshop. It contains zero synthetic cardboard fillers and will naturally darken and patina over time.
          </p>
          <div className="text-right shrink-0">
            <span className="text-[10px] uppercase text-neutral-400 block font-mono">AUTHORIZED STAMP</span>
            <span className="font-bold text-black text-sm uppercase font-serif italic">Master Craftsman / Kanpur</span>
          </div>
        </div>
      </motion.div>

      <section className="mb-14 sm:mb-20 print:hidden">
        <div className="border-b border-black/10 pb-3 mb-6 flex items-center justify-between font-mono text-xs uppercase">
          <span className="font-bold text-black">DELIVERY TIMELINE &amp; LOGISTICS</span>
          <span className="text-neutral-500 font-bold">{isIndia ? 'DOMESTIC COURIER' : 'INTERNATIONAL COURIER'}</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 font-mono text-xs">
          <div className="border border-black bg-black text-white p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10px] text-neutral-400">STEP 01</span>
              <CheckCircle className="w-3.5 h-3.5 text-emerald-400" />
            </div>
            <span className="font-bold uppercase block text-sm mb-1">ORDER CONFIRMED</span>
            <p className="text-[10px] text-neutral-300">We have your order and e-mailed you the confirmation.</p>
          </div>
          <div className="border border-black bg-white p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10px] text-neutral-400">STEP 02</span>
              <span className="w-2 h-2 rounded-full bg-emerald-600 animate-pulse" />
            </div>
            <span className="font-bold uppercase block text-sm mb-1 text-black">QUALITY CHECK &amp; PACK</span>
            <p className="text-[10px] text-neutral-500 font-sans">Checked by hand and sealed with your leather certificate.</p>
          </div>
          <div className="border border-black/20 bg-white/60 p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10px] text-neutral-400">STEP 03</span>
              {stepIcon}
            </div>
            <span className="font-bold uppercase block text-sm mb-1 text-neutral-500">SHIPPED</span>
            <p className="text-[10px] text-neutral-400 font-sans">Handed to our courier partner. We e-mail you the tracking link.</p>
          </div>
          <div className="border border-black/20 bg-white/60 p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10px] text-neutral-400">STEP 04</span>
              <Truck className="w-3.5 h-3.5 text-neutral-400" />
            </div>
            <span className="font-bold uppercase block text-sm mb-1 text-neutral-500">DOORSTEP DELIVERY</span>
            <p className="text-[10px] text-neutral-400 font-sans">
              {isIndia ? 'Delivered to your address. See our shipping policy for timelines.' : 'International delivery times and customs rules are in our shipping policy.'}
            </p>
          </div>
        </div>
      </section>

      <div className="flex flex-col sm:flex-row items-center justify-between gap-4 border-t border-black/10 pt-8 print:hidden">
        <Link href={myOrder} className="w-full sm:w-auto bg-black text-white hover:bg-neutral-800 px-8 py-3.5 text-xs font-mono font-bold uppercase tracking-widest text-center transition-colors flex items-center justify-center gap-2 shadow-sm">
          <span>Track Order Status Live</span>
          <ArrowUpRight className="w-3.5 h-3.5" />
        </Link>
        <Link href="/products" className="w-full sm:w-auto border border-black/20 hover:border-black px-6 py-3.5 text-xs font-mono font-bold uppercase tracking-widest text-center text-black transition-colors">
          Explore More Products
        </Link>
      </div>
    </div>
  );
}

export default function OrderSuccessPage() {
  return (
    <main className="min-h-screen bg-[#F8F8F6] text-[#111111] antialiased select-none pt-24 sm:pt-32 pb-20 sm:pb-32 overflow-x-hidden">
      <Suspense
        fallback={
          <div className="max-w-[1400px] mx-auto px-4 py-20 text-center font-mono text-xs uppercase text-neutral-400">
            Loading Order Confirmation...
          </div>
        }
      >
        <OrderSuccessContent />
      </Suspense>
    </main>
  );
}