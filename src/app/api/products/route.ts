import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { z } from "zod";
import { productApiCreateSchema } from "@/lib/validations/product";

const PRODUCT_SELECT = {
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
} as const;

const productListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  includeInactive: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
});

export async function GET(req: NextRequest) {
  const session = await auth.api.getSession({
    headers: req.headers,
  });
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const parsed = productListQuerySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));

  if (!parsed.success) {
    return NextResponse.json({ error: z.flattenError(parsed.error) }, { status: 400 });
  }

  const { page, limit, includeInactive } = parsed.data;

  const skip = (page - 1) * limit;

  const where = includeInactive ? {} : { active: true };

  const [products, total] = await Promise.all([
    prisma.product.findMany({
      where,
      select: PRODUCT_SELECT,
      orderBy: [{ name: "asc" }, { id: "asc" }],
      skip,
      take: limit,
    }),
    prisma.product.count({ where }),
  ]);

  const formattedProducts = products.map((product) => ({
    ...product,
    price: product.price.toNumber(),
  }));

  return NextResponse.json({
    products: formattedProducts,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  });
}

export async function POST(req: NextRequest) {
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

  const parsed = productApiCreateSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json({ error: z.flattenError(parsed.error) }, { status: 400 });
  }

  const data = {
    ...parsed.data,
    sku: parsed.data.sku || null,
    barcode: parsed.data.barcode || null,
    category: parsed.data.category || null,
    imageUrl: parsed.data.imageUrl || null,
  };

  try {
    const product = await prisma.product.create({
      data,
      select: PRODUCT_SELECT,
    });

    return NextResponse.json(
      {
        product: {
          ...product,
          price: product.price.toNumber(),
        },
      },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "P2002") {
      return NextResponse.json(
        { error: "A product with this SKU or Barcode already exists" },
        { status: 409 }
      );
    }

    console.error("Create product error:", error);

    return NextResponse.json(
      { error: "An unexpected error occurred. Please try again." },
      { status: 500 }
    );
  }
}
