import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  convertUsdForDisplay,
  hasValidUsdPrice,
  isAvailableInRegion,
  pickQuickAddSize,
  regionalizeProductText,
  resolveSupportEmail,
} from '@/lib/storefrontRegion';
import { GLOBAL_CURRENCIES, usdToMinor } from '@/lib/currency';
import { serializeJsonLd } from '@/lib/format';
import { canonicalCartKey, cleanItems, findQuoteLineForItem } from '@/store/useCartStore';
import { comboInputSchema, comboUpdateSchema } from '@/lib/comboSchema';

let passed = 0;
let failed = 0;

function check(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err: any) {
    failed++;
    console.error(`  FAIL  ${name}: ${err?.message || err}`);
  }
}

function readSource(rel: string): string {
  return fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
}

console.log('\n=== GLOBAL Storefront Remediation Tests (Phase C.1.1) ===');

check('Fix 1: hasValidUsdPrice and isAvailableInRegion exclude null/0/negative USD items on GLOBAL only', () => {
  assert.equal(hasValidUsdPrice(85), true);
  assert.equal(hasValidUsdPrice(null), false);
  assert.equal(hasValidUsdPrice(undefined), false);
  assert.equal(hasValidUsdPrice(0), false);
  assert.equal(hasValidUsdPrice(-10), false);
  assert.equal(hasValidUsdPrice(Number.NaN), false);

  assert.equal(isAvailableInRegion({ priceUsd: null }, 'GLOBAL'), false);
  assert.equal(isAvailableInRegion({ priceUsd: 0 }, 'GLOBAL'), false);
  assert.equal(isAvailableInRegion({ priceUsd: 85 }, 'GLOBAL'), true);
  // India storefront preserves all products regardless of priceUsd
  assert.equal(isAvailableInRegion({ priceUsd: null }, 'IN'), true);
  assert.equal(isAvailableInRegion({ priceUsd: 85 }, 'IN'), true);
});

check('Fix 1: pickQuickAddSize preserves real size options & skips sold-out size; only falls back when sizes empty', () => {
  assert.equal(pickQuickAddSize(['30', '32', '34'], { sizes: { '30': 8, '32': 10, '34': 1 } }), '30');
  assert.equal(pickQuickAddSize(['30', '32', '34'], { sizes: { '30': 0, '32': 5, '34': 2 } }), '32');
  assert.equal(pickQuickAddSize(['S', 'M', 'L'], null), 'S');
  assert.equal(pickQuickAddSize([], null), 'Free Size');
  assert.equal(pickQuickAddSize(undefined, undefined), 'Free Size');
});

check('Fix 1: HomeClient & ProductGrid preserve priceUsd/sizes and guard GLOBAL purchase availability', () => {
  const home = readSource('components/HomeClient.tsx');
  const grid = readSource('components/ProductGrid.tsx');
  assert.match(home, /priceUsd:\s*p\.priceUsd\s*\?\?\s*null/);
  assert.match(home, /sizes:\s*Array\.isArray\(p\.sizes\)\s*\?\s*p\.sizes\s*:\s*\[\]/);
  assert.match(home, /isAvailableInRegion/);
  assert.match(grid, /isAvailableInRegion\(prod,\s*region\)/);
  assert.match(grid, /pickQuickAddSize\(prod\.sizes,\s*prod\.availability\)/);
});

check('Fix 2: convertUsdForDisplay converts all 7 GLOBAL currencies accurately without double conversion', () => {
  const rates: Record<string, number> = {
    USD: 1,
    EUR: 0.943572,
    GBP: 0.791517,
    AED: 3.6725,
    AUD: 1.577923,
    CAD: 1.458844,
    SGD: 1.315727,
  };
  for (const cur of GLOBAL_CURRENCIES) {
    const val = convertUsdForDisplay(99, cur, rates);
    assert.ok(val !== null && Number.isFinite(val) && val > 0, `expected valid value for ${cur}`);
    if (cur === 'USD') {
      assert.equal(val, 99);
    } else {
      assert.equal(val, 99 * rates[cur]);
    }
  }
  // Never double-converts when USD rate differs or missing
  assert.equal(convertUsdForDisplay(215, 'USD', { USD: 999 }), 215);
  assert.equal(convertUsdForDisplay(null, 'EUR', rates), null);

  const combo = readSource('components/ComboSection.tsx');
  assert.match(combo, /convertUsdForDisplay\(combo\.priceUsd,\s*currency,\s*info\?\.rates\)/);
  assert.match(combo, /formatMoney\(convertedUsd,\s*currency\)/);
});

