import { NextRequest, NextResponse } from "next/server";
import { probeSetupDatabase } from "@/lib/setup-guard";

interface SetupStatus {
  envOk: boolean;
  dbConnected: boolean;
  dbInitialized: boolean;
  hasAdmin: boolean;
  setupComplete: boolean;
  missingEnv: string[];
  dbError?: string;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const hasSetupCookie =
    request.cookies.get("olgax-setup-complete")?.value === "1";

  const missingEnv: string[] = [];
  if (!process.env.DATABASE_URL) missingEnv.push("DATABASE_URL");
  if (!process.env.BETTER_AUTH_SECRET) missingEnv.push("BETTER_AUTH_SECRET");

  if (missingEnv.length > 0) {
    return NextResponse.json({
      envOk: false,
      dbConnected: false,
      dbInitialized: false,
      hasAdmin: false,
      setupComplete: false,
      missingEnv: hasSetupCookie ? [] : missingEnv,
    });
  }

  const probe = await probeSetupDatabase(process.env.DATABASE_URL!);

  const nextParam = request.nextUrl.searchParams.get("next");
  const safeNext = nextParam === "/login" ? "/login" : null;

  if (probe.setupComplete && safeNext) {
    const redirectRes = new NextResponse(null, {
      status: 307,
      headers: { Location: safeNext },
    });
    redirectRes.cookies.set("olgax-setup-complete", "1", {
      httpOnly: true,
      sameSite: "lax",
      maxAge: 31536000,
      path: "/",
    });
    return redirectRes;
  }

  // Do not expose raw DB error details once setup has completed or cookie is set
  const response = NextResponse.json({
    envOk: true,
    dbConnected: probe.connected,
    dbInitialized: probe.initialized,
    hasAdmin: probe.hasAdmin,
    setupComplete: probe.setupComplete,
    missingEnv: [],
    ...(probe.errorCategory && !probe.setupComplete && !hasSetupCookie
      ? { dbError: probe.errorCategory }
      : {}),
  });

  if (probe.setupComplete) {
    response.cookies.set("olgax-setup-complete", "1", {
      httpOnly: true,
      sameSite: "lax",
      maxAge: 31536000,
      path: "/",
    });
  }

  return response;
}
