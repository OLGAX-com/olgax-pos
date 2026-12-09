import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createInternalUser } from "@/lib/create-user";
import { prisma } from "@/lib/db";
import { checkSetupMutationGuard } from "@/lib/setup-guard";

const schema = z.object({
  name: z.string().min(2, "Name must be at least 2 characters"),
  email: z.string().email("Invalid email address"),
  password: z.string().min(8, "Password must be at least 8 characters"),
});

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await checkSetupMutationGuard({
    requireSchema: true,
    requireNoAdmin: true,
  });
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

  const { name, email, password } = parsed.data;

  try {
    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      return NextResponse.json(
        { error: "An account with this email already exists" },
        { status: 409 },
      );
    }

    await createInternalUser({ name, email, password, role: "ADMIN" });

    return NextResponse.json({ ok: true, email });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to create admin";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
