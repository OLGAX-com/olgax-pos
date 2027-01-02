import { NextRequest, NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth-guards";
import { prisma } from "@/lib/db";
import { z } from "zod";
import { optionalCustomerPhoneSchema } from "@/lib/validations/customer";

const updateSchema = z.object({
  name: z.string().min(1).optional(),
  phone: optionalCustomerPhoneSchema,
  email: z.string().email().optional().or(z.literal("")),
  notes: z.string().optional(),
});

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error } = await requireApiAdmin(req.headers);
  if (error) return error;

  const { id } = await params;
  if (!id) return NextResponse.json({ error: "ID required" }, { status: 400 });

  try {
    const body = await req.json();
    const parsed = updateSchema.safeParse(body);

    if (!parsed.success) {
      const phoneIssue = parsed.error.issues.find((issue) => issue.path[0] === "phone");

      return NextResponse.json(
        {
          error: phoneIssue?.message ?? parsed.error.flatten(),
        },
        { status: 400 }
      );
    }

    const { name, phone, email, notes } = parsed.data;

    const customer = await prisma.customer.update({
      where: { id },
      data: {
        name,
        phone: phone || null,
        email: email || null,
        notes,
      },
    });

    return NextResponse.json({ customer });
  } catch (error) {
    console.error("Failed to update customer:", error);
    return NextResponse.json({ error: "Failed to update customer" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error } = await requireApiAdmin(req.headers);
  if (error) return error;

  const { id } = await params;
  if (!id) return NextResponse.json({ error: "ID required" }, { status: 400 });

  try {
    // Check if customer has sales
    const salesCount = await prisma.sale.count({ where: { customerId: id } });
    if (salesCount > 0) {
      return NextResponse.json(
        { error: "Cannot delete customer with existing sales" },
        { status: 400 }
      );
    }

    await prisma.customer.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Failed to delete customer:", error);
    return NextResponse.json({ error: "Failed to delete customer" }, { status: 500 });
  }
}
