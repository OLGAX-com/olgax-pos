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
