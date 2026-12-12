import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { PaymentPanel } from "@/components/pos/payment-panel";
import { useCartStore } from "@/store/cart";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

vi.mock("@/contexts/settings-context", () => ({
  useFormatCurrency: () => (value: number) => value.toFixed(2),
}));

const DEFAULT_TAX_RATE = 0.1;

function openTaxOverride() {
  render(<PaymentPanel taxRate={DEFAULT_TAX_RATE} onClear={() => {}} />);
  fireEvent.click(screen.getByTitle("Edit tax rate"));
  return screen.getByPlaceholderText(String(DEFAULT_TAX_RATE * 100));
}

beforeEach(() => {
  useCartStore.getState().clearCart();
  useCartStore.setState({
    items: [{ productId: "p1", name: "Coffee", price: 100, quantity: 1, notes: "", stock: 10 }],
  });
});

afterEach(() => {
  cleanup();
  useCartStore.getState().clearCart();
});

describe("PaymentPanel tax rate override", () => {
  it.each(["-50", "-150", "150"])(
    "ignores an out-of-range rate of %s percent submitted with Enter",
    (value) => {
      const input = openTaxOverride();
      fireEvent.change(input, { target: { value } });
      fireEvent.keyDown(input, { key: "Enter" });

      expect(input).toBeInvalid();
      expect(useCartStore.getState().taxRate).toBeNull();
      expect(useCartStore.getState().total(DEFAULT_TAX_RATE)).toBeCloseTo(110);
    }
  );

  it.each(["-50", "-150", "150"])(
    "ignores an out-of-range rate of %s percent submitted with Set",
    (value) => {
      const input = openTaxOverride();
      fireEvent.change(input, { target: { value } });
      fireEvent.click(screen.getByRole("button", { name: "Set" }));

      expect(useCartStore.getState().taxRate).toBeNull();
      expect(useCartStore.getState().total(DEFAULT_TAX_RATE)).toBeCloseTo(110);
    }
  );

  it("applies a rate between 0 and 100", () => {
    const input = openTaxOverride();
    fireEvent.change(input, { target: { value: "5" } });
    expect(input).toBeValid();
    fireEvent.keyDown(input, { key: "Enter" });

    expect(useCartStore.getState().taxRate).toBeCloseTo(0.05);
    expect(useCartStore.getState().total(DEFAULT_TAX_RATE)).toBeCloseTo(105);
  });

  it("accepts and applies a fractional rate", () => {
    const input = openTaxOverride();
    fireEvent.change(input, { target: { value: "7.5" } });
    expect(input).toBeValid();
    fireEvent.click(screen.getByRole("button", { name: "Set" }));

    expect(useCartStore.getState().taxRate).toBeCloseTo(0.075);
    expect(useCartStore.getState().total(DEFAULT_TAX_RATE)).toBeCloseTo(107.5);
  });
});
