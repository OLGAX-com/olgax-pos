/**
 * WCAG 2.x color contrast helpers.
 *
 * Used to pick a readable foreground (text + icons) for user-chosen branding
 * colors, e.g. the sidebar background.
 */

const HEX_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const RGB_RE =
  /^rgba?\(\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*(?:[,/]\s*[\d.]+%?\s*)?\)$/i;

/** Parse `#rgb`, `#rrggbb` or `rgb()/rgba()` into 0–255 channels. */
function parseColor(color: string): [number, number, number] | null {
  const value = color.trim();

  const hex = HEX_RE.exec(value);
  if (hex) {
    const digits =
      hex[1].length === 3
        ? hex[1]
            .split("")
            .map((d) => d + d)
            .join("")
        : hex[1];
    return [0, 2, 4].map((i) => parseInt(digits.slice(i, i + 2), 16)) as [number, number, number];
  }

  const rgb = RGB_RE.exec(value);
  if (rgb) {
    const channels = [rgb[1], rgb[2], rgb[3]].map(Number);
    if (channels.every((c) => c <= 255)) return channels as [number, number, number];
  }

  return null;
}

/** WCAG relative luminance (0 = black, 1 = white), or `null` if unparseable. */
export function getRelativeLuminance(color: string): number | null {
  const rgb = parseColor(color);
  if (!rgb) return null;
  const [r, g, b] = rgb.map((channel) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two colors (1–21), or `null` if unparseable. */
export function getContrastRatio(a: string, b: string): number | null {
  const la = getRelativeLuminance(a);
  const lb = getRelativeLuminance(b);
  if (la === null || lb === null) return null;
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/**
 * Return whichever of `light` / `dark` has the higher contrast against
 * `background`. Falls back to `light` when any color cannot be parsed.
 */
export function getReadableForeground(background: string, light: string, dark: string): string {
  const lightRatio = getContrastRatio(background, light);
  const darkRatio = getContrastRatio(background, dark);
  if (lightRatio === null || darkRatio === null) return light;
  return darkRatio > lightRatio ? dark : light;
}
