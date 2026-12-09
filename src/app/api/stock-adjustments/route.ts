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

  const [adjustment] = await prisma.$transaction([
    prisma.stockAdjustment.create({
      data: { productId, userId: session.user.id, delta, reason, note },
    }),
    prisma.product.update({
      where: { id: productId },
      data: { stock: { increment: delta } },
    }),
  ]);

  return NextResponse.json({ adjustment });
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
