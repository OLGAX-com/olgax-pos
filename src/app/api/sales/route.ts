import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { pluginRegistry } from "@/lib/plugins";
import { serialize } from "@/lib/serialize";
import {
  AMOUNT_TOO_LARGE_CODE,
  AMOUNT_TOO_LARGE_MESSAGE,
  computeSaleTotals,
  isAmountTooLargeError,
  resolveEffectiveTaxRate,
  roundCurrency,
  SaleHttpError,
  saleSchema,
  summarizeSplitPayment,
  validateAmountLimits,
  validatePaymentCoverage,
  type PricedSaleItem,
  type UpdatedCartItemPrice,
} from "@/lib/sale-pricing";

export async function POST(req: NextRequest) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();
  const parsed = saleSchema.safeParse(body);
  if (!parsed.success) {
    if (isAmountTooLargeError(parsed.error)) {
      return NextResponse.json(
        {
          error: AMOUNT_TOO_LARGE_MESSAGE,
          code: AMOUNT_TOO_LARGE_CODE,
          details: parsed.error.flatten(),
        },
        { status: 400 }
      );
    }
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const {
    items,
    paymentMethod,
    amountTendered,
    paymentLines,
    tipAmount,
    taxRate,
    discountAmount,
    discountType,
    note,
    customerId,
    loyaltyPointsUsed,
  } = parsed.data;

  // Derive primary paymentMethod from largest split-tender line (if split mode)
  const effectiveMethod =
    paymentLines && paymentLines.length > 0
      ? paymentLines.reduce((a, b) => (a.amount >= b.amount ? a : b)).method
      : paymentMethod;

  let txResult: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    created: any;
    appliedLoyaltyPoints: number;
  };
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    txResult = await prisma.$transaction(async (tx: any) => {
      // Look up authoritative product prices inside the transaction
      const productIds = [...new Set(items.map((i) => i.productId))];
      const dbProducts: Array<{
        id: string;
        name: string;
        price: { toString(): string };
        cost: { toString(): string } | null;
      }> = await tx.product.findMany({
        where: { id: { in: productIds }, active: true },
        select: { id: true, name: true, price: true, cost: true },
      });
      const productMap = new Map(dbProducts.map((p) => [p.id, p]));

      const changedItems: UpdatedCartItemPrice[] = [];
      const pricedItems: PricedSaleItem[] = items.map((item) => {
        const product = productMap.get(item.productId);
        if (!product) {
          throw new SaleHttpError(`Product not found or inactive: ${item.productId}`, 400);
        }
        const unitPrice = Number(product.price.toString());
        if (!Number.isFinite(unitPrice) || unitPrice < 0) {
          throw new SaleHttpError(`Invalid catalog price for product: ${product.id}`, 400);
        }
        if (item.price !== undefined && item.price !== unitPrice) {
          changedItems.push({
            productId: product.id,
            name: product.name,
            price: unitPrice,
            submittedPrice: item.price,
          });
        }
        return {
          productId: product.id,
          name: product.name,
          price: unitPrice,
          quantity: item.quantity,
          total: roundCurrency(unitPrice * item.quantity),
          notes: item.notes,
        };
      });

      if (changedItems.length > 0) {
        throw new SaleHttpError(
          "One or more item prices changed since being added to the cart",
          409,
          { code: "PRICE_CHANGED", updatedItems: changedItems }
        );
      }

      // Look up authoritative BusinessSettings (tax rate + loyalty config)
      const settings = await tx.businessSettings.findUnique({
        where: { id: "singleton" },
      });
      const settingsTaxRate = settings ? parseFloat(settings.taxRate.toString()) : 0;
      const effectiveTaxRate = resolveEffectiveTaxRate(taxRate, settingsTaxRate, session.user.role);

      let loyaltySettings: {
        enabled: boolean;
        earnRate: number;
        redeemValue: number;
      } | null = null;
      if (settings?.loyaltyEnabled) {
        loyaltySettings = {
          enabled: true,
          earnRate: parseFloat(settings.loyaltyEarnRate.toString()),
          redeemValue: parseFloat(settings.loyaltyRedeemValue.toString()),
        };
      }

      if (loyaltyPointsUsed > 0 && (!customerId || !loyaltySettings?.enabled)) {
        throw new SaleHttpError(
          "Loyalty redemption requires an enabled loyalty program and customer",
          400
        );
      }

      if (customerId) {
        const customer = await tx.customer.findUnique({
          where: { id: customerId },
          select: { id: true, loyaltyPoints: true },
        });
        if (!customer) {
          throw new SaleHttpError("Customer not found", 400);
        }
        if (loyaltyPointsUsed > customer.loyaltyPoints) {
          throw new SaleHttpError("Insufficient loyalty points", 400);
        }
      }

      const loyaltyDiscount =
        loyaltySettings && loyaltyPointsUsed > 0 && loyaltySettings.redeemValue > 0
          ? loyaltyPointsUsed / loyaltySettings.redeemValue
          : 0;

      const {
        subtotal,
        discountValue,
        totalDiscount,
        taxAmount: taxAmt,
        tipValid,
        tipLimit,
        total,
      } = computeSaleTotals({
        items: pricedItems,
        taxRate: effectiveTaxRate,
        discountAmount,
        discountType,
        tipAmount: tipAmount ?? 0,
        loyaltyDiscount,
      });

      // Sale and SaleItem amounts are Decimal(10, 2) columns. The discount is
      // at most the subtotal, tax at most the total and change at most the
      // amount paid, so bounding these also bounds the rest.
      const paidTotal = paymentLines
        ? summarizeSplitPayment(paymentLines, total).paidTotal
        : (amountTendered ?? 0);
      validateAmountLimits([...pricedItems.map((i) => i.total), subtotal, total, paidTotal]);

      if (!tipValid) {
        throw new SaleHttpError(
          `Enter a tip between 0 and ${tipLimit.toFixed(2)} with at most two decimal places.`,
          400
        );
      }

      const appliedLoyaltyDiscount = Math.max(0, roundCurrency(totalDiscount - discountValue));
      const appliedLoyaltyPoints =
        loyaltySettings && loyaltyPointsUsed > 0 && appliedLoyaltyDiscount > 0
          ? Math.min(
              loyaltyPointsUsed,
              Math.round(appliedLoyaltyDiscount * loyaltySettings.redeemValue)
            )
          : 0;

      const splitPayment = validatePaymentCoverage({
        paymentMethod: effectiveMethod,
        amountTendered,
        paymentLines,
        total,
      });

      const cashChangeDue =
        !splitPayment && effectiveMethod === "CASH"
          ? roundCurrency(Math.max(0, (amountTendered ?? 0) - total))
          : undefined;

      const created = await tx.sale.create({
        data: {
          userId: session.user.id,
          customerId: customerId || undefined,
          subtotal,
          taxRate: effectiveTaxRate,
          taxAmount: taxAmt,
          discountAmount: totalDiscount,
          tipAmount: tipAmount ?? 0,
          total,
          paymentMethod: effectiveMethod,
          paymentLines: splitPayment ? paymentLines : undefined,
          amountTendered: splitPayment?.paidTotal ?? amountTendered,
          changeDue: splitPayment?.changeDue ?? cashChangeDue,
          notes: note,
          items: {
            create: pricedItems.map((i) => {
              const cost = productMap.get(i.productId)?.cost;
              return {
                productId: i.productId,
                name: i.name,
                price: i.price,
                unitCost: cost == null ? null : parseFloat(cost.toString()),
                quantity: i.quantity,
                total: i.total,
                notes: i.notes ?? undefined,
              };
            }),
          },
        },
        include: { items: true },
      });

      // Decrement stock
      for (const item of pricedItems) {
        await tx.product.update({
          where: { id: item.productId },
          data: { stock: { decrement: item.quantity } },
        });
      }

      // Loyalty points: deduct redeemed, award earned
      if (customerId && loyaltySettings?.enabled) {
        const earnedPoints = Math.floor(total * loyaltySettings.earnRate);
        type LogEntry = {
          customerId: string;
          saleId: string;
          delta: number;
          type: "EARN" | "REDEEM" | "ADJUST";
          note: string;
        };
        const logs: LogEntry[] = [];

        if (appliedLoyaltyPoints > 0) {
          const updated = await tx.customer.updateMany({
            where: {
              id: customerId,
              loyaltyPoints: { gte: appliedLoyaltyPoints },
            },
            data: { loyaltyPoints: { decrement: appliedLoyaltyPoints } },
          });
          if (updated.count === 0) {
            throw new SaleHttpError("Insufficient loyalty points", 400);
          }
          logs.push({
            customerId,
            saleId: created.id,
            delta: -appliedLoyaltyPoints,
            type: "REDEEM" as const,
            note: `Redeemed ${appliedLoyaltyPoints} pts`,
          });
        }
        if (earnedPoints > 0) {
          await tx.customer.update({
            where: { id: customerId },
            data: { loyaltyPoints: { increment: earnedPoints } },
          });
          logs.push({
            customerId,
            saleId: created.id,
            delta: earnedPoints,
            type: "EARN" as const,
            note: `Earned on sale`,
          });
        }
        for (const log of logs) {
          await tx.loyaltyLog.create({ data: log });
        }
      }

      return { created, appliedLoyaltyPoints };
    });
  } catch (err) {
    if (err instanceof SaleHttpError) {
      return NextResponse.json(
        { error: err.message, ...(err.details ?? {}) },
        { status: err.status }
      );
    }
    throw err;
  }

  const { created: sale, appliedLoyaltyPoints } = txResult;

  // Fire plugin hook (non-blocking — errors are caught inside fire())
  pluginRegistry
    .fire("onSaleComplete", {
      saleId: sale.id,
      total: parseFloat(sale.total.toString()),
      taxAmount: parseFloat(sale.taxAmount?.toString() ?? "0"),
      tipAmount: parseFloat(sale.tipAmount?.toString() ?? "0"),
      items: sale.items.map(
        (i: {
          productId: string | null;
          name: string;
          quantity: number;
          price: { toString(): string };
        }) => ({
          productId: i.productId,
          name: i.name,
          quantity: i.quantity,
          price: parseFloat(i.price.toString()),
        })
      ),
      customerId: sale.customerId ?? null,
      paymentMethod: sale.paymentMethod,
      loyaltyPointsUsed: appliedLoyaltyPoints,
    })
    .catch(() => {
      /* handled inside fire() */
    });

  return NextResponse.json({ sale: serialize(sale) }, { status: 201 });
}
