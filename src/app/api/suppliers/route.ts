import { NextRequest, NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth-guards";
import { prisma } from "@/lib/db";
import { z } from "zod";

const supplierSchema = z.object({
  name: z.string().min(1),
  contactName: z.string().nullable().optional(),
  phone: z.string().nullable().optional(),
  email: z.string().email().nullable().optional().or(z.literal("")),
  notes: z.string().nullable().optional(),
});

export async function GET(req: NextRequest) {
  const { error } = await requireApiAdmin(req.headers);
  if (error) return error;

  const q = req.nextUrl.searchParams.get("q") ?? "";
  const suppliers = await prisma.supplier.findMany({
    where: q ? { name: { contains: q, mode: "insensitive" } } : undefined,
    orderBy: { name: "asc" },
    include: { _count: { select: { products: true } } },
  });

  return NextResponse.json({ suppliers });
}

export async function POST(req: NextRequest) {
  const { error } = await requireApiAdmin(req.headers);
  if (error) return error;

  const body = await req.json();
  const parsed = supplierSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

  const supplier = await prisma.supplier.create({ data: parsed.data });
  return NextResponse.json({ supplier }, { status: 201 });
}
