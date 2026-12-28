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
import { getBlendedContrastRatio, getContrastRatio } from "@/lib/color-contrast";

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

// Default --sidebar-foreground (sRGB of oklch(0.92 0.01 253)), used when the layout doesn't override it.
const DEFAULT_SIDEBAR_FOREGROUND = "#e0e5eb";
// Default --sidebar-inactive-foreground: the sidebar foreground at 80% (see globals.css).
const INACTIVE_LINK_OPACITY = 0.8;

/** Contrast of inactive links as rendered with the vars the layout sets. */
async function inactiveLinkContrast(primaryColor: string): Promise<number> {
  const { cssVars } = await renderBranding(primaryColor);
  const override = cssVars["--sidebar-inactive-foreground"];
  if (override) return getContrastRatio(override, primaryColor) as number;
  const foreground = cssVars["--sidebar-foreground"] ?? DEFAULT_SIDEBAR_FOREGROUND;
  return getBlendedContrastRatio(foreground, primaryColor, INACTIVE_LINK_OPACITY) as number;
}

function contrastOnHoveredSidebar(primaryColor: string, foreground: string): number {
  const channels = primaryColor.match(/[0-9a-f]{2}/gi)?.map((channel) => parseInt(channel, 16));
  if (!channels || channels.length !== 3) throw new Error(`Invalid test color: ${primaryColor}`);
  const hovered = channels.map((channel) => Math.round(channel * 0.92 + 255 * 0.08));
  return getContrastRatio(foreground, `rgb(${hovered.join(", ")})`) as number;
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

  it("falls back to black when neither sidebar foreground reaches 4.5:1 on #777777", async () => {
    const { css, cssVars } = await renderBranding("#777777");
    expect(cssVars["--sidebar-foreground"]).toBe("#000000");
    expect(cssVars["--sidebar-accent-foreground"]).toBe("#000000");
    expect(css).toContain("--sidebar-foreground: #000000;");
    expect(getContrastRatio("#777777", "#000000")).toBeGreaterThanOrEqual(4.5);
  });

  it("draws inactive links at full strength when 80% opacity is below 4.5:1", async () => {
    const { css, cssVars } = await renderBranding("#777777");
    expect(cssVars["--sidebar-inactive-foreground"]).toBe("#000000");
    expect(css).toContain("--sidebar-inactive-foreground: #000000;");
  });

  it("keeps hovered inactive links readable on #777777", async () => {
    const { css, cssVars } = await renderBranding("#777777");
    expect(cssVars["--sidebar-accent"]).toBe("oklch(1 0 0 / 8%)");
    expect(css).toContain("--sidebar-accent: oklch(1 0 0 / 8%);");
    expect(contrastOnHoveredSidebar("#777777", cssVars["--sidebar-accent-foreground"])).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps the 80% inactive links where they are readable", async () => {
    const { cssVars } = await renderBranding("#dedede");
    expect(cssVars).not.toHaveProperty("--sidebar-inactive-foreground");
  });

  it.each([
    "#777777",
    "#767676",
    "#808080",
    "#6b7280",
    "#3b82f6",
    "#ef4444",
    "#ff0000",
    "#0000ff",
    "#dedede",
    "#0f2044",
  ])("renders inactive links at 4.5:1 or more on %s", async (primary) => {
    expect(await inactiveLinkContrast(primary)).toBeGreaterThanOrEqual(4.5);
  });

  it("renders inactive links at 4.5:1 or more across all grays", async () => {
    for (let v = 0; v <= 255; v++) {
      const primary = `#${v.toString(16).padStart(2, "0").repeat(3)}`;
      expect(await inactiveLinkContrast(primary), primary).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("keeps hovered links readable across grays when a custom accent is applied", async () => {
    for (let v = 0; v <= 255; v++) {
      const primary = `#${v.toString(16).padStart(2, "0").repeat(3)}`;
      const { cssVars } = await renderBranding(primary);
      if (cssVars["--sidebar-accent"] === "oklch(1 0 0 / 8%)") {
        expect(
          contrastOnHoveredSidebar(primary, cssVars["--sidebar-accent-foreground"]),
          primary
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
