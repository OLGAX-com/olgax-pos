import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import {
  isPrivateIpAddress,
  isSafeLogoUrl,
  isSafePublicStorageUrl,
  sanitizeHexColor,
  validateStorageEndpoint,
} from "@/lib/security";
import { proxy } from "@/proxy";

const { mockGetSession, mockPrisma, mockPgConnect, mockPgQuery, mockPgEnd } =
  vi.hoisted(() => ({
    mockGetSession: vi.fn(),
    mockPrisma: {
      businessSettings: {
        findUnique: vi.fn(),
        upsert: vi.fn(),
      },
      product: {
        create: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
        findMany: vi.fn(),
        findUnique: vi.fn(),
      },
      supplier: {
        findMany: vi.fn(),
        create: vi.fn(),
      },
      stockAdjustment: {
        findMany: vi.fn(),
        create: vi.fn(),
      },
      customer: {
        groupBy: vi.fn(),
        findMany: vi.fn(),
        findUnique: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
      },
      sale: {
        findMany: vi.fn(),
        count: vi.fn(),
        updateMany: vi.fn(),
      },
      loyaltyLog: {
        updateMany: vi.fn(),
      },
      $transaction: vi.fn(),
    },
    mockPgConnect: vi.fn(),
    mockPgQuery: vi.fn(),
    mockPgEnd: vi.fn().mockResolvedValue(undefined),
  }));

vi.mock("next/headers", () => ({
  headers: vi.fn().mockResolvedValue(new Headers()),
  cookies: vi.fn().mockResolvedValue({ get: vi.fn() }),
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
  unstable_noStore: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
}));

vi.mock("@/lib/auth", () => ({
  auth: {
    options: {
      emailAndPassword: {
        enabled: true,
        disableSignUp: true,
      },
    },
    api: {
      getSession: mockGetSession,
    },
  },
}));

vi.mock("@/lib/db", () => ({
  prisma: mockPrisma,
}));

vi.mock("pg", () => ({
  Client: class MockPgClient {
    connect = mockPgConnect;
    query = mockPgQuery;
    end = mockPgEnd;
  },
}));

import { updateSettings } from "@/app/actions/settings-actions";
import {
  createProduct,
  deleteProduct,
  updateProduct,
} from "@/app/actions/product-actions";
import { GET as getCustomerDuplicates } from "@/app/api/customers/duplicates/route";
import { POST as mergeCustomers } from "@/app/api/customers/merge/route";
import {
  DELETE as deleteCustomer,
  PUT as updateCustomer,
} from "@/app/api/customers/[id]/route";
import { GET as searchProducts } from "@/app/api/products/search/route";
import { GET as exportSales } from "@/app/api/sales/export/route";
import { GET as getSettings } from "@/app/api/settings/route";
vi.mock("@/components/products/product-form", () => ({
  ProductForm: () => null,
}));

vi.mock("@/components/ui/db-error", () => ({
  DbError: () => null,
}));

vi.mock("@/components/ui/breadcrumb", () => ({
  Breadcrumb: () => null,
}));

import { checkSetupMutationGuard } from "@/lib/setup-guard";
import {
  GET as getSuppliers,
  POST as createSupplier,
} from "@/app/api/suppliers/route";
import {
  GET as getStockAdjustments,
  POST as createStockAdjustment,
} from "@/app/api/stock-adjustments/route";
import EditProductPage from "@/app/(app)/products/[id]/edit/page";

