'use client';

import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';

export interface CartItem {
  id: string;
  productKey?: string; // product id or slug - this (not `id`) is what the server resolves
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

/**
 * Whatever sits in localStorage may be from an older version or edited by hand.
 * Keep only well-formed lines so a bad entry can never crash the bag or checkout.
 * (Prices here are display only - the server always works out the real price.)
 */
function cleanItems(raw: unknown): CartItem[] {
  if (!Array.isArray(raw)) return [];
  const out: CartItem[] = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const i = r as Partial<CartItem>;
    if (typeof i.id !== 'string' || !i.id) continue;
    const qty = Math.floor(Number(i.quantity));
    if (!Number.isFinite(qty) || qty < 1) continue;
    const price = Number(i.price);
    out.push({
      id: i.id,
      productKey: typeof i.productKey === 'string' && i.productKey ? i.productKey : undefined,
      priceUsd: typeof i.priceUsd === 'number' && Number.isFinite(i.priceUsd) ? i.priceUsd : null,
      name: typeof i.name === 'string' ? i.name : 'Item',
      price: Number.isFinite(price) && price >= 0 ? price : 0,
      size: typeof i.size === 'string' ? i.size : '',
      quantity: Math.min(MAX_QTY_PER_LINE, qty),
      image: typeof i.image === 'string' ? i.image : '',
      category: typeof i.category === 'string' ? i.category : '',
    });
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
          const existingIndex = state.items.findIndex(
            (i) => i.id === newItem.id && i.size === newItem.size
          );

          if (existingIndex > -1) {
            const updated = [...state.items];
            updated[existingIndex] = {
              ...updated[existingIndex],
              quantity: Math.min(MAX_QTY_PER_LINE, updated[existingIndex].quantity + qtyToAdd),
            };
            return { items: updated, isOpen: true };
          }

          return {
            items: [...state.items, { ...newItem, quantity: Math.min(MAX_QTY_PER_LINE, Math.max(1, qtyToAdd)) }],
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