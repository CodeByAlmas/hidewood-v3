'use client';

import { imgFallback } from '@/lib/imgFallback';
import React, { useState, useEffect, useMemo, useRef, Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { motion, AnimatePresence, useInView } from 'framer-motion';
import {
  ArrowLeft,
  SlidersHorizontal,
  Search,
  Check,
  ChevronDown,
  X,
  RotateCcw,
  Heart,
  ShoppingBag,
  Bell,
  Loader2,
  Sparkles,
} from 'lucide-react';
import { useFavoriteStore } from '@/store/useFavoriteStore';
import { useCartStore, canonicalCartKey } from '@/store/useCartStore';
import { useRegion } from '@/context/RegionContext';
import { serializeJsonLd } from '@/lib/format';
import { optimizeCloudinaryUrl } from '@/lib/cloudinaryUrl';
import { isAvailableInRegion, pickQuickAddSize, regionalizeProductText } from '@/lib/storefrontRegion';

export interface CatalogItem {
  id: string;
  slug: string;
  name: string;
  price: number;
  priceUsd?: number | null;
  sizes?: string[];
  hasColors?: boolean;
  colors?: { name: string; hex: string }[];
  availability?: {
    perSize?: boolean;
    sizes?: Record<string, number | null>;
  };
  mrp?: number;
  badge?: string;
  category: string;
  subCategory?: string;
  description: string;
  spec: string;
  inStock: boolean;
  isNewArrival?: boolean;
  coverPrimary?: string;
  coverHover?: string;
  images: string[];
}

function ShopProductCard({
  prod,
  aspect = 'aspect-[3/4]',
}: {
  prod: CatalogItem;
  aspect?: string;
}) {
  const router = useRouter();
  const { info: regionInfo, formatProduct } = useRegion();
  const cardRef = useRef<HTMLDivElement>(null);
  const isInView = useInView(cardRef, { once: true, amount: 0.05 });

  const [isHovered, setIsHovered] = useState(false);
  const [justAdded, setJustAdded] = useState(false);

  const primaryImage = optimizeCloudinaryUrl(prod.coverPrimary || prod.images?.[0] || '/belt-macro.png', { preset: 'card' });
  const hoverImage = optimizeCloudinaryUrl(prod.coverHover || prod.images?.[1] || primaryImage, { preset: 'card' });
  const hasSecondary = hoverImage !== primaryImage;

  const { isFavorite, addFavorite, removeFavorite } = useFavoriteStore();
  const isFav = isFavorite(prod.id);

  const addItemToCart = useCartStore((state) => state.addItem);
  const openCart = useCartStore((state) => state.openCart);

  const toggleFavorite = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (isFav) {
      removeFavorite(prod.id);
    } else {
      addFavorite({
        id: prod.id,
        name: prod.name,
        price: prod.price,
        badge: prod.badge || (prod.isNewArrival ? 'New Arrival' : ''),
        category: prod.category,
        image: primaryImage,
        spec: prod.spec,
      });
    }
  };

  const handleQuickAdd = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!prod.inStock || !isAvailableInRegion(prod, regionInfo?.region)) return;

    const quickSize = pickQuickAddSize(prod.sizes, prod.availability);
    const defaultColor = prod.hasColors && prod.colors?.[0]?.name ? prod.colors[0].name : null;
    addItemToCart({
      id: canonicalCartKey(prod.id, quickSize, defaultColor),
      productKey: prod.id,
      slug: prod.slug,
      color: defaultColor,
      priceUsd: prod.priceUsd ?? null,
      name: defaultColor ? `${prod.name} (${defaultColor})` : prod.name,
      price: prod.price,
      size: quickSize,
      quantity: 1,
      image: primaryImage,
      category: prod.category,
    });

    setJustAdded(true);
    setTimeout(() => setJustAdded(false), 1200);
    openCart();
  };

  const handleNotifyMe = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    router.push('/reservation');
  };

  return (
    <article
      ref={cardRef}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      className="group flex flex-col justify-between w-full select-none"
    >
      <div className="relative w-full">
        {/* White Backdrop Before Scroll Reveal */}
        <div className={`relative ${aspect} w-full overflow-hidden bg-white mb-2.5`}>
          <Link
            href={`/products/${prod.slug}`}
            className="absolute inset-0 z-0 block cursor-pointer"
            aria-label={`View details for ${prod.name}`}
          >
            {/* Primary Image: Left-to-Right Wipe on Scroll */}
            <motion.div
              initial={{ x: '-101%' }}
              animate={isInView ? { x: '0%' } : { x: '-101%' }}
              transition={{ duration: 0.72, ease: [0.16, 1, 0.3, 1] }}
              className="absolute inset-0 w-full h-full will-change-transform"
            >
              <img
                src={primaryImage}
                alt={prod.name}
                loading="lazy"
                className="w-full h-full object-cover pointer-events-none transition-transform duration-700 ease-[0.16,1,0.3,1] group-hover:scale-105"
                onError={imgFallback('/belt-macro.png')}
              />
            </motion.div>

            {/* Hover Image Flip */}
            {hasSecondary && (
              <motion.img
                src={hoverImage}
                alt={`${prod.name} alternate view`}
                initial={false}
                animate={{
                  x: isHovered ? '0%' : '-101%',
                  opacity: isHovered ? 1 : 0,
                }}
                transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                className="absolute inset-0 w-full h-full object-cover z-1 pointer-events-none"
                style={{
                  visibility: isHovered ? 'visible' : 'hidden',
                }}
              />
            )}
          </Link>

          {/* Badges */}
          <div className="absolute top-2.5 left-2.5 z-20 flex items-center gap-1 pointer-events-none">
            {prod.badge && (
              <span className="bg-black text-white text-[8px] sm:text-[9px] font-mono uppercase px-1.5 sm:px-2 py-0.5 font-bold tracking-wider">
                {prod.badge}
              </span>
            )}
            {prod.isNewArrival && !prod.badge && (
              <span className="bg-purple-900 text-purple-200 text-[8px] sm:text-[9px] font-mono uppercase px-1.5 sm:px-2 py-0.5 font-bold tracking-wider flex items-center gap-1">
                <Sparkles className="w-2.5 h-2.5" />
                <span>NEW DROP</span>
              </span>
            )}
            {!prod.inStock && (
              <span className="bg-red-600 text-white text-[8px] sm:text-[9px] font-mono uppercase px-1.5 sm:px-2 py-0.5 font-bold tracking-wider">
                SOLD OUT
              </span>
            )}
          </div>

          {/* Wishlist Button */}
          <button
            type="button"
            onClick={toggleFavorite}
            aria-label={isFav ? 'Remove from wishlist' : 'Add to wishlist'}
            className="absolute top-2.5 right-2.5 z-30 w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-white/95 hover:bg-white flex items-center justify-center transition-all duration-200 cursor-pointer shadow-xs active:scale-90 pointer-events-auto"
          >
            <Heart
              className={`w-3.5 h-3.5 sm:w-4 sm:h-4 transition-colors ${
                isFav ? 'fill-red-600 text-red-600' : 'text-neutral-700 hover:text-black'
              }`}
            />
          </button>

          {/* Bottom Actions Bar (always usable on touch/keyboard; hover reveals smoothly on desktop) */}
          <div className={`absolute inset-x-0 bottom-0 z-30 p-2 pointer-events-auto transition-all duration-200 ${isHovered ? 'opacity-100 translate-y-0' : 'opacity-100 translate-y-0 sm:opacity-0 sm:translate-y-2 sm:group-hover:opacity-100 sm:group-hover:translate-y-0 sm:group-focus-within:opacity-100 sm:group-focus-within:translate-y-0'}`}>
            {prod.inStock ? (
              <button
                type="button"
                onClick={handleQuickAdd}
                className="w-full bg-black/95 hover:bg-black backdrop-blur-xs text-white py-2 px-3 text-[10px] sm:text-[11px] font-mono uppercase font-bold tracking-wider flex items-center justify-center gap-1.5 transition-colors cursor-pointer shadow-md active:scale-98"
              >
                {justAdded ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Added To Bag</span>
                  </>
                ) : (
                  <>
                    <ShoppingBag className="w-3 h-3 text-white" />
                    <span>+ QUICK ADD</span>
                  </>
                )}
              </button>
            ) : (
              <button
                type="button"
                onClick={handleNotifyMe}
                className="w-full bg-black/85 hover:bg-black backdrop-blur-xs text-white py-2 px-3 text-[10px] sm:text-[11px] font-mono uppercase font-bold tracking-wider flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <Bell className="w-3 h-3 text-red-500" />
                <span>NOTIFY ME WHEN BACK</span>
              </button>
            )}
          </div>
        </div>

        {/* Title & Pricing */}
        <Link href={`/products/${prod.slug}`} className="block cursor-pointer">
          <div className="flex items-baseline justify-between gap-2 font-mono text-[11px] sm:text-xs">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  prod.inStock ? 'bg-red-600' : 'bg-neutral-400'
                }`}
              />
              <h3 className="font-bold text-black uppercase tracking-tight truncate hover:underline">
                {prod.name}
              </h3>
            </div>

            <div className="text-right shrink-0">
              <span className="font-bold text-red-600">
                {formatProduct(prod) ?? 'Unavailable'}
              </span>
              {(!regionInfo || regionInfo.region === 'IN') && prod.mrp && prod.mrp > prod.price && (
                <span className="text-neutral-400 line-through text-[10px] ml-1.5">
                  ₹{prod.mrp.toLocaleString('en-IN')}
                </span>
              )}
            </div>
          </div>

          <p className="text-[10px] text-neutral-500 font-sans truncate mt-0.5">
            {prod.subCategory ? `${prod.subCategory} • ` : ''}
            {regionalizeProductText(prod.spec, regionInfo?.region) || 'Pure Leather Piece'}
          </p>
        </Link>
      </div>
    </article>
  );
}

const CATEGORIES = [
  'ALL PRODUCTS',
  'FULL-GRAIN BELTS',
  'WALLETS & CARRY',
  'OUTERWEAR ATELIER',
  'WELTED FOOTWEAR',
];

type SortOption = 'default' | 'price-asc' | 'price-desc' | 'featured';
type PriceFilter = 'all' | 'under-5k' | '5k-10k' | 'above-10k';

function ShopAll() {
  const router = useRouter();
  const { info: regionInfo, freeShipText } = useRegion();
  const isGlobal = regionInfo?.region === 'GLOBAL';
  const searchParams = useSearchParams();
  const urlCategory = (searchParams.get('category') || '').trim();
  const urlSearch = (searchParams.get('q') || '').trim();
  const [products, setProducts] = useState<CatalogItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState(urlSearch);
  const [sortBy, setSortBy] = useState<SortOption>('default');
  const [onlyInStock, setOnlyInStock] = useState(false);
  const [priceRange, setPriceRange] = useState<PriceFilter>('all');
  const [isFilterDropdownOpen, setIsFilterDropdownOpen] = useState(false);
  const [visibleCount, setVisibleCount] = useState(48);
  const [fetchError, setFetchError] = useState(false);
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    let alive = true;
    const fetchCatalog = async () => {
      setFetchError(false);
      try {
        const res = await fetch('/api/products', { cache: 'no-store' });
        if (!res.ok) throw new Error(`Catalog request failed (${res.status})`);
        const data = await res.json();
        if (alive && data.products) {
          setProducts(data.products);
        }
      } catch (err) {
        console.error('Failed to fetch store products:', err);
        if (alive) setFetchError(true);
      } finally {
        if (alive) setIsLoading(false);
      }
    };
    fetchCatalog();
    return () => {
      alive = false;
    };
  }, [retryTick]);

  const regionalProducts = useMemo(
    () => products.filter((item) => isAvailableInRegion(item, regionInfo?.region)),
    [products, regionInfo?.region]
  );

  // Category chips come from the regionally available products, so a category added later in the admin
  // appears by itself and no chip is ever empty on IN or GLOBAL. Until loaded, the default chips are shown.
  const categoryChips = useMemo(() => {
    if (!regionInfo || products.length === 0) return CATEGORIES;
    const present = new Map<string, string>(); // lower-case -> UPPER-CASE
    for (const p of regionalProducts) {
      const c = (p.category || '').trim();
      if (c && !present.has(c.toLowerCase())) present.set(c.toLowerCase(), c.toUpperCase());
    }
    const known = CATEGORIES.slice(1).filter((k) => present.has(k.toLowerCase()));
    const extra = [...present.values()].filter((v) => !CATEGORIES.some((k) => k.toLowerCase() === v.toLowerCase())).sort();
    return ['ALL PRODUCTS', ...known, ...extra];
  }, [regionInfo, products.length, regionalProducts]);

  // The address (?category=...) is the single source of truth, so the navbar links, the back button and
  // a shared link all show the same list.
  const activeCategory = useMemo(() => {
    if (!urlCategory) return 'ALL PRODUCTS';
    return categoryChips.find((c) => c.toLowerCase() === urlCategory.toLowerCase()) ?? urlCategory.toUpperCase();
  }, [urlCategory, categoryChips]);

  const setActiveCategory = (cat: string) => {
    router.replace(cat === 'ALL PRODUCTS' ? '/products' : `/products?category=${encodeURIComponent(cat)}`, { scroll: false });
  };

  const filteredProducts = useMemo(() => {
    let result = [...regionalProducts];
    const shown = (item: CatalogItem) => (isGlobal ? item.priceUsd ?? 0 : item.price);

    if (activeCategory !== 'ALL PRODUCTS') {
      result = result.filter(
        (item) => item.category.toLowerCase() === activeCategory.toLowerCase()
      );
    }

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      result = result.filter((item) =>
        [item.name, item.category, item.subCategory, item.spec, item.description]
          .some((field) => (field || '').toLowerCase().includes(q))
      );
    }

    if (onlyInStock) {
      result = result.filter((item) => item.inStock);
    }

    if (isGlobal) {
      // the price-range buttons are rupee bands and are not offered on the .com store
    } else if (priceRange === 'under-5k') {
      result = result.filter((item) => item.price < 5000);
    } else if (priceRange === '5k-10k') {
      result = result.filter((item) => item.price >= 5000 && item.price <= 10000);
    } else if (priceRange === 'above-10k') {
      result = result.filter((item) => item.price > 10000);
    }

    if (sortBy === 'price-asc') {
      result.sort((a, b) => shown(a) - shown(b));
    } else if (sortBy === 'price-desc') {
      result.sort((a, b) => shown(b) - shown(a));
    } else if (sortBy === 'featured') {
      result.sort((a, b) => (b.isNewArrival ? 1 : 0) - (a.isNewArrival ? 1 : 0));
    }

    return result;
  }, [regionalProducts, activeCategory, searchQuery, sortBy, onlyInStock, priceRange, isGlobal]);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (searchQuery.trim() !== '') count++;
    if (sortBy !== 'default') count++;
    if (onlyInStock) count++;
    if (priceRange !== 'all') count++;
    return count;
  }, [searchQuery, sortBy, onlyInStock, priceRange]);

  const handleResetFilters = () => {
    setSearchQuery('');
    setSortBy('default');
    setOnlyInStock(false);
    setPriceRange('all');
  };

  useEffect(() => {
    setVisibleCount(48);
  }, [activeCategory, searchQuery, sortBy, onlyInStock, priceRange]);

  const visibleProducts = useMemo(
    () => filteredProducts.slice(0, visibleCount),
    [filteredProducts, visibleCount]
  );

  const rowChunks = useMemo(() => {
    const chunks: CatalogItem[][] = [];
    let i = 0;
    while (i < visibleProducts.length) {
      const patternIndex = chunks.length % 3;
      const size = patternIndex === 0 ? 4 : 3;
      chunks.push(visibleProducts.slice(i, i + size));
      i += size;
    }
    return chunks;
  }, [visibleProducts]);

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: 'HIDEWOOD | 100% Genuine Full-Grain Leather Products',
    description:
      'Explore handcrafted full-grain leather belts, slim wallets, duffels, leather jackets, and accessories made in Kanpur.',
    url: isGlobal ? 'https://hidewood.com/products' : 'https://hidewood.in/products',
    mainEntity: {
      '@type': 'ItemList',
      itemListElement: filteredProducts.slice(0, 48).map((prod, index) => ({
        '@type': 'ListItem',
        position: index + 1,
        item: {
          '@type': 'Product',
          name: prod.name,
          description: prod.description,
          image: prod.coverPrimary || prod.images?.[0] || '',
          offers: {
            '@type': 'Offer',
            priceCurrency: isGlobal ? 'USD' : 'INR',
            price: isGlobal ? (prod.priceUsd ?? undefined) : prod.price,
            availability: prod.inStock
              ? 'https://schema.org/InStock'
              : 'https://schema.org/OutOfStock',
          },
        },
      })),
    },
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
      />

      <main className="min-h-screen bg-[#F8F8F6] text-[#111111] antialiased select-none pt-24 sm:pt-32 pb-20 sm:pb-32 overflow-x-hidden">
        <section className="max-w-[1800px] mx-auto px-4 sm:px-8 lg:px-12 mb-8 sm:mb-12">
          <nav
            aria-label="Breadcrumb Navigation"
            className="flex items-center justify-between border-b border-black/10 pb-3 font-mono text-[10px] sm:text-xs uppercase mb-6 sm:mb-8"
          >
            <Link
              href="/"
              className="group inline-flex items-center gap-1.5 py-1 px-1 -ml-1 text-neutral-600 hover:text-black transition-colors font-semibold cursor-pointer min-h-[36px]"
              aria-label="Return to Home"
            >
              <ArrowLeft className="w-3.5 h-3.5 transition-transform duration-200 group-hover:-translate-x-1 pointer-events-none" />
              <span className="pointer-events-none">Back to Home</span>
            </Link>

            <div className="flex items-center gap-2 text-neutral-400">
              <span>LIVE DATABASE</span>
              <span>&bull;</span>
              <span className="text-black font-bold">
                {filteredProducts.length} PRODUCTS
              </span>
            </div>
          </nav>

          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-6 border-b border-black/10">
            <div>
              <div className="flex items-center gap-2 mb-2">
                <span className="w-2 h-2 rounded-full bg-red-600 animate-pulse" />
                <span className="font-mono text-[10px] sm:text-xs uppercase tracking-widest text-neutral-500 font-semibold">
                  Kanpur Atelier &bull; 100% Genuine Bovine Hide
                </span>
              </div>
              <h1 className="text-3xl sm:text-6xl lg:text-7xl font-black uppercase tracking-tighter text-black leading-none">
                {activeCategory}
              </h1>
            </div>

            <p className="max-w-md font-mono text-xs sm:text-sm text-neutral-600 leading-relaxed">
              100% full-grain leather belts, handmade wallets, travel duffels, and bespoke jackets. Built to last.
            </p>
          </div>

          <div className="pt-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto [scrollbar-width:none] min-w-0">
              {(categoryChips.includes(activeCategory) ? categoryChips : [...categoryChips, activeCategory]).map((cat) => {
                const isActive = activeCategory === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setActiveCategory(cat)}
                    className={`px-3 py-1.5 text-[10px] sm:text-xs font-mono uppercase tracking-wider transition-all cursor-pointer shrink-0 ${
                      isActive
                        ? 'bg-black text-white font-bold'
                        : 'bg-white border border-black/15 text-neutral-700 hover:border-black'
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2 shrink-0 w-full lg:w-auto justify-between sm:justify-end">
              <div className="relative flex-1 sm:flex-initial sm:w-64">
                <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search belts, wallets, bags..."
                  maxLength={80}
                  aria-label="Search leather products"
                  className="w-full bg-white border border-black/15 focus:border-black pl-8 pr-7 py-1.5 text-xs font-mono text-black placeholder:text-neutral-400 focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-black cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => setIsFilterDropdownOpen(!isFilterDropdownOpen)}
                  className={`flex items-center gap-2 font-mono text-[10px] sm:text-xs uppercase font-bold py-1.5 px-3 border transition-colors shadow-xs cursor-pointer ${
                    activeFilterCount > 0
                      ? 'bg-black text-white border-black'
                      : 'bg-white border-black/15 text-neutral-800 hover:border-black'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>Filter &amp; Sort</span>
                  {activeFilterCount > 0 && (
                    <span className="bg-red-600 text-white rounded-full px-1.5 py-0.2 text-[9px] font-bold">
                      {activeFilterCount}
                    </span>
                  )}
                  <ChevronDown className={`w-3 h-3 transition-transform ${isFilterDropdownOpen ? 'rotate-180' : ''}`} />
                </button>

                <AnimatePresence>
                  {isFilterDropdownOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: 8, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 6, scale: 0.98 }}
                      transition={{ duration: 0.2 }}
                      className="absolute right-0 top-full mt-2 w-72 sm:w-80 bg-white border border-black/20 shadow-2xl z-50 p-4 font-mono text-xs select-none"
                    >
                      <div className="flex items-center justify-between pb-3 mb-3 border-b border-black/10">
                        <span className="font-bold text-black uppercase tracking-wider">
                          Filter &amp; Sort Options
                        </span>
                        <div className="flex items-center gap-2">
                          {activeFilterCount > 0 && (
                            <button
                              type="button"
                              onClick={handleResetFilters}
                              className="text-[10px] uppercase text-red-600 hover:underline flex items-center gap-0.5 cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>Reset</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setIsFilterDropdownOpen(false)}
                            className="hover:text-black p-0.5 cursor-pointer text-neutral-400"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      <div className="mb-4">
                        <span className="text-[10px] text-neutral-400 uppercase tracking-widest block mb-2 font-bold">
                          Sort Products
                        </span>
                        <div className="grid grid-cols-2 gap-1.5">
                          {[
                            { label: 'Default', value: 'default' },
                            { label: 'New Drops', value: 'featured' },
                            { label: 'Price: Low to High', value: 'price-asc' },
                            { label: 'Price: High to Low', value: 'price-desc' },
                          ].map((opt) => {
                            const isSelected = sortBy === opt.value;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                onClick={() => setSortBy(opt.value as SortOption)}
                                className={`p-2 text-left uppercase text-[10px] border transition-colors flex items-center justify-between cursor-pointer ${
                                  isSelected
                                    ? 'bg-black text-white border-black font-bold'
                                    : 'bg-neutral-50 hover:bg-neutral-100 border-black/10 text-neutral-700'
                                }`}
                              >
                                <span>{opt.label}</span>
                                {isSelected && <Check className="w-3 h-3 text-white" />}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="mb-4 pt-3 border-t border-black/10">
                        <span className="text-[10px] text-neutral-400 uppercase tracking-widest block mb-2 font-bold">
                          Stock Availability
                        </span>
                        <label className="flex items-center gap-2.5 p-2 bg-neutral-50 border border-black/10 cursor-pointer hover:bg-neutral-100 transition-colors">
                          <input
                            type="checkbox"
                            checked={onlyInStock}
                            onChange={(e) => setOnlyInStock(e.target.checked)}
                            className="accent-black w-3.5 h-3.5 cursor-pointer"
                          />
                          <span className="text-[11px] uppercase font-bold text-black">
                            Show In-Stock Only
                          </span>
                        </label>
                      </div>

                      {!isGlobal && (
                      <div className="mb-4 pt-3 border-t border-black/10">
                        <span className="text-[10px] text-neutral-400 uppercase tracking-widest block mb-2 font-bold">
                          Price Range
                        </span>
                        <div className="flex flex-col gap-1">
                          {[
                            { label: 'All Prices', value: 'all' },
                            { label: 'Under ₹5,000', value: 'under-5k' },
                            { label: '₹5,000 – ₹10,000', value: '5k-10k' },
                            { label: 'Above ₹10,000', value: 'above-10k' },
                          ].map((opt) => {
                            const isSelected = priceRange === opt.value;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                onClick={() => setPriceRange(opt.value as PriceFilter)}
                                className={`p-2 text-left uppercase text-[10px] border transition-colors flex items-center justify-between cursor-pointer ${
                                  isSelected
                                    ? 'bg-black text-white border-black font-bold'
                                    : 'bg-neutral-50 hover:bg-neutral-100 border-black/10 text-neutral-700'
                                }`}
                              >
                                <span>{opt.label}</span>
                                {isSelected && <Check className="w-3 h-3 text-white" />}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                      )}

                      <button
                        type="button"
                        onClick={() => setIsFilterDropdownOpen(false)}
                        className="w-full py-2.5 bg-black text-white uppercase text-[11px] font-bold tracking-wider hover:bg-neutral-800 transition-colors cursor-pointer text-center"
                      >
                        View {filteredProducts.length} Results
                      </button>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
          </div>
        </section>

        <section className="max-w-[1800px] mx-auto px-4 sm:px-8 lg:px-12">
          {isLoading ? (
            <div className="py-24 flex flex-col items-center justify-center font-mono text-xs text-neutral-400">
              <Loader2 className="w-7 h-7 animate-spin text-red-600 mb-2" />
              <span>Fetching handcrafted leather collection from Kanpur Atelier...</span>
            </div>
          ) : fetchError && products.length === 0 ? (
            <div role="alert" className="p-16 border border-red-200 bg-white text-center font-mono space-y-4">
              <p className="text-sm uppercase text-red-700 font-bold">
                Unable to load the catalog right now. Please try again.
              </p>
              <button
                type="button"
                onClick={() => {
                  setIsLoading(true);
                  setRetryTick((t) => t + 1);
                }}
                className="px-6 py-3 bg-black text-white text-xs uppercase font-bold tracking-wider hover:bg-neutral-800 cursor-pointer"
              >
                Retry
              </button>
            </div>
          ) : filteredProducts.length === 0 ? (
            <div className="p-16 border border-black/10 bg-white text-center font-mono">
              <p className="text-sm uppercase text-neutral-500 font-bold">
                No articles found in this selection
              </p>
              <button
                type="button"
                onClick={() => {
                  setActiveCategory('ALL PRODUCTS');
                  handleResetFilters();
                }}
                className="mt-4 text-xs underline text-black uppercase cursor-pointer"
              >
                Reset All Filters
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-10 sm:gap-14 w-full">
              {rowChunks.map((chunk, chunkIdx) => {
                const pattern = chunkIdx % 3;

                if (pattern === 0 || chunk.length === 4) {
                  return (
                    <div
                      key={chunkIdx}
                      className="grid grid-cols-2 md:grid-cols-4 gap-4 sm:gap-6 w-full"
                    >
                      {chunk.map((item) => (
                        <ShopProductCard
                          key={item.id}
                          prod={item}
                          aspect="aspect-[3/4]"
                        />
                      ))}
                    </div>
                  );
                }

                if (pattern === 1) {
                  const leftTwo = chunk.slice(0, 2);
                  const rightBig = chunk[2];

                  return (
                    <div
                      key={chunkIdx}
                      className="grid grid-cols-1 md:grid-cols-12 gap-4 sm:gap-6 w-full items-start"
                    >
                      <div className="md:col-span-5 grid grid-cols-2 gap-4 sm:gap-6">
                        {leftTwo.map((item) => (
                          <ShopProductCard
                            key={item.id}
                            prod={item}
                            aspect="aspect-[3/4]"
                          />
                        ))}
                      </div>

                      {rightBig && (
                        <div className="md:col-span-7">
                          <ShopProductCard
                            prod={rightBig}
                            aspect="aspect-[16/11]"
                          />
                        </div>
                      )}
                    </div>
                  );
                }

                if (pattern === 2) {
                  const leftBig = chunk[0];
                  const rightTwo = chunk.slice(1, 3);

                  return (
                    <div
                      key={chunkIdx}
                      className="grid grid-cols-1 md:grid-cols-12 gap-4 sm:gap-6 w-full items-start"
                    >
                      {leftBig && (
                        <div className="md:col-span-7">
                          <ShopProductCard
                            prod={leftBig}
                            aspect="aspect-[16/11]"
                          />
                        </div>
                      )}

                      <div className="md:col-span-5 grid grid-cols-2 gap-4 sm:gap-6">
                        {rightTwo.map((item) => (
                          <ShopProductCard
                            key={item.id}
                            prod={item}
                            aspect="aspect-[3/4]"
                          />
                        ))}
                      </div>
                    </div>
                  );
                }

                return null;
              })}

              {visibleProducts.length < filteredProducts.length && (
                <div className="pt-6 flex justify-center">
                  <button
                    type="button"
                    onClick={() => setVisibleCount((prev) => prev + 48)}
                    className="px-8 py-3 bg-black text-white font-mono text-xs uppercase font-bold tracking-widest hover:bg-neutral-800 transition-colors cursor-pointer"
                  >
                    Load More ({filteredProducts.length - visibleProducts.length} remaining)
                  </button>
                </div>
              )}
            </div>
          )}
        </section>

        <section className="max-w-[1800px] mx-auto px-4 sm:px-8 lg:px-12 pt-16 mt-16 border-t border-black/10">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 font-mono text-xs">
            <div className="p-4 border border-black/10 bg-white">
              <span className="text-[10px] uppercase text-neutral-400 block mb-1">
                {'// 01 100% PURE REAL LEATHER'}
              </span>
              <p className="text-black font-semibold uppercase">
                All belts, wallets, bags, and jackets crafted from full-grain bovine hide. Zero cardboard core.
              </p>
            </div>

            <div className="p-4 border border-black/10 bg-white">
              <span className="text-[10px] uppercase text-neutral-400 block mb-1">
                {'// 02 FREE PERSONALIZATION'}
              </span>
              <p className="text-black font-semibold uppercase">
                Complimentary custom name initials stamped on leather goods upon request at checkout.
              </p>
            </div>

            <div className="p-4 border border-black/10 bg-white">
              <span className="text-[10px] uppercase text-neutral-400 block mb-1">
                {'// 03 FAST & SAFE SHIPPING'}
              </span>
              <p className="text-black font-semibold uppercase">
                {freeShipText}, with easy returns on unused items.
              </p>
            </div>
          </div>
        </section>
      </main>
    </>
  );
}

/** Client products catalogue supporting category filter, search query, sort, and stock/price filters. */
export default function ProductsClient() {
  return (
    <Suspense fallback={null}>
      <ShopAll />
    </Suspense>
  );
}
