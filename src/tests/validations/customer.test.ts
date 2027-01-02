import { describe, expect, it } from "vitest";
import { customerPhoneSchema, optionalCustomerPhoneSchema } from "@/lib/validations/customer";

describe("customerPhoneSchema", () => {
  it("accepts valid international phone numbers", () => {
    expect(customerPhoneSchema.safeParse("+1 (555) 123-4567").success).toBe(true);
  });

  it("accepts valid local phone numbers", () => {
    expect(customerPhoneSchema.safeParse("0599 123 456").success).toBe(true);
  });

  it("accepts phone numbers containing allowed separators", () => {
    expect(customerPhoneSchema.safeParse("0599-123-456").success).toBe(true);
    expect(customerPhoneSchema.safeParse("0599.123.456").success).toBe(true);
  });

  it("accepts an empty phone number", () => {
    expect(customerPhoneSchema.safeParse("").success).toBe(true);
  });

  it("rejects alphabetic characters", () => {
    const result = customerPhoneSchema.safeParse("ABCXYZ");

    expect(result.success).toBe(false);

    if (!result.success) {
      expect(result.error.issues[0].message).toBe("Please enter a valid phone number.");
    }
  });

  it("rejects phone numbers with fewer than 7 digits", () => {
    expect(customerPhoneSchema.safeParse("123456").success).toBe(false);
  });

  it("rejects phone numbers with more than 15 digits", () => {
    expect(customerPhoneSchema.safeParse("1234567890123456").success).toBe(false);
  });

  it("rejects unsupported special characters", () => {
    expect(customerPhoneSchema.safeParse("0599@123456").success).toBe(false);
  });

  it("rejects a plus sign that is not at the beginning", () => {
    expect(customerPhoneSchema.safeParse("0599+123456").success).toBe(false);
  });

  it("trims surrounding whitespace", () => {
    const result = customerPhoneSchema.safeParse("  0599 123 456  ");

    expect(result.success).toBe(true);

    if (result.success) {
      expect(result.data).toBe("0599 123 456");
    }
  });
});

describe("optionalCustomerPhoneSchema", () => {
  it("accepts an undefined phone number", () => {
    expect(optionalCustomerPhoneSchema.safeParse(undefined).success).toBe(true);
  });
});
