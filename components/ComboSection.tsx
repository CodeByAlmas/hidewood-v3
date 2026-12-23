'use client';

import { imgFallback } from '@/lib/imgFallback';
import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { serializeJsonLd } from '@/lib/format';
import { motion, useInView } from 'framer-motion';
import { ArrowUpRight } from 'lucide-react';
import { useRegion } from '@/context/RegionContext';
import { optimizeCloudinaryUrl } from '@/lib/cloudinaryUrl';
import { convertUsdForDisplay } from '@/lib/storefrontRegion';

export interface ComboItem {
  id: string;
  title: string;
  subTitle: string;
  originalPrice: number;
  comboPrice: number;
  priceUsd?: number | null;
  image: string;
  fallbackImage?: string | null;
  tag: string;
  includedItems: string[];
  href: string;
}

function ComboCard({ combo }: { combo: ComboItem }) {
  const { info, region, currency, formatMoney } = useRegion();
  const cardRef = useRef<HTMLDivElement>(null);
  const isInView = useInView(cardRef, { once: true, amount: 0.05 });

  const cardImage = optimizeCloudinaryUrl(combo.image, { preset: 'card' });
  const cardFallback = combo.fallbackImage ? optimizeCloudinaryUrl(combo.fallbackImage, { preset: 'card' }) : '/belt-macro.png';
  const convertedUsd = convertUsdForDisplay(combo.priceUsd, currency, info?.rates);
  const priceBadge =
    region === 'IN'
      ? `₹${combo.comboPrice.toLocaleString('en-IN')}`
      : region === 'GLOBAL' && convertedUsd !== null
        ? formatMoney(convertedUsd, currency)
        : null;

  return (
    <article
      ref={cardRef}
      className="group flex flex-col justify-between cursor-pointer w-full select-none"
    >
      <Link href={combo.href || '/reservation'} className="block w-full">
        {/* White Backdrop + Left-to-Right Wipe on Scroll */}
        <div className="relative aspect-[3/4] w-full overflow-hidden bg-white mb-2 sm:mb-2.5">
          <motion.div
            initial={{ x: '-101%' }}
            animate={isInView ? { x: '0%' } : { x: '-101%' }}
            transition={{ duration: 0.72, ease: [0.16, 1, 0.3, 1] }}
            className="absolute inset-0 w-full h-full will-change-transform"
          >
            <img
              src={cardImage}
              alt={combo.title}
              loading="lazy"
              onError={imgFallback(cardFallback)}
              className="w-full h-full object-cover pointer-events-none transition-transform duration-700 ease-[0.16,1,0.3,1] group-hover:scale-105"
            />
          </motion.div>

          <div className="absolute top-2 sm:top-2.5 left-2 sm:left-2.5 z-20 flex items-center gap-1 pointer-events-none">
            <span className="bg-black text-white text-[8px] sm:text-[9px] font-mono uppercase px-1.5 sm:px-2 py-0.5 font-bold">
              {combo.tag}
            </span>
          </div>

          {priceBadge && (
            <div className="absolute top-2 sm:top-2.5 right-2 sm:right-2.5 z-20 bg-white/95 backdrop-blur-xs text-black text-[8px] sm:text-[9px] font-mono uppercase px-1.5 sm:px-2 py-0.5 font-bold shadow-xs pointer-events-none flex items-center gap-1.5">
              <span>{priceBadge}</span>
              {region === 'IN' && combo.originalPrice > combo.comboPrice && (
                <span className="line-through text-neutral-400 font-normal">
                  ₹{combo.originalPrice.toLocaleString('en-IN')}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="flex items-baseline justify-between gap-1 sm:gap-2 font-mono text-[10px] sm:text-xs">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="w-1.5 h-1.5 rounded-full bg-red-600 shrink-0" />
            <h3 className="font-bold text-black uppercase tracking-tight truncate group-hover:underline">
              {combo.title}
            </h3>
          </div>

          <div className="text-right shrink-0">
            <span className="font-bold text-red-600 flex items-center gap-0.5">
              <span>Notify</span>
              <ArrowUpRight className="w-3 h-3 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
            </span>
          </div>
        </div>

        <p className="text-[9px] sm:text-[10px] text-neutral-500 font-sans truncate mt-0.5">
          {combo.subTitle || combo.includedItems.join(' • ')}
        </p>
      </Link>
    </article>
  );
}

export default function ComboSection() {
  const { freeShipText } = useRegion();
  const [combos, setCombos] = useState<ComboItem[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch('/api/combos', { cache: 'no-store' })
      .then((res) => res.json())
      .then((data) => {
        if (alive && Array.isArray(data?.combos)) {
          setCombos(data.combos);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: 'Curated Handcrafted Leather Combos & Gift Sets | HIDEWOOD',
    description:
      'Curated real leather gift sets including full-grain belts, bifold wallets, travel duffels, and accessories handcrafted in Kanpur.',
    itemListElement: combos.map((combo, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: combo.title,
      description: combo.subTitle || combo.includedItems.join(', '),
    })),
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
      />

      <section
        aria-label="Curated Handcrafted Leather Combos"
        className="relative w-screen left-1/2 -translate-x-1/2 pt-1 pb-8 sm:pb-12 overflow-hidden select-none"
      >
        <div className="w-full px-3 sm:px-6 md:px-8">
          <motion.div
            initial={{ opacity: 0, x: -35 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true, amount: 0.1 }}
            transition={{ duration: 0.75, ease: [0.16, 1, 0.3, 1] }}
            className="flex flex-col md:flex-row md:items-baseline justify-between gap-2 pb-3 mb-5 sm:mb-7 font-sans border-b border-black/10"
          >
            <div className="flex items-center gap-2 sm:gap-2.5">
              <span className="w-2 h-2 rounded-full bg-red-600 animate-pulse shrink-0" />
              <h2 className="text-[11px] sm:text-xs uppercase tracking-widest font-semibold text-black">
                Curated Combos &bull; Leather Gift Sets
              </h2>
            </div>

            <div className="flex items-center justify-between sm:justify-end gap-3 w-full sm:w-auto">
              <p className="text-[10px] sm:text-xs text-neutral-500 font-medium font-mono">
                100% Genuine Full-Grain Leather &bull; {freeShipText}
              </p>
              <Link
                href="/reservation"
                className="font-mono text-[10px] sm:text-xs uppercase font-bold text-black hover:text-neutral-600 inline-flex items-center gap-1 transition-colors"
              >
                <span>Pre-Order</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </motion.div>

          {combos.length > 0 ? (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4 lg:gap-6 w-full">
              {combos.map((combo) => (
                <ComboCard key={combo.id} combo={combo} />
              ))}
            </div>
          ) : (
            <div className="border border-black/10 bg-white/80 p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4 font-mono text-xs">
              <div>
                <p className="font-bold text-black uppercase tracking-wider mb-1">
                  {loaded ? 'Limited-Run Atelier Gift Sets Launching Soon' : 'Loading Curated Leather Sets...'}
                </p>
                <p className="text-[11px] text-neutral-600 font-sans">
                  Register for early-access notification or request bespoke corporate leather box sets crafted to order in Kanpur.
                </p>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <Link
                  href="/reservation"
                  className="px-4 py-2.5 bg-black text-white uppercase font-bold text-[10px] tracking-widest hover:bg-neutral-800 transition-colors inline-flex items-center gap-1"
                >
                  <span>Reserve Access</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </Link>
                <Link
                  href="/corporate-gifting"
                  className="px-4 py-2.5 border border-black/20 text-black uppercase font-bold text-[10px] tracking-widest hover:border-black transition-colors"
                >
                  Bespoke Gifting
                </Link>
              </div>
            </div>
          )}
        </div>
      </section>
    </>
  );
}
