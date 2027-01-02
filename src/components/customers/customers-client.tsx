"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { customerPhoneSchema } from "@/lib/validations/customer";
import Link from "next/link";
import { useFormatCurrency } from "@/contexts/settings-context";
import {
  Search,
  Plus,
  Loader2,
  Edit,
  Trash2,
  ChevronLeft,
  ChevronRight,
  GitMerge,
  Phone,
  AlertTriangle,
  Check,
} from "lucide-react";

type Customer = {
  id: string;
  name: string;
  phone?: string;
  email?: string;
  notes?: string;
  loyaltyPoints: number;
  totalSpend: number;
  lastVisit: string | null;
  visitCount: number;
  createdAt: string;
};

export function CustomersClient() {
  const t = useTranslations("customers");
  const tc = useTranslations("common");
  const formatCurrency = useFormatCurrency();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");

  // Merge Duplicates State
  type DuplicateGroup = { phone: string; customers: (Customer & { salesCount: number })[] };
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeGroups, setMergeGroups] = useState<DuplicateGroup[]>([]);
  const [mergeLoading, setMergeLoading] = useState(false);
  const [keepSelections, setKeepSelections] = useState<Record<string, string>>({}); // phone → keepId
  const [mergingPhone, setMergingPhone] = useState<string | null>(null);

  async function loadDuplicates() {
    setMergeLoading(true);
    try {
      const res = await fetch("/api/customers/duplicates");
      const data = await res.json();
      const groups: DuplicateGroup[] = data.groups ?? [];
      setMergeGroups(groups);
      // Default keep = first (oldest) customer in each group
      const defaults: Record<string, string> = {};
      for (const g of groups) {
        if (g.customers.length > 0) defaults[g.phone] = g.customers[0].id;
      }
      setKeepSelections(defaults);
      setMergeOpen(true);
    } finally {
      setMergeLoading(false);
    }
  }

  async function executeMerge(phone: string) {
    const group = mergeGroups.find((g) => g.phone === phone);
    if (!group) return;
    const keepId = keepSelections[phone];
    if (!keepId) return;
    const mergeId = group.customers.find((c) => c.id !== keepId)?.id;
    if (!mergeId) return;

    setMergingPhone(phone);
    try {
      const res = await fetch("/api/customers/merge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keepId, mergeId }),
      });
      if (!res.ok) {
        const d = await res.json();
        alert(d.error ?? "Merge failed");
        return;
      }
      // Remove the merged group from the list
      setMergeGroups((prev) => prev.filter((g) => g.phone !== phone));
      fetchCustomers();
    } finally {
      setMergingPhone(null);
    }
  }

  // Create/Edit Modal State
  const [modalOpen, setModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [formData, setFormData] = useState({ name: "", phone: "", email: "", notes: "" });
  const [formLoading, setFormLoading] = useState(false);
  const [formError, setFormError] = useState("");

  // Debounce search
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(query);
      setPage(1); // Reset page on query change
    }, 500);
    return () => clearTimeout(timer);
  }, [query]);

  // Fetch customers
  async function fetchCustomers() {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/customers?q=${encodeURIComponent(debouncedQuery)}&page=${page}&limit=10`
      );
      if (!res.ok) throw new Error("Failed to fetch");
      const data = await res.json();
      setCustomers(data.customers || []);
      setTotalPages(data.pagination?.totalPages || 1);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchCustomers();
  }, [debouncedQuery, page]);

  // Handle Create/Edit
  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!formData.name.trim()) return;

    setFormError("");

    const phoneResult = customerPhoneSchema.safeParse(formData.phone);

    if (!phoneResult.success) {
      setFormError("Please enter a valid phone number.");
      return;
    }

    const normalizedFormData = {
      ...formData,
      phone: phoneResult.data,
    };

    setFormLoading(true);
    try {
      const url = editingCustomer ? `/api/customers/${editingCustomer.id}` : "/api/customers";
      const method = editingCustomer ? "PUT" : "POST";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(normalizedFormData),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to save");

      setModalOpen(false);
      setEditingCustomer(null);
      setFormData({ name: "", phone: "", email: "", notes: "" });
      fetchCustomers();
    } catch (err: any) {
      setFormError(err.message);
    } finally {
      setFormLoading(false);
    }
  }

  // Handle Delete
  async function handleDelete(id: string) {
    if (!confirm("Are you sure you want to delete this customer?")) return;
    try {
      const res = await fetch(`/api/customers/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Failed to delete");
      fetchCustomers();
    } catch (err) {
      console.error(err);
      alert("Failed to delete customer");
    }
  }

  function openCreate() {
    setEditingCustomer(null);
    setFormData({ name: "", phone: "", email: "", notes: "" });
    setFormError("");
    setModalOpen(true);
  }

  function openEdit(customer: Customer) {
    setEditingCustomer(customer);
    setFormData({
      name: customer.name,
      phone: customer.phone || "",
      email: customer.email || "",
      notes: customer.notes || "",
    });
    setFormError("");
    setModalOpen(true);
  }

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-6 p-4 sm:p-6">
      <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
          <p className="text-muted-foreground text-sm">
            Manage your customer database and view history.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={loadDuplicates}
            disabled={mergeLoading}
            className="border-border bg-background text-foreground hover:bg-muted flex items-center gap-2 rounded-md border px-4 py-2 text-sm font-medium transition-colors disabled:opacity-50"
          >
            {mergeLoading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <GitMerge className="h-4 w-4" />
            )}
            {t("find_duplicates")}
          </button>
          <button
            onClick={openCreate}
            className="bg-primary text-primary-foreground hover:bg-primary/90 flex items-center gap-2 rounded-md px-4 py-2 text-sm font-medium transition-colors"
          >
            <Plus className="h-4 w-4" />
            {t("add")}
          </button>
        </div>
      </div>

      <div className="bg-background flex w-full items-center gap-2 rounded-md border px-3 py-2 sm:w-80">
        <Search className="text-muted-foreground h-4 w-4" />
        <input
          placeholder={t("search_placeholder")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="placeholder:text-muted-foreground flex-1 bg-transparent text-sm outline-none"
        />
      </div>

      <div className="bg-card text-card-foreground overflow-hidden rounded-lg border shadow-sm">
        <div className="overflow-x-auto">
          <table className="item w-full text-sm">
            <thead className="bg-muted/50 border-b">
              <tr className="text-muted-foreground text-left text-xs font-medium uppercase">
                <th className="px-4 py-3">{t("name")}</th>
                <th className="px-4 py-3">{t("contact")}</th>
                <th className="px-4 py-3 text-right">{t("total_spent")}</th>
                <th className="px-4 py-3 text-right">{t("visits")}</th>
                <th className="px-4 py-3 text-right">{t("last_visit")}</th>
                <th className="px-4 py-3 text-right">{t("loyalty_points")}</th>
                <th className="w-24 px-4 py-3 text-center">
                  {tc("edit")}/{tc("delete")}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {loading ? (
                <tr>
                  <td colSpan={7} className="text-muted-foreground px-4 py-8 text-center">
                    <div className="flex items-center justify-center gap-2">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      {t("loading")}
                    </div>
                  </td>
                </tr>
              ) : customers.length === 0 ? (
                <tr>
                  <td colSpan={7} className="text-muted-foreground px-4 py-8 text-center">
                    {t("no_customers_found")}
                  </td>
                </tr>
              ) : (
                customers.map((c) => (
                  <tr key={c.id} className="hover:bg-muted/50 group transition-colors">
                    <td className="px-4 py-3 font-medium">
                      <Link href={`/customers/${c.id}`} className="text-primary hover:underline">
                        {c.name}
                      </Link>
                      {c.notes && (
                        <div className="text-muted-foreground max-w-[150px] truncate text-[10px] italic">
                          {c.notes}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="text-muted-foreground flex flex-col text-xs">
                        {c.phone && <span>{c.phone}</span>}
                        {c.email && <span>{c.email}</span>}
                        {!c.phone && !c.email && <span className="opacity-50">-</span>}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right font-medium">
                      {formatCurrency(c.totalSpend)}
                    </td>
                    <td className="text-muted-foreground px-4 py-3 text-right">{c.visitCount}</td>
                    <td className="text-muted-foreground px-4 py-3 text-right text-xs">
                      {c.lastVisit ? new Date(c.lastVisit).toLocaleDateString() : "-"}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs">{c.loyaltyPoints}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-center gap-2 transition-opacity [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-focus-within:opacity-100 [@media(hover:hover)]:group-hover:opacity-100">
                        <button
                          onClick={() => openEdit(c)}
                          className="hover:bg-muted text-foreground/80 hover:text-foreground rounded p-1.5 transition-colors"
                          title="Edit"
                        >
                          <Edit className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={() => handleDelete(c.id)}
                          className="hover:bg-destructive/10 text-muted-foreground hover:text-destructive rounded p-1.5 transition-colors"
                          title="Delete"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="bg-muted/20 flex items-center justify-between border-t px-4 py-3">
          <button
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            disabled={page === 1 || loading}
            className="text-muted-foreground hover:text-foreground hover:bg-muted flex items-center gap-1 rounded px-2 py-1 text-xs font-medium disabled:pointer-events-none disabled:opacity-50"
          >
            <ChevronLeft className="h-3.5 w-3.5" /> {tc("back")}
          </button>
          <span className="text-muted-foreground text-xs">
            {page} {tc("of")} {totalPages}
          </span>
          <button
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            disabled={page === totalPages || loading}
            className="text-muted-foreground hover:text-foreground hover:bg-muted flex items-center gap-1 rounded px-2 py-1 text-xs font-medium disabled:pointer-events-none disabled:opacity-50"
          >
            {tc("next")} <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Merge Duplicates Modal */}
      {mergeOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-black/50 backdrop-blur-sm"
            onClick={() => setMergeOpen(false)}
          />
          <div className="bg-background animate-in fade-in zoom-in-95 relative flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border shadow-xl">
            <div className="flex items-center justify-between border-b px-6 py-4">
              <div>
                <h3 className="flex items-center gap-2 text-lg font-semibold">
                  <GitMerge className="text-primary h-5 w-5" />
                  Merge Duplicate Customers
                </h3>
                <p className="text-muted-foreground mt-0.5 text-xs">
                  Customers with the same phone number are listed below. Choose which record to
                  keep.
                </p>
              </div>
            </div>

            <div className="flex-1 space-y-6 overflow-y-auto p-6">
              {mergeGroups.length === 0 ? (
                <div className="flex flex-col items-center gap-3 py-12 text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-full bg-green-100 dark:bg-green-900/30">
                    <Check className="h-6 w-6 text-green-600 dark:text-green-400" />
                  </div>
                  <p className="font-medium">No duplicate phone numbers found</p>
                  <p className="text-muted-foreground text-sm">
                    Your customer database looks clean!
                  </p>
                </div>
              ) : (
                mergeGroups.map((group) => (
                  <div
                    key={group.phone}
                    className="space-y-3 rounded-lg border border-amber-300/60 bg-amber-50/40 p-4 dark:border-amber-800/40 dark:bg-amber-900/10"
                  >
                    <div className="flex items-center gap-2 text-sm font-medium text-amber-700 dark:text-amber-400">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      <Phone className="h-3.5 w-3.5 shrink-0" />
                      <span>{group.phone}</span>
                      <span className="text-muted-foreground ml-auto text-xs font-normal">
                        {group.customers.length} records share this number
                      </span>
                    </div>

                    <div className="space-y-2">
                      {group.customers.map((c) => {
                        const isKeep = keepSelections[group.phone] === c.id;
                        return (
                          <button
                            key={c.id}
                            onClick={() =>
                              setKeepSelections((prev) => ({ ...prev, [group.phone]: c.id }))
                            }
                            className={`flex w-full items-center gap-3 rounded-md border p-3 text-left transition-colors ${
                              isKeep
                                ? "border-primary bg-primary/5 ring-primary/30 ring-1"
                                : "border-border bg-background hover:bg-muted/50"
                            }`}
                          >
                            <div
                              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${
                                isKeep ? "border-primary bg-primary" : "border-border"
                              }`}
                            >
                              {isKeep && <Check className="text-primary-foreground h-3 w-3" />}
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-medium">{c.name}</p>
                              <p className="text-muted-foreground text-xs">
                                {c.email && <span className="mr-2">{c.email}</span>}
                                <span>
                                  {c.salesCount} sale{c.salesCount !== 1 ? "s" : ""}
                                </span>
                                <span className="mx-1">·</span>
                                <span>{c.loyaltyPoints} pts</span>
                              </p>
                            </div>
                            {isKeep && (
                              <span className="text-primary bg-primary/10 shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide uppercase">
                                Keep
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>

                    <div className="text-muted-foreground bg-muted/40 flex items-start gap-2 rounded px-3 py-2 text-xs">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
                      <span>
                        Sales history, loyalty points, and loyalty logs from the other record(s)
                        will be merged into the kept customer. Duplicate records will be deleted.
                      </span>
                    </div>

                    <div className="flex justify-end">
                      <button
                        onClick={() => executeMerge(group.phone)}
                        disabled={mergingPhone === group.phone}
                        className="bg-primary text-primary-foreground hover:bg-primary/90 flex items-center gap-2 rounded-md px-4 py-2 text-sm font-medium transition-colors disabled:opacity-50"
                      >
                        {mergingPhone === group.phone ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <GitMerge className="h-3.5 w-3.5" />
                        )}
                        Merge into kept record
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="bg-muted/20 flex justify-end border-t px-6 py-4">
              <button
                onClick={() => setMergeOpen(false)}
                className="text-muted-foreground hover:text-foreground hover:bg-muted/50 rounded-md px-4 py-2 text-sm font-medium transition-colors"
              >
                {tc("close")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Customer Create/Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-black/50 backdrop-blur-sm"
            onClick={() => setModalOpen(false)}
          />
          <div className="bg-background animate-in fade-in zoom-in-95 relative w-full max-w-md overflow-hidden rounded-lg border shadow-xl">
            <form onSubmit={handleSubmit}>
              <div className="border-b px-6 py-4">
                <h3 className="text-lg font-semibold">
                  {editingCustomer ? t("edit_title") : t("new_title")}
                </h3>
              </div>
              <div className="space-y-4 p-6">
                <div className="space-y-2">
                  <label className="text-sm font-medium">
                    {t("name")} <span className="text-destructive">*</span>
                  </label>
                  <input
                    required
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    className="border-input placeholder:text-muted-foreground focus-visible:ring-ring flex h-9 w-full rounded-md border bg-transparent px-3 py-1 text-sm shadow-sm transition-colors focus-visible:ring-1 focus-visible:outline-none"
                    placeholder="John Doe"
                  />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <label className="text-sm font-medium">{t("phone")}</label>
                    <input
                      value={formData.phone}
                      onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                      className="border-input placeholder:text-muted-foreground focus-visible:ring-ring flex h-9 w-full rounded-md border bg-transparent px-3 py-1 text-sm shadow-sm transition-colors focus-visible:ring-1 focus-visible:outline-none"
                      placeholder="+1 (555)..."
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">{t("email")}</label>
                    <input
                      type="email"
                      value={formData.email}
                      onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                      className="border-input placeholder:text-muted-foreground focus-visible:ring-ring flex h-9 w-full rounded-md border bg-transparent px-3 py-1 text-sm shadow-sm transition-colors focus-visible:ring-1 focus-visible:outline-none"
                      placeholder="john@example.com"
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium">{t("notes")}</label>
                  <textarea
                    rows={3}
                    value={formData.notes}
                    onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                    className="border-input placeholder:text-muted-foreground focus-visible:ring-ring flex w-full resize-none rounded-md border bg-transparent px-3 py-2 text-sm shadow-sm focus-visible:ring-1 focus-visible:outline-none"
                    placeholder="Customer preferences..."
                  />
                </div>

                {formError && <p className="text-destructive text-sm">{formError}</p>}
              </div>
              <div className="bg-muted/40 flex justify-end gap-2 border-t px-6 py-4">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="text-muted-foreground hover:text-foreground hover:bg-muted/50 rounded-md px-4 py-2 text-sm font-medium transition-colors"
                >
                  {tc("cancel")}
                </button>
                <button
                  type="submit"
                  disabled={formLoading}
                  className="bg-primary text-primary-foreground hover:bg-primary/90 rounded-md px-4 py-2 text-sm font-medium transition-colors disabled:opacity-50"
                >
                  {formLoading ? tc("loading") : tc("save")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
