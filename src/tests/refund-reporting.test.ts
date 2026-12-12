import { describe, expect, it } from "vitest";
import {
  calculateRefundReport,
  type RefundReportRefund,
  type RefundReportSale,
} from "@/lib/refund-reporting";

const sale: RefundReportSale = {
  id: "sale-1",
  customerId: "customer-1",
  createdAt: new Date("2026-12-10T12:00:00.000Z"),
  total: 7.15,
  taxAmount: 0.65,
  discountAmount: 0,
  tipAmount: 0,
  paymentMethod: "CASH",
  paymentLines: null,
  changeDue: 0,
  items: [
    {
      id: "sale-item-1",
      name: "Espresso",
      productId: "product-1",
      quantity: 1,
      total: 3.5,
      productCost: 0.5,
    },
    {
      id: "sale-item-2",
      name: "Green Tea",
      productId: "product-2",
      quantity: 1,
      total: 3,
      productCost: 0.75,
    },
  ],
};

const refund: RefundReportRefund = {
  saleId: "sale-1",
  amount: 3.85,
  taxAmount: 0.35,
  restoreStock: true,
  createdAt: new Date("2026-12-10T13:00:00.000Z"),
  paymentMethod: "CASH",
  paymentLines: null,
  changeDue: 0,
  saleTotal: 7.15,
  items: [
    {
      saleItemId: "sale-item-1",
      productId: "product-1",
      name: "Espresso",
      quantity: 1,
      netAmount: 3.5,
      unitCost: 0.5,
    },
  ],
};

describe("calculateRefundReport", () => {
  it("subtracts refunds once from net revenue, tax, gross profit, trend, and products", () => {
    const report = calculateRefundReport([sale], [refund], true);

    expect(report.summary).toMatchObject({
      revenue: 3.3,
      tax: 0.3,
      grossProfit: 2.25,
      transactions: 1,
      refundCount: 1,
      refundTotal: 3.85,
      refundTax: 0.35,
      customerVisits: 1,
    });
    expect(report.revenueByDay).toEqual([
      { date: "2026-12-10", revenue: 3.3, tax: 0.3, transactions: 1 },
    ]);
    expect(report.topProducts).toEqual([{ name: "Green Tea", qty: 1, revenue: 3 }]);
  });

  it("records refunds on their transaction date, including refund-only days", () => {
    const laterRefund = {
      ...refund,
      createdAt: new Date("2026-12-11T09:00:00.000Z"),
    };
    const report = calculateRefundReport([sale], [laterRefund], true);

    expect(report.summary.revenue).toBe(3.3);
    expect(report.revenueByDay).toEqual([
      { date: "2026-12-10", revenue: 7.15, tax: 0.65, transactions: 1 },
      { date: "2026-12-11", revenue: -3.85, tax: -0.35, transactions: 0 },
    ]);
  });

  it("keeps gross values unchanged when refunds are included", () => {
    const report = calculateRefundReport([sale], [refund], false);

    expect(report.summary.revenue).toBe(7.15);
    expect(report.summary.tax).toBe(0.65);
    expect(report.summary.grossProfit).toBe(5.25);
    expect(report.topProducts).toHaveLength(2);
  });

  it("allocates net refunds across split payment methods", () => {
    const paymentLines = [
      { method: "CASH", amount: 4 },
      { method: "CARD", amount: 3.15 },
    ];
    const splitSale = { ...sale, paymentLines };
    const refundParts = [
      { ...refund, amount: 1.25, taxAmount: 0.12, items: [] },
      { ...refund, amount: 2.6, taxAmount: 0.23, items: [] },
    ];
    const report = calculateRefundReport([splitSale], refundParts, true);

    expect(report.pieData).toEqual([
      { method: "CASH", value: 1.85 },
      { method: "CARD", value: 1.45 },
    ]);
  });

  it("subtracts cash change before allocating split-tender refunds", () => {
    const changedSale = {
      ...sale,
      total: 10,
      taxAmount: 0,
      discountAmount: 0,
      changeDue: 5,
      paymentLines: [
        { method: "CASH", amount: 10 },
        { method: "CARD", amount: 5 },
      ],
      items: [{ ...sale.items[0], total: 10, quantity: 1 }],
    };
    const fullRefund = {
      ...refund,
      amount: 10,
      taxAmount: 0,
      saleTotal: 10,
      items: [],
    };
    const report = calculateRefundReport([changedSale], [fullRefund], true);

    expect(report.pieData).toEqual([]);
  });

  it("uses original tender metadata for refunds of sales outside the report period", () => {
    const currentSale = {
      ...sale,
      total: 10,
      taxAmount: 0,
      discountAmount: 0,
      items: [{ ...sale.items[0], total: 10, quantity: 1 }],
    };
    const priorSaleRefund = {
      ...refund,
      saleId: "sale-from-yesterday",
      amount: 4,
      taxAmount: 0,
      saleTotal: 10,
      items: [],
    };
    const report = calculateRefundReport([currentSale], [priorSaleRefund], true);

    expect(report.summary.revenue).toBe(6);
    expect(report.pieData).toEqual([{ method: "CASH", value: 6 }]);
  });

  it("does not reverse cost of goods when returned stock is not restored", () => {
    const noStockRestore = { ...refund, restoreStock: false };
    const report = calculateRefundReport([sale], [noStockRestore], true);

    expect(report.summary.grossProfit).toBe(1.75);
  });
});
