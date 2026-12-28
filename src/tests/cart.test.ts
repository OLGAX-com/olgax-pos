import { describe, it, expect, beforeEach } from "vitest";
import { useCartStore } from "@/store/cart";

// Cart calculation helpers (pure functions extracted from store)
function subtotal(items: { price: number; quantity: number }[]) {
  return items.reduce((sum, i) => sum + i.price * i.quantity, 0);
}

function discountValue(
  sub: number,
  amount: number,
  type: "fixed" | "percent"
) {
  if (type === "percent") return (sub * amount) / 100;
  return Math.min(amount, sub);
}

function taxAmount(sub: number, disc: number, taxRate: number) {
  return (sub - disc) * taxRate;
}

function total(sub: number, disc: number, tax: number) {
  return sub - disc + tax;
}

describe("cart calculations", () => {
  const items = [
    { price: 10, quantity: 2 }, // 20
    { price: 5.5, quantity: 1 }, // 5.50
  ];

  it("calculates subtotal correctly", () => {
    expect(subtotal(items)).toBe(25.5);
  });

  it("applies fixed discount", () => {
    const sub = subtotal(items);
    expect(discountValue(sub, 5, "fixed")).toBe(5);
  });

  it("applies percent discount", () => {
    const sub = subtotal(items);
    expect(discountValue(sub, 10, "percent")).toBeCloseTo(2.55);
  });

  it("caps fixed discount at subtotal", () => {
    expect(discountValue(25.5, 100, "fixed")).toBe(25.5);
  });

  it("calculates tax on discounted subtotal", () => {
    const sub = subtotal(items);
    const disc = discountValue(sub, 5, "fixed"); // 5
    expect(taxAmount(sub, disc, 0.1)).toBeCloseTo(2.05); // (25.5 - 5) * 0.1
  });

  it("calculates total", () => {
    const sub = subtotal(items);
    const disc = discountValue(sub, 5, "fixed");
    const tax = taxAmount(sub, disc, 0.1);
    expect(total(sub, disc, tax)).toBeCloseTo(22.55);
  });
});

describe("cart store snapshotCart / restoreCart (#25)", () => {
  const espresso = { productId: "p-espresso", name: "Espresso", price: 3.5, stock: 10 };
  const tea = { productId: "p-tea", name: "Green Tea", price: 1.5, stock: 10 };

  beforeEach(() => {
    useCartStore.getState().clearCart();
  });

  it("restores quantities, notes, discount, tip, tax rate and order note", () => {
    const cart = useCartStore.getState();
    cart.addItem(espresso);
    cart.addItem(tea);
    cart.updateQuantity(tea.productId, 2);
    cart.updateItemNotes(tea.productId, "no sugar");
    cart.setDiscount(10, "percent");
    cart.setTipPercent(15);
    cart.setTipAmount(0.9);
    cart.setTaxRate(0.08);
    cart.setPaymentMethod("CARD");
    cart.setNote("table 4");

    // Held orders go through JSON (API + Prisma Json column)
    const snapshot = JSON.parse(JSON.stringify(useCartStore.getState().snapshotCart(null)));
    useCartStore.getState().clearCart();
    useCartStore.getState().restoreCart(snapshot);

    const state = useCartStore.getState();
    expect(state.items).toEqual([
      { ...espresso, quantity: 1, notes: "" },
      { ...tea, quantity: 2, notes: "no sugar" },
    ]);
    expect(state.discountAmount).toBe(10);
    expect(state.discountType).toBe("percent");
    expect(state.tipPercent).toBe(15);
    expect(state.tipAmount).toBeCloseTo(0.9);
    expect(state.taxRate).toBe(0.08);
    expect(state.paymentMethod).toBe("CARD");
    expect(state.note).toBe("table 4");
    // subtotal 6.50, discount 0.65, tax 8% of 5.85 = 0.468, tip 0.90
    expect(state.total(0.1)).toBeCloseTo(7.218);
  });

  it("gives safe defaults for an old snapshot without discount, tip or notes", () => {
    useCartStore.getState().setTaxRate(0);
    useCartStore.getState().restoreCart({
      items: [
        { productId: espresso.productId, name: "Espresso", price: 3.5, quantity: 1, stock: 10 },
        { productId: tea.productId, name: "Green Tea", price: 1.5, quantity: 2, stock: 10 },
      ],
      paymentMethod: "CASH",
      amountTendered: 0,
    });

    const state = useCartStore.getState();
    expect(state.items.map((i) => [i.quantity, i.notes])).toEqual([
      [1, ""],
      [2, ""],
    ]);
    expect(state.discountAmount).toBe(0);
    expect(state.discountType).toBe("fixed");
    expect(state.tipAmount).toBe(0);
    expect(state.tipPercent).toBeNull();
    expect(state.taxRate).toBeNull();
    expect(Number.isFinite(state.total(0.1))).toBe(true);
    expect(state.total(0.1)).toBeCloseTo(7.15);
  });

  it("drops invalid values instead of producing NaN", () => {
    useCartStore.getState().restoreCart({
      items: [
        { productId: espresso.productId, name: "Espresso", price: 3.5, quantity: 0, stock: 10 },
        { productId: "broken" },
      ],
      discountAmount: "abc",
      discountType: "bogus",
      tipAmount: null,
      taxRate: 5,
    });

    const state = useCartStore.getState();
    expect(state.items).toHaveLength(1);
    expect(state.items[0].quantity).toBe(1);
    expect(state.discountAmount).toBe(0);
    expect(state.discountType).toBe("fixed");
    expect(state.taxRate).toBeNull();
    expect(state.total(0.1)).toBeCloseTo(3.85);
  });
});
