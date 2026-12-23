'use client';

import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';

export interface CartItem {
  id: string;
  productKey?: string; // product id or slug - this (not `id`) is what the server resolves
  slug?: string;
  color?: string | null;
  priceUsd?: number | null; // display only
  name: string;
  price: number;
  size: string;
  quantity: number;
  image: string;
  category: string;
}

/** Same limit the server enforces per line (config.maxQtyPerLine) */
export const MAX_QTY_PER_LINE = 10;

export function canonicalCartKey(productKey: string, size: string, color?: string | null): string {
  const pk = productKey.trim();
  const sz = size.trim().toLowerCase();
  const clr = (color || '').trim().toLowerCase();
  return `${pk}::${sz}${clr ? `::${clr}` : ''}`;
}

/** Match a server QuoteLine to a cart item by productId/slug + size + color (resilient to merged duplicates). */
export function findQuoteLineForItem<T extends { productId: string; productSlug?: string; size: string; color: string | null }>(
  lines: T[],
  item: { id: string; productKey?: string; slug?: string; size: string; color?: string | null }
): T | null {
  const pk = (item.productKey || String(item.id).split('::')[0]).trim();
  const slug = item.slug?.trim();
  const sz = item.size.trim().toLowerCase();
  const clr = (item.color || '').trim().toLowerCase();
  return (
    lines.find(
      (l) =>
        (l.productId === pk || l.productSlug === pk || (slug ? l.productSlug === slug || l.productId === slug : false)) &&
        l.size.trim().toLowerCase() === sz &&
        (l.color || '').trim().toLowerCase() === clr
    ) ?? null
  );
}

function itemProductKey(i: Pick<CartItem, 'id' | 'productKey'>): string {
  return (i.productKey || String(i.id).split('::')[0]).trim();
}

function sameCartLine(a: CartItem, b: Pick<CartItem, 'id' | 'productKey' | 'slug' | 'size' | 'color'>): boolean {
  const aSize = a.size.trim().toLowerCase();
  const bSize = b.size.trim().toLowerCase();
  const aColor = (a.color || '').trim().toLowerCase();
  const bColor = (b.color || '').trim().toLowerCase();
  if (aSize !== bSize || aColor !== bColor) return false;
  if (a.id === b.id) return true;
  const aPk = itemProductKey(a);
  const bPk = itemProductKey(b);
  if (aPk === bPk) return true;
  if (a.slug && (a.slug === bPk || (b.slug && a.slug === b.slug))) return true;
  if (b.slug && aPk === b.slug) return true;
  return false;
}

/**
 * Whatever sits in localStorage may be from an older version or edited by hand.
 * Keep only well-formed lines so a bad entry can never crash the bag or checkout.
 * (Prices here are display only - the server always works out the real price.)
 */
export function cleanItems(raw: unknown): CartItem[] {
  if (!Array.isArray(raw)) return [];
  const out: CartItem[] = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const i = r as Partial<CartItem>;
    if (typeof i.id !== 'string' || !i.id) continue;
    const qty = Math.floor(Number(i.quantity));
    if (!Number.isFinite(qty) || qty < 1) continue;
    const price = Number(i.price);
    const productKey = typeof i.productKey === 'string' && i.productKey.trim() ? i.productKey.trim() : String(i.id).split('::')[0].trim();
    const slug = typeof i.slug === 'string' && i.slug.trim() ? i.slug.trim() : undefined;
    const color = typeof i.color === 'string' && i.color.trim() ? i.color.trim() : null;
    const size = typeof i.size === 'string' ? i.size : '';
    const candidate: CartItem = {
      id: canonicalCartKey(productKey, size, color),
      productKey,
      ...(slug ? { slug } : {}),
      color,
      priceUsd: typeof i.priceUsd === 'number' && Number.isFinite(i.priceUsd) ? i.priceUsd : null,
      name: typeof i.name === 'string' ? i.name : 'Item',
      price: Number.isFinite(price) && price >= 0 ? price : 0,
      size,
      quantity: Math.min(MAX_QTY_PER_LINE, qty),
      image: typeof i.image === 'string' ? i.image : '',
      category: typeof i.category === 'string' ? i.category : '',
    };
    const dupIdx = out.findIndex((existing) => sameCartLine(existing, candidate));
    if (dupIdx > -1) {
      out[dupIdx] = {
        ...out[dupIdx],
        quantity: Math.min(MAX_QTY_PER_LINE, out[dupIdx].quantity + candidate.quantity),
      };
    } else {
      out.push(candidate);
    }
  }
  return out;
}

