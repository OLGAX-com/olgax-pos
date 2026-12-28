import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { escapeCsvCell } from "@/lib/csv";
import { useCartStore } from "@/store/cart";
import {
  computeSaleTotals,
  resolveEffectiveTaxRate,
  SaleHttpError,
  saleSchema,
} from "@/lib/sale-pricing";

const { mockGetSession, mockTransaction, mockFire } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockTransaction: vi.fn(),
  mockFire: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("next/headers", () => ({
  headers: vi.fn().mockResolvedValue(new Headers()),
}));

vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: mockGetSession,
    },
  },
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    $transaction: mockTransaction,
    sale: {
      findMany: vi.fn(),
    },
  },
}));

vi.mock("@/lib/plugins", () => ({
  pluginRegistry: {
    fire: mockFire,
  },
}));

import { POST as createSale } from "@/app/api/sales/route";
import { GET as exportSalesCsv } from "@/app/api/sales/export/route";
import { prisma } from "@/lib/db";

describe("escapeCsvCell (CSV formula injection prevention)", () => {
  it("neutralizes formula-leading characters with a single quote prefix", () => {
    expect(escapeCsvCell("=CMD|'/C calc'!A0")).toBe("\"'=CMD|'/C calc'!A0\"");
    expect(escapeCsvCell("+1+1")).toBe('"\'+1+1"');
    expect(escapeCsvCell("-100")).toBe('"\'-100"');
    expect(escapeCsvCell("@SUM(A1:A5)")).toBe('"\'@SUM(A1:A5)"');
    expect(escapeCsvCell("\t=1+1")).toBe('"\'\t=1+1"');
    expect(escapeCsvCell("\r=1+1")).toBe('"\'\r=1+1"');
  });

  it("quotes safe strings and doubles internal quotes without altering content", () => {
    expect(escapeCsvCell('Latte "Large"')).toBe('"Latte ""Large"""');
    expect(escapeCsvCell("Espresso")).toBe('"Espresso"');
    expect(escapeCsvCell(42.5)).toBe('"42.5"');
    expect(escapeCsvCell(null)).toBe('""');
  });
});

describe("saleSchema & pricing helpers", () => {
  it("rejects negative item price", () => {
    const res = saleSchema.safeParse({
      items: [{ productId: "p1", name: "Coffee", price: -5, quantity: 1 }],
    });
    expect(res.success).toBe(false);
  });

  it("rejects percentage discount above 100", () => {
    const res = saleSchema.safeParse({
      items: [{ productId: "p1", quantity: 1 }],
      discountType: "percent",
      discountAmount: 200,
    });
    expect(res.success).toBe(false);
  });

  it("allows percentage discount within 0..100", () => {
    const res = saleSchema.safeParse({
      items: [{ productId: "p1", quantity: 1 }],
      discountType: "percent",
      discountAmount: 100,
    });
    expect(res.success).toBe(true);
  });

  // Sale money columns are Decimal(10, 2) in prisma/schema.prisma, so the
  // largest storable amount is 99,999,999.99 (#54).
  it.each([
    ["tipAmount", { tipAmount: 100_000_000 }],
    ["discountAmount", { discountAmount: 100_000_000 }],
    ["amountTendered", { amountTendered: 100_000_000 }],
    ["paymentLines.amount", { paymentLines: [{ method: "CARD", amount: 100_000_000 }] }],
  ])("rejects %s above the Decimal(10, 2) maximum", (_field, extra) => {
    const res = saleSchema.safeParse({
      items: [{ productId: "p1", quantity: 1 }],
      ...extra,
    });
    expect(res.success).toBe(false);
  });

  it("rejects an item price above the Decimal(10, 2) maximum", () => {
    const res = saleSchema.safeParse({
      items: [{ productId: "p1", price: 100_000_000, quantity: 1 }],
    });
    expect(res.success).toBe(false);
  });

  it("accepts money amounts equal to the Decimal(10, 2) maximum", () => {
    const res = saleSchema.safeParse({
      items: [{ productId: "p1", price: 99_999_999.99, quantity: 1 }],
      tipAmount: 99_999_999.99,
      discountAmount: 99_999_999.99,
      amountTendered: 99_999_999.99,
      paymentLines: [{ method: "CARD", amount: 99_999_999.99 }],
    });
    expect(res.success).toBe(true);
  });

  it("rejects tax rate override for non-ADMIN users", () => {
    expect(() => resolveEffectiveTaxRate(0, 0.1, "CASHIER")).toThrowError(SaleHttpError);
    expect(resolveEffectiveTaxRate(0.1, 0.1, "CASHIER")).toBe(0.1);
    expect(resolveEffectiveTaxRate(undefined, 0.1, "CASHIER")).toBe(0.1);
    expect(resolveEffectiveTaxRate(0, 0.1, "ADMIN")).toBe(0);
  });

  it("bounds fixed discount and loyalty discount so totals never go negative", () => {
    const result = computeSaleTotals({
      items: [
        {
          productId: "p1",
          name: "Coffee",
          price: 10,
          quantity: 2,
          total: 20,
        },
      ],
      taxRate: 0.1,
      discountAmount: 500,
      discountType: "fixed",
      tipAmount: 2,
      loyaltyDiscount: 10,
    });

    expect(result.subtotal).toBe(20);
    expect(result.discountValue).toBe(20);
    expect(result.totalDiscount).toBe(20);
    expect(result.taxAmount).toBe(0);
    expect(result.total).toBe(2);
  });
});

