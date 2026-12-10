import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/suppliers/route";
import { PUT } from "@/app/api/suppliers/[id]/route";
import { auth } from "@/lib/auth";
import { requireApiAdmin } from "@/lib/auth-guards";
import { prisma } from "@/lib/db";

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
}));

vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: vi.fn(),
    },
  },
}));

vi.mock("@/lib/auth-guards", () => ({
  requireApiAdmin: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    supplier: {
      create: vi.fn(),
      update: vi.fn(),
    },
  },
}));

const blankOptionalFields = {
  contactName: null,
  email: null,
  phone: null,
  notes: null,
};

function postRequest(body: unknown) {
  return new NextRequest("http://localhost:3000/api/suppliers", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

function putRequest(body: unknown) {
  return new NextRequest("http://localhost:3000/api/suppliers/supplier-1", {
    method: "PUT",
    body: JSON.stringify(body),
  });
}

describe("POST /api/suppliers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireApiAdmin).mockResolvedValue({
      session: { user: { id: "admin-1", role: "ADMIN" } },
      error: null,
    } as never);
    vi.mocked(prisma.supplier.create).mockImplementation((async ({ data }: { data: object }) => ({
      id: "supplier-1",
      ...data,
    })) as never);
  });

  it("creates a supplier when the optional fields are sent as null", async () => {
    const response = await POST(postRequest({ name: "Temp Bakery", ...blankOptionalFields }));

    expect(response.status).toBe(201);
    expect(prisma.supplier.create).toHaveBeenCalledWith({
      data: { name: "Temp Bakery", ...blankOptionalFields },
    });
  });

  it("creates a supplier with a name and only some optional fields", async () => {
    const response = await POST(
      postRequest({
        name: "Temp Bakery",
        contactName: null,
        email: "orders@bakery.test",
        phone: null,
        notes: null,
      })
    );

    expect(response.status).toBe(201);
    expect(prisma.supplier.create).toHaveBeenCalledWith({
      data: {
        name: "Temp Bakery",
        contactName: null,
        email: "orders@bakery.test",
        phone: null,
        notes: null,
      },
    });
  });

  it("still creates a supplier when the optional fields are omitted", async () => {
    const response = await POST(postRequest({ name: "Temp Bakery" }));

    expect(response.status).toBe(201);
    expect(prisma.supplier.create).toHaveBeenCalledWith({ data: { name: "Temp Bakery" } });
  });

  it("still rejects an invalid email", async () => {
    const response = await POST(postRequest({ name: "Temp Bakery", email: "not-an-email" }));

    expect(response.status).toBe(400);
    expect(prisma.supplier.create).not.toHaveBeenCalled();
  });

  it("still rejects a null name", async () => {
    const response = await POST(postRequest({ name: null }));

    expect(response.status).toBe(400);
    expect(prisma.supplier.create).not.toHaveBeenCalled();
  });
});

describe("PUT /api/suppliers/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: "admin-1", role: "ADMIN" },
    } as never);
    vi.mocked(prisma.supplier.update).mockImplementation((async ({ data }: { data: object }) => ({
      id: "supplier-1",
      ...data,
    })) as never);
  });

  it("clears the optional fields when they are sent as null", async () => {
    const response = await PUT(putRequest({ name: "Temp Bakery", ...blankOptionalFields }), {
      params: Promise.resolve({ id: "supplier-1" }),
    });

    expect(response.status).toBe(200);
    expect(prisma.supplier.update).toHaveBeenCalledWith({
      where: { id: "supplier-1" },
      data: { name: "Temp Bakery", ...blankOptionalFields },
    });
  });

  it("still rejects a null name", async () => {
    const response = await PUT(putRequest({ name: null }), {
      params: Promise.resolve({ id: "supplier-1" }),
    });

    expect(response.status).toBe(400);
    expect(prisma.supplier.update).not.toHaveBeenCalled();
  });
});
