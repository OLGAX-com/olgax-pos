import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import {
  calculateRefund,
  calculateRefundableItems,
  RefundCalculationError,
  type RefundCalculationErrorCode,
} from "@/lib/refund-calculations";

const refundSchema = z
  .object({
    reason: z.string().trim().max(500).optional(),
    restoreStock: z.boolean().default(true),
    items: z
      .array(
        z
          .object({
            saleItemId: z.string().min(1),
            quantity: z.number().int().min(1),
          })
          .strict()
      )
      .min(1),
  })
  .strict();

const calculationErrors: Record<RefundCalculationErrorCode, string> = {
  DUPLICATE_ITEM: "Each sale item can only be selected once per refund",
  INVALID_QUANTITY: "Refund quantities must be positive whole numbers",
  ITEM_NOT_FOUND: "One or more sale items were not found",
  QUANTITY_EXCEEDS_REMAINING: "Refund quantity exceeds the remaining quantity",
};

class RefundRequestError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409
  ) {
    super(message);
    this.name = "RefundRequestError";
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session || session.user.role !== "ADMIN") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id: saleId } = await params;
  let body: unknown;
  try {
    body = await req.json();
  } catch (error) {
    if (error instanceof SyntaxError) {
      return NextResponse.json({ error: "Invalid JSON request body" }, { status: 400 });
    }
    throw error;
  }

  const parsed = refundSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  try {
    const refund = await prisma.$transaction(async (tx) => {
      const lock = await tx.sale.updateMany({
        where: {
          id: saleId,
          status: { in: ["COMPLETED", "PARTIALLY_REFUNDED"] },
        },
        data: { status: "PARTIALLY_REFUNDED" },
      });

      if (lock.count === 0) {
        const existingSale = await tx.sale.findUnique({
          where: { id: saleId },
          select: { id: true },
        });
        throw new RefundRequestError(
          existingSale ? "Sale is not refundable" : "Sale not found",
          existingSale ? 400 : 404
        );
      }

      const sale = await tx.sale.findUnique({
        where: { id: saleId },
        include: {
          items: true,
          loyaltyLogs: { select: { type: true, delta: true, note: true } },
          refunds: {
            select: {
              refundItems: {
                select: {
                  saleItemId: true,
                  quantity: true,
                  netAmount: true,
                  taxAmount: true,
                },
              },
            },
          },
        },
      });
      if (!sale) {
        throw new RefundRequestError("Sale not found", 404);
      }

      const refundableItems = calculateRefundableItems(
        sale.items.map((item) => ({
          id: item.id,
          name: item.name,
          productId: item.productId,
          quantity: item.quantity,
          price: Number(item.price),
          total: Number(item.total),
          unitCost: item.unitCost == null ? null : Number(item.unitCost),
        })),
        Number(sale.discountAmount),
        Number(sale.taxAmount),
        sale.refunds.flatMap((refund) =>
          refund.refundItems.map((item) => ({
            saleItemId: item.saleItemId,
            quantity: item.quantity,
            netAmount: Number(item.netAmount),
            taxAmount: Number(item.taxAmount),
          }))
        )
      );
      const calculation = calculateRefund(refundableItems, parsed.data.items);

      if (parsed.data.restoreStock && calculation.lines.some((item) => !item.productId)) {
        throw new RefundRequestError(
          "Cannot restore stock for a product that is no longer in the catalog",
          409
        );
      }

      const normalizedItems = calculation.lines.map((item) => ({
        saleItemId: item.saleItemId,
        productId: item.productId,
        name: item.name,
        quantity: item.quantity,
        price: item.price,
        netAmount: item.netAmount,
        taxAmount: item.taxAmount,
      }));

      const createdRefund = await tx.refund.create({
        data: {
          saleId,
          userId: session.user.id,
          amount: calculation.total,
          taxAmount: calculation.taxAmount,
          reason: parsed.data.reason || null,
          items: normalizedItems,
          restoreStock: parsed.data.restoreStock,
          refundItems: {
            create: calculation.lines.map((item) => ({
              saleItemId: item.saleItemId,
              productId: item.productId,
              name: item.name,
              quantity: item.quantity,
              unitPrice: item.price,
              netAmount: item.netAmount,
              taxAmount: item.taxAmount,
              unitCost: item.unitCost,
            })),
          },
        },
        include: { refundItems: true },
      });

      if (parsed.data.restoreStock) {
        for (const item of calculation.lines) {
          if (!item.productId) {
            throw new RefundRequestError(
              "Cannot restore stock for a product that is no longer in the catalog",
              409
            );
          }
          const updated = await tx.product.updateMany({
            where: { id: item.productId },
            data: { stock: { increment: item.quantity } },
          });
          if (updated.count !== 1) {
            throw new RefundRequestError(
              "Cannot restore stock for a product that is no longer in the catalog",
              409
            );
          }
          await tx.stockAdjustment.create({
            data: {
              productId: item.productId,
              userId: session.user.id,
              delta: item.quantity,
              reason: "CORRECTION",
              note: `Refund ${createdRefund.id}`,
            },
          });
        }
      }

      if (sale.customerId && sale.loyaltyLogs.length > 0) {
        // Use original merchandise value so even fully discounted items restore points.
        // Round cumulative shares once, then subtract previous refund adjustments.
        const originalCents = Math.round(Number(sale.subtotal) * 100);
        const priorCents = refundableItems.reduce(
          (sum, item) => sum + Math.round(item.price * 100) * item.refundedQuantity,
          0
        );
        const currentCents = calculation.lines.reduce(
          (sum, item) => sum + Math.round(item.price * 100) * item.quantity,
          0
        );
        const fraction = calculation.fullyRefunded
          ? 1
          : originalCents > 0
            ? Math.min(1, (priorCents + currentCents) / originalCents)
            : 0;

        let earned = 0;
        let redeemed = 0;
        let restored = 0;
        let reversed = 0;
        for (const log of sale.loyaltyLogs) {
          if (log.type === "EARN") earned += log.delta;
          if (log.type === "REDEEM") redeemed -= log.delta;
          if (log.type === "ADJUST" && log.note?.startsWith("Refund ")) {
            if (log.delta > 0) restored += log.delta;
            else reversed -= log.delta;
          }
        }

        const restore = Math.max(0, Math.round(redeemed * fraction) - restored);
        const reverse = Math.max(0, Math.round(earned * fraction) - reversed);
        if (restore || reverse) {
          // The update locks the balance before we reclaim any unspent earnings.
          const customer = await tx.customer.update({
            where: { id: sale.customerId },
            data: { loyaltyPoints: { increment: restore } },
            select: { loyaltyPoints: true },
          });
          const debit = Math.min(reverse, Math.max(0, customer.loyaltyPoints));
          if (debit > 0) {
            await tx.customer.update({
              where: { id: sale.customerId },
              data: { loyaltyPoints: { decrement: debit } },
            });
          }
          for (const delta of [restore, -debit]) {
            if (delta === 0) continue;
            await tx.loyaltyLog.create({
              data: {
                customerId: sale.customerId,
                saleId,
                type: "ADJUST",
                delta,
                note: `Refund ${createdRefund.id}: ${delta > 0 ? "restore redeemed points" : "reverse earned points"}`,
              },
            });
          }
        }
      }

      await tx.sale.update({
        where: { id: saleId },
        data: {
          status: calculation.fullyRefunded ? "REFUNDED" : "PARTIALLY_REFUNDED",
        },
      });

      return createdRefund;
    });

    return NextResponse.json({ refund });
  } catch (error) {
    if (error instanceof RefundCalculationError) {
      return NextResponse.json(
        { error: calculationErrors[error.code], code: error.code },
        { status: 400 }
      );
    }
    if (error instanceof RefundRequestError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }
}
