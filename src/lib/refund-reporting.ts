import { allocateCurrency, roundCurrency } from "@/lib/refund-calculations";

export interface RefundReportSale {
  id: string;
  customerId: string | null;
  createdAt: Date;
  total: number;
  taxAmount: number;
  discountAmount: number;
  tipAmount: number;
  paymentMethod: string;
  paymentLines: { method: string; amount: number }[] | null;
  changeDue: number;
  items: {
    id: string;
    name: string;
    productId: string | null;
    quantity: number;
    total: number;
    productCost: number | null;
  }[];
}

export interface RefundReportRefund {
  saleId: string;
  amount: number;
  taxAmount: number;
  restoreStock: boolean;
  createdAt: Date;
  paymentMethod: string;
  paymentLines: { method: string; amount: number }[] | null;
  changeDue: number;
  saleTotal: number;
  items: {
    saleItemId: string | null;
    productId: string | null;
    name: string;
    quantity: number;
    netAmount: number;
    unitCost: number | null;
  }[];
}

export interface RefundReportDay {
  date: string;
  revenue: number;
  tax: number;
  transactions: number;
}

export interface RefundReportProduct {
  name: string;
  qty: number;
  revenue: number;
}

export interface RefundReportMetrics {
  summary: {
    revenue: number;
    grossProfit: number;
    transactions: number;
    tips: number;
    avgTransaction: number;
    refundCount: number;
    refundTotal: number;
    tax: number;
    refundTax: number;
    customerVisits: number;
  };
  revenueByDay: RefundReportDay[];
  pieData: { method: string; value: number }[];
  topProducts: RefundReportProduct[];
}

interface DailyTotals {
  revenue: number;
  tax: number;
  transactions: number;
  refundTotal: number;
  refundTax: number;
}

interface ProductTotals {
  name: string;
  qty: number;
  revenue: number;
  refundedQty: number;
  refundedRevenue: number;
}

function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function productKey(productId: string | null, name: string): string {
  return productId ? `product:${productId}` : `name:${name}`;
}

function getNetPaymentLines(
  paymentMethod: string,
  paymentLines: { method: string; amount: number }[] | null,
  total: number,
  changeDue: number
): { method: string; amount: number }[] {
  if (!paymentLines?.length) return [{ method: paymentMethod, amount: total }];

  let remainingChange = Math.max(0, roundCurrency(changeDue));
  return paymentLines
    .map((line) => {
      if (line.method !== "CASH" || remainingChange === 0) return line;
      const changeFromLine = Math.min(Math.max(0, line.amount), remainingChange);
      remainingChange = roundCurrency(remainingChange - changeFromLine);
      return { ...line, amount: roundCurrency(line.amount - changeFromLine) };
    })
    .filter((line) => line.amount > 0);
}

