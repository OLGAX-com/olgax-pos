import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { PaymentPanel } from "@/components/pos/payment-panel";
import { useCartStore } from "@/store/cart";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => (key === "checkout" ? "Charge" : key),
}));

vi.mock("@/contexts/settings-context", () => ({
  useFormatCurrency: () => (amount: number) => `$${amount.toFixed(2)}`,
}));

describe("POS split payments", () => {
  beforeEach(() => {
    const cart = useCartStore.getState();
    cart.clearCart();
    cart.setPaymentMethod("CASH");
    cart.addItem({ productId: "coffee", name: "Coffee", price: 10, stock: 5 });
  });

  afterEach(() => {
    cleanup();
    useCartStore.getState().clearCart();
  });

  it("blocks non-cash overpayment and shows change once the excess can come from cash", () => {
    render(<PaymentPanel taxRate={0} onClear={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Split" }));
    fireEvent.change(screen.getByRole("spinbutton", { name: "CARD" }), { target: { value: "10" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: "OTHER" }), {
      target: { value: "10" },
    });

    const charge = screen.getByRole("button", { name: "Charge $10.00" });
    expect(screen.getByText("Tendered: $30.00")).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("Reduce non-cash payments by $10.00");
    expect(screen.queryByText(/^Change:/)).toBeNull();
    expect(charge).toBeDisabled();

    fireEvent.change(screen.getByRole("spinbutton", { name: "OTHER" }), { target: { value: "" } });

    expect(screen.getByText("Tendered: $20.00")).toBeVisible();
    expect(screen.getByText("Change: $10.00")).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(charge).toBeEnabled();
  });
});
