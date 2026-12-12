export interface RefundSaleItem {
  id: string;
  name: string;
  productId: string | null;
  quantity: number;
  price: number;
  total: number;
  unitCost?: number | null;
}

export interface RefundHistoryItem {
  saleItemId: string | null;
  quantity: number;
  netAmount: number;
  taxAmount: number;
}

export interface RefundableSaleItem extends RefundSaleItem {
  refundedQuantity: number;
  remainingQuantity: number;
  remainingNetAmount: number;
  remainingTaxAmount: number;
}

export interface RefundSelection {
  saleItemId: string;
  quantity: number;
}

export interface CalculatedRefundLine {
  saleItemId: string;
  productId: string | null;
  name: string;
  quantity: number;
  price: number;
  netAmount: number;
  taxAmount: number;
  unitCost: number | null;
}

export interface CalculatedRefund {
  lines: CalculatedRefundLine[];
  subtotal: number;
  taxAmount: number;
  total: number;
  fullyRefunded: boolean;
}

export type RefundCalculationErrorCode =
  | "DUPLICATE_ITEM"
  | "INVALID_QUANTITY"
  | "ITEM_NOT_FOUND"
  | "QUANTITY_EXCEEDS_REMAINING";

export class RefundCalculationError extends Error {
  constructor(readonly code: RefundCalculationErrorCode) {
    super(code);
    this.name = "RefundCalculationError";
  }
}

export function roundCurrency(amount: number): number {
  if (!Number.isFinite(amount)) {
    throw new RangeError("Refund amounts must be finite numbers");
  }
  return Math.round((amount + Number.EPSILON) * 100) / 100;
}

export function allocateCurrency(amount: number, weights: number[]): number[] {
  const totalCents = Math.round(roundCurrency(amount) * 100);
  if (totalCents < 0) {
    throw new RangeError("Allocated amounts cannot be negative");
  }
  if (weights.some((weight) => !Number.isFinite(weight) || weight < 0)) {
    throw new RangeError("Allocation weights must be finite and non-negative");
  }

  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  if (weights.length === 0 || totalWeight === 0) {
    return weights.map(() => 0);
  }

  const shares = weights.map((weight, index) => {
    const exactCents = (totalCents * weight) / totalWeight;
    const cents = Math.floor(exactCents);
    return { index, cents, remainder: exactCents - cents };
  });
  let remainderCents = totalCents - shares.reduce((sum, share) => sum + share.cents, 0);

  for (const share of [...shares].sort((a, b) => b.remainder - a.remainder || a.index - b.index)) {
    if (remainderCents === 0) break;
    shares[share.index].cents += 1;
    remainderCents -= 1;
  }

  return shares.map((share) => share.cents / 100);
}

export function calculateRefundableItems(
  items: RefundSaleItem[],
  discountAmount: number,
  taxAmount: number,
  history: RefundHistoryItem[]
): RefundableSaleItem[] {
  const itemTotals = items.map((item) => roundCurrency(item.total));
  const subtotal = roundCurrency(itemTotals.reduce((sum, total) => sum + total, 0));
  const boundedDiscount = Math.min(roundCurrency(discountAmount), subtotal);
  const discountShares = allocateCurrency(boundedDiscount, itemTotals);
  const netTotals = itemTotals.map((total, index) =>
    roundCurrency(Math.max(0, total - discountShares[index]))
  );
  const taxShares = allocateCurrency(roundCurrency(taxAmount), netTotals);
  const refunded = new Map<string, { quantity: number; net: number; tax: number }>();

  for (const record of history) {
    if (!record.saleItemId) continue;
    const existing = refunded.get(record.saleItemId) ?? { quantity: 0, net: 0, tax: 0 };
    existing.quantity += record.quantity;
    existing.net = roundCurrency(existing.net + record.netAmount);
    existing.tax = roundCurrency(existing.tax + record.taxAmount);
    refunded.set(record.saleItemId, existing);
  }

  return items.map((item, index) => {
    const previous = refunded.get(item.id) ?? { quantity: 0, net: 0, tax: 0 };
    const refundedQuantity = Math.min(item.quantity, Math.max(0, previous.quantity));

    return {
      ...item,
      refundedQuantity,
      remainingQuantity: item.quantity - refundedQuantity,
      remainingNetAmount: roundCurrency(Math.max(0, netTotals[index] - previous.net)),
      remainingTaxAmount: roundCurrency(Math.max(0, taxShares[index] - previous.tax)),
    };
  });
}

export function calculateRefund(
  refundableItems: RefundableSaleItem[],
  selection: RefundSelection[]
): CalculatedRefund {
  const requested = new Map<string, number>();

  for (const item of selection) {
    if (requested.has(item.saleItemId)) {
      throw new RefundCalculationError("DUPLICATE_ITEM");
    }
    if (!Number.isInteger(item.quantity) || item.quantity < 1) {
      throw new RefundCalculationError("INVALID_QUANTITY");
    }
    requested.set(item.saleItemId, item.quantity);
  }

  const itemsById = new Map(refundableItems.map((item) => [item.id, item]));
  const lines = selection.map((item) => {
    const refundableItem = itemsById.get(item.saleItemId);
    if (!refundableItem) {
      throw new RefundCalculationError("ITEM_NOT_FOUND");
    }
    if (item.quantity > refundableItem.remainingQuantity) {
      throw new RefundCalculationError("QUANTITY_EXCEEDS_REMAINING");
    }

    const refundFraction = item.quantity / refundableItem.remainingQuantity;
    const netAmount =
      item.quantity === refundableItem.remainingQuantity
        ? refundableItem.remainingNetAmount
        : roundCurrency(refundableItem.remainingNetAmount * refundFraction);
    const taxAmount =
      item.quantity === refundableItem.remainingQuantity
        ? refundableItem.remainingTaxAmount
        : roundCurrency(refundableItem.remainingTaxAmount * refundFraction);

    return {
      saleItemId: refundableItem.id,
      productId: refundableItem.productId,
      name: refundableItem.name,
      quantity: item.quantity,
      price: refundableItem.price,
      netAmount,
      taxAmount,
      unitCost: refundableItem.unitCost ?? null,
    };
  });

  const subtotal = roundCurrency(lines.reduce((sum, line) => sum + line.netAmount, 0));
  const taxAmount = roundCurrency(lines.reduce((sum, line) => sum + line.taxAmount, 0));
  const totalRequested = new Map(selection.map((item) => [item.saleItemId, item.quantity]));
  const fullyRefunded = refundableItems.every(
    (item) => item.remainingQuantity === 0 || totalRequested.get(item.id) === item.remainingQuantity
  );

  return {
    lines,
    subtotal,
    taxAmount,
    total: roundCurrency(subtotal + taxAmount),
    fullyRefunded,
  };
}
