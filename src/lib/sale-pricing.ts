import { z } from "zod";

export class SaleHttpError extends Error {
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(message: string, status: number, details?: Record<string, unknown>) {
    super(message);
    this.name = "SaleHttpError";
    this.status = status;
    this.details = details;
  }
}

/**
 * Largest money amount the database can store. Sale and SaleItem money
 * amounts are `Decimal(10, 2)` columns in prisma/schema.prisma: 10 digits in
 * total with 2 after the decimal point, so at most 99,999,999.99. Larger
 * values make the insert fail with a numeric overflow.
 */
export const MAX_MONEY_AMOUNT = 99_999_999.99;

/** Error code returned by the sale API when an amount exceeds MAX_MONEY_AMOUNT. */
export const AMOUNT_TOO_LARGE_CODE = "AMOUNT_TOO_LARGE";

/**
 * MAX_MONEY_AMOUNT written with both decimal places, for messages. Formatting
 * it with a currency that has fewer decimals would round it up to 100,000,000.
 */
export const MAX_MONEY_AMOUNT_LABEL = "99,999,999.99";

export const AMOUNT_TOO_LARGE_MESSAGE = `Amount exceeds the maximum allowed value of ${MAX_MONEY_AMOUNT_LABEL}`;

const moneyAmount = () => z.number().min(0).max(MAX_MONEY_AMOUNT, AMOUNT_TOO_LARGE_MESSAGE);

export interface UpdatedCartItemPrice {
  productId: string;
  name: string;
  price: number;
  submittedPrice: number;
}

export const saleSchema = z
  .object({
    items: z
      .array(
        z.object({
          productId: z.string().min(1),
          name: z.string().optional(),
          price: moneyAmount().optional(),
          quantity: z.number().int().min(1),
          notes: z.string().optional(),
        })
      )
      .min(1),
    paymentMethod: z.enum(["CASH", "CARD", "OTHER"]).default("CASH"),
    amountTendered: moneyAmount().optional(),
    paymentLines: z
      .array(
        z.object({
          method: z.enum(["CASH", "CARD", "OTHER"]),
          amount: moneyAmount().transform(roundCurrency),
        })
      )
      .optional(),
    tipAmount: moneyAmount().default(0),
    taxRate: z.number().min(0).max(1).optional(),
    discountAmount: moneyAmount().default(0),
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

/** True when sale validation failed because an amount exceeds MAX_MONEY_AMOUNT. */
export function isAmountTooLargeError(error: z.ZodError): boolean {
  return error.issues.some((issue) => issue.message === AMOUNT_TOO_LARGE_MESSAGE);
}

/**
 * Reject a sale whose computed or derived amounts (line totals, subtotal,
 * total, amount paid) cannot be stored in a `Decimal(10, 2)` column.
 */
export function validateAmountLimits(amounts: number[]): void {
  if (amounts.some((amount) => !Number.isFinite(amount) || Math.abs(amount) > MAX_MONEY_AMOUNT)) {
    throw new SaleHttpError(AMOUNT_TOO_LARGE_MESSAGE, 400, { code: AMOUNT_TOO_LARGE_CODE });
  }
}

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
  tipLimit: number;
  tipValid: boolean;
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
  // Tips may match the merchandise subtotal, subject to the sale's DECIMAL(10,2) limit.
  const beforeTip = roundCurrency(taxableBase + taxAmount);
  const tipLimit = Math.max(0, Math.min(subtotal, roundCurrency(MAX_MONEY_AMOUNT - beforeTip)));
  const tipValid =
    Number.isFinite(input.tipAmount) &&
    input.tipAmount >= 0 &&
    input.tipAmount <= tipLimit &&
    roundCurrency(input.tipAmount) === input.tipAmount;
  const total = roundCurrency(beforeTip + (tipValid ? input.tipAmount : 0));

  return {
    tipLimit,
    tipValid,
    subtotal,
    discountValue,
    totalDiscount,
    taxAmount,
    total,
  };
}

type PaymentLine = NonNullable<SalePayload["paymentLines"]>[number];

export function summarizeSplitPayment(paymentLines: PaymentLine[], total: number) {
  let paid = 0;
  let nonCashPaid = 0;
  for (const line of paymentLines) {
    const amount = roundCurrency(line.amount);
    paid += amount;
    if (line.method !== "CASH") nonCashPaid += amount;
  }

  const roundedTotal = roundCurrency(total);
  const paidTotal = roundCurrency(paid);
  const balance = roundCurrency(roundedTotal - paidTotal);
  const nonCashOverpayment = Math.max(0, roundCurrency(nonCashPaid - roundedTotal));
  return {
    paidTotal,
    remaining: Math.max(0, balance),
    nonCashOverpayment,
    changeDue: nonCashOverpayment > 0 ? 0 : Math.max(0, -balance),
  };
}

export interface PaymentCoverageInput {
  paymentMethod: SalePayload["paymentMethod"];
  amountTendered?: number;
  paymentLines?: PaymentLine[];
  total: number;
}

/**
 * Validate coverage against the authoritative total and allow change from cash only.
 */
export function validatePaymentCoverage(input: PaymentCoverageInput) {
  if (input.paymentLines && input.paymentLines.length > 0) {
    const split = summarizeSplitPayment(input.paymentLines, input.total);
    if (split.remaining > 0) {
      throw new SaleHttpError("Insufficient payment amount for split tender", 400);
    }
    if (split.nonCashOverpayment > 0) {
      throw new SaleHttpError("Non-cash payments cannot exceed the sale total", 400);
    }
    return split;
  }

  if (input.paymentMethod === "CASH") {
    const tendered = input.amountTendered !== undefined ? roundCurrency(input.amountTendered) : 0;
    if (input.amountTendered === undefined || tendered + 0.005 < input.total) {
      throw new SaleHttpError("Insufficient cash tendered", 400);
    }
  }
}
