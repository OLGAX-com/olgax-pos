import type { Metadata } from "next";
import { requireAdminPage } from "@/lib/auth-guards";
import { ProductForm } from "@/components/products/product-form";
import { Breadcrumb } from "@/components/ui/breadcrumb";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "New Product" };

export default async function NewProductPage() {
  await requireAdminPage();

  return (
    <div className="p-4 sm:p-6 max-w-2xl">
      <Breadcrumb items={[
        { label: "Products", href: "/products" },
        { label: "Add Product" },
      ]} />
      <h1 className="text-2xl font-bold mb-6">Add Product</h1>
      <ProductForm />
    </div>
  );
}
