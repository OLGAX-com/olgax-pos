import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { auth, type Session } from "@/lib/auth";

/**
 * Require an authenticated session in a Server Action.
 * Throws if the caller is unauthenticated.
 */
export async function requireSession(): Promise<Session> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    throw new Error("Unauthorized: Please log in");
  }
  return session;
}

/**
 * Require an authenticated ADMIN session in a Server Action.
 * Throws if unauthenticated or not ADMIN.
 */
export async function requireAdmin(): Promise<Session> {
  const session = await requireSession();
  if (session.user.role !== "ADMIN") {
    throw new Error("Forbidden: Admin access required");
  }
  return session;
}

/**
 * Require an authenticated ADMIN session in an App Router Server Component.
 * Redirects unauthenticated users to `/login` and non-admins to `/pos`.
 */
export async function requireAdminPage(): Promise<Session> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    redirect("/login");
  }
  if (session.user.role !== "ADMIN") {
    redirect("/pos");
  }
  return session;
}

type ApiGuardResult =
  | { session: Session; error: null }
  | { session: null; error: NextResponse };

/**
 * Require an authenticated session in an API Route Handler.
 */
export async function requireApiAuth(
  reqHeaders?: Headers,
): Promise<ApiGuardResult> {
  const h = reqHeaders ?? (await headers());
  const session = await auth.api.getSession({ headers: h });
  if (!session) {
    return {
      session: null,
      error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }
  return { session, error: null };
}

/**
 * Require an authenticated ADMIN session in an API Route Handler.
 */
export async function requireApiAdmin(
  reqHeaders?: Headers,
): Promise<ApiGuardResult> {
  const authResult = await requireApiAuth(reqHeaders);
  if (authResult.error) return authResult;
  if (authResult.session.user.role !== "ADMIN") {
    return {
      session: null,
      error: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
    };
  }
  return authResult;
}
