import { NextResponse } from "next/server";
import { execSync } from "child_process";
import path from "path";
import { checkSetupMutationGuard } from "@/lib/setup-guard";

export const maxDuration = 60;

export async function POST(): Promise<NextResponse> {
  if (!process.env.DATABASE_URL) {
    return NextResponse.json(
      { error: "DATABASE_URL is not set" },
      { status: 400 },
    );
  }

  const guard = await checkSetupMutationGuard({ requireSchema: false });
  if (!guard.allowed) {
    return NextResponse.json({ error: guard.error }, { status: guard.status });
  }

  const cwd = process.cwd();
  const prismaBin = path.join(cwd, "node_modules", ".bin", "prisma");

  try {
    const isDev = process.env.NODE_ENV !== "production";
    const command = isDev
      ? `"${prismaBin}" db push`
      : `"${prismaBin}" migrate deploy`;

    const output = execSync(command, {
      cwd,
      timeout: 55_000,
      env: { ...process.env },
      encoding: "utf-8",
    });

    return NextResponse.json({ ok: true, output });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Migration failed";
    const stderr =
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (err as any)?.stderr?.toString() ??
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (err as any)?.stdout?.toString() ??
      message;
    return NextResponse.json({ ok: false, error: stderr }, { status: 500 });
  }
}
