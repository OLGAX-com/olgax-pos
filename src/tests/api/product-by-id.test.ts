import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/products/[id]/route";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";

vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: vi.fn(),
    },
  },
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    product: {
      findFirst: vi.fn(),
      update: vi.fn(),
    },
  },
}));

describe("GET /api/products/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 401 when user is not authenticated", async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue(null);

    const request = new NextRequest("http://localhost:3000/api/products/product-1");

    const response = await GET(request, {
      params: Promise.resolve({ id: "product-1" }),
    });

    expect(response.status).toBe(401);
    expect(prisma.product.findFirst).not.toHaveBeenCalled();
  });

  it("returns 404 when product does not exist", async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: "user-1" },
    } as never);

    vi.mocked(prisma.product.findFirst).mockResolvedValue(null);

    const request = new NextRequest("http://localhost:3000/api/products/product-1");

    const response = await GET(request, {
      params: Promise.resolve({ id: "product-1" }),
    });

    expect(response.status).toBe(404);

    expect(prisma.product.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "product-1",
          active: true,
        },
      })
    );
  });

  it("returns product when it exists and is active", async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: "user-1" },
    } as never);

    vi.mocked(prisma.product.findFirst).mockResolvedValue({
      id: "product-1",
      name: "Keyboard",
      sku: "KB-001",
      barcode: null,
      price: { toNumber: () => 19.99 },
      stock: 10,
      category: "Electronics",
      imageUrl: null,
      lowStockThreshold: 5,
      active: true,
    } as never);

    const request = new NextRequest("http://localhost:3000/api/products/product-1");

    const response = await GET(request, {
      params: Promise.resolve({ id: "product-1" }),
    });

    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.product.id).toBe("product-1");
    expect(body.product.name).toBe("Keyboard");
    expect(body.product.price).toBe(19.99);
    expect(typeof body.product.price).toBe("number");
  });

  it("selects only the allowed product fields", async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: "user-1" },
    } as never);

    vi.mocked(prisma.product.findFirst).mockResolvedValue(null);

    const request = new NextRequest("http://localhost:3000/api/products/product-1");

    await GET(request, {
      params: Promise.resolve({ id: "product-1" }),
    });

    expect(prisma.product.findFirst).toHaveBeenCalledWith({
      where: {
        id: "product-1",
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
  });
});
