'use client';

import React, { useRef, useState } from 'react';
import { motion, useSpring, useMotionValue, useTransform } from 'framer-motion';
import { ShieldCheck } from 'lucide-react';
import { useRegion } from '@/context/RegionContext';

export interface AtelierStandardTile {
  id: string;
  specLabel: string;
  pillar: string;
  location: string;
  title: string;
  summary: string;
  image: string;
}

const STANDARDS_COL_1: AtelierStandardTile[] = [
  {
    id: 'std-01',
    specLabel: '01 // FULL-GRAIN HIDE',
    pillar: 'Single-Layer Bovine Leather',
    location: 'Kanpur Tannery',
    title: 'Zero Cardboard Core',
    summary:
      'Every belt strap is cut from a single full-grain bovine hide layer without bonded fillers, synthetic backing, or split veneers.',
    image: '/belt-macro.png',
  },
  {
    id: 'std-02',
    specLabel: '02 // STRUCTURAL PROFILE',
    pillar: 'Edge & Crease Finishing',
    location: 'Atelier Bench',
    title: 'Hand-Burnished Edges',
    summary:
      'Belt and wallet edges are beveled, waxed, and burnished smoothly by hand so straps slide cleanly through belt loops and pockets.',
    image: '/AtelierFresh.png',
  },
  {
    id: 'std-03',
    specLabel: '03 // LIVING PATINA',
    pillar: 'Vegetable-Tanned Grain',
    location: 'Natural Acclimation',
    title: 'Ages With Daily Wear',
    summary:
      'Untreated full-grain surfaces absorb ambient oils and sunlight over daily use, developing depth and rich amber-mahogany tone.',
    image: '/BodyAcclimation.png',
  },
];

const STANDARDS_COL_2: AtelierStandardTile[] = [
  {
    id: 'std-04',
    specLabel: '04 // SOLID HARDWARE',
    pillar: 'Cast Brass & Heavy Fasteners',
    location: 'Workshop Assembly',
    title: 'Non-Corrosive Buckles',
    summary:
      'Buckles, keepers, and rivets are selected for long-term tension stability so daily belt cinching never warps pin holes or latches.',
    image: '/banners/banner-formal.png',
  },
  {
    id: 'std-05',
    specLabel: '05 // DUAL-STORE COMPLIANCE',
    pillar: 'GST & Export Ready',
    location: 'Automated Invoicing',
    title: 'Tax & Export Paperwork',
    summary:
      'Orders placed on hidewood.in carry GST-compliant tax invoices, while hidewood.com dispatches include export invoicing and multi-currency checkout.',
    image: '/banners/banner-wallets.png',
  },
  {
    id: 'std-06',
    specLabel: '06 // TRAVEL CONSTRUCTION',
    pillar: 'Reinforced Seam Geometry',
    location: 'Field Carry',
    title: 'Heavy-Gauge Stitching',
    summary:
      'High-tension handle tabs, duffel straps, and gussets are anchored for balanced load carry across travel bags and everyday cases.',
    image: '/HeirloomVault.png',
  },
];

const STANDARDS_COL_3: AtelierStandardTile[] = [
  {
    id: 'std-07',
    specLabel: '07 // ENCRYPTED CHECKOUT',
    pillar: 'Server-Verified Totals',
    location: 'Protected Checkout',
    title: 'Server-Verified Checkout',
    summary:
      'Order totals, currency conversion, and stock checks are validated on our servers before checkout, with TLS-encrypted sessions and webhook order confirmation.',
    image: '/banners/banner-accessories.png',
  },
  {
    id: 'std-08',
    specLabel: '08 // RETURNS & CARE',
    pillar: '7-Day Inspection Window',
    location: 'Unused Pieces',
    title: 'Straightforward Returns',
    summary:
      'Check leather grain, sizing, and hardware finish in hand. Unused items with tags remain eligible within our 7-day return window.',
    image: '/banners/banner-footwear.png',
  },
  {
    id: 'std-09',
    specLabel: '09 // SMALL-BATCH QC',
    pillar: 'Dispatch Inspection',
    location: 'Kanpur, India',
    title: 'Inspected Before Dispatch',
    summary:
      'Each strap, wallet fold, buckle pin, and stitch line is inspected at the atelier bench and packed in a protective dust pouch before shipping.',
    image: '/banners/banner-travel.png',
  },
];

