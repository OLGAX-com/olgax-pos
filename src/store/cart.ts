import { computeSaleTotals, roundCurrency, type SaleTotalsResult } from "@/lib/sale-pricing";
import { create } from "zustand";
import { persist } from "zustand/middleware";

export type PaymentMethod = "CASH" | "CARD" | "OTHER";

export interface CartItem {
  productId: string;
  name: string;
  price: number;
  quantity: number;
  /** Per-item notes / modifiers */
  notes: string;
  /** Snapshot of stock at time of add (for offline validation) */
  stock: number;
}

/** One line in a split-tender payment */
export interface PaymentLine {
  method: PaymentMethod;
  amount: number;
}

export interface CartState {
  items: CartItem[];
  discountAmount: number;
  discountType: "fixed" | "percent";
  /** Primary payment method (used when no paymentLines set) */
  paymentMethod: PaymentMethod;
  amountTendered: number;
  /** Split-tender lines — empty = single method mode */
  paymentLines: PaymentLine[];
  /** Tip amount in currency units */
  tipAmount: number;
  customTip: string;
  /** Selected tip percentage (null when no preset is selected, e.g. a custom amount) */
  tipPercent: number | null;
  /** Custom tax rate override (null means use default) */
  taxRate: number | null;
  /** Loyalty points to redeem on this sale */
  loyaltyPointsUsed: number;
  loyaltyRedeemValue: number;
  note: string;

  // Actions
  addItem: (item: Omit<CartItem, "quantity" | "notes">) => void;
  removeItem: (productId: string) => void;
  updateQuantity: (productId: string, quantity: number) => void;
  updateItemNotes: (productId: string, notes: string) => void;
  syncItemPrices: (updates: Array<{ productId: string; price: number; name?: string }>) => void;
  setDiscount: (amount: number, type: "fixed" | "percent") => void;
  setPaymentMethod: (method: PaymentMethod) => void;
  setAmountTendered: (amount: number) => void;
  setTipAmount: (amount: number, customTip?: string) => void;
  setTipPercent: (percent: number | null) => void;
  setTaxRate: (rate: number | null) => void;
  setLoyaltyPointsUsed: (points: number, redeemValue?: number) => void;
  /** Add / replace a payment line for the given method */
  setPaymentLine: (line: PaymentLine) => void;
  removePaymentLine: (method: PaymentMethod) => void;
  clearPaymentLines: () => void;
  setNote: (note: string) => void;
  clearCart: () => void;

  // Derived
  totals: (defaultTaxRate: number) => SaleTotalsResult;
  subtotal: () => number;
  discountValue: () => number;
  taxAmount: (taxRate: number) => number;
  total: (taxRate: number) => number;
  paymentLinesTotal: () => number;
  changeDue: (taxRate: number) => number;
  isSplitMode: () => boolean;
}

export const useCartStore = create<CartState>()(
  persist(
    (set, get) => ({
      items: [],
      discountAmount: 0,
      discountType: "fixed",
      paymentMethod: "CASH",
      amountTendered: 0,
      paymentLines: [],
      tipAmount: 0,
      customTip: "",
      tipPercent: null,
      taxRate: null,
      loyaltyPointsUsed: 0,
      loyaltyRedeemValue: 0,
      note: "",

      addItem: (item) =>
        set((state) => {
          const existing = state.items.find((i) => i.productId === item.productId);
          if (existing) {
            return {
              items: state.items.map((i) =>
                i.productId === item.productId ? { ...i, quantity: i.quantity + 1 } : i
              ),
            };
          }
          return { items: [...state.items, { ...item, quantity: 1, notes: "" }] };
        }),

      removeItem: (productId) =>
        set((state) => ({
          items: state.items.filter((i) => i.productId !== productId),
        })),

      updateQuantity: (productId, quantity) =>
        set((state) => {
          if (quantity <= 0) {
            return { items: state.items.filter((i) => i.productId !== productId) };
          }
          return {
            items: state.items.map((i) => (i.productId === productId ? { ...i, quantity } : i)),
          };
        }),

      updateItemNotes: (productId, notes) =>
        set((state) => ({
          items: state.items.map((i) => (i.productId === productId ? { ...i, notes } : i)),
        })),

      syncItemPrices: (updates) =>
        set((state) => {
          const updateMap = new Map(updates.map((u) => [u.productId, u]));
          return {
            items: state.items.map((i) => {
              const u = updateMap.get(i.productId);
              return u ? { ...i, price: u.price, name: u.name ?? i.name } : i;
            }),
          };
        }),

      setDiscount: (amount, type) => set({ discountAmount: amount, discountType: type }),

      setPaymentMethod: (method) => set({ paymentMethod: method }),
      setAmountTendered: (amount) => set({ amountTendered: amount }),
      setTipAmount: (amount, customTip = "") => set({ tipAmount: amount, customTip }),
      setTipPercent: (percent) => set({ tipPercent: percent }),
      setTaxRate: (rate) => set({ taxRate: rate }),
      setLoyaltyPointsUsed: (points, redeemValue = 0) =>
        set({
          loyaltyPointsUsed: Math.max(0, Math.trunc(points)),
          loyaltyRedeemValue: redeemValue,
        }),

      setPaymentLine: (line) =>
        set((state) => {
          const filtered = state.paymentLines.filter((p) => p.method !== line.method);
          return { paymentLines: [...filtered, line] };
        }),

      removePaymentLine: (method) =>
        set((state) => ({
          paymentLines: state.paymentLines.filter((p) => p.method !== method),
        })),

      clearPaymentLines: () => set({ paymentLines: [] }),

      setNote: (note) => set({ note }),

      clearCart: () =>
        set({
          items: [],
          discountAmount: 0,
          discountType: "fixed",
          amountTendered: 0,
          paymentLines: [],
          tipAmount: 0,
          customTip: "",
          tipPercent: null,
          taxRate: null,
          loyaltyPointsUsed: 0,
          loyaltyRedeemValue: 0,
          note: "",
        }),

      totals: (defaultTaxRate) => {
        const state = get();
        return computeSaleTotals({
          items: state.items.map((item) => ({
            ...item,
            total: roundCurrency(item.price * item.quantity),
          })),
          taxRate: state.taxRate ?? defaultTaxRate,
          discountAmount: state.discountAmount,
          discountType: state.discountType,
          tipAmount: state.tipAmount,
          loyaltyDiscount:
            state.loyaltyRedeemValue > 0 ? state.loyaltyPointsUsed / state.loyaltyRedeemValue : 0,
        });
      },

      subtotal: () => get().totals(0).subtotal,
      discountValue: () => get().totals(0).totalDiscount,
      taxAmount: (defaultTaxRate) => get().totals(defaultTaxRate).taxAmount,
      total: (defaultTaxRate) => get().totals(defaultTaxRate).total,

      paymentLinesTotal: () => get().paymentLines.reduce((sum, p) => sum + p.amount, 0),

      isSplitMode: () => get().paymentLines.length > 0,

      changeDue: (defaultTaxRate) => {
        const { amountTendered, paymentMethod, paymentLines } = get();
        const tot = get().total(defaultTaxRate);
        if (paymentLines.length > 0) {
          const paid = paymentLines.reduce((s, p) => s + p.amount, 0);
          return Math.max(0, paid - tot);
        }
        if (paymentMethod !== "CASH") return 0;
        return Math.max(0, amountTendered - tot);
      },
    }),
    {
      name: "olgax-pos-cart",
    }
  )
);
