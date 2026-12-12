import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SalesTable } from "@/components/sales/sales-table";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: { quantity: number }) =>
    key === "remaining_quantity" ? `Remaining: ${values?.quantity}` : key,
}));

vi.mock("@/contexts/settings-context", () => ({
  useFormatCurrency: () => (amount: number | string) => String(amount),
}));

describe("SalesTable refund details", () => {
  it("shows each item's remaining quantity for partially refunded sales", () => {
    const sale = {
      id: "sale-1",
      createdAt: new Date("2026-12-10T12:00:00.000Z"),
      total: { toString: () => "10.00" },
      discountAmount: { toString: () => "0" },
      taxAmount: { toString: () => "0" },
      paymentMethod: "CASH",
      status: "PARTIALLY_REFUNDED",
      items: [
        {
          id: "item-1",
          name: "Espresso",
          quantity: 2,
          price: { toString: () => "3.50" },
          total: { toString: () => "7.00" },
        },
        {
          id: "item-2",
          name: "Green tea",
          quantity: 1,
          price: { toString: () => "3.00" },
          total: { toString: () => "3.00" },
        },
      ],
      refunds: [
        {
          refundItems: [
            {
              saleItemId: "item-1",
              quantity: 1,
              netAmount: { toString: () => "3.50" },
              taxAmount: { toString: () => "0" },
            },
          ],
        },
      ],
      customer: null,
      user: null,
    };

    render(<SalesTable sales={[sale]} />);
    fireEvent.click(screen.getByText("CASH"));

    expect(screen.getByText("refund: 1 · Remaining: 1")).toBeInTheDocument();
    expect(screen.getByText("refund: 0 · Remaining: 1")).toBeInTheDocument();
  });
});
