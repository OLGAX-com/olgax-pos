import { describe, expect, it } from "vitest";
import {
  allocateCurrency,
  calculateRefund,
  calculateRefundableItems,
  RefundCalculationError,
  type RefundSaleItem,
} from "@/lib/refund-calculations";

const saleItems: RefundSaleItem[] = [
  {
    id: "sale-item-1",
    name: "Espresso",
    productId: "product-1",
    quantity: 1,
    price: 3.5,
    total: 3.5,
    unitCost: 0.5,
  },
  {
    id: "sale-item-2",
    name: "Green Tea",
    productId: "product-2",
    quantity: 1,
    price: 3,
    total: 3,
    unitCost: 0.75,
  },
];

describe("allocateCurrency", () => {
  it("allocates every cent without producing negative shares", () => {
    const shares = allocateCurrency(
      0.5,
      Array.from({ length: 100 }, () => 1)
    );

    expect(Math.round(shares.reduce((sum, share) => sum + share, 0) * 100)).toBe(50);
    expect(shares.every((share) => share >= 0)).toBe(true);
  });

  it("returns zero shares when there is no allocation weight", () => {
    expect(allocateCurrency(4, [0, 0])).toEqual([0, 0]);
  });
});

describe("calculateRefundableItems", () => {
  it("allocates sale tax proportionally to item amounts", () => {
    const refundable = calculateRefundableItems(saleItems, 0, 0.65, []);
    const refund = calculateRefund(refundable, [{ saleItemId: "sale-item-1", quantity: 1 }]);

    expect(refund).toMatchObject({
      subtotal: 3.5,
      taxAmount: 0.35,
      total: 3.85,
      fullyRefunded: false,
    });
  });

  it("accounts for discounts and preserves exact totals across sequential quantity refunds", () => {
    const item: RefundSaleItem = {
      id: "sale-item-3",
      name: "Coffee",
      productId: "product-3",
      quantity: 3,
      price: 10,
      total: 30,
    };
    const original = calculateRefundableItems([item], 1, 2.9, []);
    const first = calculateRefund(original, [{ saleItemId: item.id, quantity: 1 }]);
    const afterFirst = calculateRefundableItems([item], 1, 2.9, [
      {
        saleItemId: item.id,
        quantity: 1,
        netAmount: first.subtotal,
        taxAmount: first.taxAmount,
      },
    ]);
    const second = calculateRefund(afterFirst, [{ saleItemId: item.id, quantity: 1 }]);
    const afterSecond = calculateRefundableItems([item], 1, 2.9, [
      {
        saleItemId: item.id,
        quantity: 2,
        netAmount: first.subtotal + second.subtotal,
        taxAmount: first.taxAmount + second.taxAmount,
      },
    ]);
    const final = calculateRefund(afterSecond, [{ saleItemId: item.id, quantity: 1 }]);

    expect(first.subtotal + second.subtotal + final.subtotal).toBe(29);
    expect(first.taxAmount + second.taxAmount + final.taxAmount).toBe(2.9);
    expect(final.fullyRefunded).toBe(true);
  });

  it("tracks previously refunded quantities and remaining refundable amounts", () => {
    const refundable = calculateRefundableItems(saleItems, 0, 0.65, [
      {
        saleItemId: "sale-item-1",
        quantity: 1,
        netAmount: 3.5,
        taxAmount: 0.35,
      },
    ]);

    expect(refundable[0]).toMatchObject({
      refundedQuantity: 1,
      remainingQuantity: 0,
      remainingNetAmount: 0,
      remainingTaxAmount: 0,
    });
    expect(refundable[1].remainingQuantity).toBe(1);
  });

  it("rejects quantities exceeding the remaining amount", () => {
    const refundable = calculateRefundableItems(saleItems, 0, 0.65, [
      {
        saleItemId: "sale-item-1",
        quantity: 1,
        netAmount: 3.5,
        taxAmount: 0.35,
      },
    ]);

    expect(() =>
      calculateRefund(refundable, [{ saleItemId: "sale-item-1", quantity: 1 }])
    ).toThrowError(new RefundCalculationError("QUANTITY_EXCEEDS_REMAINING"));
  });

  it("rejects duplicate, unknown, and non-integer selections", () => {
    const refundable = calculateRefundableItems(saleItems, 0, 0.65, []);

    expect(() =>
      calculateRefund(refundable, [
        { saleItemId: "sale-item-1", quantity: 1 },
        { saleItemId: "sale-item-1", quantity: 1 },
      ])
    ).toThrowError(new RefundCalculationError("DUPLICATE_ITEM"));
    expect(() =>
      calculateRefund(refundable, [{ saleItemId: "unknown", quantity: 1 }])
    ).toThrowError(new RefundCalculationError("ITEM_NOT_FOUND"));
    expect(() =>
      calculateRefund(refundable, [{ saleItemId: "sale-item-1", quantity: 0.5 }])
    ).toThrowError(new RefundCalculationError("INVALID_QUANTITY"));
  });
});
