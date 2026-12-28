// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryAdapter } from "better-auth/adapters/memory";

type Row = Record<string, unknown>;

const { db, jar } = vi.hoisted(() => {
  process.env.BETTER_AUTH_SECRET = "test-secret-that-is-at-least-32-characters";
  return {
    db: { user: [], session: [], account: [], verification: [] } as Record<string, Row[]>,
    jar: new Map<string, string>(),
  };
});

/** Browser cookie jar: what the server sets is sent with the next request. */
function requestHeaders() {
  const cookie = [...jar].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("; ");
  return new Headers({ cookie });
}

vi.mock("next/headers", () => ({
  headers: async () => requestHeaders(),
  cookies: async () => ({
    set: (name: string, value: string, opts?: { maxAge?: number }) =>
      opts?.maxAge === 0 ? jar.delete(name) : jar.set(name, value),
    delete: (name: string) => jar.delete(name),
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("better-auth/adapters/prisma", () => ({ prismaAdapter: () => memoryAdapter(db) }));
vi.mock("@/lib/create-user", () => ({ createInternalUser: vi.fn() }));
vi.mock("@/lib/db", () => ({
  prisma: {
    user: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        db.user.find((u) => u.id === where.id) ?? null,
    },
  },
}));

import { updateProfileAction } from "@/app/actions/user-actions";
import { auth } from "@/lib/auth";

describe("profile update and the cached session", () => {
  beforeEach(async () => {
    jar.clear();
    for (const rows of Object.values(db)) rows.length = 0;

    const now = new Date();
    const context = await auth.$context;
    db.user.push({
      id: "user-1",
      name: "Old Name",
      email: "admin@example.com",
      emailVerified: true,
      role: "ADMIN",
      createdAt: now,
      updatedAt: now,
    });
    db.account.push({
      id: "account-1",
      userId: "user-1",
      accountId: "user-1",
      providerId: "credential",
      password: await context.password.hash("password"),
      createdAt: now,
      updatedAt: now,
    });
    const { headers } = await auth.api.signInEmail({
      body: { email: "admin@example.com", password: "password" },
      returnHeaders: true,
    });
    for (const cookie of headers.getSetCookie()) {
      const [pair] = cookie.split(";");
      const at = pair.indexOf("=");
      jar.set(pair.slice(0, at), decodeURIComponent(pair.slice(at + 1)));
    }
  });

  it("returns the new name for the next request after saving", async () => {
    const before = await auth.api.getSession({ headers: requestHeaders() });
    expect(before?.user.name).toBe("Old Name");

    const result = await updateProfileAction({ name: "New Name", email: "admin@example.com" });
    expect(result).toMatchObject({ success: true, user: { name: "New Name" } });

    const after = await auth.api.getSession({ headers: requestHeaders() });
    expect(after?.user.name).toBe("New Name");
  });
});
