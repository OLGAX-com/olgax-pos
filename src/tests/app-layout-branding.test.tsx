import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ReactElement, ReactNode } from "react";

const { mockFindUnique } = vi.hoisted(() => ({ mockFindUnique: vi.fn() }));

vi.mock("next/headers", () => ({
  headers: vi.fn().mockResolvedValue(new Headers()),
}));
vi.mock("next/cache", () => ({ unstable_noStore: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));
vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: vi.fn().mockResolvedValue({
        user: { id: "u1", name: "Admin", email: "a@example.com", role: "ADMIN" },
      }),
    },
  },
}));
vi.mock("@/lib/db", () => ({
  prisma: { businessSettings: { findUnique: mockFindUnique } },
}));
vi.mock("@/components/layout/app-shell", () => ({ AppShell: () => null }));
vi.mock("@/contexts/settings-context", () => ({
  SettingsProvider: () => null,
  DEFAULT_BUSINESS_SETTINGS: {},
}));

import AppLayout from "@/app/(app)/layout";

type El = ReactElement<{
  children?: ReactNode;
  cssVars?: Record<string, string>;
  dangerouslySetInnerHTML?: { __html: string };
}>;

async function renderBranding(primaryColor: string) {
  mockFindUnique.mockResolvedValue({ primaryColor, accentColor: "#f5c518" });
  const root = (await AppLayout({ children: null })) as El;
  const [styleTag, provider] = root.props.children as El[];
  const shell = provider.props.children as El;
  return {
    css: styleTag.props.dangerouslySetInnerHTML?.__html ?? "",
    cssVars: shell.props.cssVars ?? {},
  };
}

describe("app layout sidebar branding", () => {
  beforeEach(() => mockFindUnique.mockReset());

  it("uses a dark sidebar foreground for a very light primary color", async () => {
    const { css, cssVars } = await renderBranding("#dedede");
    expect(css).toContain("--sidebar-foreground: #0f2044;");
    expect(css).toContain("--sidebar-accent-foreground: #0f2044;");
    expect(cssVars["--sidebar-foreground"]).toBe("#0f2044");
    expect(cssVars["--sidebar-accent-foreground"]).toBe("#0f2044");
    expect(cssVars["--sidebar-accent"]).toBeDefined();
  });

  it("leaves the default theme's sidebar foreground untouched", async () => {
    const { css, cssVars } = await renderBranding("#0f2044");
    expect(css).not.toContain("--sidebar-foreground");
    expect(css).not.toContain("--sidebar-accent:");
    expect(css).not.toContain("--sidebar-accent-foreground");
    expect(cssVars).toEqual({ "--sidebar": "#0f2044", "--sidebar-primary": "#f5c518" });
  });
});
