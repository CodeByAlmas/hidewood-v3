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
import { GLOBAL_CURRENCIES } from '@/lib/currency';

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

console.log(`\nSummary: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
