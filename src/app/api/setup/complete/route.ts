import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { checkSetupMutationGuard } from "@/lib/setup-guard";

const schema = z.object({
  businessName: z.string().min(1, "Business name is required").max(100),
  currency: z.string().min(1).max(5).default("$"),
  currencyDecimals: z.coerce.number().int().min(0).max(4).default(2),
  taxRate: z.coerce.number().min(0).max(100).default(0),
  taxName: z.string().max(30).default("Tax"),
  receiptFooter: z.string().max(200).default("Thank you for your purchase!"),
});

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await checkSetupMutationGuard({ requireSchema: true });
  if (!guard.allowed) {
    return NextResponse.json({ error: guard.error }, { status: guard.status });
  }

  const body = await request.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.flatten().fieldErrors },
      { status: 400 },
    );
  }

  const {
    businessName,
    currency,
    currencyDecimals,
    taxRate,
    taxName,
    receiptFooter,
  } = parsed.data;

  try {
    await prisma.businessSettings.upsert({
      where: { id: "singleton" },
      create: {
        id: "singleton",
        name: businessName,
        currency,
        currencyDecimals,
        taxRate: taxRate / 100,
        taxName,
        receiptFooter,
        setupComplete: true,
      },
      update: {
        name: businessName,
        currency,
        currencyDecimals,
        taxRate: taxRate / 100,
        taxName,
        receiptFooter,
        setupComplete: true,
      },
    });

    const response = NextResponse.json({ ok: true });
    // Cookie acts as a fast Edge hint; authoritative state lives in DB.
    response.cookies.set("olgax-setup-complete", "1", {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
    });
    return response;
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to save settings";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
