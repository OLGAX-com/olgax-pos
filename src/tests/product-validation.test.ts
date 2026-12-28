import { describe, expect, it } from "vitest";
import {
  productApiCreateSchema,
  productApiUpdateSchema,
  productFormSchema,
} from "@/lib/validations/product";

describe("productFormSchema whitespace handling", () => {
  it("rejects a name that is only whitespace", () => {
    const result = productFormSchema.safeParse({ name: "   ", price: 10 });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["name"]);
  });

  it("rejects a name made of tabs, newlines and non-breaking spaces", () => {
    const result = productFormSchema.safeParse({ name: "\t\n ", price: 10 });

    expect(result.success).toBe(false);
  });

  it("trims surrounding whitespace from text fields", () => {
    const result = productFormSchema.safeParse({
      name: "  Keyboard  ",
      sku: " KB-01 ",
      barcode: " 123456 ",
      category: " Accessories ",
      price: 10,
    });

    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({
      name: "Keyboard",
      sku: "KB-01",
      barcode: "123456",
      category: "Accessories",
    });
  });

  it("turns whitespace-only optional text fields into empty strings", () => {
    const result = productFormSchema.safeParse({
      name: "Keyboard",
      sku: "   ",
      barcode: "  ",
      category: " \t ",
      price: 10,
    });

    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({ sku: "", barcode: "", category: "" });
  });
});

describe("product API schemas whitespace handling", () => {
  it("rejects a whitespace-only name on create", () => {
    const result = productApiCreateSchema.safeParse({ name: "   ", price: 10 });

    expect(result.success).toBe(false);
  });

  it("rejects a whitespace-only name on update", () => {
    const result = productApiUpdateSchema.safeParse({ name: "   " });

    expect(result.success).toBe(false);
  });

  it("trims optional text fields on update", () => {
    const result = productApiUpdateSchema.safeParse({ sku: "  ", category: " Drinks " });

    expect(result.success).toBe(true);
    expect(result.data).toEqual({ sku: "", category: "Drinks" });
  });
});

describe("product imageUrl validation (#31)", () => {
  const localPath = "/uploads/1733990000000-k3j9x2a1b.jpg";

  it.each([
    localPath,
    "/uploads/1733990000000-k3j9x2a1b.webp",
    "https://cdn.example.com/uploads/photo.png",
    "http://localhost:3000/uploads/photo.png",
    "",
  ])("accepts %j on the form schema", (imageUrl) => {
    const result = productFormSchema.safeParse({ name: "Espresso", price: 3, imageUrl });

    expect(result.success).toBe(true);
    expect(result.data?.imageUrl).toBe(imageUrl);
  });

  it("accepts a local upload path on the API create and update schemas", () => {
    expect(
      productApiCreateSchema.safeParse({ name: "Espresso", price: 3, imageUrl: localPath }).success
    ).toBe(true);
    expect(productApiUpdateSchema.safeParse({ imageUrl: localPath }).success).toBe(true);
  });

  it.each([
    "//evil.example.com/x.png",
    "javascript:alert(1)",
    "data:image/png;base64,AAAA",
    "ftp://example.com/x.png",
    "/uploads/../secret.png",
    "/uploads/..",
    "/uploads/.",
    "/uploads/",
    "/uploads/a/b.png",
    "/uploads/a\\b.png",
    "/uploads\\a.png",
    "/uploads/a.png?x=1",
    "/uploads/a b.png",
    "/etc/passwd",
    "uploads/a.png",
    "/other/a.png",
  ])("rejects %j", (imageUrl) => {
    expect(productFormSchema.safeParse({ name: "Espresso", price: 3, imageUrl }).success).toBe(
      false
    );
    expect(productApiUpdateSchema.safeParse({ imageUrl }).success).toBe(false);
  });
});
