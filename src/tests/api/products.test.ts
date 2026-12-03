import { prisma } from "@/lib/db";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { auth } from "@/lib/auth";
import { GET } from "@/app/api/products/route";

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
      findMany: vi.fn(),
      count: vi.fn(),
    },
  },
}));



describe("GET /api/products", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 401 when the user is not authenticated", async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue(null);

    const request = new NextRequest("http://localhost:3000/api/products");

    const response = await GET(request);

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: "Unauthorized",
    });
  });

  it("returns products when the user is authenticated", async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: "user-1" },
    } as never);

    vi.mocked(prisma.product.findMany).mockResolvedValue([]);
    vi.mocked(prisma.product.count).mockResolvedValue(0);

    const request = new NextRequest("http://localhost:3000/api/products");

    const response = await GET(request);
    const body = await response.json();

    expect(response.status).toBe(200);

    expect(body).toEqual({
      products: [],
      pagination: {
        page: 1,
        limit: 20,
        total: 0,
        totalPages: 0,
      },
    });

    expect(prisma.product.findMany).toHaveBeenCalled();
    expect(prisma.product.count).toHaveBeenCalled();
  });

  it("returns products with correctly formatted prices", async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: "user-1" },
    } as never);

    vi.mocked(prisma.product.findMany).mockResolvedValue([
      {
        id: "product-1",
        name: "Keyboard",
        sku: "KB-001",
        barcode: null,
        price: new Prisma.Decimal("19.99"),
        stock: 10,
        category: "Electronics",
        imageUrl: null,
        lowStockThreshold: 5,
        active: true,
      },
    ] as never);

    vi.mocked(prisma.product.count).mockResolvedValue(1);

    const request = new NextRequest("http://localhost:3000/api/products");

    const response = await GET(request);
    const body = await response.json();

    expect(response.status).toBe(200);

    expect(body.products).toHaveLength(1);
    expect(body.products[0]).toEqual({
      id: "product-1",
      name: "Keyboard",
      sku: "KB-001",
      barcode: null,
      price: 19.99,
      stock: 10,
      category: "Electronics",
      imageUrl: null,
      lowStockThreshold: 5,
      active: true,
    });

    expect(typeof body.products[0].price).toBe("number");

    expect(body.pagination).toEqual({
      page: 1,
      limit: 20,
      total: 1,
      totalPages: 1,
    });
  });

  it("applies pagination correctly", async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: "user-1" },
    } as never);

    vi.mocked(prisma.product.findMany).mockResolvedValue([]);
    vi.mocked(prisma.product.count).mockResolvedValue(0);

    const request = new NextRequest("http://localhost:3000/api/products?page=3&limit=5");

    const response = await GET(request);

    expect(response.status).toBe(200);

    expect(prisma.product.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 10,
        take: 5,
      })
    );
  });

  it("excludes inactive products by default", async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: "user-1" },
    } as never);

    vi.mocked(prisma.product.findMany).mockResolvedValue([]);
    vi.mocked(prisma.product.count).mockResolvedValue(0);

    const request = new NextRequest("http://localhost:3000/api/products");

    await GET(request);

    expect(prisma.product.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { active: true },
      })
    );

    expect(prisma.product.count).toHaveBeenCalledWith({
      where: { active: true },
    });
  });

  it("includes inactive products when requested", async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: "user-1" },
    } as never);

    vi.mocked(prisma.product.findMany).mockResolvedValue([]);
    vi.mocked(prisma.product.count).mockResolvedValue(0);

    const request = new NextRequest("http://localhost:3000/api/products?includeInactive=true");

    await GET(request);

    expect(prisma.product.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {},
      })
    );

    expect(prisma.product.count).toHaveBeenCalledWith({
      where: {},
    });
  });

  it("rejects invalid pagination parameters", async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: "user-1" },
    } as never);

    const request = new NextRequest("http://localhost:3000/api/products?page=0&limit=500");

    const response = await GET(request);

    expect(response.status).toBe(400);

    expect(prisma.product.findMany).not.toHaveBeenCalled();
    expect(prisma.product.count).not.toHaveBeenCalled();
  });

  it("rejects invalid includeInactive values", async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: "user-1" },
    } as never);

    const request = new NextRequest("http://localhost:3000/api/products?includeInactive=yes");

    const response = await GET(request);

    expect(response.status).toBe(400);

    expect(prisma.product.findMany).not.toHaveBeenCalled();
    expect(prisma.product.count).not.toHaveBeenCalled();
  });

  it("orders products by name and id in ascending order", async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: "user-1" },
    } as never);

    vi.mocked(prisma.product.findMany).mockResolvedValue([]);
    vi.mocked(prisma.product.count).mockResolvedValue(0);

    const request = new NextRequest("http://localhost:3000/api/products");

    await GET(request);

    expect(prisma.product.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ name: "asc" }, { id: "asc" }],
      })
    );
  });
});
