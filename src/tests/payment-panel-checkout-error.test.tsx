import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PaymentPanel } from "@/components/pos/payment-panel";
import { useCartStore } from "@/store/cart";

// Render the message values so tests can check how a limit is shown.
vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: { max?: string }) =>
    [key, values?.max].filter((part) => part !== undefined).join(" "),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

const currency = vi.hoisted(() => ({ decimals: 2 }));

vi.mock("@/contexts/settings-context", () => ({
  useFormatCurrency: () => (amount: number | string) => Number(amount).toFixed(currency.decimals),
}));

const fetchMock = vi.fn();

function renderPanel() {
  return render(<PaymentPanel taxRate={0} onClear={() => {}} />);
}

function checkoutButton() {
  return screen.getByRole("button", { name: /^checkout/ });
}

beforeEach(() => {
  currency.decimals = 2;
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  act(() => {
    useCartStore.getState().clearCart();
    useCartStore.setState({
      items: [{ productId: "p1", name: "Coffee", price: 100, quantity: 1, notes: "", stock: 10 }],
      paymentMethod: "CARD",
    });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  act(() => {
    useCartStore.getState().clearCart();
  });
});

describe("PaymentPanel checkout errors (#54)", () => {
  it("shows a generic localized error when the sale API returns a non-JSON error body", async () => {
    fetchMock.mockResolvedValue(new Response("", { status: 500 }));
    renderPanel();

    fireEvent.click(checkoutButton());

    expect(await screen.findByText("sale_failed")).toBeInTheDocument();
    expect(screen.queryByText(/Unexpected end of JSON input/)).not.toBeInTheDocument();
    await waitFor(() => expect(checkoutButton()).toBeEnabled());
  });

  it("shows the localized amount limit error when the API rejects an amount as too large", async () => {
    fetchMock.mockResolvedValue(
      Response.json(
        { error: "Amount exceeds the maximum allowed value", code: "AMOUNT_TOO_LARGE" },
        { status: 400 }
      )
    );
    renderPanel();

    fireEvent.click(checkoutButton());

    expect(await screen.findByText(/^amount_too_large/)).toBeInTheDocument();
  });

  it("does not submit a sale whose amounts are larger than the maximum storable amount", async () => {
    act(() => {
      useCartStore.setState({ discountAmount: 100_000_000, discountType: "fixed" });
    });
    renderPanel();

    fireEvent.click(checkoutButton());

    expect(await screen.findByText(/^amount_too_large/)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not round the limit up when the currency has no decimal places", async () => {
    currency.decimals = 0;
    act(() => {
      useCartStore.setState({ discountAmount: 100_000_000, discountType: "fixed" });
    });
    renderPanel();

    fireEvent.click(checkoutButton());

    expect(await screen.findByText("amount_too_large 99,999,999.99")).toBeInTheDocument();
  });

  it("shows the amount limit, not a tip error, when the total without a tip is too large", async () => {
    act(() => {
      useCartStore.setState({
        items: [
          { productId: "p1", name: "Yacht", price: 60_000_000, quantity: 2, notes: "", stock: 10 },
        ],
      });
    });
    renderPanel();

    expect(document.getElementById("tip-error")).toBeNull();
    fireEvent.click(checkoutButton());

    expect(await screen.findByText(/^amount_too_large/)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("ignores a cash amount tendered left in the cart when paying by card", async () => {
    // amountTendered is not reset when the payment method changes, and it is
    // only sent for cash sales.
    act(() => {
      useCartStore.setState({ amountTendered: 200_000_000, paymentMethod: "CARD" });
    });
    fetchMock.mockResolvedValue(Response.json({ sale: { id: "s1" } }, { status: 201 }));
    renderPanel();

    fireEvent.click(checkoutButton());

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string) as Record<string, unknown>;
    expect(body.paymentMethod).toBe("CARD");
    expect(body).not.toHaveProperty("amountTendered");
    expect(screen.queryByText(/^amount_too_large/)).not.toBeInTheDocument();
  });
});
