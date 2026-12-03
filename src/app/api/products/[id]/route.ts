import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { z } from "zod";
import { productApiUpdateSchema } from "@/lib/validations/product";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function GET(req: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const session = await auth.api.getSession({
    headers: req.headers,
  });

  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const product = await prisma.product.findFirst({
    where: {
      id,
      active: true,
    },
    select: {
      id: true,
      name: true,
      sku: true,
      barcode: true,
      price: true,
      stock: true,
      category: true,
      imageUrl: true,
      lowStockThreshold: true,
      active: true,
    },
  });

  if (!product) {
    return NextResponse.json({ error: "Product not found" }, { status: 404 });
  }

  return NextResponse.json({
    product: {
      ...product,
      price: product.price.toNumber(),
    },
  });
}

export async function PATCH(req: NextRequest, context: RouteContext) {
  const { id } = await context.params;

  const session = await auth.api.getSession({
    headers: req.headers,
  });

  if (!session || session.user.role !== "ADMIN") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;

  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = productApiUpdateSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json({ error: z.flattenError(parsed.error) }, { status: 400 });
  }

  if (Object.keys(parsed.data).length === 0) {
    return NextResponse.json({ error: "At least one field must be provided" }, { status: 400 });
  }
  const data = {
    ...parsed.data,
    ...(parsed.data.sku !== undefined && {
      sku: parsed.data.sku || null,
    }),
    ...(parsed.data.barcode !== undefined && {
      barcode: parsed.data.barcode || null,
    }),
    ...(parsed.data.category !== undefined && {
      category: parsed.data.category || null,
    }),
    ...(parsed.data.imageUrl !== undefined && {
      imageUrl: parsed.data.imageUrl || null,
    }),
  };

  try {
    const product = await prisma.product.update({
      where: { id },
      data,
      select: {
        id: true,
        name: true,
        sku: true,
        barcode: true,
        price: true,
        stock: true,
        category: true,
        imageUrl: true,
        lowStockThreshold: true,
        active: true,
      },
    });

    return NextResponse.json({
      product: {
        ...product,
        price: product.price.toNumber(),
      },
    });
  } catch (error) {
    if (error instanceof Error && "code" in error) {
      if (error.code === "P2025") {
        return NextResponse.json({ error: "Product not found" }, { status: 404 });
      }

      if (error.code === "P2002") {
        return NextResponse.json({ error: "SKU or Barcode already exists" }, { status: 409 });
      }
    }

    console.error("Update product error:", error);

    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
