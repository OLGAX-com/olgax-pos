import { NextRequest, NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth-guards";
import { prisma } from "@/lib/db";
import { z } from "zod";

const adjustSchema = z.object({
  productId: z.string(),
  delta: z.number().int(),
  reason: z.enum(["RECEIVED", "DAMAGED", "THEFT", "CORRECTION", "OPENING_COUNT"]),
  note: z.string().optional(),
});

export async function POST(req: NextRequest) {
  const { session, error } = await requireApiAdmin(req.headers);
  if (error) return error;

  const body = await req.json();
  const parsed = adjustSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

  const { productId, delta, reason, note } = parsed.data;

  const result = await prisma.$transaction(async (tx) => {
    // The stock check is part of the UPDATE's WHERE clause, so two concurrent
    // removals cannot both pass it and push stock below zero.
    const updated = await tx.product.updateMany({
      where: delta < 0 ? { id: productId, stock: { gte: -delta } } : { id: productId },
      data: { stock: { increment: delta } },
    });
    if (updated.count === 0) {
      const product = await tx.product.findUnique({
        where: { id: productId },
        select: { stock: true },
      });
      return { ok: false as const, currentStock: product?.stock ?? null };
    }
    const adjustment = await tx.stockAdjustment.create({
      data: { productId, userId: session.user.id, delta, reason, note },
    });
    return { ok: true as const, adjustment };
  });

  if (!result.ok) {
    if (result.currentStock === null) {
      return NextResponse.json({ error: "Product not found" }, { status: 404 });
    }
    return NextResponse.json(
      {
        error: `Insufficient stock: cannot remove ${-delta}, only ${result.currentStock} available`,
      },
      { status: 400 }
    );
  }

  return NextResponse.json({ adjustment: result.adjustment });
}

export async function GET(req: NextRequest) {
  const { error } = await requireApiAdmin(req.headers);
  if (error) return error;

  const productId = req.nextUrl.searchParams.get("productId");

  const adjustments = await prisma.stockAdjustment.findMany({
    where: productId ? { productId } : undefined,
    include: { user: { select: { name: true } } },
    orderBy: { createdAt: "desc" },
    take: 50,
  });

  return NextResponse.json({ adjustments });
}
