import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/products/route";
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
      create: vi.fn(),
    },
  },
}));

describe("POST /api/products", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 401 when user is not authenticated", async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue(null);

    const request = new NextRequest("http://localhost:3000/api/products", {
      method: "POST",
      body: JSON.stringify({
        name: "Keyboard",
        price: 19.99,
      }),
    });

    const response = await POST(request);

    expect(response.status).toBe(401);
    expect(prisma.product.create).not.toHaveBeenCalled();
  });

  it("returns 401 when user is not an admin", async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: "user-1", role: "CASHIER" },
    } as never);

    const request = new NextRequest("http://localhost:3000/api/products", {
      method: "POST",
      body: JSON.stringify({
        name: "Keyboard",
        price: 19.99,
      }),
    });

    const response = await POST(request);

    expect(response.status).toBe(401);
    expect(prisma.product.create).not.toHaveBeenCalled();
  });

  it("returns 400 when request body contains invalid JSON", async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: "admin-1", role: "ADMIN" },
    } as never);

    const request = new NextRequest("http://localhost:3000/api/products", {
      method: "POST",
      body: '{"name": "Keyboard", "price":',
    });

    const response = await POST(request);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "Invalid JSON body",
    });
    expect(prisma.product.create).not.toHaveBeenCalled();
  });

  it("returns 400 when product data is invalid", async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: "admin-1", role: "ADMIN" },
    } as never);

    const request = new NextRequest("http://localhost:3000/api/products", {
      method: "POST",
      body: JSON.stringify({
        name: "",
        price: -10,
      }),
    });

    const response = await POST(request);

    expect(response.status).toBe(400);
    expect(prisma.product.create).not.toHaveBeenCalled();
  });

  it("rejects stock field in request body", async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: "admin-1", role: "ADMIN" },
    } as never);

    const request = new NextRequest("http://localhost:3000/api/products", {
      method: "POST",
      body: JSON.stringify({
        name: "Keyboard",
        price: 19.99,
        stock: 100,
      }),
    });

    const response = await POST(request);

    expect(response.status).toBe(400);
    expect(prisma.product.create).not.toHaveBeenCalled();
  });

  it("returns 409 when SKU or Barcode already exists", async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: "admin-1", role: "ADMIN" },
    } as never);

    const error = new Error("Unique constraint failed");
    Object.assign(error, { code: "P2002" });

    vi.mocked(prisma.product.create).mockRejectedValue(error);

    const request = new NextRequest("http://localhost:3000/api/products", {
      method: "POST",
      body: JSON.stringify({
        name: "Keyboard",
        sku: "KB-001",
        price: 19.99,
      }),
    });

    const response = await POST(request);

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: "A product with this SKU or Barcode already exists",
    });
  });

  it("returns 500 when an unexpected database error occurs", async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: "admin-1", role: "ADMIN" },
    } as never);

    vi.mocked(prisma.product.create).mockRejectedValue(new Error("Database connection failed"));

    const request = new NextRequest("http://localhost:3000/api/products", {
      method: "POST",
      body: JSON.stringify({
        name: "Keyboard",
        price: 19.99,
      }),
    });

    const response = await POST(request);

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: "An unexpected error occurred. Please try again.",
    });
  });

  it("creates a product successfully", async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: "admin-1", role: "ADMIN" },
    } as never);

    vi.mocked(prisma.product.create).mockResolvedValue({
      id: "product-1",
      name: "Keyboard",
      sku: null,
      barcode: null,
      price: { toNumber: () => 19.99 },
      stock: 0,
      category: null,
      imageUrl: null,
      lowStockThreshold: 5,
      active: true,
    } as never);

    const request = new NextRequest("http://localhost:3000/api/products", {
      method: "POST",
      body: JSON.stringify({
        name: "Keyboard",
        price: 19.99,
      }),
    });

    const response = await POST(request);
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.product).toEqual({
      id: "product-1",
      name: "Keyboard",
      sku: null,
      barcode: null,
      price: 19.99,
      stock: 0,
      category: null,
      imageUrl: null,
      lowStockThreshold: 5,
      active: true,
    });

    expect(prisma.product.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          name: "Keyboard",
          price: 19.99,
          sku: null,
          barcode: null,
        }),
        select: expect.any(Object),
      })
    );
  });
});