interface CartStore {
  items: CartItem[];
  isOpen: boolean;
  openCart: () => void;
  closeCart: () => void;
  toggleCart: () => void;
  addItem: (item: Omit<CartItem, 'quantity'> & { quantity?: number }) => void;
  updateQuantity: (id: string, size: string, delta: number) => void;
  removeItem: (id: string, size: string) => void;
  clearCart: () => void;
  getTotalItems: () => number;
  getSubtotal: () => number;
}

export const useCartStore = create<CartStore>()(
  persist(
    (set, get) => ({
      items: [],
      isOpen: false,

      openCart: () => set({ isOpen: true }),
      closeCart: () => set({ isOpen: false }),
      toggleCart: () => set((state) => ({ isOpen: !state.isOpen })),

      addItem: (newItem) => {
        set((state) => {
          const qtyToAdd = newItem.quantity || 1;
          const productKey = (newItem.productKey || String(newItem.id).split('::')[0]).trim();
          const normColor = typeof newItem.color === 'string' && newItem.color.trim() ? newItem.color.trim() : null;
          const canonicalId = canonicalCartKey(productKey, newItem.size, normColor);
          const candidate: CartItem = {
            ...newItem,
            id: canonicalId,
            productKey,
            ...(newItem.slug ? { slug: newItem.slug } : {}),
            color: normColor,
            quantity: Math.min(MAX_QTY_PER_LINE, Math.max(1, qtyToAdd)),
          };
          const existingIndex = state.items.findIndex((i) => sameCartLine(i, candidate));

          if (existingIndex > -1) {
            const updated = [...state.items];
            const prev = updated[existingIndex];
            updated[existingIndex] = {
              ...prev,
              productKey: prev.productKey || productKey,
              slug: prev.slug || newItem.slug,
              color: prev.color ?? normColor,
              quantity: Math.min(MAX_QTY_PER_LINE, prev.quantity + qtyToAdd),
            };
            return { items: updated, isOpen: true };
          }

          return {
            items: [...state.items, candidate],
            isOpen: true,
          };
        });
      },

      updateQuantity: (id, size, delta) => {
        set((state) => {
          const updated = state.items
            .map((item) => {
              if (item.id === id && item.size === size) {
                const newQty = Math.min(MAX_QTY_PER_LINE, item.quantity + delta);
                return newQty > 0 ? { ...item, quantity: newQty } : null;
              }
              return item;
            })
            .filter(Boolean) as CartItem[];

          return { items: updated };
        });
      },

      removeItem: (id, size) => {
        set((state) => ({
          items: state.items.filter((i) => !(i.id === id && i.size === size)),
        }));
      },

      clearCart: () => set({ items: [] }),

      getTotalItems: () => {
        return get().items.reduce((total, i) => total + i.quantity, 0);
      },

      getSubtotal: () => {
        return get().items.reduce((sum, i) => sum + i.price * i.quantity, 0);
      },
    }),
    {
      name: 'hidewood_atelier_cart_v2',
      storage: createJSONStorage(() => localStorage),
      // Only the items are remembered between visits. Whether the drawer is open is NOT:
      // otherwise a reload (or the login page) would open the bag by itself and cover the page.
      partialize: (state) => ({ items: state.items }),
      merge: (persisted, current) => ({
        ...current,
        items: cleanItems((persisted as { items?: unknown } | undefined)?.items),
        isOpen: false,
      }),
      // Hydration mismatch prevention
      skipHydration: false,
    }
  )
);