describe("Security validation helpers", () => {
  it("sanitizes hex colors and blocks Stored XSS payloads", () => {
    expect(sanitizeHexColor("#0f2044", "#18181b")).toBe("#0f2044");
    expect(
      sanitizeHexColor("</style><script>alert(1)</script>", "#0f2044"),
    ).toBe("#0f2044");
    expect(sanitizeHexColor("red", "#f5c518")).toBe("#f5c518");
    expect(sanitizeHexColor("#fff", "#f5c518")).toBe("#f5c518");
  });

  it("validates logo URLs safely", () => {
    expect(isSafeLogoUrl("https://cdn.example.com/logo.png")).toBe(true);
    expect(isSafeLogoUrl("/uploads/logo-123.png")).toBe(true);
    expect(isSafeLogoUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeLogoUrl("data:text/html,<script>alert(1)</script>")).toBe(
      false,
    );
    expect(isSafeLogoUrl("/uploads/../etc/passwd")).toBe(false);
    expect(isSafeLogoUrl("//evil.example.com/logo.png")).toBe(false);
  });

  it("blocks private/loopback/metadata IPs and non-https endpoints against SSRF", () => {
    expect(validateStorageEndpoint("https://s3.us-east-1.amazonaws.com").hostname).toBe(
      "s3.us-east-1.amazonaws.com",
    );
    expect(() =>
      validateStorageEndpoint("http://s3.us-east-1.amazonaws.com"),
    ).toThrow();
    expect(() =>
      validateStorageEndpoint("https://169.254.169.254/latest/meta-data"),
    ).toThrow();
    expect(() => validateStorageEndpoint("https://127.0.0.1:9000")).toThrow();
    expect(() => validateStorageEndpoint("https://localhost:9000")).toThrow();
    expect(() => validateStorageEndpoint("https://10.0.0.5:9000")).toThrow();
    expect(() => validateStorageEndpoint("https://[::1]:9000")).toThrow();
    expect(() => validateStorageEndpoint("https://2130706433")).toThrow();
    expect(isPrivateIpAddress("::ffff:127.0.0.1")).toBe(true);
    expect(isPrivateIpAddress("8.8.8.8")).toBe(false);
    expect(isSafePublicStorageUrl("http://192.168.1.10/bucket")).toBe(false);
    expect(isSafePublicStorageUrl("https://cdn.example.com")).toBe(true);
  });
});

describe("updateSettings Server Action auth & validation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function validSettingsFormData(overrides: Record<string, string> = {}) {
    const fd = new FormData();
    const defaults: Record<string, string> = {
      name: "My Store",
      logoUrl: "",
      primaryColor: "#0f2044",
      accentColor: "#f5c518",
      currency: "$",
      currencyDecimals: "2",
      taxRate: "10",
      taxName: "VAT",
      receiptFooter: "Thanks",
      language: "en",
      loyaltyEnabled: "false",
      loyaltyEarnRate: "1",
      loyaltyRedeemValue: "100",
      lowStockThreshold: "5",
      storageProvider: "local",
      ...overrides,
    };
    for (const [k, v] of Object.entries(defaults)) fd.set(k, v);
    return fd;
  }

  it("rejects unauthenticated and non-ADMIN callers", async () => {
    mockGetSession.mockResolvedValueOnce(null);
    await expect(updateSettings(validSettingsFormData())).rejects.toThrow(
      /Unauthorized/i,
    );

    mockGetSession.mockResolvedValueOnce({
      user: { id: "c1", role: "CASHIER" },
    });
    await expect(updateSettings(validSettingsFormData())).rejects.toThrow(
      /Forbidden/i,
    );
    expect(mockPrisma.businessSettings.upsert).not.toHaveBeenCalled();
  });

  it("rejects Stored XSS hex colors and SSRF endpoints for ADMIN", async () => {
    mockGetSession.mockResolvedValue({ user: { id: "a1", role: "ADMIN" } });

    await expect(
      updateSettings(
        validSettingsFormData({
          primaryColor: "</style><script>alert(1)</script>",
        }),
      ),
    ).rejects.toThrow();

    await expect(
      updateSettings(
        validSettingsFormData({
          storageEndpoint: "https://169.254.169.254",
        }),
      ),
    ).rejects.toThrow();

    await expect(
      updateSettings(
        validSettingsFormData({
          logoUrl: "javascript:alert(1)",
        }),
      ),
    ).rejects.toThrow();

    expect(mockPrisma.businessSettings.upsert).not.toHaveBeenCalled();
  });

  it("saves valid settings for ADMIN", async () => {
    mockGetSession.mockResolvedValue({ user: { id: "a1", role: "ADMIN" } });
    mockPrisma.businessSettings.upsert.mockResolvedValue({});

    await updateSettings(
      validSettingsFormData({ currencyDecimals: "0", taxRate: "7.5" }),
    );
    expect(mockPrisma.businessSettings.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          primaryColor: "#0f2044",
          currencyDecimals: 0,
          taxRate: 0.075,
        }),
      }),
    );
  });
});

