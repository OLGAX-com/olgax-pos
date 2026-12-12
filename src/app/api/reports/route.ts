import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { calculateRefundReport } from "@/lib/refund-reporting";

function parsePaymentLines(value: unknown): { method: string; amount: number }[] | null {
  if (!Array.isArray(value)) return null;

  const lines: { method: string; amount: number }[] = [];
  for (const line of value) {
    if (
      typeof line !== "object" ||
      line === null ||
      Array.isArray(line) ||
      !("method" in line) ||
      !("amount" in line) ||
      typeof line.method !== "string" ||
      typeof line.amount !== "number" ||
      !Number.isFinite(line.amount)
    ) {
      return null;
    }
    lines.push({ method: line.method, amount: line.amount });
  }
  return lines;
}

export async function GET(req: NextRequest) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session || session.user.role !== "ADMIN") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = req.nextUrl;
  const range = searchParams.get("range") ?? "today";
  const excludeRefunds = searchParams.get("excludeRefunds") === "true";

  const now = new Date();
  let start: Date;
  const end = new Date(now);
  end.setHours(23, 59, 59, 999);

  switch (range) {
    case "week":
      start = new Date(now);
      start.setDate(now.getDate() - 6);
      start.setHours(0, 0, 0, 0);
      break;
    case "month":
      start = new Date(now.getFullYear(), now.getMonth(), 1);
      start.setHours(0, 0, 0, 0);
      break;
    case "custom": {
      const from = searchParams.get("from");
      const to = searchParams.get("to");
      start = from ? new Date(from) : new Date(now.setDate(now.getDate() - 30));
      const customEnd = to ? new Date(to) : new Date();
      customEnd.setHours(23, 59, 59, 999);
      end.setTime(customEnd.getTime());
      break;
    }
    default:
      start = new Date(now);
      start.setHours(0, 0, 0, 0);
  }

  const [sales, refunds, voidedCount, lowStockProducts] = await Promise.all([
    prisma.sale.findMany({
      where: {
        createdAt: { gte: start, lte: end },
        status: { in: ["COMPLETED", "PARTIALLY_REFUNDED", "REFUNDED"] },
      },
      select: {
        id: true,
        customerId: true,
        total: true,
        taxAmount: true,
        discountAmount: true,
        tipAmount: true,
        paymentMethod: true,
        paymentLines: true,
        changeDue: true,
        createdAt: true,
        items: {
          select: {
            id: true,
            name: true,
            productId: true,
            quantity: true,
            total: true,
            unitCost: true,
          },
        },
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.refund.findMany({
      where: { createdAt: { gte: start, lte: end } },
      select: {
        saleId: true,
        amount: true,
        taxAmount: true,
        restoreStock: true,
        createdAt: true,
        sale: {
          select: {
            paymentMethod: true,
            paymentLines: true,
            changeDue: true,
            total: true,
          },
        },
        refundItems: {
          select: {
            saleItemId: true,
            productId: true,
            name: true,
            quantity: true,
            netAmount: true,
            unitCost: true,
          },
        },
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.sale.count({
      where: { createdAt: { gte: start, lte: end }, status: "VOIDED" },
    }),
    prisma.product.findMany({
      where: { active: true },
      select: {
        id: true,
        name: true,
        stock: true,
        lowStockThreshold: true,
        sku: true,
        category: true,
      },
      orderBy: { stock: "asc" },
      take: 100,
    }),
  ]);

  const metrics = calculateRefundReport(
    sales.map((sale) => ({
      id: sale.id,
      customerId: sale.customerId,
      createdAt: sale.createdAt,
      total: Number(sale.total),
      taxAmount: Number(sale.taxAmount),
      discountAmount: Number(sale.discountAmount),
      tipAmount: Number(sale.tipAmount ?? 0),
      paymentMethod: sale.paymentMethod,
      paymentLines: parsePaymentLines(sale.paymentLines),
      changeDue: Number(sale.changeDue ?? 0),
      items: sale.items.map((item) => ({
        id: item.id,
        name: item.name,
        productId: item.productId,
        quantity: item.quantity,
        total: Number(item.total),
        productCost: item.unitCost == null ? null : Number(item.unitCost),
      })),
    })),
    refunds.map((refund) => ({
      saleId: refund.saleId,
      amount: Number(refund.amount),
      taxAmount: Number(refund.taxAmount),
      restoreStock: refund.restoreStock,
      createdAt: refund.createdAt,
      paymentMethod: refund.sale.paymentMethod,
      paymentLines: parsePaymentLines(refund.sale.paymentLines),
      changeDue: Number(refund.sale.changeDue ?? 0),
      saleTotal: Number(refund.sale.total),
      items: refund.refundItems.map((item) => ({
        saleItemId: item.saleItemId,
        productId: item.productId,
        name: item.name,
        quantity: item.quantity,
        netAmount: Number(item.netAmount),
        unitCost: item.unitCost == null ? null : Number(item.unitCost),
      })),
    })),
    excludeRefunds
  );
  const lowStock = lowStockProducts.filter((product) => product.stock <= product.lowStockThreshold);

  return NextResponse.json({
    ...metrics,
    summary: { ...metrics.summary, voidedCount },
    lowStock,
  });
}
