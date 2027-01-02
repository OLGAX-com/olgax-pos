import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/customers/route";
import { PUT } from "@/app/api/customers/[id]/route";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";

vi.mock("next/headers", () => ({
  headers: vi.fn().mockResolvedValue(new Headers()),
}));

vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: vi.fn(),
    },
  },
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    customer: {
      create: vi.fn(),
      update: vi.fn(),
    },
  },
}));

describe("Customer phone number API validation", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: "admin-1", role: "ADMIN" },
    } as never);
  });

  it("rejects invalid phone numbers when creating a customer", async () => {
    const request = new NextRequest("http://localhost:3000/api/customers", {
      method: "POST",
      body: JSON.stringify({
        name: "John Doe",
        phone: "ABCXYZ",
      }),
    });

    const response = await POST(request);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "Please enter a valid phone number.",
    });
    expect(prisma.customer.create).not.toHaveBeenCalled();
  });

  it("rejects invalid phone numbers when updating a customer", async () => {
    const request = new NextRequest("http://localhost:3000/api/customers/customer-1", {
      method: "PUT",
      body: JSON.stringify({
        phone: "ABCXYZ",
      }),
    });

    const response = await PUT(request, {
      params: Promise.resolve({ id: "customer-1" }),
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "Please enter a valid phone number.",
    });
    expect(prisma.customer.update).not.toHaveBeenCalled();
  });

  it("accepts valid phone numbers when creating a customer", async () => {
    vi.mocked(prisma.customer.create).mockResolvedValue({} as never);

    const request = new NextRequest("http://localhost:3000/api/customers", {
      method: "POST",
      body: JSON.stringify({
        name: "John Doe",
        phone: "0599 123 456",
      }),
    });

    const response = await POST(request);

    expect(response.status).toBe(201);
    expect(prisma.customer.create).toHaveBeenCalled();
  });

  it("accepts empty phone numbers when creating a customer", async () => {
    vi.mocked(prisma.customer.create).mockResolvedValue({} as never);

    const request = new NextRequest("http://localhost:3000/api/customers", {
      method: "POST",
      body: JSON.stringify({
        name: "John Doe",
        phone: "",
      }),
    });

    const response = await POST(request);

    expect(response.status).toBe(201);
    expect(prisma.customer.create).toHaveBeenCalled();
  });
  it("accepts valid phone numbers when updating a customer", async () => {
    vi.mocked(prisma.customer.update).mockResolvedValue({} as never);

    const request = new NextRequest("http://localhost:3000/api/customers/customer-1", {
      method: "PUT",
      body: JSON.stringify({
        phone: "0599 123 456",
      }),
    });

    const response = await PUT(request, {
      params: Promise.resolve({ id: "customer-1" }),
    });

    expect(response.status).toBe(200);
    expect(prisma.customer.update).toHaveBeenCalled();
  });
});
