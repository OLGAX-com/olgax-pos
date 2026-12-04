import { z } from "zod";

export class SaleHttpError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "SaleHttpError";
    this.status = status;
  }
}

export const saleSchema = z
  .object({
    items: z
      .array(
        z.object({
          productId: z.string().min(1),
          name: z.string().optional(),
          price: z.number().min(0).optional(),
          quantity: z.number().int().min(1),
          notes: z.string().optional(),
        })
      )
      .min(1),
    paymentMethod: z.enum(["CASH", "CARD", "OTHER"]).default("CASH"),
    amountTendered: z.number().min(0).optional(),
    paymentLines: z
      .array(
        z.object({
          method: z.enum(["CASH", "CARD", "OTHER"]),
          amount: z.number().min(0),
        })
      )
      .optional(),
    tipAmount: z.number().min(0).default(0),
    taxRate: z.number().min(0).max(1).optional(),
    discountAmount: z.number().min(0).default(0),
    discountType: z.enum(["fixed", "percent"]).default("fixed"),
    note: z.string().optional(),
    customerId: z.string().optional(),
    /** Loyalty points to redeem as discount (0 = no redemption) */
    loyaltyPointsUsed: z.number().int().min(0).default(0),
  })
  .refine((data) => data.discountType !== "percent" || data.discountAmount <= 100, {
    message: "Percentage discount cannot exceed 100%",
    path: ["discountAmount"],
  });

export type SalePayload = z.infer<typeof saleSchema>;

/** Round currency amounts to 2 decimal places. */
export function roundCurrency(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Determine the effective tax rate from BusinessSettings.
 * Overriding the store tax rate requires the ADMIN role.
 */
export function resolveEffectiveTaxRate(
  requestedTaxRate: number | undefined,
  settingsTaxRate: number,
  userRole: string | null | undefined
): number {
  if (requestedTaxRate !== undefined && Math.abs(requestedTaxRate - settingsTaxRate) > 1e-4) {
    if (userRole !== "ADMIN") {
      throw new SaleHttpError("Forbidden: tax rate override requires admin role", 403);
    }
    return requestedTaxRate;
  }
  return settingsTaxRate;
}

export interface PricedSaleItem {
  productId: string;
  name: string;
  price: number;
  quantity: number;
  total: number;
  notes?: string;
}

export interface SaleTotalsInput {
  items: PricedSaleItem[];
  taxRate: number;
  discountAmount: number;
  discountType: "fixed" | "percent";
  tipAmount: number;
  loyaltyDiscount: number;
}

export interface SaleTotalsResult {
  subtotal: number;
  discountValue: number;
  totalDiscount: number;
  taxAmount: number;
  total: number;
}

/**
 * Compute authoritative sale totals bounded so discounts never exceed subtotal
 * and tax/total remain non-negative.
 */
export function computeSaleTotals(input: SaleTotalsInput): SaleTotalsResult {
  const subtotal = roundCurrency(input.items.reduce((sum, i) => sum + i.total, 0));
  const rawDiscount =
    input.discountType === "percent"
      ? (subtotal * input.discountAmount) / 100
      : input.discountAmount;
  const discountValue = roundCurrency(Math.min(subtotal, Math.max(0, rawDiscount)));
  const totalDiscount = roundCurrency(
    Math.min(subtotal, discountValue + Math.max(0, input.loyaltyDiscount))
  );
  const taxableBase = Math.max(0, roundCurrency(subtotal - totalDiscount));
  const taxAmount = roundCurrency(taxableBase * input.taxRate);
  const total = roundCurrency(taxableBase + taxAmount + Math.max(0, input.tipAmount));

  return {
    subtotal,
    discountValue,
    totalDiscount,
    taxAmount,
    total,
  };
}
