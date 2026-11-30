import { z } from 'zod';
import { config, type Region } from './config';
import { canonicalState } from './gst';

const clean = (s: string) => s.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
const text = (min: number, max: number) => z.string().transform(clean).pipe(z.string().min(min).max(max));

export const cartItemSchema = z.object({
  productKey: z.string().min(1).max(64).regex(/^[a-zA-Z0-9_-]+$/), // product id or slug, resolved on the server
  size: text(1, 32),
  color: text(0, 32).optional(),
  quantity: z.number().int().min(1).max(config.maxQtyPerLine),
});

export type CartItemInput = z.infer<typeof cartItemSchema>;

export const emailSchema = z
  .string()
  .max(120)
  .transform((s) => s.trim().toLowerCase())
  .pipe(z.string().email());

/** "98765 43210", "+91-9876543210", "09876543210" => "+919876543210" (or null if it is not an Indian mobile number). */
export function normalizeIndianPhone(input: string): string | null {
  const d = String(input || '').replace(/[\s()-]/g, '');
  const m = d.match(/^(?:\+91|91|0)?([6-9]\d{9})$/);
  return m ? `+91${m[1]}` : null;
}

export const indianPhoneSchema = z
  .string()
  .max(20)
  .transform((s, ctx) => {
    const p = normalizeIndianPhone(s);
    if (!p) ctx.addIssue({ code: 'custom', message: 'Enter a valid 10 digit Indian mobile number' });
    return p ?? '';
  });

export const otpCodeSchema = z
  .string()
  .transform((s) => s.replace(/\D/g, ''))
  .pipe(z.string().length(6, 'Enter the 6 digit code'));

const stateField = z
  .string()
  .max(60)
  .transform((s, ctx) => {
    const c = canonicalState(s);
    if (!c) ctx.addIssue({ code: 'custom', message: 'Select a valid state' });
    return c ?? '';
  });

/** What the order stores / the gateways and Shiprocket receive. */
export function addressSchema(region: Region) {
  const base = {
    name: text(2, 80),
    address: text(5, 250),
    city: text(2, 60),
  };
  if (region === 'IN') {
    return z.object({
      ...base,
      state: stateField,
      phone: indianPhoneSchema,
      pincode: z.string().trim().regex(/^[1-9][0-9]{5}$/, 'Enter a valid 6 digit PIN code'),
      country: z.literal('IN').default('IN'),
    });
  }
  return z.object({
    ...base,
    state: text(0, 60),
    phone: z
      .string()
      .transform((s) => s.replace(/[\s()-]/g, ''))
      .pipe(z.string().regex(/^\+?[0-9]{7,15}$/, 'Enter a valid phone number with country code')),
    pincode: z.string().trim().regex(/^[A-Za-z0-9 -]{3,12}$/, 'Enter a valid postal code'),
    country: z
      .string()
      .transform((s) => s.trim().toUpperCase())
      .pipe(z.string().refine((c) => config.shipCountries.includes(c), 'We do not ship to this country yet')),
  });
}

export type ShippingDetails = z.infer<ReturnType<typeof addressSchema>>;

/** Address-book form (saved addresses). */
export function addressBookSchema(region: Region) {
  const ship = addressSchema(region);
  return z.object({
    label: text(0, 30).optional(),
    fullName: text(2, 80),
    phone: region === 'IN' ? indianPhoneSchema : z.string().transform((s) => s.replace(/[\s()-]/g, '')).pipe(z.string().regex(/^\+?[0-9]{7,15}$/, 'Enter a valid phone number with country code')),
    line1: text(3, 120),
    line2: text(0, 120).optional(),
    landmark: text(0, 80).optional(),
    city: text(2, 60),
    state: region === 'IN' ? stateField : text(0, 60),
    postalCode: region === 'IN' ? z.string().trim().regex(/^[1-9][0-9]{5}$/, 'Enter a valid 6 digit PIN code') : z.string().trim().regex(/^[A-Za-z0-9 -]{3,12}$/, 'Enter a valid postal code'),
    country: region === 'IN' ? z.literal('IN').default('IN') : z.string().transform((s) => s.trim().toUpperCase()).pipe(z.string().refine((c) => config.shipCountries.includes(c), 'We do not ship to this country yet')),
    isDefault: z.boolean().optional(),
  }).transform((a) => ({ ...a, _ship: ship }));
}

export interface SavedAddress {
  fullName: string;
  phone: string;
  line1: string;
  line2: string | null;
  landmark: string | null;
  city: string;
  state: string;
  postalCode: string;
  country: string;
}

/** Saved address => the shape stored on the order. */
export const addressToShipping = (a: SavedAddress) => ({
  name: a.fullName,
  phone: a.phone,
  address: [a.line1, a.line2, a.landmark ? `Near ${a.landmark}` : ''].filter(Boolean).join(', '),
  city: a.city,
  state: a.state,
  pincode: a.postalCode,
  country: a.country,
});

export const checkoutSchema = z.object({
  items: z.array(cartItemSchema).min(1).max(config.maxLines),
  currency: z.string().max(3).optional(), // only a *preference*, validated against the server allow-list
  paymentMethod: z.enum(['ONLINE', 'COD']).default('ONLINE'),
  couponCode: z.string().max(40).optional(),
  addressId: z.string().max(40).optional(),
  shippingDetails: z.unknown().optional(),
  saveAddress: z.boolean().optional(),
});

export function firstError(err: z.ZodError): string {
  const issue = err.issues[0];
  const path = issue.path.filter((p) => typeof p === 'string').join(' ');
  return path ? `${path}: ${issue.message}` : issue.message;
}
