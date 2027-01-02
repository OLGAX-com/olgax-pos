import { z } from "zod";

const INVALID_PHONE_MESSAGE = "Please enter a valid phone number.";

export const customerPhoneSchema = z
  .string()
  .trim()
  .refine(
    (phone) => {
      if (phone === "") return true;

      const allowedCharacters = /^\+?[0-9\s().-]+$/;
      const digitCount = phone.replace(/\D/g, "").length;

      return allowedCharacters.test(phone) && digitCount >= 7 && digitCount <= 15;
    },
    { message: INVALID_PHONE_MESSAGE }
  );

export const optionalCustomerPhoneSchema = customerPhoneSchema.optional();
