"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { X, RotateCcw } from "lucide-react";
import { useFormatCurrency } from "@/contexts/settings-context";
import { RefundReceiptModal } from "@/components/receipt/refund-receipt-modal";
import {
  calculateRefund,
  calculateRefundableItems,
  type RefundHistoryItem,
  type RefundSelection,
} from "@/lib/refund-calculations";

interface RefundModalProps {
  saleId: string;
  customerName?: string | null;
  saleTotal: number;
  discountAmount: number;
  saleTax: number;
  items: {
    id: string;
    name: string;
    quantity: number;
    price: { toString(): string };
    total: { toString(): string };
    productId?: string | null;
  }[];
  refundHistory: RefundHistoryItem[];
  onClose: () => void;
}

interface RefundResponse {
  amount: number | string;
  taxAmount: number | string;
  reason: string | null;
  refundItems: {
    name: string;
    quantity: number;
    netAmount: number | string;
  }[];
}

interface RefundApiResponse {
  error?: unknown;
  refund?: RefundResponse;
}

export function RefundModal({
  saleId,
  customerName,
  saleTotal,
  discountAmount,
  saleTax,
  items,
  refundHistory,
  onClose,
}: RefundModalProps) {
  const formatCurrency = useFormatCurrency();
  const t = useTranslations("sales");
  const router = useRouter();
  const refundableItems = calculateRefundableItems(
    items.map((item) => ({
      id: item.id,
      name: item.name,
      productId: item.productId ?? null,
      quantity: item.quantity,
      price: parseFloat(item.price.toString()),
      total: parseFloat(item.total.toString()),
    })),
    discountAmount,
    saleTax,
    refundHistory
  );
  const [selected, setSelected] = useState<Set<string>>(
    () =>
      new Set(refundableItems.filter((item) => item.remainingQuantity > 0).map((item) => item.id))
  );
  const [qtys, setQtys] = useState<Record<string, number>>(
    Object.fromEntries(refundableItems.map((item) => [item.id, item.remainingQuantity]))
  );
  const [reason, setReason] = useState("");
  const [restoreStock, setRestoreStock] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showReceipt, setShowReceipt] = useState(false);
  const [committedItems, setCommittedItems] = useState<
    { name: string; quantity: number; price: number; total: number }[]
  >([]);
  const [committedTotal, setCommittedTotal] = useState(0);
  const [committedTax, setCommittedTax] = useState(0);
  const [committedReason, setCommittedReason] = useState("");

  const selectedItems = refundableItems.filter((item) => selected.has(item.id));
  const refundSelection = selectedItems.map((item) => ({
    saleItemId: item.id,
    quantity: qtys[item.id] ?? item.remainingQuantity,
  }));
  const refundCalculation = calculateRefund(refundableItems, refundSelection);
  const refundTotal = refundCalculation.subtotal;
  const refundTax = refundCalculation.taxAmount;
  const refundableItemCount = refundableItems.filter((item) => item.remainingQuantity > 0).length;

  function toggleItem(id: string) {
    setSelected((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (selectedItems.length === 0) {
      setError("Select at least one item to refund");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const refundItems: RefundSelection[] = selectedItems.map((i) => ({
        saleItemId: i.id,
        quantity: qtys[i.id] ?? i.remainingQuantity,
      }));
      const res = await fetch(`/api/sales/${saleId}/refund`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: reason || undefined, restoreStock, items: refundItems }),
      });
      const d: RefundApiResponse = await res.json();
      if (!res.ok) {
        throw new Error(typeof d.error === "string" ? d.error : "Refund request was invalid");
      }
      if (!d.refund) throw new Error("Refund response was incomplete");
      // Save data for receipt before clearing state
      const receiptItems = d.refund.refundItems.map((item) => ({
        name: item.name,
        quantity: item.quantity,
        price: Number(item.netAmount) / item.quantity,
        total: Number(item.netAmount),
      }));
      setCommittedItems(receiptItems);
      setCommittedTotal(Number(d.refund.amount) - Number(d.refund.taxAmount));
      // Use the tax the server saved, so the receipt matches the refund record
      setCommittedTax(Number(d.refund.taxAmount));
      setCommittedReason(d.refund.reason ?? reason);
      router.refresh();
      setShowReceipt(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Refund failed");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <RefundReceiptModal
        open={showReceipt}
        onClose={onClose}
        saleId={saleId}
        customerName={customerName}
        items={committedItems}
        refundTotal={committedTotal}
        taxAmount={committedTax}
        reason={committedReason || undefined}
      />

      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
        <div className="bg-background w-full max-w-md rounded-xl border shadow-2xl">
          <div className="flex items-center justify-between border-b px-5 py-4">
            <div className="flex items-center gap-2">
              <RotateCcw className="text-muted-foreground h-4 w-4" />
              <div>
                <h2 className="font-semibold">Issue Refund</h2>
                <p className="text-muted-foreground text-xs">
                  Sale total: {formatCurrency(saleTotal)}
                </p>
              </div>
            </div>
            <button onClick={onClose} className="text-muted-foreground hover:text-foreground">
              <X className="h-4 w-4" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4 p-5">
            {error && (
              <p className="bg-destructive/10 text-destructive rounded-md px-3 py-2 text-sm">
                {error}
              </p>
            )}

            {/* Items selection */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-sm font-medium">Items to Refund</label>
                <button
                  type="button"
                  className="text-muted-foreground hover:text-primary text-xs"
                  onClick={() =>
                    selected.size === refundableItemCount
                      ? setSelected(new Set())
                      : setSelected(
                          new Set(
                            refundableItems
                              .filter((item) => item.remainingQuantity > 0)
                              .map((item) => item.id)
                          )
                        )
                  }
                >
                  {selected.size === refundableItemCount ? "Deselect all" : "Select all"}
                </button>
              </div>
              <div className="max-h-56 divide-y overflow-y-auto rounded-lg border">
                {refundableItems.map((item) => (
                  <label
                    key={item.id}
                    className="hover:bg-muted/30 flex cursor-pointer items-center gap-3 px-3 py-2.5"
                  >
                    <input
                      type="checkbox"
                      checked={selected.has(item.id)}
                      onChange={() => toggleItem(item.id)}
                      className="accent-primary h-4 w-4 flex-shrink-0"
                      disabled={item.remainingQuantity === 0}
                    />
                    <span className="flex-1 text-sm">
                      {item.name}
                      <span className="text-muted-foreground ml-1 text-[10px]">
                        {t("remaining_quantity", { quantity: item.remainingQuantity })}
                      </span>
                    </span>
                    <div className="flex flex-shrink-0 items-center gap-2">
                      <input
                        type="number"
                        min={1}
                        max={item.remainingQuantity}
                        value={qtys[item.id] ?? item.remainingQuantity}
                        onChange={(e) =>
                          setQtys((prev) => ({
                            ...prev,
                            [item.id]: Math.min(
                              item.remainingQuantity,
                              Math.max(1, parseInt(e.target.value) || 1)
                            ),
                          }))
                        }
                        onClick={(e) => e.stopPropagation()}
                        className="bg-background focus:ring-ring w-14 rounded border px-2 py-1 text-center text-xs focus:ring-1 focus:outline-none"
                        disabled={!selected.has(item.id) || item.remainingQuantity === 0}
                      />
                      <span className="text-muted-foreground w-14 text-right text-xs">
                        {formatCurrency(
                          calculateRefund(
                            refundableItems,
                            selected.has(item.id)
                              ? [
                                  {
                                    saleItemId: item.id,
                                    quantity: qtys[item.id] ?? item.remainingQuantity,
                                  },
                                ]
                              : []
                          ).total
                        )}
                      </span>
                    </div>
                  </label>
                ))}
              </div>
            </div>

            {/* Refund total */}
            <div className="bg-muted/50 space-y-1 rounded-lg px-4 py-2.5">
              <div className="text-muted-foreground flex items-center justify-between text-xs">
                <span>Subtotal</span>
                <span>{formatCurrency(refundTotal)}</span>
              </div>
              <div className="text-muted-foreground flex items-center justify-between text-xs">
                <span>Tax</span>
                <span>{formatCurrency(refundTax)}</span>
              </div>
              <div className="flex items-center justify-between pt-1">
                <span className="text-sm font-medium">Refund Amount</span>
                <span className="text-destructive text-lg font-bold">
                  {formatCurrency(refundTotal + refundTax)}
                </span>
              </div>
            </div>

            {/* Reason */}
            <div className="space-y-1.5">
              <label className="block text-sm font-medium">
                Reason <span className="text-muted-foreground font-normal">(optional)</span>
              </label>
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Customer returned item"
                className="bg-background focus:ring-ring w-full rounded-md border px-3 py-2 text-sm focus:ring-2 focus:outline-none"
              />
            </div>

            {/* Restore stock */}
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={restoreStock}
                onChange={(e) => setRestoreStock(e.target.checked)}
                className="accent-primary h-4 w-4"
              />
              <span className="text-sm">Restore stock for returned items</span>
            </label>

            <div className="flex gap-3 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="hover:bg-accent flex-1 rounded-lg border px-4 py-2 text-sm transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || selectedItems.length === 0}
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90 flex-1 rounded-lg px-4 py-2 text-sm font-medium transition-colors disabled:opacity-60"
              >
                {saving ? "Processing…" : `Refund ${formatCurrency(refundTotal + refundTax)}`}
              </button>
            </div>
          </form>
        </div>
      </div>
    </>
  );
}