check('Fix 3: ProductsClient builds categoryChips after regional filtering so empty categories disappear on GLOBAL', () => {
  const src = readSource('components/ProductsClient.tsx');
  assert.match(src, /const regionalProducts = useMemo\(\s*\(\) => products\.filter\(\(item\) => isAvailableInRegion\(item,\s*regionInfo\?\.region\)\)/);
  assert.match(src, /for \(const p of regionalProducts\)/);
});

check('Fix 4: Product detail page blocks purchase handlers and disables buttons for GLOBAL priceUsd:null', () => {
  const pdp = readSource('app/products/[slug]/page.tsx');
  assert.match(pdp, /const unavailableInRegion = !!regionInfo && regionInfo\.region === 'GLOBAL' && \(!product \|\| !hasValidUsdPrice\(product\.priceUsd\)\)/);
  assert.match(pdp, /const purchaseBlocked = !product \|\| !product\.inStock \|\| selectedSoldOut \|\| !regionReady \|\| unavailableInRegion/);
  assert.match(pdp, /const handleAddToCart = \(\) => \{\s*if \(!product \|\| purchaseBlocked\) return;/);
  assert.match(pdp, /const handleBuyNow = \(\) => \{\s*if \(!product \|\| purchaseBlocked\) return;/);
  assert.match(pdp, /disabled=\{purchaseBlocked\}/);
  assert.match(pdp, /Not available in your region/);
});

check('Fix 5: regionalizeProductText removes India-only ₹25k COD copy on GLOBAL while preserving IN', () => {
  const raw = 'Heavyhide Moto Silhouette • Online Checkout Only Above ₹25k • Staging QA SKU';
  assert.equal(regionalizeProductText(raw, 'IN'), raw);
  assert.equal(regionalizeProductText(raw, 'GLOBAL'), 'Heavyhide Moto Silhouette • Staging QA SKU');
  assert.equal(regionalizeProductText(raw, null), 'Heavyhide Moto Silhouette • Staging QA SKU');
  assert.equal(regionalizeProductText('Online Checkout Only Above ₹25k', 'GLOBAL'), '');
});

check('Fix 6: resolveSupportEmail avoids flashing support@hidewood.in before region resolves', () => {
  assert.equal(resolveSupportEmail(null, ''), null);
  assert.equal(resolveSupportEmail(undefined, undefined), null);
  assert.equal(resolveSupportEmail('GLOBAL', ''), 'support@hidewood.com');
  assert.equal(resolveSupportEmail('IN', ''), 'support@hidewood.in');
  assert.equal(resolveSupportEmail('GLOBAL', 'care@example.com'), 'care@example.com');

  const footer = readSource('components/Footer.tsx');
  const navbar = readSource('components/Navbar.tsx');
  assert.ok(!footer.includes("'support@hidewood.in'"), 'Footer must not inline literal support@hidewood.in ternary fallback');
  assert.ok(!navbar.includes("'support@hidewood.in'"), 'Navbar must not inline literal support@hidewood.in fallback');
});

check('Phase C.2.1 DEF-01: Categories API & Navbar/Footer hide empty GLOBAL categories cleanly while preserving IN', () => {
  const catRoute = readSource('app/api/categories/route.ts');
  assert.match(catRoute, /getRegion\(req\.headers\)/);
  assert.match(catRoute, /verifyAdminSession\(req\)/);
  assert.match(catRoute, /isAvailableInRegion\(prod,\s*'GLOBAL'\)/);
  assert.match(catRoute, /const filterRegional = region === 'GLOBAL' && !isAdmin/);

  const navbar = readSource('components/Navbar.tsx');
  assert.match(navbar, /const \[categoriesLoaded,\s*setCategoriesLoaded\] = useState\(false\)/);
  assert.match(navbar, /!categoriesLoaded && regionInfo\?\.region !== 'IN' \? \{\} : categoryMap/);

  const footer = readSource('components/Footer.tsx');
  assert.match(footer, /fetch\('\/api\/categories'/);
  assert.match(footer, /label:\s*'Handcrafted Shoes',\s*category:\s*'welted footwear',\s*regionalOptional:\s*true/);
  assert.match(footer, /if \(region === 'IN'\) return true;/);
  assert.match(footer, /if \(region === 'GLOBAL'\) return availableCategories\?\.includes\(entry\.category\) \?\? false;/);
});

check('Phase C.2.1 DEF-02: CategoryRunway replaces India shipping copy on GLOBAL/pre-region without losing IN copy', () => {
  const runway = readSource('components/CategoryRunway.tsx');
  assert.match(runway, /const \{ region \} = useRegion\(\)/);
  assert.match(runway, /region === 'IN'\s*\?\s*'Belts In Stock • Ready to Ship Across India'\s*:\s*'Belts In Stock • Full-Grain Leather Crafted in Kanpur'/);
});

check('Phase C.2.1 DEF-03: TiltedTilesReviews omits COD/India-pincode copy outside IN while preserving IN tile', () => {
  const tiles = readSource('components/TiltedTilesReviews.tsx');
  assert.match(tiles, /const \{ region \} = useRegion\(\)/);
  assert.match(tiles, /location:\s*'Protected Checkout'/);
  assert.match(tiles, /title:\s*'Server-Verified Checkout'/);
  assert.match(tiles, /INDIA_CHECKOUT_TILE[\s\S]*location:\s*'Razorpay & COD'[\s\S]*eligible India pincodes also support SMS-verified Cash on Delivery/);
  assert.match(tiles, /region === 'IN'\s*\?\s*\[INDIA_CHECKOUT_TILE,\s*\.\.\.STANDARDS_COL_3\.slice\(1\)\]\s*:\s*STANDARDS_COL_3/);
});

check('Tier 5 FUNC-C1 & FUNC-B1: cart key normalization, cleanItems deduplication, color preservation & quote line match', () => {
  assert.equal(canonicalCartKey('prod_1', '32', 'Chestnut Brown'), 'prod_1::32::chestnut brown');
  assert.equal(canonicalCartKey('prod_1', 'Free Size', null), 'prod_1::free size');

  // Legacy quick-add item + PDP item sharing slug/productKey merge on cleanItems while differing colors remain separate
  const cleaned = cleanItems([
    { id: 'prod_1::quick', productKey: 'prod_1', slug: 'bridle-belt', size: '32', quantity: 2, price: 2499, name: 'Bridle Belt', image: '/belt-macro.png', category: 'Belts' },
    { id: 'bridle-belt::32', productKey: 'bridle-belt', slug: 'bridle-belt', size: '32', quantity: 1, price: 2499, name: 'Bridle Belt', image: '/belt-macro.png', category: 'Belts' },
    { id: 'prod_1::32::Black', productKey: 'prod_1', slug: 'bridle-belt', color: 'Black', size: '32', quantity: 1, price: 2499, name: 'Bridle Belt (Black)', image: '/belt-macro.png', category: 'Belts' },
  ]);
  assert.equal(cleaned.length, 2);
  assert.equal(cleaned[0].quantity, 3);
  assert.equal(cleaned[0].color, null);
  assert.equal(cleaned[1].color, 'Black');

  // Quote matching uses productId or productSlug + size + color even if lines length differs
  const serverLines = [
    { productId: 'prod_1', productSlug: 'bridle-belt', size: '32', color: null, unitMinor: 249900 },
    { productId: 'prod_1', productSlug: 'bridle-belt', size: '32', color: 'Black', unitMinor: 249900 },
  ];
  assert.equal(findQuoteLineForItem(serverLines, cleaned[1])?.color, 'Black');
  assert.equal(findQuoteLineForItem(serverLines, { id: 'bridle-belt::32', productKey: 'bridle-belt', size: '32' })?.productId, 'prod_1');
});

check('Tier 5 FUNC-C2 & FUNC-F2: minor-unit USD rounding and comboPrice <= originalPrice enforcement', () => {
  const unitMinor = usdToMinor(45, 'AED', { AED: 3.6725 }); // Math.round(45 * 3.6725 * 100) = 16526 -> 165.26
  assert.equal((unitMinor * 3) / 100, 495.78);
  assert.equal(comboInputSchema.safeParse({ title: 'Gift Set', originalPrice: 5000, comboPrice: 5500, image: '/belt-macro.png' }).success, false);
  assert.equal(comboInputSchema.safeParse({ title: 'Gift Set', originalPrice: 5000, comboPrice: 4500, image: '/belt-macro.png' }).success, true);
  assert.equal(comboUpdateSchema.safeParse({ originalPrice: 3000, comboPrice: 3500 }).success, false);
});

check('Tier 5/6/7 source regressions: Admin UI, Footer links/no-h1, GLOBAL corporate copy & a11y landmarks', () => {
  const footer = readSource('components/Footer.tsx');
  assert.equal(footer.includes('<motion.h1'), false);
  assert.match(footer, /<motion\.p/);
  assert.match(footer, /href="\/returns"[\s\S]*Craftsmanship Warranty/);
  assert.match(footer, /href="\/shipping-policy"[\s\S]*Shipping &amp; Return Policy/);
  assert.match(footer, /href=\{\`\/products\?category=\$\{encodeURIComponent\(entry\.filter\)\}\`\}/);

  const corpSection = readSource('components/CorporateGiftingSection.tsx');
  assert.match(corpSection, /isGlobal \? 'Tracked Worldwide Air Dispatch' : 'Fast Delivery Across India'/);
  assert.match(corpSection, /isGlobal \? 'Custom Bulk Pricing Available' : 'Starting ₹1,499 \/ Gift Set'/);

  const corpPage = readSource('app/corporate-gifting/page.tsx');
  assert.equal(/\balert\(/.test(corpPage), false);
  assert.match(corpPage, /info\.contact\.whatsapp\.replace\(\/\\D\/g,\s*''\)/);

  const adminDash = readSource('components/admin/AdminMasterDashboard.tsx');
  assert.equal(adminDash.includes('+91 9999999999'), false);
  assert.match(adminDash, /onClick=\{openCreateComboModal\}/);
  assert.match(adminDash, /visibleProductCount < products\.length/);

  const orderDetail = readSource('app/hw-internal-panel/orders/[id]/page.tsx');
  assert.match(orderDetail, /d\.missingInvoice[\s\S]*Issue Invoice/);

  for (const rel of ['app/cart/page.tsx', 'app/products/[slug]/page.tsx', 'app/provenance/page.tsx']) {
    assert.match(readSource(rel), /<main\b/, `Expected <main> landmark in ${rel}`);
  }
});

check('D.2A.2 JSON-LD: serializeJsonLd neutralizes <, </script>, mixed-case </SCRIPT>, and <!-- across all 10 JSON-LD tags', () => {
  const payloads = [
    '<',
    '</script><script>alert(1)</script>',
    '</SCRIPT><img src=x onerror=alert(1)>',
    '</sCrIpT>',
    '<!-- comment breakout -->',
  ];
  for (const payload of payloads) {
    const out = serializeJsonLd({
      '@type': 'Product',
      name: `Bridle ${payload} Belt`,
      description: payload,
      nested: [{ title: payload }],
    });
    assert.equal(out.includes('<'), false, `Unexpected unescaped < in ${out}`);
    assert.equal(out.includes('<!--'), false, `Unexpected HTML comment start in ${out}`);
    assert.equal(/<\/script>/i.test(out), false, `Unexpected closing script tag in ${out}`);
  }

  const jsonLdFiles = [
    'app/products/[slug]/page.tsx',
    'app/corporate-gifting/page.tsx',
    'app/contact/page.tsx',
    'app/favorites/page.tsx',
    'app/provenance/page.tsx',
    'app/reservation/page.tsx',
    'components/HomeClient.tsx',
    'components/LifestyleBanners.tsx',
    'components/ComboSection.tsx',
    'components/ProductsClient.tsx',
  ];
  for (const rel of jsonLdFiles) {
    const src = readSource(rel);
    assert.match(src, /serializeJsonLd\(/, `${rel} must use serializeJsonLd()`);
    assert.equal(/type=["']application\/ld\+json["'][\s\S]{0,160}JSON\.stringify\(/.test(src), false, `${rel} must not pass raw JSON.stringify into JSON-LD`);
  }
});

console.log(`\nSummary: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
