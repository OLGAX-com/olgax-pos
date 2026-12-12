ALTER TYPE "SaleStatus" ADD VALUE 'PARTIALLY_REFUNDED' AFTER 'COMPLETED';

CREATE TABLE "RefundItem" (
    "id" TEXT NOT NULL,
    "refundId" TEXT NOT NULL,
    "saleItemId" TEXT,
    "productId" TEXT,
    "name" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPrice" DECIMAL(10,2) NOT NULL,
    "netAmount" DECIMAL(10,2) NOT NULL,
    "taxAmount" DECIMAL(10,2) NOT NULL,
    "unitCost" DECIMAL(10,2),

    CONSTRAINT "RefundItem_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "RefundItem_saleItemId_idx" ON "RefundItem"("saleItemId");

ALTER TABLE "RefundItem"
ADD CONSTRAINT "RefundItem_refundId_fkey"
FOREIGN KEY ("refundId") REFERENCES "Refund"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "RefundItem"
ADD CONSTRAINT "RefundItem_saleItemId_fkey"
FOREIGN KEY ("saleItemId") REFERENCES "SaleItem"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

WITH legacy_items AS (
    SELECT
        r."id" AS "refundId",
        si."id" AS "saleItemId",
        COALESCE(si."productId", item.value->>'productId') AS "productId",
        COALESCE(NULLIF(item.value->>'name', ''), si."name") AS "name",
        (item.value->>'quantity')::INTEGER AS "quantity",
        COALESCE(NULLIF(item.value->>'price', '')::DECIMAL(10,2), si."price") AS "unitPrice",
        ROUND(
            COALESCE(NULLIF(item.value->>'price', '')::DECIMAL(10,2), si."price")
            * (item.value->>'quantity')::INTEGER,
            2
        ) AS "netAmount",
        r."taxAmount" AS "refundTax",
        item.ordinality AS "ordinality"
    FROM "Refund" r
    CROSS JOIN LATERAL jsonb_array_elements(
        CASE
            WHEN jsonb_typeof(r."items") = 'array' THEN r."items"
            ELSE '[]'::jsonb
        END
    ) WITH ORDINALITY AS item(value, ordinality)
    JOIN "SaleItem" si
      ON si."id" = item.value->>'saleItemId'
     AND si."saleId" = r."saleId"
    WHERE (item.value->>'quantity') ~ '^[1-9][0-9]*$'
),
totals AS (
    SELECT
        legacy_items.*,
        SUM("netAmount") OVER (PARTITION BY "refundId") AS "totalNetAmount",
        ROW_NUMBER() OVER (PARTITION BY "refundId" ORDER BY "ordinality") AS "rowNumber",
        COUNT(*) OVER (PARTITION BY "refundId") AS "itemCount"
    FROM legacy_items
),
allocated AS (
    SELECT
        totals.*,
        CASE
            WHEN "totalNetAmount" <= 0 THEN 0
            WHEN "rowNumber" = "itemCount" THEN
                "refundTax" - COALESCE(
                    SUM(ROUND("refundTax" * "netAmount" / NULLIF("totalNetAmount", 0), 2))
                    OVER (
                        PARTITION BY "refundId"
                        ORDER BY "ordinality"
                        ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
                    ),
                    0
                )
            ELSE ROUND("refundTax" * "netAmount" / NULLIF("totalNetAmount", 0), 2)
        END AS "itemTax"
    FROM totals
)
INSERT INTO "RefundItem" (
    "id",
    "refundId",
    "saleItemId",
    "productId",
    "name",
    "quantity",
    "unitPrice",
    "netAmount",
    "taxAmount",
    "unitCost"
)
SELECT
    gen_random_uuid()::TEXT,
    "refundId",
    "saleItemId",
    "productId",
    "name",
    "quantity",
    "unitPrice",
    "netAmount",
    "itemTax",
    NULL
FROM allocated;
