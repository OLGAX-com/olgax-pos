import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";

describe("Proxy authentication", () => {
  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "postgresql://test:test@localhost:5432/test");
    vi.stubEnv("BETTER_AUTH_SECRET", "test-secret");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns JSON 401 for unauthenticated API requests", async () => {
    const request = new NextRequest("http://localhost:3000/api/products", {
      headers: {
        cookie: "olgax-setup-complete=1",
      },
    });

    const response = proxy(request);

    expect(response.status).toBe(401);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(await response.json()).toEqual({ error: "Unauthorized" });
  });

  it("redirects unauthenticated browser requests to login", () => {
    const request = new NextRequest("http://localhost:3000/pos", {
      headers: {
        cookie: "olgax-setup-complete=1",
      },
    });

    const response = proxy(request);

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/login"
    );
  });
});
