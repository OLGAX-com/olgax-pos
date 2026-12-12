"use client";

import { Fragment, useState } from "react";
import { useTranslations } from "next-intl";
import { RotateCcw } from "lucide-react";
import { useFormatCurrency } from "@/contexts/settings-context";
import { allocateTax } from "@/lib/tax";
import { RefundModal } from "./refund-modal";

interface SaleItem {
  id: string;
  name: string;
  quantity: number;
  price: { toString(): string };
  total: { toString(): string };
  notes?: string | null;
  productId?: string | null;
}

interface Sale {
  id: string;
  createdAt: Date;
  total: { toString(): string };
  discountAmount: { toString(): string };
  taxAmount: { toString(): string };
  paymentMethod: string;
  status: string;
  items: SaleItem[];
  refunds: {
    refundItems: {
      saleItemId: string | null;
      quantity: number;
      netAmount: { toString(): string };
      taxAmount: { toString(): string };
    }[];
  }[];
  customer: { name: string } | null;
  user: { name: string } | null;
}

interface SalesTableProps {
  sales: Sale[];
}

export function SalesTable({ sales }: SalesTableProps) {
  const t = useTranslations("sales");
  const tr = useTranslations("receipt");
  const formatCurrency = useFormatCurrency();
  const [expanded, setExpanded] = useState<string | null>(null);
  const [refunding, setRefunding] = useState<Sale | null>(null);

  const saleDateFormatter = new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  });

  if (sales.length === 0) {
    return (
      <div className="text-muted-foreground flex h-40 items-center justify-center rounded-lg border border-dashed text-sm">
        {t("no_sales")}
      </div>
    );
  }

  return (
    <>
      <div className="overflow-x-auto rounded-lg border text-sm">
        <table className="w-full">
          <thead className="bg-muted/50 border-b">
            <tr>
              <th className="px-4 py-3 text-left font-medium">{t("date")}</th>
              <th className="px-4 py-3 text-left font-medium">{t("cashier")}</th>
              <th className="px-4 py-3 text-left font-medium">{t("payment")}</th>
              <th className="px-4 py-3 text-left font-medium">{t("status")}</th>
              <th className="px-4 py-3 text-right font-medium">{t("total")}</th>
              <th className="px-4 py-3 text-right font-medium">{t("tax")}</th>
              <th className="px-4 py-3 text-center font-medium">{t("actions")}</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {sales.flatMap((sale, idx) => {
              const saleTimestamp = new Date(sale.createdAt).getTime();
              const saleKey = `${sale.id ?? "no-id"}-${saleTimestamp}-${idx}`;

              const mainRow = (
                <tr
                  key={`${saleKey}-main`}
                  className="hover:bg-muted/30 cursor-pointer transition-colors"
                  onClick={() => setExpanded(expanded === sale.id ? null : sale.id)}
                >
                  <td className="px-4 py-3">
                    {saleDateFormatter.format(new Date(sale.createdAt))}
                  </td>
                  <td className="text-muted-foreground px-4 py-3">{sale.user?.name ?? "—"}</td>
                  <td className="px-4 py-3">{sale.paymentMethod}</td>
                  <td className="px-4 py-3">
                    <span
                      className={
                        sale.status === "VOIDED"
                          ? "text-destructive"
                          : sale.status === "REFUNDED"
                            ? "text-destructive"
                            : sale.status === "PARTIALLY_REFUNDED"
                              ? "text-amber-600 dark:text-amber-400"
                              : "text-green-600"
                      }
                    >
                      {sale.status === "PARTIALLY_REFUNDED" ? t("partially_refunded") : sale.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right font-medium">
                    {formatCurrency(parseFloat(sale.total.toString()))}
                  </td>
                  <td className="text-muted-foreground px-4 py-3 text-right">
                    {formatCurrency(parseFloat(sale.taxAmount.toString()))}
                  </td>
                  <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-center">
                      {(sale.status === "COMPLETED" || sale.status === "PARTIALLY_REFUNDED") && (
                        <button
                          onClick={() => setRefunding(sale)}
                          className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive flex items-center gap-1 rounded px-2 py-1 text-xs transition-colors"
                          title="Issue Refund"
                        >
                          <RotateCcw className="h-3 w-3" /> {t("refund")}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );

              if (expanded !== sale.id) {
                return [mainRow];
              }

              // Each item's share of the sale tax, in proportion to its total.
              // The shares add up to the sale's tax amount.
              const saleTax = parseFloat(sale.taxAmount.toString());
              const itemTaxes = allocateTax(
                sale.items.map((item) => parseFloat(item.total.toString())),
                saleTax
              );
              const refundedQuantities = new Map<string, number>();
              for (const refund of sale.refunds) {
                for (const item of refund.refundItems) {
                  if (!item.saleItemId) continue;
                  refundedQuantities.set(
                    item.saleItemId,
                    (refundedQuantities.get(item.saleItemId) ?? 0) + item.quantity
                  );
                }
              }

              const detailRow = (
                <tr className="bg-muted/20" key={`${saleKey}-details`}>
                  <td colSpan={7} className="px-6 py-3">
                    <table className="w-full text-xs">
                      <thead>
                        <tr>
                          <th className="py-1 text-left">{tr("items")}</th>
                          <th className="py-1 text-right">{tr("qty")}</th>
                          <th className="py-1 text-right">{tr("price")}</th>
                          <th className="py-1 text-right">{t("total")}</th>
                          <th className="py-1 text-right">{t("tax")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {sale.items.map((item, i) => {
                          const itemKey = `${item.id ?? "no-item-id"}-${saleKey}-${i}`;
                          const refundedQuantity = Math.min(
                            item.quantity,
                            refundedQuantities.get(item.id) ?? 0
                          );
                          return (
                            <Fragment key={itemKey}>
                              <tr>
                                <td className="py-1">{item.name}</td>
                                <td className="py-1 text-right">{item.quantity}</td>
                                <td className="py-1 text-right">
                                  {formatCurrency(parseFloat(item.price.toString()))}
                                </td>
                                <td className="py-1 text-right">
                                  {formatCurrency(parseFloat(item.total.toString()))}
                                </td>
                                <td className="py-1 text-right">{formatCurrency(itemTaxes[i])}</td>
                              </tr>
                              {item.notes && (
                                <tr>
                                  <td
                                    colSpan={5}
                                    className="text-muted-foreground pb-1 pl-3 text-[10px] italic"
                                  >
                                    {item.notes}
                                  </td>
                                </tr>
                              )}
                              {(sale.status === "PARTIALLY_REFUNDED" ||
                                sale.status === "REFUNDED") && (
                                <tr>
                                  <td
                                    colSpan={5}
                                    className="text-muted-foreground pb-1 pl-3 text-[10px]"
                                  >
                                    {t("refund")}: {refundedQuantity} ·{" "}
                                    {t("remaining_quantity", {
                                      quantity: item.quantity - refundedQuantity,
                                    })}
                                  </td>
                                </tr>
                              )}
                            </Fragment>
                          );
                        })}
                      </tbody>
                      <tfoot>
                        <tr className="border-t font-medium">
                          <td colSpan={4} className="py-1 text-right">
                            {t("tax")}
                          </td>
                          <td className="py-1 text-right">{formatCurrency(saleTax)}</td>
                        </tr>
                      </tfoot>
                    </table>
                  </td>
                </tr>
              );

              return [mainRow, detailRow];
            })}
          </tbody>
        </table>
      </div>

      {refunding && (
        <RefundModal
          saleId={refunding.id}
          customerName={refunding.customer?.name}
          saleTotal={parseFloat(refunding.total.toString())}
          discountAmount={parseFloat(refunding.discountAmount.toString())}
          saleTax={parseFloat(refunding.taxAmount.toString())}
          items={refunding.items}
          refundHistory={refunding.refunds.flatMap((refund) =>
            refund.refundItems.map((item) => ({
              saleItemId: item.saleItemId,
              quantity: item.quantity,
              netAmount: parseFloat(item.netAmount.toString()),
              taxAmount: parseFloat(item.taxAmount.toString()),
            }))
          )}
          onClose={() => setRefunding(null)}
        />
      )}
    </>
  );
}
