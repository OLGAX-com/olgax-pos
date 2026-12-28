import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { unstable_noStore as noStore } from "next/cache";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { sanitizeHexColor } from "@/lib/security";
import { getBlendedContrastRatio, getReadableForeground, MIN_TEXT_CONTRAST, WHITE } from "@/lib/color-contrast";
import { AppShell } from "@/components/layout/app-shell";
import { SettingsProvider, DEFAULT_BUSINESS_SETTINGS } from "@/contexts/settings-context";

export const dynamic = "force-dynamic";

// sRGB equivalent of the default --sidebar-foreground (oklch(0.92 0.01 253)).
const SIDEBAR_LIGHT_FOREGROUND = "#e0e5eb";
// Default brand navy, used for text/icons on light sidebar colors.
const SIDEBAR_DARK_FOREGROUND = "#0f2044";
// Opacity of inactive sidebar links (--sidebar-inactive-foreground in globals.css).
const SIDEBAR_INACTIVE_OPACITY = 0.8;

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  noStore();
  const session = await auth.api.getSession({ headers: await headers() });

  if (!session) {
    redirect("/login");
  }

  const settings = await prisma.businessSettings
    .findUnique({ where: { id: "singleton" } })
    .catch(() => null);

  // Inject branding CSS vars from business settings.
  //
  // IMPORTANT: --primary must NOT be injected via inline style because inline
  // styles override CSS class rules (.dark), causing dark navy primary on dark
  // backgrounds. Instead we use a <style> tag with :root:not(.dark) so the
  // override only applies in light mode. Dark mode keeps its yellow primary
  // from globals.css automatically.
  const primary = sanitizeHexColor(settings?.primaryColor, "#0f2044");
  const accent = sanitizeHexColor(settings?.accentColor, "#f5c518");

  // Keep sidebar text/icons readable on light or mid-tone primary colors. Dark
  // primaries (incl. the default) keep the light foreground from globals.css untouched;
  // mid-tones where neither candidate reaches 4.5:1 get black or white.
  const sidebarForeground = getReadableForeground(
    primary,
    SIDEBAR_LIGHT_FOREGROUND,
    SIDEBAR_DARK_FOREGROUND
  );
  const sidebarContrastVars: Record<string, string> =
    sidebarForeground === SIDEBAR_LIGHT_FOREGROUND
      ? {}
      : sidebarForeground === WHITE
        ? {
            "--sidebar-foreground": WHITE,
            "--sidebar-accent-foreground": WHITE,
          }
        : {
            "--sidebar-foreground": sidebarForeground,
            "--sidebar-accent": "oklch(1 0 0 / 8%)",
            "--sidebar-accent-foreground": sidebarForeground,
          };
  // Inactive links are drawn at 80% opacity. Where that drops them below 4.5:1,
  // draw them with the full-strength foreground instead.
  const inactiveContrast = getBlendedContrastRatio(
    sidebarForeground,
    primary,
    SIDEBAR_INACTIVE_OPACITY
  );
  if (inactiveContrast !== null && inactiveContrast < MIN_TEXT_CONTRAST) {
    sidebarContrastVars["--sidebar-inactive-foreground"] = sidebarForeground;
  }
  const sidebarContrastCSS = Object.entries(sidebarContrastVars)
    .map(([name, value]) => `\n      ${name}: ${value};`)
    .join("");

  // brandingCSS injected as a <style> tag (server-rendered, no flash).
  const brandingCSS = `
    :root:not(.dark) {
      --primary: ${primary};
      --primary-foreground: oklch(0.985 0 0);
    }
    :root {
      --sidebar: ${primary};
      --sidebar-primary: ${accent};
      --sidebar-primary-foreground: oklch(0.13 0.05 253);
      --accent: ${accent};
      --ring: ${accent};${sidebarContrastCSS}
    }
  `;

  // Sidebar vars still applied inline so they apply to the specific subtree
  // (avoids any cascade issues from the global :root override above).
  const cssVars: React.CSSProperties = {
    "--sidebar": primary,
    "--sidebar-primary": accent,
    ...sidebarContrastVars,
  } as React.CSSProperties;

  const businessSettings = {
    name: settings?.name ?? DEFAULT_BUSINESS_SETTINGS.name,
    logoUrl: settings?.logoUrl ?? DEFAULT_BUSINESS_SETTINGS.logoUrl,
    currency: settings?.currency ?? DEFAULT_BUSINESS_SETTINGS.currency,
    currencyDecimals: settings?.currencyDecimals ?? DEFAULT_BUSINESS_SETTINGS.currencyDecimals,
    taxName: settings?.taxName ?? DEFAULT_BUSINESS_SETTINGS.taxName,
    taxRate: settings?.taxRate != null
      ? Number(settings.taxRate)
      : DEFAULT_BUSINESS_SETTINGS.taxRate,
    receiptFooter: settings?.receiptFooter ?? DEFAULT_BUSINESS_SETTINGS.receiptFooter,
  };

  return (
    <>
      {/* eslint-disable-next-line react/no-danger */}
      <style dangerouslySetInnerHTML={{ __html: brandingCSS }} />
      <SettingsProvider initialSettings={businessSettings}>
        <AppShell user={session.user} cssVars={cssVars}>
          {children}
        </AppShell>
      </SettingsProvider>
    </>
  );
}
