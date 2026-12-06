import type { Metadata } from "next";
import { unstable_noStore as noStore } from "next/cache";
import { requireAdminPage } from "@/lib/auth-guards";
import { CustomersClient } from "@/components/customers/customers-client";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Customers" };

export default async function CustomersPage() {
  noStore();
  await requireAdminPage();

  return <CustomersClient />;
}
