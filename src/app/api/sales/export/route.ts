import { NextRequest, NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth-guards";
import { prisma } from "@/lib/db";
import { escapeCsvCell } from "@/lib/csv";

export async function GET(request: NextRequest) {
  const { error } = await requireApiAdmin(request.headers);
  if (error) return error;

  const { searchParams } = new URL(request.url);
  const from = searchParams.get("from");
  const to = searchParams.get("to");

  const where: Record<string, unknown> = {};
  if (from || to) {
    where.createdAt = {
      ...(from ? { gte: new Date(from) } : {}),
      ...(to ? { lte: new Date(to) } : {}),
    };
  }

  const sales = await prisma.sale.findMany({
    where,
    include: {
      items: { include: { product: { select: { name: true, sku: true } } } },
    },
    orderBy: { createdAt: "desc" },
  });

  // Build CSV
  const rows: string[] = [
    [
      "Sale ID",
      "Date",
      "Status",
      "Payment Method",
      "Subtotal",
      "Discount",
      "Tax",
      "Total",
      "Items",
    ].join(","),
  ];

  for (const sale of sales) {
    const itemsSummary = sale.items
      .map((i: (typeof sale.items)[number]) => `${i.quantity}x ${i.product?.name ?? i.name}`)
      .join("; ");

    rows.push(
      [
        sale.id,
        sale.createdAt.toISOString(),
        sale.status,
        sale.paymentMethod,
        sale.subtotal.toFixed(2),
        sale.discountAmount.toFixed(2),
        sale.taxAmount.toFixed(2),
        sale.total.toFixed(2),
        itemsSummary,
      ]
        .map(escapeCsvCell)
        .join(",")
    );
  }

  const csv = rows.join("\n");

  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv",
      "Content-Disposition": `attachment; filename="sales-export-${Date.now()}.csv"`,
    },
  });
}
