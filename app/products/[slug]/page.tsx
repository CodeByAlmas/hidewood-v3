'use client';

import { imgFallback } from '@/lib/imgFallback';
import React, { useState, useEffect, use, useMemo, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { motion, useInView } from 'framer-motion';
import {
  ArrowLeft,
  Plus,
  Minus,
  ChevronDown,
  ShoppingBag,
  Zap,
  ArrowUpRight,
  Heart,
  Loader2,
  ShieldCheck,
  Truck,
  RefreshCw,
  Ruler,
} from 'lucide-react';
import { useCartStore, canonicalCartKey } from '@/store/useCartStore';
import { useRegion } from '@/context/RegionContext';
import { sizeLabel } from '@/lib/clientFormat';
import { serializeJsonLd } from '@/lib/format';
import { optimizeCloudinaryUrl } from '@/lib/cloudinaryUrl';
import { hasValidUsdPrice, isAvailableInRegion, regionalizeProductText } from '@/lib/storefrontRegion';
import { useFavoriteStore } from '@/store/useFavoriteStore';

interface PageProps {
  params: Promise<{ slug: string }>;
}

interface ProductDetail {
  id: string;
  slug: string;
  name: string;
  category: string;
  subCategory?: string;
  mrp?: number;
  price: number;
  priceUsd?: number | null;
  /** units left per size, capped at 10 by the server (null = not tracked) - exact stock is never public */
  availability?: { perSize: boolean; sizes: Record<string, number | null> };
  returnable?: boolean;
  badge?: string;
  inStock: boolean;
  featuredSale?: boolean;
  isNewArrival?: boolean;
  coverPrimary?: string;
  coverHover?: string;
  images: string[];
  sizes: string[];
  hasColors?: boolean;
  colors?: { name: string; hex: string; sizes?: string[]; images?: string[] }[];
  description: string;
  spec: string;
}

function formatTitleCase(str: string): string {
  if (!str) return '';
  return str
    .toLowerCase()
    .split(' ')
    .map((word) => {
      if (word.startsWith('(') && word.length > 1) {
        return '(' + word.charAt(1).toUpperCase() + word.slice(2);
      }
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(' ');
}

function DesktopGalleryShot({
  src,
  alt,
  index,
  total,
}: {
  src: string;
  alt: string;
  index: number;
  total: number;
}) {
  const shotRef = useRef<HTMLDivElement>(null);
  const isInView = useInView(shotRef, { once: true, amount: 0.05 });

  return (
    <div
      ref={shotRef}
      className="relative aspect-square sm:aspect-[4/3] w-full bg-white border border-black/10 overflow-hidden group"
    >
      <motion.div
        initial={{ x: '-101%' }}
        animate={isInView ? { x: '0%' } : { x: '-101%' }}
        transition={{ duration: 0.75, ease: [0.16, 1, 0.3, 1] }}
        className="w-full h-full will-change-transform"
      >
        <img
          src={optimizeCloudinaryUrl(src, { preset: 'gallery' })}
          alt={alt}
          loading={index === 0 ? 'eager' : 'lazy'}
          className="w-full h-full object-cover transition-transform duration-700 ease-[0.16,1,0.3,1] group-hover:scale-105"
          onError={imgFallback('/belt-macro.png')}
        />
      </motion.div>

      <div className="absolute top-3.5 left-3.5 bg-black/80 backdrop-blur-md text-white font-mono text-[9px] uppercase px-2.5 py-1 tracking-wider">
        0{index + 1} / 0{total}
      </div>
    </div>
  );
}

function RelatedProductCard({ prod }: { prod: ProductDetail }) {
  const { region, formatProduct } = useRegion();
  const cardRef = useRef<HTMLDivElement>(null);
  const isInView = useInView(cardRef, { once: true, amount: 0.05 });
  const [isHovered, setIsHovered] = useState(false);

  const primaryImg = optimizeCloudinaryUrl(prod.coverPrimary || prod.images?.[0] || '/belt-macro.png', { preset: 'card' });
  const hoverImg = optimizeCloudinaryUrl(prod.coverHover || prod.images?.[1] || primaryImg, { preset: 'card' });
  const hasSecondary = hoverImg !== primaryImg;

  const { isFavorite, addFavorite, removeFavorite } = useFavoriteStore();
  const isFav = isFavorite(prod.slug || prod.id);

  const toggleFavorite = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const key = prod.slug || prod.id;
    if (isFav) {
      removeFavorite(key);
    } else {
      addFavorite({
        id: key,
        name: prod.name,
        price: prod.price,
        badge: prod.isNewArrival ? 'New Drop' : 'Recommended',
        category: prod.category,
        image: primaryImg,
        spec: prod.spec,
      });
    }
  };

  return (
    <article
      ref={cardRef}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      className="group flex flex-col justify-between cursor-pointer w-full select-none"
    >
      <Link href={`/products/${encodeURIComponent(prod.slug || prod.id)}`} className="block w-full">
        {/* White Backdrop + Left-to-Right Scroll Wipe */}
        <div className="relative aspect-[3/4] w-full overflow-hidden bg-white border border-black/10 mb-3">
          <motion.div
            initial={{ x: '-101%' }}
            animate={isInView ? { x: '0%' } : { x: '-101%' }}
            transition={{ duration: 0.72, ease: [0.16, 1, 0.3, 1] }}
            className="absolute inset-0 w-full h-full will-change-transform"
          >
            <img
              src={primaryImg}
              alt={prod.name}
              loading="lazy"
              className="w-full h-full object-cover pointer-events-none transition-transform duration-700 ease-[0.16,1,0.3,1] group-hover:scale-105"
              onError={imgFallback('/belt-macro.png')}
            />
          </motion.div>

          {/* Secondary Hover Flip */}
          {hasSecondary && (
            <motion.img
              src={hoverImg}
              alt={`${prod.name} alternate angle`}
              initial={false}
              animate={{
                x: isHovered ? '0%' : '-101%',
                opacity: isHovered ? 1 : 0,
              }}
              transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
              className="absolute inset-0 w-full h-full object-cover z-10 pointer-events-none"
              style={{
                visibility: isHovered ? 'visible' : 'hidden',
              }}
            />
          )}

          {!prod.inStock && (
            <div className="absolute top-2.5 left-2.5 z-20 bg-red-600 text-white font-mono text-[9px] uppercase px-2 py-0.5 font-bold">
              Sold Out
            </div>
          )}

          <button
            type="button"
            onClick={toggleFavorite}
            className="absolute top-2.5 right-2.5 z-30 w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-white/95 hover:bg-white flex items-center justify-center transition-all cursor-pointer shadow-xs active:scale-90"
            aria-label={isFav ? 'Remove from wishlist' : 'Add to wishlist'}
          >
            <Heart
              className={`w-3.5 h-3.5 sm:w-4 sm:h-4 transition-colors ${
                isFav ? 'fill-red-600 text-red-600' : 'text-neutral-700 hover:text-black'
              }`}
            />
          </button>
        </div>

        <div className="flex items-baseline justify-between gap-2 text-xs sm:text-sm">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                prod.inStock ? 'bg-red-600' : 'bg-neutral-400'
              }`}
            />
            <h3 className="font-semibold text-black tracking-tight truncate group-hover:underline">
              {formatTitleCase(prod.name)}
            </h3>
          </div>

          <div className="text-right shrink-0 font-mono text-xs">
            <span className="font-bold text-black">
              {formatProduct(prod) ?? ''}
            </span>
          </div>
        </div>

        <p className="text-[11px] text-neutral-500 font-sans truncate mt-0.5">
          {regionalizeProductText(prod.spec, region) || '100% Full-Grain Leather'}
        </p>
      </Link>
    </article>
  );
}

export default function ProductDetailPage({ params }: PageProps) {
  const router = useRouter();
  const { info: regionInfo, formatProduct } = useRegion();
  const resolvedParams = use(params);
  const targetSlug = decodeURIComponent(resolvedParams.slug);

  const [product, setProduct] = useState<ProductDetail | null>(null);
  const [allProducts, setAllProducts] = useState<ProductDetail[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  const [activeMobileImage, setActiveMobileImage] = useState(0);
  const [selectedSize, setSelectedSize] = useState('34');
  const [selectedColor, setSelectedColor] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [expandedAccordion, setExpandedAccordion] = useState<string | null>('specs');
  const [showSizeGuide, setShowSizeGuide] = useState(false);

  const { isFavorite, addFavorite, removeFavorite } = useFavoriteStore();
  const isFav = product ? isFavorite(product.slug) : false;

  useEffect(() => {
    let isMounted = true;
    const fetchCurrentProduct = async () => {
      setIsLoading(true);
      setLoadFailed(false);
      try {
        const res = await fetch('/api/products', { cache: 'no-store' });
        if (!res.ok) throw new Error(`catalogue request failed (${res.status})`);
        const data = await res.json();
        if (data.products && Array.isArray(data.products) && isMounted) {
          setAllProducts(data.products);

          const found = data.products.find(
            (p: any) => p.slug === targetSlug || p.id === targetSlug
          );

          if (found) {
            setProduct(found);
            if (found.sizes && found.sizes.length > 0) {
              const firstOpen = found.sizes.find((sz: string) => found.availability?.sizes?.[sz] !== 0);
              setSelectedSize(firstOpen ?? found.sizes[0]);
            } else {
              setSelectedSize('Free Size');
            }
            if (found.hasColors && found.colors && found.colors.length > 0) {
              setSelectedColor(found.colors[0].name);
            }
          } else {
            // A wrong or old link must say "not found" - never show some other product under this address.
            setProduct(null);
          }
        }
      } catch (err) {
        console.error('Failed to load product from DB:', err);
        if (isMounted) setLoadFailed(true);
      } finally {
        if (isMounted) setIsLoading(false);
      }
    };

    fetchCurrentProduct();
    return () => {
      isMounted = false;
    };
  }, [targetSlug, reloadTick]);

  const toggleMainFavorite = () => {
    if (!product) return;
    if (isFav) {
      removeFavorite(product.slug);
    } else {
      addFavorite({
        id: product.slug,
        name: product.name,
        price: product.price,
        badge: product.isNewArrival ? 'New Arrival' : 'Handcrafted',
        category: product.category,
        image: product.images[0] || '/belt-macro.png',
        spec: product.spec,
      });
    }
  };


  const addItemToCart = useCartStore((state) => state.addItem);
  const openCart = useCartStore((state) => state.openCart);


  const relatedProducts = useMemo(() => {
    if (!product || allProducts.length === 0) return [];
    const others = allProducts.filter(
      (p) => (p.slug || p.id) !== (product.slug || product.id) && isAvailableInRegion(p, regionInfo?.region)
    );
    const sameCategory = others.filter(
      (p) => p.category?.toLowerCase() === product.category?.toLowerCase()
    );
    const diffCategory = others.filter(
      (p) => p.category?.toLowerCase() !== product.category?.toLowerCase()
    );
    return [...sameCategory, ...diffCategory].slice(0, 4);
  }, [product, allProducts, regionInfo?.region]);

  const discountPercent = useMemo(() => {
    if (!product?.mrp || product.mrp <= product.price) return 0;
    return Math.round(((product.mrp - product.price) / product.mrp) * 100);
  }, [product]);

  const inIndia = !regionInfo || regionInfo.region === 'IN';
  const regionReady = regionInfo !== null;
  const unavailableInRegion = !!regionInfo && regionInfo.region === 'GLOBAL' && (!product || !hasValidUsdPrice(product.priceUsd));
  const returnDays = regionInfo?.returnWindowDays ?? 7;
  const freeAbove = regionInfo?.shipping?.freeAbove;
  const freeShipLabel = freeAbove
    ? inIndia
      ? `Free Delivery over ₹${freeAbove.toLocaleString('en-IN')}`
      : `Free Shipping over $${freeAbove.toLocaleString('en-US')}`
    : 'Tracked Delivery';
  const sizeList = product?.sizes && product.sizes.length > 0 ? product.sizes : ['Free Size'];
  const numericSizes = sizeList.every((sz) => /^\d+(\.\d+)?$/.test(sz));
  // Units left for a size (the server caps the number at 10 so exact stock is not public).
  // null = not tracked (always available), undefined = unknown (the checkout still verifies).
  const sizeLeft = (sz: string): number | null | undefined => product?.availability?.sizes?.[sz];
  const selectedLeft = sizeLeft(selectedSize);
  const selectedSoldOut = selectedLeft === 0;
  const purchaseBlocked = !product || !product.inStock || selectedSoldOut || !regionReady || unavailableInRegion;
  const maxQty = Math.max(1, Math.min(10, typeof selectedLeft === 'number' ? selectedLeft : 10));
  useEffect(() => {
    setQuantity((q) => Math.min(Math.max(1, q), maxQty));
  }, [maxQty]);

  const handleAddToCart = () => {
    if (!product || purchaseBlocked) return;

    const colorValue = selectedColor || null;
    addItemToCart({
      id: canonicalCartKey(product.id, selectedSize, colorValue),
      productKey: product.id,
      slug: product.slug,
      color: colorValue,
      priceUsd: product.priceUsd ?? null,
      name: `${formatTitleCase(product.name)}${colorValue ? ` (${colorValue})` : ''}`,
      price: product.price,
      size: selectedSize,
      quantity,
      image: product.images[0] || '/belt-macro.png',
      category: product.category,
    });

    openCart();
  };

  const handleBuyNow = () => {
    if (!product || purchaseBlocked) return;
    handleAddToCart();
    router.push('/cart');
  };

  if (isLoading) {
    return (
      <main className="min-h-screen bg-[#F8F8F6] flex flex-col items-center justify-center font-mono text-xs text-neutral-500">
        <Loader2 className="w-7 h-7 animate-spin text-black mb-2" />
        <span>Loading Leather Piece...</span>
      </main>
    );
  }

  if (!product) {
    return (
      <main className="min-h-screen bg-[#F8F8F6] flex flex-col items-center justify-center px-6 pt-28 pb-16 text-center font-mono">
        <meta name="robots" content="noindex" />
        {loadFailed ? (
          <>
            <h1 className="text-xl font-semibold mb-2">We could not load this piece</h1>
            <p className="text-xs text-neutral-600 max-w-sm mb-5 leading-relaxed">
              This is a problem on our side or with your connection. Nothing was charged. Please try again.
            </p>
            <button
              type="button"
              onClick={() => setReloadTick((n) => n + 1)}
              className="px-6 py-3 bg-black text-white text-xs font-bold uppercase tracking-wider cursor-pointer hover:bg-neutral-800"
            >
              Try again
            </button>
          </>
        ) : (
          <>
            <h1 className="text-xl font-semibold mb-2">Product Not Found</h1>
            <p className="text-xs text-neutral-600 max-w-sm mb-5 leading-relaxed">
              This piece is no longer available or the link is wrong. Have a look at what we have in the shop.
            </p>
            <Link href="/products" className="px-6 py-3 bg-black text-white text-xs font-bold uppercase tracking-wider hover:bg-neutral-800">
              Back to catalog
            </Link>
          </>
        )}
      </main>
    );
  }

  const displayName = formatTitleCase(product.name);
  const activeImages =
    product.images && product.images.length > 0 ? product.images : ['/belt-macro.png'];

  // SEO, AEO & GEO Structured Data (XSS-safe JSON-LD serialization escaping `<`)
  const siteOrigin = regionInfo?.region === 'IN' ? 'https://hidewood.in' : 'https://hidewood.com';
  const productJsonLd = serializeJsonLd({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Product',
        name: displayName,
        image: activeImages,
        description: product.description,
        category: product.category,
        brand: { '@type': 'Brand', name: 'HIDEWOOD' },
        manufacturer: {
          '@type': 'Organization',
          name: 'HIDEWOOD Kanpur Atelier',
          address: {
            '@type': 'PostalAddress',
            addressLocality: 'Kanpur',
            addressRegion: 'Uttar Pradesh',
            addressCountry: 'IN',
          },
        },
        offers: {
          '@type': 'Offer',
          url: `${siteOrigin}/products/${product.slug}`,
          priceCurrency: inIndia ? 'INR' : 'USD',
          price: inIndia ? product.price : (product.priceUsd ?? undefined),
          itemCondition: 'https://schema.org/NewCondition',
          availability: product.inStock
            ? 'https://schema.org/InStock'
            : 'https://schema.org/OutOfStock',
        },
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: siteOrigin },
          { '@type': 'ListItem', position: 2, name: 'Products', item: `${siteOrigin}/products` },
          { '@type': 'ListItem', position: 3, name: displayName, item: `${siteOrigin}/products/${product.slug}` },
        ],
      },
    ],
  });

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: productJsonLd }}
      />

      <main className="min-h-screen bg-[#F8F8F6] text-[#111111] antialiased select-none pt-20 sm:pt-24 pb-16 sm:pb-24">
        {/* BREADCRUMB */}
        <nav
          aria-label="Breadcrumb Navigation"
          className="max-w-[1680px] mx-auto px-4 sm:px-8 lg:px-12 py-3.5 sm:py-4 border-b border-black/10"
        >
          <div className="flex items-center justify-between font-mono text-[10px] sm:text-xs uppercase tracking-wider">
            <Link
              href="/products"
              className="group inline-flex items-center gap-2 py-1 text-neutral-600 hover:text-black transition-colors font-medium cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5 transition-transform duration-200 group-hover:-translate-x-1" />
              <span>Back to Products</span>
            </Link>

            <div className="flex items-center gap-2 text-neutral-400">
              <span className="hidden sm:inline">Catalog</span>
              <span className="hidden sm:inline">/</span>
              <span className="text-black font-semibold">{product.category}</span>
            </div>
          </div>
        </nav>

        {/* MAIN PRODUCT LAYOUT */}
        <div className="max-w-[1680px] mx-auto px-4 sm:px-8 lg:px-12 pt-6 sm:pt-12">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-16 xl:gap-24 items-start">

            {/* LEFT: IMAGES GALLERY */}
            <div className="lg:col-span-7 w-full">
              {/* Mobile Carousel */}
              <div className="block lg:hidden w-full mb-3">
                <div className="relative aspect-square w-full bg-white border border-black/10 overflow-hidden">
                  <motion.img
                    key={activeMobileImage}
                    src={optimizeCloudinaryUrl(activeImages[activeMobileImage] || activeImages[0], { preset: 'gallery' })}
                    alt={`${displayName} image ${activeMobileImage + 1}`}
                    initial={{ x: '-101%' }}
                    animate={{ x: '0%' }}
                    transition={{ duration: 0.65, ease: [0.16, 1, 0.3, 1] }}
                    onError={imgFallback('/belt-macro.png')}
                    className="w-full h-full object-cover will-change-transform"
                  />

                  <div className="absolute top-3 left-3 bg-black/80 backdrop-blur-md text-white font-mono text-[9px] uppercase px-2.5 py-0.5">
                    0{activeMobileImage + 1} / 0{activeImages.length}
                  </div>

                  <button
                    type="button"
                    onClick={toggleMainFavorite}
                    className="absolute top-3 right-3 z-20 w-8 h-8 rounded-full bg-white/95 backdrop-blur-md flex items-center justify-center shadow-xs cursor-pointer"
                    aria-label="Save to Wishlist"
                  >
                    <Heart
                      className={`w-4 h-4 transition-colors ${
                        isFav ? 'fill-red-600 text-red-600' : 'text-neutral-800'
                      }`}
                    />
                  </button>
                </div>

                {activeImages.length > 1 && (
                  <div className="flex gap-2.5 mt-3 overflow-x-auto pb-1 [scrollbar-width:none]">
                    {activeImages.map((img, idx) => (
                      <button
                        key={idx}
                        type="button"
                        aria-label={`View image ${idx + 1} of ${activeImages.length}`}
                        aria-pressed={activeMobileImage === idx}
                        onClick={() => setActiveMobileImage(idx)}
                        className={`relative w-16 h-16 shrink-0 border overflow-hidden bg-white transition-all ${
                          activeMobileImage === idx
                            ? 'border-black ring-1 ring-black'
                            : 'border-black/15 opacity-60 hover:opacity-100'
                        }`}
                      >
                        <img src={optimizeCloudinaryUrl(img, { preset: 'thumb' })} alt="Thumbnail preview" loading="lazy" onError={imgFallback('/belt-macro.png')} className="w-full h-full object-cover" />
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Desktop Vertical Gallery */}
              <div className="hidden lg:flex flex-col gap-7">
                {activeImages.map((img, idx) => (
                  <DesktopGalleryShot
                    key={idx}
                    src={img}
                    alt={`${displayName} view ${idx + 1}`}
                    index={idx}
                    total={activeImages.length}
                  />
                ))}
              </div>

              {/* Craft & Material Highlights */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-6 border-t border-black/10 font-mono text-[10px] mt-6">
                <div className="p-3.5 border border-black/10 bg-white">
                  <div className="text-neutral-400 uppercase text-[9px]">Leather</div>
                  <div className="font-semibold text-black mt-1">100% Full-Grain</div>
                </div>
                <div className="p-3.5 border border-black/10 bg-white">
                  <div className="text-neutral-400 uppercase text-[9px]">Construction</div>
                  <div className="font-semibold text-black mt-1">Zero Fillers</div>
                </div>
                <div className="p-3.5 border border-black/10 bg-white">
                  <div className="text-neutral-400 uppercase text-[9px]">Hardware</div>
                  <div className="font-semibold text-black mt-1">Solid Cast Brass</div>
                </div>
                <div className="p-3.5 border border-black/10 bg-white">
                  <div className="text-neutral-400 uppercase text-[9px]">Origin</div>
                  <div className="font-semibold text-black mt-1">Kanpur, India</div>
                </div>
              </div>
            </div>

            {/* RIGHT: CLEAN EDITORIAL DETAILS & BUYING PANEL */}
            <div className="lg:col-span-5 lg:sticky lg:top-28 flex flex-col">
              {/* Top Meta & Stock */}
              <div className="flex items-center justify-between pb-3.5 mb-5 border-b border-black/10 font-mono text-[10px] uppercase tracking-wider">
                <span className="px-2 py-0.5 bg-black text-white font-semibold">
                  {product.isNewArrival ? 'New Arrival' : (product.badge || 'Handcrafted')}
                </span>

                <div className="flex items-center gap-4">
                  {product.inStock ? (
                    <span className="text-emerald-700 font-semibold flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 animate-pulse" />
                      In Stock
                    </span>
                  ) : (
                    <span className="text-red-600 font-semibold">Sold Out</span>
                  )}

                  <button
                    type="button"
                    onClick={toggleMainFavorite}
                    className="hidden sm:inline-flex items-center gap-1.5 text-neutral-600 hover:text-black transition-colors cursor-pointer"
                  >
                    <Heart className={`w-3.5 h-3.5 ${isFav ? 'fill-red-600 text-red-600' : ''}`} />
                    <span>{isFav ? 'Saved' : 'Save'}</span>
                  </button>
                </div>
              </div>

              {/* Refined Title (Clean Title Case, Balanced Weight, Generous Line-Height) */}
              <h1 className="text-2xl sm:text-3xl lg:text-[34px] font-semibold tracking-tight text-neutral-900 leading-[1.18] mb-3 font-sans">
                {displayName}
              </h1>

              {/* Price & Offer Block */}
              <div className="flex items-baseline flex-wrap gap-3 pb-6 mb-6 border-b border-black/10">
                <span className="text-2xl sm:text-3xl font-bold font-mono text-black tracking-tight">
                  {formatProduct(product) ?? 'Not available in your region'}
                </span>
                {(!regionInfo || regionInfo.region === 'IN') && product.mrp && product.mrp > product.price && (
                  <>
                    <span className="text-sm font-mono text-neutral-400 line-through">
                      ₹{product.mrp.toLocaleString('en-IN')}
                    </span>
                    <span className="text-[10px] font-mono font-bold uppercase px-2 py-0.5 bg-emerald-50 text-emerald-700 border border-emerald-200">
                      Save {discountPercent}%
                    </span>
                  </>
                )}
                <span className="text-[11px] font-mono text-neutral-500 ml-auto">
                  {inIndia ? `Incl. GST • ${freeShipLabel}` : freeShipLabel}
                </span>
              </div>

              {/* Product Description with Clean Spacing */}
              <div className="mb-7">
                <h2 className="text-[10px] font-mono uppercase text-neutral-400 tracking-widest mb-2 font-semibold">
                  About This Piece
                </h2>
                <p className="text-sm text-neutral-700 font-sans leading-[1.7] tracking-normal">
                  {product.description ||
                    'Handcrafted from 100% genuine full-grain leather in our Kanpur workshop. Built with solid cast brass hardware and waxed thread stitching for decades of daily wear.'}
                </p>
              </div>

              {/* Color Variations */}
              {product.hasColors && product.colors && product.colors.length > 0 && (
                <div className="p-4 border border-black/10 bg-white mb-5">
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-xs font-semibold text-neutral-900">
                      Finish: <span className="font-normal text-neutral-600">{selectedColor}</span>
                    </span>
                  </div>

                  <div className="flex items-center gap-3">
                    {product.colors.map((col) => {
                      const isChosen = selectedColor === col.name;
                      return (
                        <button
                          key={col.name}
                          type="button"
                          aria-label={`Color finish ${col.name}`}
                          aria-pressed={isChosen}
                          onClick={() => setSelectedColor(col.name)}
                          title={col.name}
                          className={`w-7 h-7 rounded-full border-2 transition-all cursor-pointer flex items-center justify-center ${
                            isChosen ? 'border-black scale-110' : 'border-transparent hover:scale-105'
                          }`}
                        >
                          <span
                            className="w-5 h-5 rounded-full border border-black/15 block"
                            style={{ backgroundColor: col.hex }}
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Size Selection + Size Guide */}
              <div className="p-4 sm:p-5 border border-black/15 bg-white mb-5">
                <div className="flex items-center justify-between mb-3">
                  <span className="font-semibold text-xs text-neutral-900 uppercase tracking-wider font-mono">
                    Select Size{numericSizes ? ' (Inches)' : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowSizeGuide(!showSizeGuide)}
                    className="inline-flex items-center gap-1 text-[11px] font-mono text-neutral-600 hover:text-black underline underline-offset-4 cursor-pointer"
                  >
                    <Ruler className="w-3 h-3" />
                    <span>Size Guide</span>
                  </button>
                </div>

                {showSizeGuide && (
                  <div className="mb-3.5 p-3 bg-[#F8F8F6] border border-black/10 text-[11px] font-mono text-neutral-700 leading-relaxed">
                    {/belt/i.test(product.category || '') ? (
                      <>
                        Order <strong>2 inches larger</strong> than your trouser waist size (e.g., if your pant waist is 32&quot;, select size 34&quot;).
                      </>
                    ) : /shoe|boot|foot|derby|loafer/i.test(product.category || '') ? (
                      <>
                        Select your standard UK/India formal footwear size. Between half-sizes or prefer thicker socks? Size up one full step.
                      </>
                    ) : /jacket|outerwear/i.test(product.category || '') ? (
                      <>
                        Tailored leather fit: select your usual chest size (S=38&quot;, M=40&quot;, L=42&quot;, XL=44&quot;); leather relaxes 5&ndash;8% with wear.
                      </>
                    ) : (
                      <>
                        Dimensions and carry capacity are listed in the specifications; Free Size pieces come in standard atelier proportions.
                      </>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  {sizeList.map((sz) => {
                    const isSelected = selectedSize === sz;
                    const soldOut = sizeLeft(sz) === 0;
                    return (
                      <button
                        key={sz}
                        type="button"
                        disabled={soldOut}
                        aria-pressed={isSelected}
                        title={soldOut ? 'Sold out in this size' : undefined}
                        onClick={() => setSelectedSize(sz)}
                        className={`h-10 min-w-[48px] px-3.5 border text-xs font-mono font-semibold transition-all ${
                          soldOut
                            ? 'cursor-not-allowed bg-neutral-100 text-neutral-400 border-black/10 line-through'
                            : isSelected
                              ? 'cursor-pointer bg-black text-white border-black'
                              : 'cursor-pointer bg-white text-neutral-800 border-black/15 hover:border-black'
                        }`}
                      >
                        {sizeLabel(sz)}
                      </button>
                    );
                  })}
                </div>
                {sizeList.some((sz) => sizeLeft(sz) === 0) && (
                  <p className="mt-2.5 text-[10px] font-mono text-neutral-500">Struck-through sizes are sold out.</p>
                )}
              </div>

              {/* Quantity & CTA Buttons */}
              {product.inStock ? (
                <div className="flex flex-col gap-3 mb-7">
                  {unavailableInRegion && (
                    <div
                      role="status"
                      className="border border-amber-300 bg-amber-50 p-3.5 text-xs font-mono text-amber-900"
                    >
                      <strong className="uppercase block mb-0.5">Not available in your region</strong>
                      <span>This piece is currently only available on our India store (hidewood.in).</span>
                    </div>
                  )}

                  {!unavailableInRegion && (
                  <div className="flex items-center justify-between border border-black/15 bg-white px-4 py-2.5 w-full">
                    <span className="font-mono text-xs uppercase font-medium text-neutral-600">
                      Quantity
                      {typeof selectedLeft === 'number' && selectedLeft > 0 && selectedLeft <= 5 ? (
                        <em className="not-italic normal-case text-red-600 ml-2">Only {selectedLeft} left</em>
                      ) : null}
                    </span>
                    <div className="flex items-center gap-5">
                      <button
                        type="button"
                        onClick={() => setQuantity(Math.max(1, quantity - 1))}
                        className="p-1 hover:bg-neutral-100 rounded-xs cursor-pointer"
                        aria-label="Decrease quantity"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="font-mono text-sm font-semibold w-4 text-center">{quantity}</span>
                      <button
                        type="button"
                        onClick={() => setQuantity(Math.min(maxQty, quantity + 1))}
                        disabled={quantity >= maxQty}
                        className="p-1 hover:bg-neutral-100 rounded-xs cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                        aria-label="Increase quantity"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={handleAddToCart}
                      disabled={purchaseBlocked}
                      aria-disabled={purchaseBlocked}
                      className="w-full bg-white text-black border border-black hover:bg-neutral-100 py-3.5 px-5 text-xs uppercase font-mono font-semibold tracking-wider transition-colors cursor-pointer flex items-center justify-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-white"
                    >
                      <ShoppingBag className="w-4 h-4" />
                      <span>Add to Bag</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleBuyNow}
                      disabled={purchaseBlocked}
                      aria-disabled={purchaseBlocked}
                      className="w-full bg-black text-white hover:bg-neutral-800 py-3.5 px-5 text-xs uppercase font-mono font-semibold tracking-wider transition-colors cursor-pointer flex items-center justify-center gap-2 shadow-sm disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-black"
                    >
                      <Zap className="w-4 h-4 fill-white" />
                      <span>
                        {unavailableInRegion
                          ? 'Buy Now • Unavailable'
                          : `Buy Now • ${formatProduct(product, quantity) ?? ''}`}
                      </span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="border border-neutral-300 bg-neutral-200/70 p-4 text-center mb-7">
                  <span className="text-black text-xs uppercase font-semibold tracking-widest block font-mono">
                    Currently Out of Stock
                  </span>
                </div>
              )}

              {/* Trust Badges Strip */}
              <div className="grid grid-cols-3 gap-2 py-4 mb-6 border-y border-black/10 text-center font-mono text-[10px] text-neutral-600">
                <div className="flex flex-col items-center gap-1.5">
                  <Truck className="w-4 h-4 text-black" />
                  <span>{freeShipLabel}</span>
                </div>
                <div className="flex flex-col items-center gap-1.5 border-x border-black/10 px-1">
                  <RefreshCw className="w-4 h-4 text-black" />
                  <span>{product.returnable === false ? 'Final Sale' : `${returnDays}-Day Easy Returns`}</span>
                </div>
                <div className="flex flex-col items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-black" />
                  <span>Secure Payments</span>
                </div>
              </div>

              {/* Clean Accordion Panels */}
              <div className="divide-y divide-black/10 border-b border-black/10 font-mono text-xs">
                <div>
                  <button
                    type="button"
                    onClick={() => setExpandedAccordion(expandedAccordion === 'specs' ? null : 'specs')}
                    className="w-full py-3.5 flex items-center justify-between text-left font-semibold uppercase text-neutral-900 cursor-pointer"
                  >
                    <span>01 // Specifications &amp; Craft</span>
                    <ChevronDown className={`w-4 h-4 transition-transform duration-200 ${expandedAccordion === 'specs' ? 'rotate-180' : ''}`} />
                  </button>
                  {expandedAccordion === 'specs' && (
                    <div className="pb-4 space-y-2 text-xs text-neutral-600 font-sans leading-relaxed">
                      <div><strong className="text-black font-medium">Build:</strong> {regionalizeProductText(product.spec, regionInfo?.region)}</div>
                      <div><strong className="text-black font-medium">Category:</strong> {product.category}{product.subCategory ? ` — ${product.subCategory}` : ''}</div>
                      <div><strong className="text-black font-medium">Personalisation:</strong> Want initials or a gift note? <Link href="/contact" className="underline">Write to us</Link> before you order.</div>
                    </div>
                  )}
                </div>

                <div>
                  <button
                    type="button"
                    onClick={() => setExpandedAccordion(expandedAccordion === 'shipping' ? null : 'shipping')}
                    className="w-full py-3.5 flex items-center justify-between text-left font-semibold uppercase text-neutral-900 cursor-pointer"
                  >
                    <span>02 // Shipping &amp; Returns</span>
                    <ChevronDown className={`w-4 h-4 transition-transform duration-200 ${expandedAccordion === 'shipping' ? 'rotate-180' : ''}`} />
                  </button>
                  {expandedAccordion === 'shipping' && (
                    <div className="pb-4 text-xs text-neutral-600 leading-relaxed font-sans">
                      Orders are packed within 1&ndash;2 working days and shipped by our courier partners with tracking. Shipping charges and the free-delivery limit are shown in your bag before you pay.
                      {product.returnable === false
                        ? ' This item is final sale and cannot be returned unless it arrives damaged or wrong.'
                        : ` Unused items can be returned within ${returnDays} days of delivery.`}{' '}
                      <Link href="/shipping-policy" className="underline">Shipping policy</Link> &bull; <Link href="/returns" className="underline">Returns &amp; refunds</Link>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* YOU MAY ALSO LIKE SECTION */}
        {relatedProducts.length > 0 && (
          <section
            aria-label="You May Also Like"
            className="max-w-[1680px] mx-auto px-4 sm:px-8 lg:px-12 pt-16 sm:pt-24 mt-16 sm:mt-24 border-t border-black/10"
          >
            <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 pb-4 mb-7 sm:mb-9 border-b border-black/10">
              <div className="flex items-center gap-2.5">
                <span className="w-2 h-2 rounded-full bg-black animate-pulse shrink-0" />
                <h2 className="text-lg sm:text-xl font-semibold tracking-tight text-black">
                  You May Also Like
                </h2>
              </div>

              <Link
                href="/products"
                className="font-mono text-xs uppercase font-semibold text-neutral-700 hover:text-black inline-flex items-center gap-1 transition-colors self-start sm:self-auto"
              >
                <span>Explore Full Collection</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </Link>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 sm:gap-6 w-full">
              {relatedProducts.map((relProd) => (
                <RelatedProductCard key={relProd.slug || relProd.id} prod={relProd} />
              ))}
            </div>
          </section>
        )}

      </main>
    </>
  );
}