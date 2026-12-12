import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";

describe("legacy refund migration hardening", () => {
  it("preserves tax totals, backfills costs, and reopens only partially refunded sales", async () => {
    const db = new PGlite();
    try {
      await db.exec(`
        CREATE TYPE "SaleStatus" AS ENUM ('COMPLETED', 'REFUNDED');
        CREATE TABLE "Product" ("id" TEXT PRIMARY KEY, "cost" DECIMAL(10,2));
        CREATE TABLE "Sale" ("id" TEXT PRIMARY KEY, "status" "SaleStatus" NOT NULL);
        CREATE TABLE "SaleItem" (
          "id" TEXT PRIMARY KEY, "saleId" TEXT NOT NULL, "productId" TEXT,
          "name" TEXT NOT NULL, "price" DECIMAL(10,2) NOT NULL,
          "quantity" INTEGER NOT NULL, "total" DECIMAL(10,2) NOT NULL
        );
        CREATE TABLE "Refund" (
          "id" TEXT PRIMARY KEY, "saleId" TEXT NOT NULL,
          "items" JSONB NOT NULL, "taxAmount" DECIMAL(10,2) NOT NULL
        );
        INSERT INTO "Product" VALUES ('p1', 1.25), ('p2', 2.50);
        INSERT INTO "Sale" VALUES
          ('sale-partial', 'REFUNDED'), ('sale-full', 'REFUNDED'), ('sale-tax', 'REFUNDED');
        INSERT INTO "SaleItem" VALUES
          ('partial-refunded', 'sale-partial', 'p1', 'A', 1.00, 1, 1.00),
          ('partial-open', 'sale-partial', 'p2', 'B', 1.00, 1, 1.00),
          ('full-item', 'sale-full', 'p1', 'A', 1.00, 1, 1.00);
      `);

      const taxItems = [];
      for (let index = 0; index < 10; index += 1) {
        const saleItemId = `tax-item-${index}`;
        await db.query(
          `INSERT INTO "SaleItem" VALUES ($1, 'sale-tax', 'p1', 'Tiny', 0.05, 1, 0.05)`,
          [saleItemId]
        );
        taxItems.push({ saleItemId, productId: "p1", name: "Tiny", quantity: 1, price: 0.05 });
      }

      const legacyRefunds = [
        {
          id: "refund-partial",
          saleId: "sale-partial",
          items: [
            { saleItemId: "partial-refunded", productId: "p1", name: "A", quantity: 1, price: 1 },
          ],
          taxAmount: 0.01,
        },
        {
          id: "refund-full",
          saleId: "sale-full",
          items: [{ saleItemId: "full-item", productId: "p1", name: "A", quantity: 1, price: 1 }],
          taxAmount: 0.01,
        },
        { id: "refund-tax", saleId: "sale-tax", items: taxItems, taxAmount: 0.05 },
      ];
      for (const refund of legacyRefunds) {
        await db.query(`INSERT INTO "Refund" VALUES ($1, $2, $3::jsonb, $4)`, [
          refund.id,
          refund.saleId,
          JSON.stringify(refund.items),
          refund.taxAmount,
        ]);
      }

      for (const migrationName of [
        "20261212202548_add_partial_refund_tracking",
        "20261212210500_harden_legacy_refunds",
      ]) {
        const migration = readFileSync(
          resolve(process.cwd(), "prisma", "migrations", migrationName, "migration.sql"),
          "utf8"
        );
        await db.exec(migration);
      }

      const tax = await db.query<{ min: string; total: string }>(
        `SELECT MIN("taxAmount") AS min, SUM("taxAmount") AS total
         FROM "RefundItem" WHERE "refundId" = 'refund-tax'`
      );
      const statuses = await db.query<{ id: string; status: string }>(
        `SELECT "id", "status" FROM "Sale"`
      );
      const costs = await db.query<{ saleCost: string; refundCost: string }>(
        `SELECT si."unitCost" AS "saleCost", ri."unitCost" AS "refundCost"
         FROM "SaleItem" si
         JOIN "RefundItem" ri ON ri."saleItemId" = si."id"
         WHERE si."id" = 'partial-refunded'`
      );

      expect(Number(tax.rows[0].min)).toBeGreaterThanOrEqual(0);
      expect(Number(tax.rows[0].total)).toBe(0.05);
      expect(statuses.rows.find((sale) => sale.id === "sale-partial")?.status).toBe(
        "PARTIALLY_REFUNDED"
      );
      expect(statuses.rows.find((sale) => sale.id === "sale-full")?.status).toBe("REFUNDED");
      expect(Number(costs.rows[0].saleCost)).toBe(1.25);
      expect(Number(costs.rows[0].refundCost)).toBe(1.25);
    } finally {
      await db.close();
    }
  });
});