const INDIA_CHECKOUT_TILE: AtelierStandardTile = {
  id: 'std-07',
  specLabel: '07 // ENCRYPTED CHECKOUT',
  pillar: 'Server-Verified Totals',
  location: 'Razorpay & COD',
  title: 'Protected Payments & COD',
  summary:
    'Online payments run through Razorpay with server-side webhook verification; eligible India pincodes also support SMS-verified Cash on Delivery.',
  image: '/banners/banner-accessories.png',
};

// 3X Array duplicate for continuous seamless wrap loop
const SEAMLESS_COL_1 = [...STANDARDS_COL_1, ...STANDARDS_COL_1, ...STANDARDS_COL_1];
const SEAMLESS_COL_2 = [...STANDARDS_COL_2, ...STANDARDS_COL_2, ...STANDARDS_COL_2];

function InteractiveTile({ item }: { item: AtelierStandardTile }) {
  const cardRef = useRef<HTMLDivElement>(null);
  const [isHovered, setIsHovered] = useState(false);

  const x = useMotionValue(0);
  const y = useMotionValue(0);

  const mouseXSpring = useSpring(x, { stiffness: 220, damping: 20 });
  const mouseYSpring = useSpring(y, { stiffness: 220, damping: 20 });

  const rotateX = useTransform(mouseYSpring, [-0.5, 0.5], ['14deg', '-14deg']);
  const rotateY = useTransform(mouseXSpring, [-0.5, 0.5], ['-14deg', '14deg']);

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!cardRef.current) return;
    const rect = cardRef.current.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;
    x.set(mouseX / rect.width - 0.5);
    y.set(mouseY / rect.height - 0.5);
  };

  const handleMouseLeave = () => {
    setIsHovered(false);
    x.set(0);
    y.set(0);
  };

  return (
    <motion.div
      ref={cardRef}
      onMouseMove={handleMouseMove}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={handleMouseLeave}
      style={{
        rotateX: isHovered ? rotateX : 0,
        rotateY: isHovered ? rotateY : 0,
        transformStyle: 'preserve-3d',
      }}
      transition={{ duration: 0.15 }}
      className="relative w-full bg-neutral-900 border border-white/15 overflow-hidden cursor-pointer select-none group shadow-2xl"
    >
      <div className="relative aspect-[4/3] w-full overflow-hidden bg-neutral-950">
        <img
          src={item.image}
          alt={`${item.title} - ${item.pillar}`}
          loading="lazy"
          className="w-full h-full object-cover transition-transform duration-700 ease-[0.16,1,0.3,1] group-hover:scale-105"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-neutral-950 via-neutral-950/40 to-transparent pointer-events-none" />

        <div className="absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between text-[9px] font-mono uppercase text-white pointer-events-none">
          <span className="bg-black/80 px-2 py-0.5 border border-white/20">
            {item.specLabel}
          </span>
          <span className="bg-black/80 px-2 py-0.5 border border-white/15 text-neutral-300">
            ATELIER SPEC
          </span>
        </div>
      </div>

      <div className="p-4 sm:p-5 bg-neutral-950 border-t border-white/10 flex flex-col justify-between text-white">
        <p className="text-[11px] sm:text-xs text-neutral-300 leading-relaxed font-normal mb-4">
          {item.summary}
        </p>

        <div className="pt-3 border-t border-white/10 flex items-center justify-between font-mono text-[9px] sm:text-[10px]">
          <div>
            <div className="font-bold text-white uppercase flex items-center gap-1">
              <span>{item.title}</span>
              <ShieldCheck className="w-3 h-3 text-red-500" />
            </div>
            <div className="text-neutral-500">{item.pillar} &bull; {item.location}</div>
          </div>
          <span className="text-white/40 uppercase font-mono text-[8px]">
            KANPUR CRAFT
          </span>
        </div>
      </div>
    </motion.div>
  );
}