export function calculateRefundReport(
  sales: RefundReportSale[],
  refunds: RefundReportRefund[],
  excludeRefunds: boolean
): RefundReportMetrics {
  const dailyTotals = new Map<string, DailyTotals>();
  const productTotals = new Map<string, ProductTotals>();
  const saleItemProductKeys = new Map<string, string>();
  const paymentLinesBySale = new Map<string, { method: string; amount: number }[]>();
  const refundedAmountBySale = new Map<string, number>();
  const paymentBreakdown: Record<string, number> = { CASH: 0, CARD: 0, OTHER: 0 };
  const customerIds = new Set<string>();

  let grossRevenue = 0;
  let grossTax = 0;
  let grossProfit = 0;
  let tips = 0;

  for (const sale of sales) {
    const date = dayKey(sale.createdAt);
    const day = dailyTotals.get(date) ?? {
      revenue: 0,
      tax: 0,
      transactions: 0,
      refundTotal: 0,
      refundTax: 0,
    };
    day.revenue = roundCurrency(day.revenue + sale.total);
    day.tax = roundCurrency(day.tax + sale.taxAmount);
    day.transactions += 1;
    dailyTotals.set(date, day);

    grossRevenue = roundCurrency(grossRevenue + sale.total);
    grossTax = roundCurrency(grossTax + sale.taxAmount);
    tips = roundCurrency(tips + sale.tipAmount);
    if (sale.customerId) customerIds.add(sale.customerId);

    const itemTotals = sale.items.map((item) => item.total);
    const discountShares = allocateCurrency(sale.discountAmount, itemTotals);
    sale.items.forEach((item, index) => {
      const netItemRevenue = roundCurrency(Math.max(0, item.total - discountShares[index]));
      const cost = item.productCost ?? 0;
      grossProfit = roundCurrency(grossProfit + netItemRevenue - cost * item.quantity);

      const key = productKey(item.productId, item.name);
      saleItemProductKeys.set(item.id, key);
      const product = productTotals.get(key) ?? {
        name: item.name,
        qty: 0,
        revenue: 0,
        refundedQty: 0,
        refundedRevenue: 0,
      };
      product.qty += item.quantity;
      product.revenue = roundCurrency(product.revenue + netItemRevenue);
      productTotals.set(key, product);
    });

    const lines = getNetPaymentLines(
      sale.paymentMethod,
      sale.paymentLines,
      sale.total,
      sale.changeDue
    );
    paymentLinesBySale.set(sale.id, lines);
    for (const line of lines) {
      paymentBreakdown[line.method] = (paymentBreakdown[line.method] ?? 0) + line.amount;
    }
  }

  let refundTotal = 0;
  let refundTax = 0;
  let refundProfitAdjustment = 0;

  for (const refund of refunds) {
    refundTotal = roundCurrency(refundTotal + refund.amount);
    refundTax = roundCurrency(refundTax + refund.taxAmount);
    const date = dayKey(refund.createdAt);
    const day = dailyTotals.get(date) ?? {
      revenue: 0,
      tax: 0,
      transactions: 0,
      refundTotal: 0,
      refundTax: 0,
    };
    day.refundTotal = roundCurrency(day.refundTotal + refund.amount);
    day.refundTax = roundCurrency(day.refundTax + refund.taxAmount);
    dailyTotals.set(date, day);

    if (excludeRefunds) {
      if (!paymentLinesBySale.has(refund.saleId)) {
        paymentLinesBySale.set(
          refund.saleId,
          getNetPaymentLines(
            refund.paymentMethod,
            refund.paymentLines,
            refund.saleTotal,
            refund.changeDue
          )
        );
      }
      refundedAmountBySale.set(
        refund.saleId,
        roundCurrency((refundedAmountBySale.get(refund.saleId) ?? 0) + refund.amount)
      );
    }

    for (const item of refund.items) {
      const unitCost = item.unitCost ?? 0;
      refundProfitAdjustment = roundCurrency(
        refundProfitAdjustment +
          item.netAmount -
          (refund.restoreStock ? unitCost * item.quantity : 0)
      );

      const key =
        (item.saleItemId && saleItemProductKeys.get(item.saleItemId)) ??
        productKey(item.productId, item.name);
      const product = productTotals.get(key) ?? {
        name: item.name,
        qty: 0,
        revenue: 0,
        refundedQty: 0,
        refundedRevenue: 0,
      };
      product.refundedQty += item.quantity;
      product.refundedRevenue = roundCurrency(product.refundedRevenue + item.netAmount);
      productTotals.set(key, product);
    }
  }

  for (const [saleId, amount] of refundedAmountBySale) {
    const paymentLines = paymentLinesBySale.get(saleId);
    if (!paymentLines) continue;
    const paymentTotal = paymentLines.reduce((sum, line) => sum + Math.max(0, line.amount), 0);
    // Refunds do not store a tender, so allocate the cumulative total to avoid rounding drift.
    const refundShares = allocateCurrency(
      Math.min(amount, paymentTotal),
      paymentLines.map((line) => Math.max(0, line.amount))
    );
    paymentLines.forEach((line, index) => {
      paymentBreakdown[line.method] = roundCurrency(
        (paymentBreakdown[line.method] ?? 0) - refundShares[index]
      );
    });
  }

  const revenue = roundCurrency(grossRevenue - (excludeRefunds ? refundTotal : 0));
  const tax = roundCurrency(grossTax - (excludeRefunds ? refundTax : 0));
  const adjustedGrossProfit = roundCurrency(
    grossProfit - (excludeRefunds ? refundProfitAdjustment : 0)
  );
  const revenueByDay = [...dailyTotals.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([date, day]) => ({
      date,
      revenue: roundCurrency(day.revenue - (excludeRefunds ? day.refundTotal : 0)),
      tax: roundCurrency(day.tax - (excludeRefunds ? day.refundTax : 0)),
      transactions: day.transactions,
    }));
  const topProducts = [...productTotals.values()]
    .map((product) => ({
      name: product.name,
      qty: product.qty - (excludeRefunds ? product.refundedQty : 0),
      revenue: roundCurrency(product.revenue - (excludeRefunds ? product.refundedRevenue : 0)),
    }))
    .filter((product) => product.qty > 0 || product.revenue > 0)
    .sort((left, right) => right.revenue - left.revenue)
    .slice(0, 10);
  const pieData = Object.entries(paymentBreakdown)
    .filter(([, value]) => value > 0)
    .map(([method, value]) => ({
      method,
      value: roundCurrency(value),
    }));

  return {
    summary: {
      revenue,
      grossProfit: adjustedGrossProfit,
      transactions: sales.length,
      tips,
      avgTransaction: sales.length > 0 ? revenue / sales.length : 0,
      refundCount: refunds.length,
      refundTotal,
      tax,
      refundTax,
      customerVisits: customerIds.size,
    },
    revenueByDay,
    pieData,
    topProducts,
  };
}
