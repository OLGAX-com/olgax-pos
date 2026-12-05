import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PATCH } from "@/app/api/products/[id]/route";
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
      update: vi.fn(),
    },
  },
}));

describe("PATCH /api/products/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 401 when user is not authenticated", async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue(null);

    const request = new NextRequest("http://localhost:3000/api/products/product-1", {
      method: "PATCH",
      body: JSON.stringify({ name: "Updated Keyboard" }),
    });

    const response = await PATCH(request, {
      params: Promise.resolve({ id: "product-1" }),
    });

    expect(response.status).toBe(401);
    expect(prisma.product.update).not.toHaveBeenCalled();
  });

  it("returns 401 when user is not an admin", async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: "user-1", role: "CASHIER" },
    } as never);

    const request = new NextRequest("http://localhost:3000/api/products/product-1", {
      method: "PATCH",
      body: JSON.stringify({ name: "Updated Keyboard" }),
    });

    const response = await PATCH(request, {
      params: Promise.resolve({ id: "product-1" }),
    });

    expect(response.status).toBe(401);
    expect(prisma.product.update).not.toHaveBeenCalled();
  });

  it("returns 400 when request body contains invalid JSON", async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: "admin-1", role: "ADMIN" },
    } as never);

    const request = new NextRequest("http://localhost:3000/api/products/product-1", {
      method: "PATCH",
      body: "{invalid json",
    });

    const response = await PATCH(request, {
      params: Promise.resolve({ id: "product-1" }),
    });

    expect(response.status).toBe(400);
    expect(prisma.product.update).not.toHaveBeenCalled();
  });

  it("returns 400 when product data is invalid", async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: "admin-1", role: "ADMIN" },
    } as never);

    const request = new NextRequest("http://localhost:3000/api/products/product-1", {
      method: "PATCH",
      body: JSON.stringify({ name: "" }),
    });

    const response = await PATCH(request, {
      params: Promise.resolve({ id: "product-1" }),
    });

    expect(response.status).toBe(400);
    expect(prisma.product.update).not.toHaveBeenCalled();
  });

  it("rejects stock updates", async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: "admin-1", role: "ADMIN" },
    } as never);

    const request = new NextRequest("http://localhost:3000/api/products/product-1", {
      method: "PATCH",
      body: JSON.stringify({ stock: 100 }),
    });

    const response = await PATCH(request, {
      params: Promise.resolve({ id: "product-1" }),
    });

    expect(response.status).toBe(400);
    expect(prisma.product.update).not.toHaveBeenCalled();
  });

  it("returns 404 when product does not exist", async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: "admin-1", role: "ADMIN" },
    } as never);

    const error = Object.assign(new Error("Record not found"), {
      code: "P2025",
    });

    vi.mocked(prisma.product.update).mockRejectedValue(error);

    const request = new NextRequest("http://localhost:3000/api/products/product-1", {
      method: "PATCH",
      body: JSON.stringify({ name: "Updated Keyboard" }),
    });

    const response = await PATCH(request, {
      params: Promise.resolve({ id: "product-1" }),
    });

    expect(response.status).toBe(404);
    expect(prisma.product.update).toHaveBeenCalled();
  });

  it("returns 409 when SKU or Barcode already exists", async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: "admin-1", role: "ADMIN" },
    } as never);

    const error = Object.assign(new Error("Unique constraint failed"), {
      code: "P2002",
    });

    vi.mocked(prisma.product.update).mockRejectedValue(error);

    const request = new NextRequest("http://localhost:3000/api/products/product-1", {
      method: "PATCH",
      body: JSON.stringify({ sku: "EXISTING-SKU" }),
    });

    const response = await PATCH(request, {
      params: Promise.resolve({ id: "product-1" }),
    });

    expect(response.status).toBe(409);
    expect(prisma.product.update).toHaveBeenCalled();
  });

  it("returns 500 when an unexpected database error occurs", async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: "admin-1", role: "ADMIN" },
    } as never);

    vi.mocked(prisma.product.update).mockRejectedValue(new Error("Database connection failed"));

    const request = new NextRequest("http://localhost:3000/api/products/product-1", {
      method: "PATCH",
      body: JSON.stringify({ name: "Updated Keyboard" }),
    });

    const response = await PATCH(request, {
      params: Promise.resolve({ id: "product-1" }),
    });

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: "Internal server error",
    });
  });

  it("updates product successfully", async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: "admin-1", role: "ADMIN" },
    } as never);

    vi.mocked(prisma.product.update).mockResolvedValue({
      id: "product-1",
      name: "Updated Keyboard",
      sku: "KB-001",
      barcode: null,
      price: { toNumber: () => 29.99 },
      stock: 10,
      category: "Electronics",
      imageUrl: null,
      lowStockThreshold: 5,
      active: true,
    } as never);

    const request = new NextRequest("http://localhost:3000/api/products/product-1", {
      method: "PATCH",
      body: JSON.stringify({ name: "Updated Keyboard" }),
    });

    const response = await PATCH(request, {
      params: Promise.resolve({ id: "product-1" }),
    });

    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.product.name).toBe("Updated Keyboard");
    expect(body.product.price).toBe(29.99);
    expect(typeof body.product.price).toBe("number");
  });

  it("preserves fields that are omitted from the request", async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: "admin-1", role: "ADMIN" },
    } as never);

    vi.mocked(prisma.product.update).mockResolvedValue({
      id: "product-1",
      name: "Updated Keyboard",
      sku: "KB-001",
      barcode: null,
      price: { toNumber: () => 19.99 },
      stock: 10,
      category: "Electronics",
      imageUrl: null,
      lowStockThreshold: 5,
      active: true,
    } as never);

    const request = new NextRequest("http://localhost:3000/api/products/product-1", {
      method: "PATCH",
      body: JSON.stringify({ name: "Updated Keyboard" }),
    });

    await PATCH(request, {
      params: Promise.resolve({ id: "product-1" }),
    });

    expect(prisma.product.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "product-1" },
        data: {
          name: "Updated Keyboard",
        },
      })
    );
  });
  it("converts empty optional fields to null", async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: "admin-1", role: "ADMIN" },
    } as never);

    vi.mocked(prisma.product.update).mockResolvedValue({
      id: "product-1",
      name: "Keyboard",
      sku: null,
      barcode: null,
      price: { toNumber: () => 19.99 },
      stock: 10,
      category: "Electronics",
      imageUrl: null,
      lowStockThreshold: 5,
      active: true,
    } as never);

    const request = new NextRequest("http://localhost:3000/api/products/product-1", {
      method: "PATCH",
      body: JSON.stringify({ sku: "" }),
    });

    await PATCH(request, {
      params: Promise.resolve({ id: "product-1" }),
    });

    expect(prisma.product.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          sku: null,
        },
      })
    );
  });
  it("returns 400 when request body is empty", async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: "admin-1", role: "ADMIN" },
    } as never);

    const request = new NextRequest("http://localhost:3000/api/products/product-1", {
      method: "PATCH",
      body: JSON.stringify({}),
    });

    const response = await PATCH(request, {
      params: Promise.resolve({ id: "product-1" }),
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "At least one field must be provided",
    });
    expect(prisma.product.update).not.toHaveBeenCalled();
  });
});
