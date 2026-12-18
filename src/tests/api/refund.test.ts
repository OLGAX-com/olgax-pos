import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/sales/[id]/refund/route";
import { auth } from "@/lib/auth";

type SaleItemFixture = {
  id: string;
  name: string;
  productId: string | null;
  quantity: number;
  price: number;
  unitCost: number | null;
  total: number;
};

type SaleFixture = {
  customerId?: string;
  subtotal?: number;
  loyaltyLogs?: { type: string; delta: number; note?: string }[];
  id: string;
  status: string;
  discountAmount: number;
  taxAmount: number;
  items: SaleItemFixture[];
};

type RefundItemInput = {
  saleItemId: string;
  productId: string | null;
  name: string;
  quantity: number;
  unitPrice: number;
  netAmount: number;
  taxAmount: number;
  unitCost: number | null;
};

type RefundCreateInput = {
  saleId: string;
  userId: string;
  amount: number;
  taxAmount: number;
  reason: string | null;
  items: {
    saleItemId: string;
    productId: string | null;
    name: string;
    quantity: number;
    price: number;
    netAmount: number;
    taxAmount: number;
  }[];
  restoreStock: boolean;
  refundItems: { create: RefundItemInput[] };
};

const { db, mockPrisma } = vi.hoisted(() => {
  const db: {
    sale: SaleFixture | null;
    refunds: { id: string; data: RefundCreateInput; refundItems: RefundItemInput[] }[];
    stock: Map<string, number>;
    adjustments: Record<string, unknown>[];
  } = {
    sale: null,
    refunds: [],
    stock: new Map(),
    adjustments: [],
  };

  const client = {
    customer: { update: vi.fn().mockResolvedValue({ loyaltyPoints: 100 }) },
    loyaltyLog: {
      create: vi.fn(async ({ data }) => {
        db.sale?.loyaltyLogs?.push(data);
        return data;
      }),
    },
    sale: {
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string; status: { in: string[] } };
          data: { status: string };
        }) => {
          if (!db.sale || db.sale.id !== where.id || !where.status.in.includes(db.sale.status)) {
            return { count: 0 };
          }
          db.sale.status = data.status;
          return { count: 1 };
        }
      ),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        if (!db.sale || db.sale.id !== where.id) return null;
        return {
          ...db.sale,
          items: db.sale.items.map((item) => ({ ...item })),
          refunds: db.refunds.map((refund) => ({
            refundItems: refund.refundItems,
          })),
        };
      }),
      update: vi.fn(
        async ({ where, data }: { where: { id: string }; data: { status: string } }) => {
          if (!db.sale || db.sale.id !== where.id) throw new Error("Sale missing");
          db.sale.status = data.status;
          return db.sale;
        }
      ),
    },
    refund: {
      create: vi.fn(async ({ data }: { data: RefundCreateInput }) => {
        const record = {
          id: `refund-${db.refunds.length + 1}`,
          data,
          refundItems: data.refundItems.create,
        };
        db.refunds.push(record);
        return { ...data, id: record.id, refundItems: record.refundItems };
      }),
    },
    product: {
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string };
          data: { stock: { increment: number } };
        }) => {
          const current = db.stock.get(where.id);
          if (current === undefined) return { count: 0 };
          db.stock.set(where.id, current + data.stock.increment);
          return { count: 1 };
        }
      ),
    },
    stockAdjustment: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        db.adjustments.push(data);
        return data;
      }),
    },
  };

  let saleLockTail = Promise.resolve();
  const mockPrisma = {
    ...client,
    $transaction: vi.fn(<T>(callback: (tx: typeof client) => Promise<T>) => {
      const lockState: { release: (() => void) | null } = { release: null };
      const transactionState: {
        snapshot: {
          sale: SaleFixture | null;
          refunds: typeof db.refunds;
          stock: Map<string, number>;
          adjustments: typeof db.adjustments;
        } | null;
      } = { snapshot: null };
      const txClient = {
        ...client,
        sale: {
          ...client.sale,
          updateMany: vi.fn(async (args: Parameters<typeof client.sale.updateMany>[0]) => {
            const previousLock = saleLockTail;
            saleLockTail = new Promise<void>((resolve) => {
              lockState.release = resolve;
            });
            await previousLock;
            transactionState.snapshot = {
              sale: db.sale ? structuredClone(db.sale) : null,
              refunds: structuredClone(db.refunds),
              stock: new Map(db.stock),
              adjustments: structuredClone(db.adjustments),
            };
            return client.sale.updateMany(args);
          }),
        },
      };

      return (async () => {
        try {
          return await callback(txClient);
        } catch (error) {
          if (transactionState.snapshot) {
            db.sale = transactionState.snapshot.sale;
            db.refunds = transactionState.snapshot.refunds;
            db.stock = transactionState.snapshot.stock;
            db.adjustments = transactionState.snapshot.adjustments;
          }
          throw error;
        } finally {
          lockState.release?.();
        }
      })();
    }),
  };

  return { db, mockPrisma };
});

vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: vi.fn(),
    },
  },
}));

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

function refundRequest(
  items: { saleItemId: string; quantity: number }[],
  options: { restoreStock?: boolean; reason?: string } = {}
) {
  return POST(
    new NextRequest("http://localhost/api/sales/sale-1/refund", {
      method: "POST",
      body: JSON.stringify({ ...options, items }),
    }),
    { params: Promise.resolve({ id: "sale-1" }) }
  );
}

describe("POST /api/sales/[id]/refund", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.sale = {
      id: "sale-1",
      status: "COMPLETED",
      discountAmount: 1,
      taxAmount: 0.9,
      items: [
        {
          id: "item-1",
          name: "Espresso",
          productId: "product-1",
          quantity: 2,
          price: 3.5,
          unitCost: 0.5,
          total: 7,
        },
        {
          id: "item-2",
          name: "Green tea",
          productId: "product-2",
          quantity: 1,
          price: 3,
          unitCost: 0.75,
          total: 3,
        },
      ],
    };
    db.refunds = [];
    db.stock = new Map([
      ["product-1", 5],
      ["product-2", 10],
    ]);
    db.adjustments = [];
    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: "admin-1", role: "ADMIN" },
    } as never);
  });

  it("reverses cumulative earned and redeemed shares exactly once across refunds", async () => {
    Object.assign(db.sale!, {
      customerId: "customer-1",
      subtotal: 10,
      loyaltyLogs: [
        { type: "EARN", delta: 9 },
        { type: "REDEEM", delta: -20 },
      ],
    });
    expect((await refundRequest([{ saleItemId: "item-1", quantity: 1 }])).status).toBe(200);
    expect(db.sale?.loyaltyLogs?.slice(2).map((log) => log.delta)).toEqual([7, -3]);
    const final = await refundRequest([
      { saleItemId: "item-1", quantity: 1 },
      { saleItemId: "item-2", quantity: 1 },
    ]);
    expect(final.status).toBe(200);
    expect(db.sale?.loyaltyLogs?.slice(2).map((log) => log.delta)).toEqual([7, -3, 13, -6]);
    expect(mockPrisma.customer.update.mock.calls.map(([args]) => args.data.loyaltyPoints)).toEqual([
      { increment: 7 },
      { decrement: 3 },
      { increment: 13 },
      { decrement: 6 },
    ]);
    expect((await refundRequest([{ saleItemId: "item-1", quantity: 1 }])).status).toBe(400);
    expect(mockPrisma.loyaltyLog.create).toHaveBeenCalledTimes(4);
  });

  it("limits earned point reversals to the available balance", async () => {
    Object.assign(db.sale!, {
      customerId: "customer-1",
      subtotal: 10,
      loyaltyLogs: [{ type: "EARN", delta: 10 }],
    });
    mockPrisma.customer.update.mockResolvedValueOnce({ loyaltyPoints: 1 });
    const res = await refundRequest([{ saleItemId: "item-2", quantity: 1 }]);
    expect(res.status).toBe(200);
    expect(mockPrisma.customer.update).toHaveBeenLastCalledWith({
      where: { id: "customer-1" },
      data: { loyaltyPoints: { decrement: 1 } },
    });
    expect(db.sale?.loyaltyLogs?.at(-1)?.delta).toBe(-1);
  });

  it("supports sequential partial refunds and restores stock with audit records", async () => {
    const first = await refundRequest([{ saleItemId: "item-1", quantity: 1 }]);
    const firstBody = await first.json();

    expect(first.status).toBe(200);
    expect(firstBody.refund.amount).toBe(3.47);
    expect(db.sale?.status).toBe("PARTIALLY_REFUNDED");
    expect(db.stock.get("product-1")).toBe(6);
    expect(db.adjustments).toHaveLength(1);
    expect(db.refunds[0].refundItems[0].unitCost).toBe(0.5);

    const second = await refundRequest([
      { saleItemId: "item-1", quantity: 1 },
      { saleItemId: "item-2", quantity: 1 },
    ]);
    const secondBody = await second.json();

    expect(second.status).toBe(200);
    expect(secondBody.refund.amount).toBe(6.43);
    expect(db.sale?.status).toBe("REFUNDED");
    expect(db.stock.get("product-1")).toBe(7);
    expect(db.stock.get("product-2")).toBe(11);
    expect(db.adjustments).toHaveLength(3);

    const repeated = await refundRequest([{ saleItemId: "item-1", quantity: 1 }]);
    expect(repeated.status).toBe(400);
    expect(db.refunds).toHaveLength(2);
    expect(db.adjustments).toHaveLength(3);
  });

  it("rejects client-supplied prices instead of trusting refund amounts", async () => {
    const response = await POST(
      new NextRequest("http://localhost/api/sales/sale-1/refund", {
        method: "POST",
        body: JSON.stringify({
          items: [{ saleItemId: "item-1", quantity: 1, price: 0.01 }],
        }),
      }),
      { params: Promise.resolve({ id: "sale-1" }) }
    );

    expect(response.status).toBe(400);
    expect(db.refunds).toHaveLength(0);
    expect(db.stock.get("product-1")).toBe(5);
  });

  it("serializes competing requests so a sale cannot be refunded past its quantity", async () => {
    if (!db.sale) throw new Error("Sale fixture not initialized");
    db.sale.items[0].quantity = 1;
    db.sale.items[0].total = 3.5;

    const responses = await Promise.all([
      refundRequest([{ saleItemId: "item-1", quantity: 1 }]),
      refundRequest([{ saleItemId: "item-1", quantity: 1 }]),
    ]);

    expect(responses.map((response) => response.status).sort()).toEqual([200, 400]);
    expect(db.refunds).toHaveLength(1);
    expect(db.stock.get("product-1")).toBe(6);
  });

  it("rolls back an over-refund attempt without changing stock or refund history", async () => {
    await refundRequest([{ saleItemId: "item-1", quantity: 1 }]);

    const response = await refundRequest([{ saleItemId: "item-1", quantity: 2 }]);

    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe("QUANTITY_EXCEEDS_REMAINING");
    expect(db.sale?.status).toBe("PARTIALLY_REFUNDED");
    expect(db.refunds).toHaveLength(1);
    expect(db.stock.get("product-1")).toBe(6);
    expect(db.adjustments).toHaveLength(1);
  });

  it("does not restore stock or create adjustments when stock restoration is disabled", async () => {
    const response = await refundRequest([{ saleItemId: "item-1", quantity: 1 }], {
      restoreStock: false,
    });

    expect(response.status).toBe(200);
    expect(db.stock.get("product-1")).toBe(5);
    expect(db.adjustments).toHaveLength(0);
    expect(db.refunds[0].data.restoreStock).toBe(false);
  });
});
