"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth-guards";
import { prisma } from "@/lib/db";
import {
  HEX_COLOR_RE,
  isSafeLogoUrl,
  isSafePublicStorageUrl,
  validateStorageEndpoint,
} from "@/lib/security";

const updateSettingsSchema = z.object({
  name: z.string().trim().min(1).max(100).default("My Store"),
  logoUrl: z
    .string()
    .trim()
    .optional()
    .default("")
    .refine((v) => isSafeLogoUrl(v), {
      message: "Invalid logo URL scheme or path",
    }),
  primaryColor: z
    .string()
    .trim()
    .regex(HEX_COLOR_RE, "Primary color must be a #RRGGBB hex color")
    .default("#18181b"),
  accentColor: z
    .string()
    .trim()
    .regex(HEX_COLOR_RE, "Accent color must be a #RRGGBB hex color")
    .default("#6366f1"),
  currency: z.string().trim().min(1).max(5).default("$"),
  currencyDecimals: z.coerce.number().int().min(0).max(4).default(2),
  taxRate: z.coerce.number().min(0).max(100).default(0),
  taxName: z.string().trim().min(1).max(30).default("Tax"),
  receiptFooter: z.string().max(500).default(""),
  language: z.string().trim().min(2).max(10).default("en"),
  loyaltyEnabled: z
    .preprocess((val) => val === true || val === "true", z.boolean())
    .default(false),
  loyaltyEarnRate: z.coerce.number().min(0).default(1),
  loyaltyRedeemValue: z.coerce.number().min(1).default(100),
  lowStockThreshold: z.coerce.number().int().min(0).default(5),
  storageProvider: z
    .enum(["local", "vercel_blob", "cloudflare_r2", "s3"])
    .default("local"),
  storageRegion: z.string().trim().max(100).optional().default(""),
  storageBucket: z.string().trim().max(100).optional().default(""),
  storageEndpoint: z
    .string()
    .trim()
    .optional()
    .default("")
    .refine(
      (v) => {
        if (!v) return true;
        try {
          validateStorageEndpoint(v);
          return true;
        } catch {
          return false;
        }
      },
      {
        message: "Storage endpoint must be a public https:// URL",
      },
    ),
  storageAccessKey: z.string().trim().max(255).optional().default(""),
  storagePublicUrl: z
    .string()
    .trim()
    .optional()
    .default("")
    .refine((v) => isSafePublicStorageUrl(v), {
      message: "Invalid storage public URL",
    }),
});

export async function updateSettings(formData: FormData) {
  await requireAdmin();

  const raw = Object.fromEntries(formData.entries());
  const parsed = updateSettingsSchema.safeParse({
    name: raw.name || undefined,
    logoUrl: raw.logoUrl ?? "",
    primaryColor: raw.primaryColor || undefined,
    accentColor: raw.accentColor || undefined,
    currency: raw.currency || undefined,
    currencyDecimals:
      raw.currencyDecimals !== "" && raw.currencyDecimals !== undefined
        ? raw.currencyDecimals
        : undefined,
    taxRate: raw.taxRate !== "" && raw.taxRate !== undefined ? raw.taxRate : 0,
    taxName: raw.taxName || undefined,
    receiptFooter: raw.receiptFooter ?? "",
    language: raw.language || undefined,
    loyaltyEnabled: raw.loyaltyEnabled,
    loyaltyEarnRate:
      raw.loyaltyEarnRate !== "" && raw.loyaltyEarnRate !== undefined
        ? raw.loyaltyEarnRate
        : undefined,
    loyaltyRedeemValue:
      raw.loyaltyRedeemValue !== "" && raw.loyaltyRedeemValue !== undefined
        ? raw.loyaltyRedeemValue
        : undefined,
    lowStockThreshold:
      raw.lowStockThreshold !== "" && raw.lowStockThreshold !== undefined
        ? raw.lowStockThreshold
        : undefined,
    storageProvider: raw.storageProvider || undefined,
    storageRegion: raw.storageRegion ?? "",
    storageBucket: raw.storageBucket ?? "",
    storageEndpoint: raw.storageEndpoint ?? "",
    storageAccessKey: raw.storageAccessKey ?? "",
    storagePublicUrl: raw.storagePublicUrl ?? "",
  });

  if (!parsed.success) {
    const firstError =
      Object.values(parsed.error.flatten().fieldErrors).flat()[0] ??
      "Invalid settings";
    throw new Error(firstError);
  }

  const d = parsed.data;

  const shared = {
    name: d.name,
    logoUrl: d.logoUrl || null,
    primaryColor: d.primaryColor,
    accentColor: d.accentColor,
    currency: d.currency,
    currencyDecimals: d.currencyDecimals,
    taxRate: d.taxRate / 100,
    taxName: d.taxName,
    receiptFooter: d.receiptFooter,
    language: d.language,
    loyaltyEnabled: d.loyaltyEnabled,
    loyaltyEarnRate: d.loyaltyEarnRate,
    loyaltyRedeemValue: d.loyaltyRedeemValue,
    lowStockThreshold: d.lowStockThreshold,
    storageProvider: d.storageProvider,
    storageRegion: d.storageRegion || null,
    storageBucket: d.storageBucket || null,
    storageEndpoint: d.storageEndpoint || null,
    storageAccessKey: d.storageAccessKey || null,
    storagePublicUrl: d.storagePublicUrl || null,
  };

  // storageSecretKey is never sent back to the client, so only update it when
  // the user explicitly provides a new value (non-empty string).
  const newSecretKey = ((raw.storageSecretKey as string) || "").trim();
  const updatePayload = newSecretKey
    ? { ...shared, storageSecretKey: newSecretKey }
    : shared;

  await prisma.businessSettings.upsert({
    where: { id: "singleton" },
    create: { ...shared, storageSecretKey: newSecretKey || null },
    update: updatePayload,
  });

  revalidatePath("/settings");
  revalidatePath("/pos");
}
