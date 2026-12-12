ALTER TABLE "SaleItem" ADD COLUMN "unitCost" DECIMAL(10,2);

UPDATE "SaleItem" si
SET "unitCost" = p."cost"
FROM "Product" p
WHERE si."productId" = p."id"
  AND si."unitCost" IS NULL;

UPDATE "RefundItem" ri
SET "unitCost" = COALESCE(si."unitCost", p."cost")
FROM "SaleItem" si, "Product" p
WHERE ri."saleItemId" = si."id"
  AND p."id" = COALESCE(ri."productId", si."productId")
  AND ri."unitCost" IS NULL;

UPDATE "RefundItem" ri
SET "unitCost" = p."cost"
FROM "Product" p
WHERE ri."saleItemId" IS NULL
  AND ri."unitCost" IS NULL
  AND ri."productId" = p."id";

WITH legacy_tax_items AS (
    SELECT
        ri."id",
        ri."refundId",
        CASE WHEN r."taxAmount" < 0 THEN -1 ELSE 1 END AS tax_sign,
        ABS(ROUND(r."taxAmount" * 100))::BIGINT AS tax_cents,
        GREATEST(ri."netAmount", 0) AS weight,
        COUNT(*) OVER (PARTITION BY ri."refundId") AS item_count
    FROM "RefundItem" ri
    JOIN "Refund" r ON r."id" = ri."refundId"
    WHERE NOT EXISTS (
        SELECT 1
        FROM jsonb_array_elements(
            CASE
                WHEN jsonb_typeof(r."items") = 'array' THEN r."items"
                ELSE '[]'::jsonb
            END
        ) AS payload(value)
        WHERE payload.value ? 'netAmount'
    )
),
weighted_items AS (
    SELECT
        legacy_tax_items.*,
        SUM(weight) OVER (PARTITION BY "refundId") AS total_weight
    FROM legacy_tax_items
),
exact_shares AS (
    SELECT
        weighted_items.*,
        CASE
            WHEN total_weight > 0 THEN weight
            ELSE 1
        END AS effective_weight,
        CASE
            WHEN total_weight > 0 THEN total_weight
            ELSE item_count
        END AS effective_total_weight
    FROM weighted_items
),
base_shares AS (
    SELECT
        exact_shares.*,
        FLOOR(tax_cents * effective_weight / effective_total_weight) AS base_cents,
        tax_cents * effective_weight / effective_total_weight
            - FLOOR(tax_cents * effective_weight / effective_total_weight) AS fractional_cent
    FROM exact_shares
),
ranked_shares AS (
    SELECT
        base_shares.*,
        tax_cents - SUM(base_cents) OVER (PARTITION BY "refundId") AS remaining_cents,
        ROW_NUMBER() OVER (
            PARTITION BY "refundId"
            ORDER BY fractional_cent DESC, "id"
        ) AS remainder_rank
    FROM base_shares
)
UPDATE "RefundItem" ri
SET "taxAmount" = (
    tax_sign * (
        base_cents + CASE WHEN remainder_rank <= remaining_cents THEN 1 ELSE 0 END
    ) / 100.0
)::DECIMAL(10,2)
FROM ranked_shares
WHERE ri."id" = ranked_shares."id";

UPDATE "Sale" s
SET "status" = 'PARTIALLY_REFUNDED'
WHERE s."status" = 'REFUNDED'
  AND EXISTS (
      SELECT 1 FROM "Refund" r WHERE r."saleId" = s."id"
  )
  AND EXISTS (
      SELECT 1
      FROM "SaleItem" si
      WHERE si."saleId" = s."id"
        AND COALESCE(
            (SELECT SUM(ri."quantity") FROM "RefundItem" ri WHERE ri."saleItemId" = si."id"),
            0
        ) < si."quantity"
  )
  AND NOT EXISTS (
      SELECT 1
      FROM "Refund" r
      CROSS JOIN LATERAL jsonb_array_elements(
          CASE
              WHEN jsonb_typeof(r."items") = 'array' THEN r."items"
              ELSE '[]'::jsonb
          END
      ) AS payload(value)
      LEFT JOIN "SaleItem" si
        ON si."id" = payload.value->>'saleItemId'
       AND si."saleId" = r."saleId"
      WHERE r."saleId" = s."id"
        AND si."id" IS NULL
  );
