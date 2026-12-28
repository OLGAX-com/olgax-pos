import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { PaymentPanel } from "@/components/pos/payment-panel";
import { useCartStore } from "@/store/cart";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock("@/contexts/settings-context", () => ({
  useFormatCurrency: () => (amount: number | string) => Number(amount).toFixed(2),
}));

const coffee = { productId: "p-coffee", name: "Coffee", price: 50, stock: 10 };
const bagel = { productId: "p-bagel", name: "Bagel", price: 50, stock: 10 };

function renderPanel() {
  return render(<PaymentPanel taxRate={0} onClear={() => {}} />);
}

beforeEach(() => {
  act(() => {
    useCartStore.getState().clearCart();
    useCartStore.getState().addItem(coffee);
    useCartStore.getState().addItem(bagel);
  });
});

afterEach(() => {
  cleanup();
  act(() => {
    useCartStore.getState().clearCart();
  });
});

describe("PaymentPanel tip", () => {
  it("accepts the subtotal limit, blocks excessive tips and recovers after correction", () => {
    renderPanel();
    const input = screen.getByPlaceholderText("Custom");
    const checkout = screen.getByRole("button", { name: /checkout/ });
    fireEvent.click(screen.getByRole("button", { name: "CARD" }));
    fireEvent.change(input, { target: { value: "100" } });
    expect(checkout).toBeEnabled();
    expect(checkout).toHaveTextContent("checkout 200.00");

    for (const value of ["100.01", "2525252", "-1", "0.001", "1e999"]) {
      fireEvent.change(input, { target: { value } });
      expect(screen.getByRole("alert")).toHaveTextContent("100.00");
      expect(checkout).toBeDisabled();
      expect(useCartStore.getState().total(0)).toBe(100);
    }
    fireEvent.change(input, { target: { value: "7.50" } });
    expect(checkout).toBeEnabled();
    expect(checkout).toHaveTextContent("checkout 107.50");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("revalidates a custom tip when the subtotal falls and allows a preset instead", () => {
    renderPanel();
    fireEvent.change(screen.getByPlaceholderText("Custom"), { target: { value: "75" } });
    act(() => useCartStore.getState().removeItem(bagel.productId));
    expect(screen.getByRole("button", { name: /checkout/ })).toBeDisabled();
    expect(useCartStore.getState().total(0)).toBe(50);
    fireEvent.click(screen.getByRole("button", { name: "10%" }));
    expect(screen.getByRole("button", { name: "checkout 55.00" })).toBeEnabled();
  });

  it("keeps the selected tip percentage when items are added (#67)", () => {
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "10%" }));
    expect(useCartStore.getState().tipAmount).toBeCloseTo(10);

    act(() => {
      useCartStore.getState().addItem(coffee);
      useCartStore.getState().addItem(bagel);
    });

    expect(screen.getByRole("button", { name: "10%" })).toHaveClass("border-primary");
    expect(useCartStore.getState().tipAmount).toBeCloseTo(20);
  });

  it("recomputes the tip from the selected percentage when items are removed (#68)", () => {
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "20%" }));
    expect(useCartStore.getState().tipAmount).toBeCloseTo(20);

    act(() => {
      useCartStore.getState().removeItem(bagel.productId);
    });

    expect(screen.getByRole("button", { name: "20%" })).toHaveClass("border-primary");
    expect(useCartStore.getState().tipAmount).toBeCloseTo(10);
  });

  it("keeps a custom fixed tip amount when the cart changes", () => {
    renderPanel();
    fireEvent.change(screen.getByPlaceholderText("Custom"), { target: { value: "7" } });
    expect(useCartStore.getState().tipAmount).toBe(7);

    act(() => {
      useCartStore.getState().addItem(coffee);
    });

    expect(useCartStore.getState().tipAmount).toBe(7);
  });
});
