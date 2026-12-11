import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/stock-adjustments/route";
import { auth } from "@/lib/auth";

type Where = { id: string; stock?: { gte?: number } };
type StockData = { stock: { increment: number } };

// In-memory stand-in for the database. Each write applies its WHERE clause and
// its change in one step, as a single SQL UPDATE does; every call first yields
// so that concurrent requests interleave between awaits.
const { db, mockPrisma } = vi.hoisted(() => {
  const db = {
    stock: new Map<string, number>(),
    adjustments: [] as unknown[],
  };
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  const product = {
    findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
      await tick();
      const stock = db.stock.get(where.id);
      return stock === undefined ? null : { id: where.id, stock };
    }),
    update: vi.fn(async ({ where, data }: { where: { id: string }; data: StockData }) => {
      await tick();
      const stock = db.stock.get(where.id);
      if (stock === undefined) throw new Error("Record not found");
      db.stock.set(where.id, stock + data.stock.increment);
      return { id: where.id, stock: stock + data.stock.increment };
    }),
    updateMany: vi.fn(async ({ where, data }: { where: Where; data: StockData }) => {
      await tick();
      const stock = db.stock.get(where.id);
      if (stock === undefined) return { count: 0 };
      if (where.stock?.gte !== undefined && stock < where.stock.gte) return { count: 0 };
      db.stock.set(where.id, stock + data.stock.increment);
      return { count: 1 };
    }),
  };
  const stockAdjustment = {
    create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
      await tick();
      const adjustment = { id: `adj-${db.adjustments.length + 1}`, ...data };
      db.adjustments.push(adjustment);
      return adjustment;
    }),
  };
  const client = { product, stockAdjustment };
  const mockPrisma = {
    ...client,
    $transaction: vi.fn(async (arg: unknown) =>
      typeof arg === "function" ? arg(client) : Promise.all(arg as Promise<unknown>[])
    ),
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

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

function adjust(delta: number, productId = "prod-1") {
  return POST(
    new NextRequest("http://localhost/api/stock-adjustments", {
      method: "POST",
      body: JSON.stringify({ productId, delta, reason: delta < 0 ? "DAMAGED" : "RECEIVED" }),
    })
  );
}

describe("POST /api/stock-adjustments", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.stock = new Map([["prod-1", 5]]);
    db.adjustments = [];
    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: "admin-1", role: "ADMIN" },
    } as never);
  });

  it("rejects removing more than the current stock with a readable message", async () => {
    const response = await adjust(-6);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "Insufficient stock: cannot remove 6, only 5 available",
    });
    expect(db.stock.get("prod-1")).toBe(5);
    expect(db.adjustments).toHaveLength(0);
  });

  it("applies a removal that the current stock covers", async () => {
    const response = await adjust(-3);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ adjustment: { productId: "prod-1", delta: -3 } });
    expect(db.stock.get("prod-1")).toBe(2);
    expect(db.adjustments).toHaveLength(1);
  });

  it("allows removing all remaining stock", async () => {
    const response = await adjust(-5);

    expect(response.status).toBe(200);
    expect(db.stock.get("prod-1")).toBe(0);
  });

  it("still accepts additions when stock is already negative", async () => {
    db.stock.set("prod-1", -1);

    const response = await adjust(4);

    expect(response.status).toBe(200);
    expect(db.stock.get("prod-1")).toBe(3);
  });

  it("puts the stock check in the update's WHERE clause, not in a read before it", async () => {
    await adjust(-6);

    expect(mockPrisma.product.updateMany).toHaveBeenCalledWith({
      where: { id: "prod-1", stock: { gte: 6 } },
      data: { stock: { increment: -6 } },
    });
    expect(mockPrisma.product.update).not.toHaveBeenCalled();
    // The only read is the one that builds the error message, after the write was refused.
    expect(mockPrisma.product.findUnique.mock.invocationCallOrder[0]).toBeGreaterThan(
      mockPrisma.product.updateMany.mock.invocationCallOrder[0]
    );
  });

  it("lets only one of two concurrent removals through when stock covers just one", async () => {
    const responses = await Promise.all([adjust(-3), adjust(-3)]);

    expect(responses.map((r) => r.status).sort()).toEqual([200, 400]);
    expect(db.stock.get("prod-1")).toBe(2);
    expect(db.adjustments).toHaveLength(1);
  });

  it("returns 404 when the product does not exist", async () => {
    const response = await adjust(-1, "missing");

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Product not found" });
    expect(db.adjustments).toHaveLength(0);
  });
});
