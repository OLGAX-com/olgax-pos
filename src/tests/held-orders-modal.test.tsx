import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { HeldOrdersModal } from "@/components/pos/held-orders-modal";
import { useCartStore } from "@/store/cart";

vi.mock("@/contexts/settings-context", () => ({
  useFormatCurrency: () => (amount: number | string) => Number(amount).toFixed(2),
}));

function mockHeldOrders(cartSnapshot: unknown) {
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "DELETE") return new Response(JSON.stringify({ ok: true }));
    return new Response(
      JSON.stringify([
        { id: "held-1", label: "Hold 1", createdAt: "2026-01-01T10:00:00.000Z", cartSnapshot },
      ])
    );
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  act(() => {
    useCartStore.getState().clearCart();
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  act(() => {
    useCartStore.getState().clearCart();
  });
});

describe("HeldOrdersModal recall (#25)", () => {
  it("recalls an old snapshot with its quantities and a finite total", async () => {
    // Shape saved by the Hold button before #25: items, paymentMethod and amountTendered only
    const fetchMock = mockHeldOrders({
      items: [
        { productId: "p-espresso", name: "Espresso", price: 3.5, quantity: 1, stock: 10 },
        { productId: "p-tea", name: "Green Tea", price: 1.5, quantity: 2, stock: 10 },
      ],
      paymentMethod: "CASH",
      amountTendered: 0,
    });
    const onClose = vi.fn();
    render(<HeldOrdersModal open onClose={onClose} onRecallCustomer={vi.fn()} />);

    fireEvent.click(await screen.findByRole("button", { name: "Recall" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());

    const state = useCartStore.getState();
    expect(Number.isFinite(state.total(0.1))).toBe(true);
    expect(state.items.map((i) => [i.productId, i.quantity])).toEqual([
      ["p-espresso", 1],
      ["p-tea", 2],
    ]);
    expect(state.subtotal()).toBeCloseTo(6.5);
    expect(state.taxAmount(0.1)).toBeCloseTo(0.65);
    expect(state.total(0.1)).toBeCloseTo(7.15);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/held-orders",
      expect.objectContaining({ method: "DELETE", body: JSON.stringify({ id: "held-1" }) })
    );
  });

  it("recalls item notes, discount, tip, tax rate and order note", async () => {
    mockHeldOrders({
      items: [
        {
          productId: "p-tea",
          name: "Green Tea",
          price: 1.5,
          quantity: 2,
          notes: "no sugar",
          stock: 10,
        },
      ],
      discountAmount: 1,
      discountType: "fixed",
      paymentMethod: "CARD",
      amountTendered: 0,
      tipAmount: 0.5,
      tipPercent: null,
      taxRate: 0,
      note: "table 4",
    });
    const onClose = vi.fn();
    render(<HeldOrdersModal open onClose={onClose} onRecallCustomer={vi.fn()} />);

    fireEvent.click(await screen.findByRole("button", { name: "Recall" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());

    const state = useCartStore.getState();
    expect(state.items[0]).toMatchObject({ quantity: 2, notes: "no sugar" });
    expect(state.discountAmount).toBe(1);
    expect(state.paymentMethod).toBe("CARD");
    expect(state.taxRate).toBe(0);
    expect(state.note).toBe("table 4");
    // 3.00 - 1.00 discount, tax exempt, + 0.50 tip
    expect(state.total(0.1)).toBeCloseTo(2.5);
  });

  it("asks before replacing a non-empty cart", async () => {
    const fetchMock = mockHeldOrders({
      items: [{ productId: "p-tea", name: "Green Tea", price: 1.5, quantity: 2, stock: 10 }],
    });
    useCartStore
      .getState()
      .addItem({ productId: "p-espresso", name: "Espresso", price: 3.5, stock: 10 });
    const onClose = vi.fn();
    render(<HeldOrdersModal open onClose={onClose} onRecallCustomer={vi.fn()} />);
    const cartIds = () => useCartStore.getState().items.map((i) => i.productId);

    fireEvent.click(await screen.findByRole("button", { name: "Recall" }));
    fireEvent.click(screen.getByRole("button", { name: "Keep cart" }));
    expect(cartIds()).toEqual(["p-espresso"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Recall" }));
    fireEvent.click(screen.getByRole("button", { name: "Replace cart" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(cartIds()).toEqual(["p-tea"]);
  });
});
