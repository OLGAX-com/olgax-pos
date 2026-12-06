import type { Metadata } from "next";
import { unstable_noStore as noStore } from "next/cache";
import { requireAdminPage } from "@/lib/auth-guards";
import { SuppliersClient } from "@/components/suppliers/suppliers-client";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Suppliers" };

export default async function SuppliersPage() {
  noStore();
  await requireAdminPage();

  return <SuppliersClient />;
}
