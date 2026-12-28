import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { CustomerSummary } from "@/components/pos/customer-capture";
import { HeldOrdersModal } from "@/components/pos/held-orders-modal";
import { PaymentPanel } from "@/components/pos/payment-panel";
import { useCartStore } from "@/store/cart";

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/contexts/settings-context", () => ({
  useFormatCurrency: () => (amount: number | string) => Number(amount).toFixed(2),
}));

const jane = { id: "c1", name: "Jane", phone: null, email: "jane@example.com" };

let held: Array<{ id: string; label: string; createdAt: string; cartSnapshot: unknown }>;
let points: number;

function CartTotal() {
  const total = useCartStore((state) => state.total(0));
  return <p>Cart total: {total.toFixed(2)}</p>;
}

/** The payment panel and held orders modal sharing the customer, as in POSScreen. */
function Pos() {
  const [customer, setCustomer] = useState<CustomerSummary | null>(jane);
  const [open, setOpen] = useState(false);
  return (
    <>
      <p>customer: {customer?.name ?? "none"}</p>
      <CartTotal />
      <PaymentPanel
        taxRate={0}
        onClear={vi.fn()}
        onHoldOrders={() => setOpen(true)}
        customer={customer}
        onHeld={() => setCustomer(null)}
      />
      <HeldOrdersModal open={open} onClose={() => setOpen(false)} onRecallCustomer={setCustomer} />
    </>
  );
}

const customTip = () => screen.getByPlaceholderText("Custom") as HTMLInputElement;

async function holdAndRecall() {
  fireEvent.click(screen.getByText("hold"));
  await screen.findByText("customer: none");
  expect(useCartStore.getState()).toMatchObject({ items: [], loyaltyPointsUsed: 0, tipAmount: 0 });

  fireEvent.click(screen.getByText("Recall"));
  await screen.findByText("Held Orders");
  await screen.findByText(/item\(s\)/);
  fireEvent.click(screen.getAllByText("Recall")[1]);
  await screen.findByText("customer: Jane");
  await waitFor(() => expect(screen.queryByText("Held Orders")).not.toBeInTheDocument());
}

beforeEach(() => {
  held = [];
  points = 100;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith("/api/loyalty")) {
        return Response.json({
          enabled: true,
          points,
          earnRate: 1,
          redeemValue: 100,
          maxRedeemDiscount: points / 100,
        });
      }
      if (init?.method === "POST") {
        const body = JSON.parse(init.body as string);
        held = [{ id: "h1", createdAt: "2026-01-01T10:00:00.000Z", ...body }];
      }
      return Response.json(init?.method === "DELETE" ? { ok: true } : held);
    })
  );
  act(() => {
    useCartStore.getState().clearCart();
    useCartStore
      .getState()
      .addItem({ productId: "p-tea", name: "Green Tea", price: 10, stock: 10 });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  act(() => useCartStore.getState().clearCart());
});

describe("hold and recall an order (#25)", () => {
  it("brings back the customer, redeemed points and custom tip", async () => {
    render(<Pos />);
    fireEvent.change(customTip(), { target: { value: "2.75" } });
    act(() => useCartStore.getState().setLoyaltyPointsUsed(80));

    await holdAndRecall();

    expect(useCartStore.getState()).toMatchObject({
      tipAmount: 2.75,
      tipPercent: null,
      loyaltyPointsUsed: 80,
    });
    expect(customTip().value).toBe("2.75");
  });

  it("does not show a custom tip typed for the previous order", async () => {
    render(<Pos />);
    fireEvent.change(customTip(), { target: { value: "2.75" } });
    act(() => {
      useCartStore.getState().clearCart();
      useCartStore
        .getState()
        .addItem({ productId: "p-tea", name: "Green Tea", price: 10, stock: 10 });
    });
    expect(customTip().value).toBe("");
  });

  it("lowers the redeemed points when the balance dropped while the order was held", async () => {
    render(<Pos />);
    act(() => useCartStore.getState().setLoyaltyPointsUsed(80));
    points = 30;

    await holdAndRecall();

    await waitFor(() => expect(useCartStore.getState().loyaltyPointsUsed).toBe(30));
  });

  it("keeps the cart and checkout totals aligned after changing a recalled quantity", async () => {
    render(<Pos />);
    await holdAndRecall();

    act(() => useCartStore.getState().updateQuantity("p-tea", 2));

    expect(screen.getByText("Cart total: 20.00")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "checkout 20.00" })).toBeInTheDocument();
    expect(useCartStore.getState().total(0)).toBe(20);
  });

  it("recalls the middle of three orders held before this change with correct totals", async () => {
    // Older held orders only stored the items, payment method and amount tendered
    held = ["h1", "h2", "h3"].map((id) => ({
      id,
      label: `Hold ${id}`,
      createdAt: "2026-01-01T10:00:00.000Z",
      cartSnapshot: {
        items: [
          { productId: "p-coffee", name: "Coffee", price: 5, quantity: 1, notes: "", stock: 10 },
        ],
        paymentMethod: "CASH",
        amountTendered: 0,
      },
    }));
    act(() => useCartStore.getState().clearCart());
    render(<Pos />);

    fireEvent.click(screen.getByText("Recall"));
    await screen.findByText("Hold h2");
    fireEvent.click(screen.getAllByText("Recall")[2]);
    await waitFor(() => expect(screen.queryByText("Held Orders")).not.toBeInTheDocument());

    expect(screen.getByText("Cart total: 5.00")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "checkout 5.00" })).toBeEnabled();

    act(() => useCartStore.getState().updateQuantity("p-coffee", 3));

    expect(screen.getByText("Cart total: 15.00")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "checkout 15.00" })).toBeEnabled();
    const deletes = vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "DELETE");
    expect(deletes.map(([, init]) => init?.body)).toEqual([JSON.stringify({ id: "h2" })]);
  });

  it("shows an invalid custom tip as typed and drops it when an order is recalled", () => {
    render(<Pos />);
    fireEvent.change(customTip(), { target: { value: "1.005" } });
    expect(customTip().value).toBe("1.005");
    expect(screen.getByRole("alert")).toBeInTheDocument();

    act(() =>
      useCartStore.getState().restoreCart({
        items: [{ productId: "p-tea", name: "Green Tea", price: 10, quantity: 1 }],
      })
    );

    expect(customTip().value).toBe("");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "checkout 10.00" })).toBeEnabled();
  });
});
