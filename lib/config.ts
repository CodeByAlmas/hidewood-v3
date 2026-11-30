/**
 * Central, server-only store configuration.
 * Everything that affects money, region, shipping, tax or risk lives here and is driven by env vars,
 * so the browser can never influence it.
 */
export type Region = 'IN' | 'GLOBAL';

const num = (v: string | undefined, d: number) => {
  const n = Number(v);
  return v !== undefined && v !== '' && Number.isFinite(n) && n >= 0 ? n : d;
};
const str = (v: string | undefined, d = '') => (v ?? d).trim();

const gstin = str(process.env.SELLER_GSTIN).toUpperCase();
const sellerStateCode = /^\d{2}$/.test(gstin.slice(0, 2)) ? gstin.slice(0, 2) : str(process.env.SELLER_STATE_CODE);

export const config = {
  appName: str(process.env.STORE_NAME, 'Hidewood'),

  // Hosts that are served as the India store (.in). Everything else is the global store (.com)
  indiaHosts: (process.env.INDIA_HOSTS || 'hidewood.in,www.hidewood.in')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean),
  // Region used for localhost / preview URLs (never trusted in production hosts)
  devRegion: (process.env.DEV_REGION === 'GLOBAL' ? 'GLOBAL' : 'IN') as Region,

  siteUrlIn: process.env.SITE_URL_IN || 'http://localhost:3000',
  siteUrlGlobal: process.env.SITE_URL_GLOBAL || 'http://localhost:3000',

  // ---- India store pricing rules (INR) ----
  freeShippingInInr: num(process.env.FREE_SHIPPING_IN_INR, 5000),
  shippingFeeInInr: num(process.env.SHIPPING_FEE_IN_INR, 450),
  codEnabled: process.env.COD_ENABLED !== 'false',
  codMaxInr: num(process.env.COD_MAX_INR, 25000),
  codFeeInr: num(process.env.COD_FEE_INR, 0),

  // ---- COD risk controls (fake / refused orders are the #1 loss for Indian stores) ----
  codMaxOpenOrders: num(process.env.COD_MAX_OPEN_ORDERS, 2), // COD orders a customer may have in flight at once
  codMaxPerDay: num(process.env.COD_MAX_PER_DAY, 3),
  codMaxFailures: num(process.env.COD_MAX_FAILURES, 2), // refused / undelivered COD parcels before COD is switched off for that customer

  // ---- Global store rules (USD base) ----
  freeShippingGlobalUsd: num(process.env.FREE_SHIPPING_GLOBAL_USD, 250),
  shippingFeeGlobalUsd: num(process.env.SHIPPING_FEE_GLOBAL_USD, 25),
  // Block India addresses on the .com store so nobody can arbitrage the two price lists
  blockIndiaOnGlobal: process.env.BLOCK_INDIA_ON_GLOBAL !== 'false',
  shipCountries: (process.env.SHIP_COUNTRIES ||
    'US,GB,CA,AU,AE,SG,DE,FR,IT,ES,NL,SE,NO,DK,IE,CH,NZ,JP,SA,QA,KW,BH,OM,MY,HK')
    .split(',')
    .map((c) => c.trim().toUpperCase())
    .filter(Boolean),
  fxMarkupPct: num(process.env.FX_MARKUP_PCT, 1), // covers conversion spread when a customer pays in a non-USD currency
  fxMaxAgeHours: 24,

  // ---- Per-order limits (stop absurd quantities) ----
  maxQtyPerLine: 10,
  maxLines: 20,
  maxUnitsPerOrder: 30,

  // ---- Payment sessions / stock holds ----
  checkoutSessionMinutes: 31, // Stripe minimum is 30
  orderHoldMinutes: 36, // unpaid online orders keep their stock this long, then the cron releases it

  // ---- Returns & cancellations ----
  returnWindowDays: num(process.env.RETURN_WINDOW_DAYS, 7),

  // ---- Tax (India) ----
  shippingGstRate: num(process.env.SHIPPING_GST_RATE, 18),
  seller: {
    name: str(process.env.SELLER_LEGAL_NAME, 'Hidewood'),
    gstin,
    stateCode: sellerStateCode,
    state: str(process.env.SELLER_STATE),
    address: str(process.env.SELLER_ADDRESS),
    pan: str(process.env.SELLER_PAN),
    iec: str(process.env.SELLER_IEC),
    lutArn: str(process.env.SELLER_LUT_ARN),
    email: str(process.env.SUPPORT_EMAIL),
    phone: str(process.env.SUPPORT_PHONE),
  },
  // Consumer Protection (E-Commerce) Rules 2020: a grievance officer must be named on the site
  grievance: {
    name: str(process.env.GRIEVANCE_OFFICER_NAME),
    designation: str(process.env.GRIEVANCE_OFFICER_TITLE, 'Grievance Officer'),
    email: str(process.env.GRIEVANCE_OFFICER_EMAIL) || str(process.env.SUPPORT_EMAIL),
    phone: str(process.env.GRIEVANCE_OFFICER_PHONE) || str(process.env.SUPPORT_PHONE),
  },
  adminAlertEmail: str(process.env.ADMIN_ALERT_EMAIL),
};

export function siteUrl(region: Region): string {
  return (region === 'IN' ? config.siteUrlIn : config.siteUrlGlobal).replace(/\/$/, '');
}

export function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new ConfigError(`${name} is not configured`);
  return v;
}

export class ConfigError extends Error {}