describe("product-actions Server Actions RBAC", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("blocks unauthenticated and CASHIER callers on create/update/deleteProduct", async () => {
    const fd = new FormData();
    fd.set("name", "Coffee");
    fd.set("price", "5");

    mockGetSession.mockResolvedValue(null);
    await expect(createProduct(fd)).rejects.toThrow(/Unauthorized/i);
    await expect(updateProduct("p1", fd)).rejects.toThrow(/Unauthorized/i);
    await expect(deleteProduct("p1")).rejects.toThrow(/Unauthorized/i);

    mockGetSession.mockResolvedValue({ user: { id: "c1", role: "CASHIER" } });
    await expect(createProduct(fd)).rejects.toThrow(/Forbidden/i);
    await expect(updateProduct("p1", fd)).rejects.toThrow(/Forbidden/i);
    await expect(deleteProduct("p1")).rejects.toThrow(/Forbidden/i);

    expect(mockPrisma.product.create).not.toHaveBeenCalled();
    expect(mockPrisma.product.update).not.toHaveBeenCalled();
    expect(mockPrisma.product.delete).not.toHaveBeenCalled();
  });
});

describe("API routes authentication & RBAC enforcement", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 401 for unauthenticated requests across protected endpoints", async () => {
    mockGetSession.mockResolvedValue(null);

    expect((await getCustomerDuplicates()).status).toBe(401);
    expect(
      (
        await mergeCustomers(
          new Request("http://localhost/api/customers/merge", {
            method: "POST",
            body: "{}",
          }),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await updateCustomer(
          new NextRequest("http://localhost/api/customers/c1", { method: "PUT" }),
          { params: Promise.resolve({ id: "c1" }) },
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await deleteCustomer(
          new NextRequest("http://localhost/api/customers/c1", {
            method: "DELETE",
          }),
          { params: Promise.resolve({ id: "c1" }) },
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await searchProducts(
          new NextRequest("http://localhost/api/products/search?q=coffee"),
        )
      ).status,
    ).toBe(401);
    expect(
      (await exportSales(new NextRequest("http://localhost/api/sales/export")))
        .status,
    ).toBe(401);
    expect((await getSettings()).status).toBe(401);
    expect(
      (await getSuppliers(new NextRequest("http://localhost/api/suppliers")))
        .status,
    ).toBe(401);
    expect(
      (
        await createSupplier(
          new NextRequest("http://localhost/api/suppliers", {
            method: "POST",
            body: JSON.stringify({ name: "Acme Beans" }),
          }),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await getStockAdjustments(
          new NextRequest("http://localhost/api/stock-adjustments"),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await createStockAdjustment(
          new NextRequest("http://localhost/api/stock-adjustments", {
            method: "POST",
            body: JSON.stringify({
              productId: "p1",
              delta: 5,
              reason: "RECEIVED",
            }),
          }),
        )
      ).status,
    ).toBe(401);
  });

  it("returns 403 for CASHIER on admin-only endpoints while allowing POS search/settings", async () => {
    mockGetSession.mockResolvedValue({ user: { id: "c1", role: "CASHIER" } });

    expect((await getCustomerDuplicates()).status).toBe(403);
    expect(
      (
        await mergeCustomers(
          new Request("http://localhost/api/customers/merge", {
            method: "POST",
            body: "{}",
          }),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await updateCustomer(
          new NextRequest("http://localhost/api/customers/c1", { method: "PUT" }),
          { params: Promise.resolve({ id: "c1" }) },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await deleteCustomer(
          new NextRequest("http://localhost/api/customers/c1", {
            method: "DELETE",
          }),
          { params: Promise.resolve({ id: "c1" }) },
        )
      ).status,
    ).toBe(403);
    expect(
      (await exportSales(new NextRequest("http://localhost/api/sales/export")))
        .status,
    ).toBe(403);
    expect(
      (await getSuppliers(new NextRequest("http://localhost/api/suppliers")))
        .status,
    ).toBe(403);
    expect(
      (
        await createSupplier(
          new NextRequest("http://localhost/api/suppliers", {
            method: "POST",
            body: JSON.stringify({ name: "Acme Beans" }),
          }),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await getStockAdjustments(
          new NextRequest("http://localhost/api/stock-adjustments"),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await createStockAdjustment(
          new NextRequest("http://localhost/api/stock-adjustments", {
            method: "POST",
            body: JSON.stringify({
              productId: "p1",
              delta: 5,
              reason: "RECEIVED",
            }),
          }),
        )
      ).status,
    ).toBe(403);

    expect(mockPrisma.supplier.findMany).not.toHaveBeenCalled();
    expect(mockPrisma.supplier.create).not.toHaveBeenCalled();
    expect(mockPrisma.stockAdjustment.findMany).not.toHaveBeenCalled();
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();

    // POS search and settings read succeed for authenticated Cashier
    mockPrisma.product.findMany.mockResolvedValue([]);
    expect(
      (
        await searchProducts(
          new NextRequest("http://localhost/api/products/search?q=coffee"),
        )
      ).status,
    ).toBe(200);
    mockPrisma.businessSettings.findUnique.mockResolvedValue(null);
    expect((await getSettings()).status).toBe(200);
  });

  it("allows ADMIN on suppliers and stock-adjustments endpoints", async () => {
    mockGetSession.mockResolvedValue({ user: { id: "a1", role: "ADMIN" } });
    mockPrisma.supplier.findMany.mockResolvedValue([]);
    mockPrisma.supplier.create.mockResolvedValue({ id: "s1", name: "Acme Beans" });
    mockPrisma.stockAdjustment.findMany.mockResolvedValue([]);
    mockPrisma.$transaction.mockResolvedValue({ ok: true, adjustment: { id: "adj1" } });

    expect(
      (await getSuppliers(new NextRequest("http://localhost/api/suppliers")))
        .status,
    ).toBe(200);
    expect(
      (
        await createSupplier(
          new NextRequest("http://localhost/api/suppliers", {
            method: "POST",
            body: JSON.stringify({ name: "Acme Beans" }),
          }),
        )
      ).status,
    ).toBe(201);
    expect(
      (
        await getStockAdjustments(
          new NextRequest("http://localhost/api/stock-adjustments"),
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await createStockAdjustment(
          new NextRequest("http://localhost/api/stock-adjustments", {
            method: "POST",
            body: JSON.stringify({
              productId: "p1",
              delta: 5,
              reason: "RECEIVED",
            }),
          }),
        )
      ).status,
    ).toBe(200);
  });

  it("enforces admin page access on EditProductPage (/products/[id]/edit)", async () => {
    mockGetSession.mockResolvedValue(null);
    await expect(
      EditProductPage({ params: Promise.resolve({ id: "p1" }) }),
    ).rejects.toThrow("NEXT_REDIRECT:/login");

    mockGetSession.mockResolvedValue({ user: { id: "c1", role: "CASHIER" } });
    await expect(
      EditProductPage({ params: Promise.resolve({ id: "p1" }) }),
    ).rejects.toThrow("NEXT_REDIRECT:/pos");
    expect(mockPrisma.product.findUnique).not.toHaveBeenCalled();

    mockGetSession.mockResolvedValue({ user: { id: "a1", role: "ADMIN" } });
    mockPrisma.product.findUnique.mockResolvedValue({
      id: "p1",
      name: "Espresso",
      price: 4.5,
      cost: 1.2,
    });
    const element = await EditProductPage({
      params: Promise.resolve({ id: "p1" }),
    });
    expect(mockPrisma.product.findUnique).toHaveBeenCalledWith({
      where: { id: "p1" },
    });
    expect(element).toBeTruthy();
  });
});

describe("Setup fail-closed guard & proxy cookie shape", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("DATABASE_URL", "postgresql://test:test@localhost:5432/test");
    vi.stubEnv("BETTER_AUTH_SECRET", "test-secret");
  });

  it("fails closed when DB probe errors instead of swallowing", async () => {
    mockPgConnect.mockRejectedValueOnce(new Error("ECONNREFUSED"));
    const guard = await checkSetupMutationGuard({ requireSchema: false });
    expect(guard.allowed).toBe(false);
    if (!guard.allowed) expect(guard.status).toBe(503);
  });

  it("blocks setup mutations with 403 once setupComplete is true", async () => {
    mockPgConnect.mockResolvedValueOnce(undefined);
    mockPgQuery
      .mockResolvedValueOnce({ rows: [{ tbl: "BusinessSettings" }] })
      .mockResolvedValueOnce({ rows: [{ setupComplete: true }] })
      .mockResolvedValueOnce({ rows: [{ cnt: "1" }] });

    const guard = await checkSetupMutationGuard({
      requireSchema: true,
      requireNoAdmin: true,
    });
    expect(guard).toEqual({
      allowed: false,
      status: 403,
      error: "Setup already complete",
      setupComplete: true,
    });
  });

  it("treats forged session cookie without token.signature dot as unauthenticated in proxy", () => {
    const req = new NextRequest("http://localhost:3000/api/products", {
      headers: {
        cookie: "olgax-setup-complete=1; better-auth.session_token=forged",
      },
    });
    const res = proxy(req);
    expect(res.status).toBe(401);
  });
});