describe("POST /api/sales server-side enforcement", () => {
  let mockTx: {
    product: { findMany: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn> };
    businessSettings: { findUnique: ReturnType<typeof vi.fn> };
    customer: {
      findUnique: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
      updateMany: ReturnType<typeof vi.fn>;
    };
    sale: { create: ReturnType<typeof vi.fn> };
    loyaltyLog: { create: ReturnType<typeof vi.fn> };
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockTx = {
      product: {
        findMany: vi
          .fn()
          .mockResolvedValue([{ id: "prod-1", name: "Coffee", price: "12.50", cost: "4.25" }]),
        update: vi.fn().mockResolvedValue({}),
      },
      businessSettings: {
        findUnique: vi.fn().mockResolvedValue({
          taxRate: "0.10",
          loyaltyEnabled: false,
          loyaltyEarnRate: "1",
          loyaltyRedeemValue: "100",
        }),
      },
      customer: {
        findUnique: vi.fn(),
        update: vi.fn(),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      sale: {
        create: vi.fn().mockImplementation(async ({ data }) => ({
          id: "sale-1",
          ...data,
          items: data.items.create,
        })),
      },
      loyaltyLog: {
        create: vi.fn(),
      },
    };
    mockTransaction.mockImplementation(async (cb) => cb(mockTx));
  });

  it("returns 409 PRICE_CHANGED when client price is stale or tampered, and ignores client price when omitted", async () => {
    mockGetSession.mockResolvedValue({
      user: { id: "cashier-1", role: "CASHIER" },
    });

    // Stale/tampered price triggers 409 reconciliation with authoritative DB price
    const staleReq = new NextRequest("http://localhost/api/sales", {
      method: "POST",
      body: JSON.stringify({
        items: [{ productId: "prod-1", name: "Free Coffee", price: 1, quantity: 1 }],
        paymentMethod: "CASH",
        amountTendered: 1,
      }),
    });

    const staleRes = await createSale(staleReq);
    expect(staleRes.status).toBe(409);
    const staleJson = await staleRes.json();
    expect(staleJson.code).toBe("PRICE_CHANGED");
    expect(staleJson.updatedItems).toEqual([
      {
        productId: "prod-1",
        name: "Coffee",
        price: 12.5,
        submittedPrice: 1,
      },
    ]);
    expect(mockTx.sale.create).not.toHaveBeenCalled();

    // When price is omitted, authoritative DB Product.price and BusinessSettings.taxRate are used
    const validReq = new NextRequest("http://localhost/api/sales", {
      method: "POST",
      body: JSON.stringify({
        items: [{ productId: "prod-1", quantity: 2 }],
        paymentMethod: "CARD",
      }),
    });

    const validRes = await createSale(validReq);
    expect(validRes.status).toBe(201);
    const json = await validRes.json();
    expect(json.sale.subtotal).toBe(25);
    expect(json.sale.taxRate).toBe(0.1);
    expect(json.sale.taxAmount).toBe(2.5);
    expect(json.sale.total).toBe(27.5);
    expect(json.sale.items[0].name).toBe("Coffee");
    expect(json.sale.items[0].price).toBe(12.5);
    expect(json.sale.items[0].unitCost).toBe(4.25);
  });

  it.each([
    { price: -1, status: 400 },
    { price: 0, status: 409 },
    { price: 5, status: 409 },
    { price: 19.999, status: 409 },
    { price: 20.001, status: 409 },
  ])("rejects a submitted price of $price for a 20.00 product", async ({ price, status }) => {
    mockGetSession.mockResolvedValue({ user: { id: "cashier-1", role: "CASHIER" } });
    mockTx.product.findMany.mockResolvedValue([{ id: "prod-1", name: "Coffee", price: "20.00" }]);

    const response = await createSale(
      new NextRequest("http://localhost/api/sales", {
        method: "POST",
        body: JSON.stringify({
          items: [{ productId: "prod-1", price, quantity: 10 }],
          paymentMethod: "OTHER",
        }),
      })
    );

    expect(response.status).toBe(status);
    if (status === 409) {
      expect(await response.json()).toMatchObject({
        code: "PRICE_CHANGED",
        updatedItems: [{ productId: "prod-1", price: 20, submittedPrice: price }],
      });
    }
    expect(mockTx.sale.create).not.toHaveBeenCalled();
    expect(mockTx.product.update).not.toHaveBeenCalled();
    expect(mockFire).not.toHaveBeenCalled();
  });

  it.each(["-1.00", "NaN"])(
    "blocks invalid catalog price %s even without a submitted price",
    async (price) => {
      mockGetSession.mockResolvedValue({ user: { id: "cashier-1", role: "CASHIER" } });
      mockTx.product.findMany.mockResolvedValue([{ id: "prod-1", name: "Coffee", price }]);
      const response = await createSale(
        new NextRequest("http://localhost/api/sales", {
          method: "POST",
          body: JSON.stringify({
            items: [{ productId: "prod-1", quantity: 1 }],
            paymentMethod: "OTHER",
          }),
        })
      );

      expect(response.status).toBe(400);
      expect(mockTx.sale.create).not.toHaveBeenCalled();
      expect(mockTx.product.update).not.toHaveBeenCalled();
    }
  );

  it("allows a zero price when the catalog product is free", async () => {
    mockGetSession.mockResolvedValue({ user: { id: "cashier-1", role: "CASHIER" } });
    mockTx.product.findMany.mockResolvedValue([{ id: "prod-1", name: "Coffee", price: "0.00" }]);
    const response = await createSale(
      new NextRequest("http://localhost/api/sales", {
        method: "POST",
        body: JSON.stringify({
          items: [{ productId: "prod-1", price: 0, quantity: 1 }],
          paymentMethod: "OTHER",
        }),
      })
    );

    expect(response.status).toBe(201);
    expect((await response.json()).sale.total).toBe(0);
  });

  it.each([12.51, 2525252, -1, 0.001])(
    "rejects invalid tip %s before any sale writes",
    async (tipAmount) => {
      mockGetSession.mockResolvedValue({ user: { id: "cashier-1", role: "CASHIER" } });
      const res = await createSale(
        new NextRequest("http://localhost/api/sales", {
          method: "POST",
          body: JSON.stringify({
            items: [{ productId: "prod-1", quantity: 1 }],
            paymentMethod: "CARD",
            tipAmount,
          }),
        })
      );
      expect(res.status).toBe(400);
      expect(mockTx.sale.create).not.toHaveBeenCalled();
      expect(mockTx.product.update).not.toHaveBeenCalled();
      expect(mockFire).not.toHaveBeenCalled();
    }
  );

  it("accepts a tip exactly equal to the catalog subtotal before tax", async () => {
    mockGetSession.mockResolvedValue({ user: { id: "cashier-1", role: "CASHIER" } });
    const res = await createSale(
      new NextRequest("http://localhost/api/sales", {
        method: "POST",
        body: JSON.stringify({
          items: [{ productId: "prod-1", quantity: 2 }],
          paymentMethod: "CARD",
          tipAmount: 25,
        }),
      })
    );
    expect(res.status).toBe(201);
    expect((await res.json()).sale).toMatchObject({ tipAmount: 25, total: 52.5 });
  });

  it("rejects underpaid CASH and split-tender sales with 400", async () => {
    mockGetSession.mockResolvedValue({
      user: { id: "cashier-1", role: "CASHIER" },
    });

    const cashReq = new NextRequest("http://localhost/api/sales", {
      method: "POST",
      body: JSON.stringify({
        items: [{ productId: "prod-1", price: 12.5, quantity: 1 }],
        paymentMethod: "CASH",
        amountTendered: 1,
      }),
    });
    const cashRes = await createSale(cashReq);
    expect(cashRes.status).toBe(400);
    expect(mockTx.sale.create).not.toHaveBeenCalled();

    const splitReq = new NextRequest("http://localhost/api/sales", {
      method: "POST",
      body: JSON.stringify({
        items: [{ productId: "prod-1", price: 12.5, quantity: 1 }],
        paymentLines: [
          { method: "CASH", amount: 5 },
          { method: "CARD", amount: 5 },
        ],
      }),
    });
    const splitRes = await createSale(splitReq);
    expect(splitRes.status).toBe(400);
    expect(mockTx.sale.create).not.toHaveBeenCalled();
  });

  it.each([
    {
      label: "card and other",
      paymentLines: [
        { method: "CARD", amount: 10 },
        { method: "OTHER", amount: 10 },
      ],
    },
    {
      label: "cash, card, and other",
      paymentLines: [
        { method: "CASH", amount: 10 },
        { method: "CARD", amount: 10 },
        { method: "OTHER", amount: 10 },
      ],
    },
  ])("rejects non-cash overpayment when splitting across $label", async ({ paymentLines }) => {
    mockGetSession.mockResolvedValue({ user: { id: "cashier-1", role: "CASHIER" } });
    mockTx.product.findMany.mockResolvedValueOnce([{ id: "prod-1", name: "Coffee", price: "10" }]);
    mockTx.businessSettings.findUnique.mockResolvedValueOnce(null);

    const res = await createSale(
      new NextRequest("http://localhost/api/sales", {
        method: "POST",
        body: JSON.stringify({
          items: [{ productId: "prod-1", quantity: 1 }],
          paymentLines,
        }),
      })
    );

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Non-cash payments cannot exceed the sale total" });
    expect(mockTx.sale.create).not.toHaveBeenCalled();
    expect(mockTx.product.update).not.toHaveBeenCalled();
  });

  it.each([
    { cash: 0, roundedCash: 0, card: 10.1, other: 3.65, paid: 13.75, change: 0 },
    { cash: 5, roundedCash: 5, card: 10.1, other: 3.65, paid: 18.75, change: 5 },
    { cash: 5.004, roundedCash: 5, card: 10.1, other: 0, paid: 15.1, change: 1.35 },
  ])(
    "records correct tender and change for a valid split ($paid tendered)",
    async ({ cash, roundedCash, card, other, paid, change }) => {
      mockGetSession.mockResolvedValue({ user: { id: "cashier-1", role: "CASHIER" } });

      const res = await createSale(
        new NextRequest("http://localhost/api/sales", {
          method: "POST",
          body: JSON.stringify({
            items: [{ productId: "prod-1", quantity: 1 }],
            amountTendered: 100,
            paymentLines: [
              { method: "CASH", amount: cash },
              { method: "CARD", amount: card },
              { method: "OTHER", amount: other },
            ],
          }),
        })
      );

      expect(res.status).toBe(201);
      const { sale } = await res.json();
      expect(sale).toMatchObject({
        total: 13.75,
        amountTendered: paid,
        changeDue: change,
        paymentLines: [
          { method: "CASH", amount: roundedCash },
          { method: "CARD", amount: card },
          { method: "OTHER", amount: other },
        ],
      });
    }
  );

  it("blocks cashier from overriding store tax rate with 403", async () => {
    mockGetSession.mockResolvedValue({
      user: { id: "cashier-1", role: "CASHIER" },
    });

    const req = new NextRequest("http://localhost/api/sales", {
      method: "POST",
      body: JSON.stringify({
        items: [{ productId: "prod-1", price: 12.5, quantity: 1 }],
        taxRate: 0,
        amountTendered: 12.5,
      }),
    });

    const res = await createSale(req);
    expect(res.status).toBe(403);
    expect(mockTx.sale.create).not.toHaveBeenCalled();
  });

  it("allows ADMIN to override tax rate", async () => {
    mockGetSession.mockResolvedValue({
      user: { id: "admin-1", role: "ADMIN" },
    });

    const req = new NextRequest("http://localhost/api/sales", {
      method: "POST",
      body: JSON.stringify({
        items: [{ productId: "prod-1", price: 12.5, quantity: 1 }],
        taxRate: 0,
        amountTendered: 12.5,
      }),
    });

    const res = await createSale(req);
    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.sale.taxRate).toBe(0);
    expect(json.sale.taxAmount).toBe(0);
    expect(json.sale.total).toBe(12.5);
  });

  it("rejects percent discount > 100 with 400", async () => {
    mockGetSession.mockResolvedValue({
      user: { id: "admin-1", role: "ADMIN" },
    });

    const req = new NextRequest("http://localhost/api/sales", {
      method: "POST",
      body: JSON.stringify({
        items: [{ productId: "prod-1", quantity: 1 }],
        discountType: "percent",
        discountAmount: 200,
      }),
    });

    const res = await createSale(req);
    expect(res.status).toBe(400);
  });

  it("rejects a tip too large to store with a readable 400 instead of a 500 (#54)", async () => {
    mockGetSession.mockResolvedValue({
      user: { id: "cashier-1", role: "CASHIER" },
    });

    const req = new NextRequest("http://localhost/api/sales", {
      method: "POST",
      body: JSON.stringify({
        items: [{ productId: "prod-1", quantity: 1 }],
        paymentMethod: "CARD",
        tipAmount: 25_252_525_252_525,
      }),
    });

    const res = await createSale(req);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.code).toBe("AMOUNT_TOO_LARGE");
    expect(typeof json.error).toBe("string");
    expect(mockTx.sale.create).not.toHaveBeenCalled();
  });

  it("rejects sales whose computed amounts exceed the Decimal(10, 2) maximum with 400 (#54)", async () => {
    mockGetSession.mockResolvedValue({
      user: { id: "cashier-1", role: "CASHIER" },
    });

    // The subtotal is within the limit, but subtotal + tax is not
    mockTx.product.findMany.mockResolvedValue([
      { id: "prod-1", name: "Coffee", price: "95000000" },
    ]);
    const totalReq = new NextRequest("http://localhost/api/sales", {
      method: "POST",
      body: JSON.stringify({
        items: [{ productId: "prod-1", quantity: 1 }],
        paymentMethod: "CARD",
      }),
    });
    const totalRes = await createSale(totalReq);
    expect(totalRes.status).toBe(400);
    expect((await totalRes.json()).code).toBe("AMOUNT_TOO_LARGE");

    // Line total (price x quantity) overflows SaleItem.total
    mockTx.product.findMany.mockResolvedValue([
      { id: "prod-1", name: "Coffee", price: "99999999.99" },
    ]);
    const lineReq = new NextRequest("http://localhost/api/sales", {
      method: "POST",
      body: JSON.stringify({
        items: [{ productId: "prod-1", quantity: 2 }],
        paymentMethod: "CARD",
      }),
    });
    const lineRes = await createSale(lineReq);
    expect(lineRes.status).toBe(400);
    expect((await lineRes.json()).code).toBe("AMOUNT_TOO_LARGE");

    // Split-tender lines are each within the limit, but their sum
    // (stored as amountTendered) is not
    mockTx.product.findMany.mockResolvedValue([{ id: "prod-1", name: "Coffee", price: "12.50" }]);
    const splitReq = new NextRequest("http://localhost/api/sales", {
      method: "POST",
      body: JSON.stringify({
        items: [{ productId: "prod-1", quantity: 1 }],
        paymentLines: [
          { method: "CASH", amount: 60_000_000 },
          { method: "CARD", amount: 60_000_000 },
        ],
      }),
    });
    const splitRes = await createSale(splitReq);
    expect(splitRes.status).toBe(400);
    expect((await splitRes.json()).code).toBe("AMOUNT_TOO_LARGE");

    expect(mockTx.sale.create).not.toHaveBeenCalled();
  });

  it("rejects inactive or unknown products with 400", async () => {
    mockGetSession.mockResolvedValue({
      user: { id: "admin-1", role: "ADMIN" },
    });
    mockTx.product.findMany.mockResolvedValue([]);

    const req = new NextRequest("http://localhost/api/sales", {
      method: "POST",
      body: JSON.stringify({
        items: [{ productId: "missing-prod", quantity: 1 }],
      }),
    });

    const res = await createSale(req);
    expect(res.status).toBe(400);
  });

  it("records a full 20-point redemption separately from points earned on the sale", async () => {
    mockGetSession.mockResolvedValue({ user: { id: "cashier-1", role: "CASHIER" } });
    mockTx.businessSettings.findUnique.mockResolvedValue({
      taxRate: "0",
      loyaltyEnabled: true,
      loyaltyEarnRate: "1",
      loyaltyRedeemValue: "100",
    });
    mockTx.customer.findUnique.mockResolvedValue({ id: "cust-1", loyaltyPoints: 20 });
    const res = await createSale(
      new NextRequest("http://localhost/api/sales", {
        method: "POST",
        body: JSON.stringify({
          items: [{ productId: "prod-1", quantity: 1 }],
          customerId: "cust-1",
          loyaltyPointsUsed: 20,
          paymentMethod: "CARD",
        }),
      })
    );
    expect(res.status).toBe(201);
    expect((await res.json()).sale.total).toBe(12.3);
    expect(mockTx.customer.updateMany).toHaveBeenCalledWith({
      where: { id: "cust-1", loyaltyPoints: { gte: 20 } },
      data: { loyaltyPoints: { decrement: 20 } },
    });
    expect(
      mockTx.loyaltyLog.create.mock.calls.map(([{ data }]) => [data.type, data.delta])
    ).toEqual([
      ["REDEEM", -20],
      ["EARN", 12],
    ]);
  });

  it("only deducts loyalty points for the discount actually applied", async () => {
    mockGetSession.mockResolvedValue({
      user: { id: "cashier-1", role: "CASHIER" },
    });
    mockTx.businessSettings.findUnique.mockResolvedValue({
      taxRate: "0",
      loyaltyEnabled: true,
      loyaltyEarnRate: "1",
      loyaltyRedeemValue: "100",
    });
    mockTx.customer.findUnique.mockResolvedValue({
      id: "cust-1",
      loyaltyPoints: 1000,
    });

    // Item price is 12.50, fixed discount is 10.00 -> only 2.50 remaining for loyalty (250 pts)
    const req = new NextRequest("http://localhost/api/sales", {
      method: "POST",
      body: JSON.stringify({
        items: [{ productId: "prod-1", quantity: 1 }],
        discountType: "fixed",
        discountAmount: 10,
        customerId: "cust-1",
        loyaltyPointsUsed: 1000,
        amountTendered: 0,
      }),
    });

    const res = await createSale(req);
    expect(res.status).toBe(201);
    expect(mockTx.customer.updateMany).toHaveBeenCalledWith({
      where: { id: "cust-1", loyaltyPoints: { gte: 250 } },
      data: { loyaltyPoints: { decrement: 250 } },
    });
    expect(mockFire).toHaveBeenCalledWith(
      "onSaleComplete",
      expect.objectContaining({
        loyaltyPointsUsed: 250,
      })
    );
  });

  it("syncs stale cart prices in useCartStore via syncItemPrices", () => {
    useCartStore.getState().clearCart();
    useCartStore.getState().addItem({
      productId: "prod-1",
      name: "Old Coffee",
      price: 1,
      stock: 10,
    });
    useCartStore.getState().syncItemPrices([{ productId: "prod-1", name: "Coffee", price: 12.5 }]);
    const item = useCartStore.getState().items[0];
    expect(item.price).toBe(12.5);
    expect(item.name).toBe("Coffee");
  });

  it("rejects with 400 when atomic loyalty decrement fails due to concurrent overdraw", async () => {
    mockGetSession.mockResolvedValue({
      user: { id: "cashier-1", role: "CASHIER" },
    });
    mockTx.businessSettings.findUnique.mockResolvedValue({
      taxRate: "0",
      loyaltyEnabled: true,
      loyaltyEarnRate: "1",
      loyaltyRedeemValue: "100",
    });
    mockTx.customer.findUnique.mockResolvedValue({
      id: "cust-1",
      loyaltyPoints: 500,
    });
    // Simulate concurrent sale consuming the points before updateMany executes
    mockTx.customer.updateMany.mockResolvedValue({ count: 0 });

    const req = new NextRequest("http://localhost/api/sales", {
      method: "POST",
      body: JSON.stringify({
        items: [{ productId: "prod-1", quantity: 1 }],
        customerId: "cust-1",
        loyaltyPointsUsed: 500,
      }),
    });

    const res = await createSale(req);
    expect(res.status).toBe(400);
  });
});

