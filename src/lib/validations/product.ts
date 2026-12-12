import { z } from "zod";

// Path returned by the local storage provider (`uploadLocal` in src/lib/storage.ts):
// a single file name directly under /uploads/, with no further path segments.
const LOCAL_UPLOAD_PATH = /^\/uploads\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;

const productImageUrlSchema = z.union(
  [z.url({ protocol: /^https?$/ }), z.string().regex(LOCAL_UPLOAD_PATH)],
  { error: "Invalid URL" }
);

export const productFormSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(200),
  sku: z.string().trim().max(100).optional().or(z.literal("")),
  barcode: z.string().trim().max(100).optional().or(z.literal("")),
  price: z.coerce.number().min(0, "Price must be non-negative"),
  cost: z.coerce.number().min(0).optional(),
  stock: z.coerce.number().int().min(0).default(0),
  category: z.string().trim().max(100).optional().or(z.literal("")),
  lowStockThreshold: z.coerce.number().int().min(0).default(5),
  imageUrl: productImageUrlSchema.optional().or(z.literal("")),
  active: z
    .preprocess((val) => {
      if (typeof val === "string") return val === "true" || val === "on";
      return val === true;
    }, z.boolean())
    .default(true),
});

export type ProductFormValues = z.infer<typeof productFormSchema>;

export const productApiCreateSchema = productFormSchema
  .omit({
    stock: true,
  })
  .strict();

export const productApiUpdateSchema = productApiCreateSchema
  .omit({
    active: true,
    lowStockThreshold: true,
  })
  .extend({
    active: z
      .preprocess((val) => {
        if (typeof val === "string") return val === "true" || val === "on";
        return val === true;
      }, z.boolean())
      .optional(),
    lowStockThreshold: z.coerce.number().int().min(0).optional(),
  })
  .partial()
  .strict();
