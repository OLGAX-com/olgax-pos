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
import { getContrastRatio } from "@/lib/color-contrast";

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
// Inactive nav links use `text-sidebar-foreground/80` (see app-sidebar.tsx).
const INACTIVE_LINK_OPACITY = 0.8;

function hexToRgb(hex: string): number[] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
}

/** Contrast of `foreground` drawn at `opacity` over `background` (sRGB alpha compositing). */
function renderedContrast(foreground: string, background: string, opacity: number): number {
  const fg = hexToRgb(foreground);
  const bg = hexToRgb(background);
  const [r, g, b] = fg.map((c, i) => Math.round(opacity * c + (1 - opacity) * bg[i]));
  return getContrastRatio(`rgb(${r}, ${g}, ${b})`, background) as number;
}

async function inactiveLinkContrast(primaryColor: string): Promise<number> {
  const { cssVars } = await renderBranding(primaryColor);
  const foreground = cssVars["--sidebar-foreground"] ?? DEFAULT_SIDEBAR_FOREGROUND;
  return renderedContrast(foreground, primaryColor, INACTIVE_LINK_OPACITY);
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

  it("keeps inactive links at 4.5:1 or more on #dedede, including their 80% opacity", async () => {
    expect(await inactiveLinkContrast("#dedede")).toBeGreaterThanOrEqual(4.5);
  });

  // At 80% opacity no foreground reaches 4.5:1 on some mid-tone primaries (on #777777,
  // black gives about 3.97:1 and white about 3.52:1), so 3:1 is the floor guaranteed here.
  it.each(["#777777", "#767676", "#808080", "#6b7280", "#3b82f6", "#ef4444", "#ff0000", "#0000ff"])(
    "keeps inactive links at 3:1 or more on %s, including their 80% opacity",
    async (primary) => {
      expect(await inactiveLinkContrast(primary)).toBeGreaterThanOrEqual(3);
    }
  );

  it("keeps inactive links at 3:1 or more across a range of grays", async () => {
    for (let v = 0; v <= 255; v += 17) {
      const primary = `#${v.toString(16).padStart(2, "0").repeat(3)}`;
      expect(await inactiveLinkContrast(primary), primary).toBeGreaterThanOrEqual(3);
    }
  });
});