describe("GET /api/sales/export CSV formula sanitization", () => {
  it("neutralizes dangerous item names in exported CSV", async () => {
    mockGetSession.mockResolvedValue({
      user: { id: "admin-1", role: "ADMIN" },
    });
    vi.mocked(prisma.sale.findMany).mockResolvedValue([
      {
        id: "sale-1",
        createdAt: new Date("2026-12-01T10:00:00Z"),
        status: "COMPLETED",
        paymentMethod: "CASH",
        subtotal: 10,
        discountAmount: 0,
        taxAmount: 1,
        total: 11,
        items: [
          {
            quantity: 1,
            name: "=1+1",
            product: { name: "=1+1", sku: "SKU1" },
          },
        ],
      },
    ] as never);

    const req = new NextRequest("http://localhost/api/sales/export");
    const res = await exportSalesCsv(req);
    expect(res.status).toBe(200);
    const csv = await res.text();
    // "1x =1+1" does not start with =, let's verify ID or cell starting with formula
    expect(csv).toContain('"sale-1"');

    // Now test item/id starting directly with formula character
    vi.mocked(prisma.sale.findMany).mockResolvedValue([
      {
        id: "=CMD|calc",
        createdAt: new Date("2026-12-01T10:00:00Z"),
        status: "COMPLETED",
        paymentMethod: "CASH",
        subtotal: 10,
        discountAmount: 0,
        taxAmount: 1,
        total: 11,
        items: [],
      },
    ] as never);
    const res2 = await exportSalesCsv(req);
    const csv2 = await res2.text();
    expect(csv2).toContain('"\'=CMD|calc"');
  });
});
