import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireAdminPage } from "@/lib/auth-guards";
import { prisma } from "@/lib/db";
import { serialize } from "@/lib/serialize";
import { formatCurrency as formatCurrencyBase } from "@/lib/utils";
import { Star } from "lucide-react";
import { Breadcrumb } from "@/components/ui/breadcrumb";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Customer Profile" };

export default async function CustomerProfilePage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdminPage();
  const t = await getTranslations("sales");
  const { id } = await params;
  const businessSettings = await prisma.businessSettings.findUnique({ where: { id: "singleton" } });
  const formatCurrency = (amount: number | string) =>
    formatCurrencyBase(amount, businessSettings?.currency, businessSettings?.currencyDecimals);
  const raw = await prisma.customer.findUnique({
    where: { id },
    include: {
      sales: {
        orderBy: { createdAt: "desc" },
        take: 50,
        include: {
          items: {
            select: { id: true, name: true, quantity: true, price: true, total: true, notes: true },
          },
        },
      },
    },
  });

  if (!raw) notFound();

  const customer = serialize(raw);

  const [salesTotal, refundsTotal] = await Promise.all([
    prisma.sale.aggregate({
      where: {
        customerId: id,
        status: { in: ["COMPLETED", "PARTIALLY_REFUNDED", "REFUNDED"] },
      },
      _sum: { total: true },
      _count: { id: true },
    }),
    prisma.refund.aggregate({
      where: {
        sale: {
          customerId: id,
          status: { in: ["COMPLETED", "PARTIALLY_REFUNDED", "REFUNDED"] },
        },
      },
      _sum: { amount: true },
    }),
  ]);
  const totalSpend =
    (salesTotal._sum.total?.toNumber() ?? 0) - (refundsTotal._sum.amount?.toNumber() ?? 0);

  const formatter = new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <Breadcrumb items={[{ label: "Customers", href: "/customers" }, { label: customer.name }]} />

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {/* Profile */}
        <div className="bg-card space-y-4 rounded-lg border p-5 md:col-span-1">
          <div className="flex items-start justify-between">
            <div>
              <h2 className="text-lg font-semibold">{customer.name}</h2>
              {customer.phone && <p className="text-muted-foreground text-sm">{customer.phone}</p>}
              {customer.email && <p className="text-muted-foreground text-sm">{customer.email}</p>}
              {customer.notes && (
                <p className="text-muted-foreground mt-2 text-xs italic">{customer.notes}</p>
              )}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 border-t pt-4">
            <div>
              <p className="text-muted-foreground text-xs">Total Spend</p>
              <p className="text-lg font-bold">{formatCurrency(totalSpend)}</p>
            </div>
            <div>
              <p className="text-muted-foreground text-xs">Visits</p>
              <p className="text-lg font-bold">{salesTotal._count.id}</p>
            </div>
            <div>
              <p className="text-muted-foreground flex items-center gap-1 text-xs">
                <Star className="h-3 w-3 text-yellow-500" /> Loyalty Points
              </p>
              <p className="text-lg font-bold">{customer.loyaltyPoints}</p>
            </div>
            <div>
              <p className="text-muted-foreground text-xs">Member Since</p>
              <p className="text-sm font-medium">
                {new Date(customer.createdAt).toLocaleDateString()}
              </p>
            </div>
          </div>
        </div>

        {/* Purchase history */}
        <div className="bg-card overflow-hidden rounded-lg border md:col-span-2">
          <div className="border-b px-4 py-3">
            <h2 className="text-sm font-semibold">Purchase History</h2>
          </div>
          {customer.sales.length === 0 ? (
            <div className="text-muted-foreground flex h-40 items-center justify-center text-sm">
              No sales yet
            </div>
          ) : (
            <div className="max-h-[480px] divide-y overflow-y-auto">
              {customer.sales.map((sale: any) => (
                <details key={sale.id} className="group">
                  <summary className="hover:bg-muted/40 flex cursor-pointer list-none items-center justify-between px-4 py-3 transition-colors">
                    <div>
                      <p className="text-sm font-medium">
                        {formatter.format(new Date(sale.createdAt))}
                      </p>
                      <p className="text-muted-foreground text-xs capitalize">
                        {sale.paymentMethod}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span
                        className={`text-xs font-medium ${
                          sale.status === "VOIDED" || sale.status === "REFUNDED"
                            ? "text-destructive"
                            : sale.status === "PARTIALLY_REFUNDED"
                              ? "text-amber-600 dark:text-amber-400"
                              : "text-green-600"
                        }`}
                      >
                        {sale.status === "PARTIALLY_REFUNDED"
                          ? t("partially_refunded")
                          : sale.status}
                      </span>
                      <span className="text-sm font-semibold">
                        {formatCurrency(parseFloat(sale.total.toString()))}
                      </span>
                    </div>
                  </summary>
                  <div className="space-y-1 px-4 pt-1 pb-3">
                    {sale.items.map((item: any, i: number) => (
                      <div
                        key={`${item.id}-${i}`}
                        className="text-muted-foreground flex justify-between text-xs"
                      >
                        <span>
                          {item.name} × {item.quantity}
                          {item.notes && <em className="ml-2 italic">({item.notes})</em>}
                        </span>
                        <span>{formatCurrency(parseFloat(item.total.toString()))}</span>
                      </div>
                    ))}
                    {sale.tipAmount > 0 && (
                      <div className="text-muted-foreground flex justify-between border-t pt-1 text-xs">
                        <span>Tip</span>
                        <span>{formatCurrency(parseFloat(sale.tipAmount.toString()))}</span>
                      </div>
                    )}
                  </div>
                </details>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