export default function TiltedTilesReviews() {
  const { region } = useRegion();
  const containerRef = useRef<HTMLDivElement>(null);
  const col3Tiles =
    region === 'IN'
      ? [INDIA_CHECKOUT_TILE, ...STANDARDS_COL_3.slice(1)]
      : STANDARDS_COL_3;
  const seamlessCol3 = [...col3Tiles, ...col3Tiles, ...col3Tiles];

  return (
    <section
      ref={containerRef}
      id="patrons"
      aria-label="Hidewood Material Standards and Atelier Craftsmanship"
      className="relative w-screen left-1/2 -translate-x-1/2 pt-10 sm:pt-16 pb-24 sm:pb-36 bg-[#0E0E0E] text-white overflow-hidden select-none"
    >
      <div className="w-full px-3 sm:px-6 md:px-8 mb-8 sm:mb-12">
        <div className="flex flex-col md:flex-row md:items-baseline justify-between gap-2 pb-3 border-b border-white/10 font-sans">
          <div className="flex items-center gap-2 sm:gap-2.5">
            <span className="w-2 h-2 rounded-full bg-red-600 animate-pulse shrink-0" />
            <h2 className="text-[11px] sm:text-xs uppercase tracking-widest font-semibold text-white">
              Atelier Standards &bull; Material &amp; Build Specification
            </h2>
          </div>
          <p className="text-[10px] sm:text-xs text-neutral-400 font-medium font-mono">
            Full-Grain Bovine Hide &bull; Handcrafted in Kanpur
          </p>
        </div>
      </div>

      <div className="relative w-full h-[650px] sm:h-[780px] lg:h-[860px] overflow-hidden flex items-center justify-center [perspective:1400px]">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(255,255,255,0.06)_0%,transparent_75%)] pointer-events-none" />

        <div className="relative w-[130%] sm:w-[120%] lg:w-[110%] flex gap-4 sm:gap-6 lg:gap-8 justify-center [transform:rotate(-10deg)_skewY(4deg)_scale(1.05)]">
          <motion.div
            animate={{ y: ['-33.333333%', '0%'] }}
            transition={{ duration: 24, repeat: Infinity, ease: 'linear' }}
            className="flex flex-col gap-4 sm:gap-6 w-[280px] sm:w-[320px] lg:w-[350px] shrink-0"
          >
            {SEAMLESS_COL_1.map((item, idx) => (
              <InteractiveTile key={`col1-${item.id}-${idx}`} item={item} />
            ))}
          </motion.div>

          <motion.div
            animate={{ y: ['0%', '-33.333333%'] }}
            transition={{ duration: 24, repeat: Infinity, ease: 'linear' }}
            className="flex flex-col gap-4 sm:gap-6 w-[280px] sm:w-[320px] lg:w-[350px] shrink-0"
          >
            {SEAMLESS_COL_2.map((item, idx) => (
              <InteractiveTile key={`col2-${item.id}-${idx}`} item={item} />
            ))}
          </motion.div>

          <motion.div
            animate={{ y: ['-33.333333%', '0%'] }}
            transition={{ duration: 28, repeat: Infinity, ease: 'linear' }}
            className="flex flex-col gap-4 sm:gap-6 w-[280px] sm:w-[320px] lg:w-[350px] shrink-0"
          >
            {seamlessCol3.map((item, idx) => (
              <InteractiveTile key={`col3-${item.id}-${idx}`} item={item} />
            ))}
          </motion.div>
        </div>

        <div className="absolute top-0 inset-x-0 h-28 bg-gradient-to-b from-[#0E0E0E] to-transparent pointer-events-none z-10" />
        <div className="absolute bottom-0 inset-x-0 h-28 bg-gradient-to-t from-[#0E0E0E] to-transparent pointer-events-none z-10" />
      </div>

      <div className="w-full px-3 sm:px-6 md:px-8 mt-8 sm:mt-12 flex flex-col sm:flex-row items-baseline justify-between gap-3 text-[10px] sm:text-xs font-mono text-neutral-400">
        <div>100% FULL-GRAIN BOVINE HIDE &bull; INSPECTED BEFORE EVERY DISPATCH</div>
        <div className="text-white uppercase font-bold tracking-wider">SEVEN-DAY UNUSED RETURN POLICY</div>
      </div>
    </section>
  );
}
