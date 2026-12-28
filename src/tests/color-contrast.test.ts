import { describe, it, expect } from "vitest";
import {
  getContrastRatio,
  getReadableForeground,
  getRelativeLuminance,
} from "@/lib/color-contrast";

const LIGHT = "#e0e5eb";
const DARK = "#0f2044";

describe("getRelativeLuminance", () => {
  it("follows the WCAG definition for black and white", () => {
    expect(getRelativeLuminance("#000000")).toBe(0);
    expect(getRelativeLuminance("#ffffff")).toBe(1);
  });

  it("accepts hex shorthand and rgb() notation", () => {
    expect(getRelativeLuminance("#fff")).toBe(1);
    expect(getRelativeLuminance("rgb(222, 222, 222)")).toBeCloseTo(
      getRelativeLuminance("#dedede") as number,
      10
    );
  });

  it("returns null for unparseable colors", () => {
    expect(getRelativeLuminance("not-a-color")).toBeNull();
    expect(getRelativeLuminance("rgb(300, 0, 0)")).toBeNull();
  });
});

describe("getContrastRatio", () => {
  it("is 21:1 for black on white and 1:1 for identical colors", () => {
    expect(getContrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(getContrastRatio("#0f2044", "#0f2044")).toBeCloseTo(1, 5);
  });
});

describe("getReadableForeground", () => {
  it.each(["rgb(222, 222, 222)", "#dedede", "#ffffff", "#f5c518"])(
    "picks dark text on the light background %s",
    (bg) => {
      expect(getReadableForeground(bg, LIGHT, DARK)).toBe(DARK);
      expect(getContrastRatio(bg, DARK)).toBeGreaterThanOrEqual(4.5);
    }
  );

  it.each(["#0f2044", "#000000", "#1e293b"])(
    "picks light text on the dark background %s (default primary included)",
    (bg) => {
      expect(getReadableForeground(bg, LIGHT, DARK)).toBe(LIGHT);
      expect(getContrastRatio(bg, LIGHT)).toBeGreaterThanOrEqual(4.5);
    }
  );

  it("always picks the higher-contrast option across a range of grays", () => {
    for (let v = 0; v <= 255; v += 5) {
      const bg = `rgb(${v}, ${v}, ${v})`;
      const chosen = getReadableForeground(bg, LIGHT, DARK);
      const other = chosen === LIGHT ? DARK : LIGHT;
      expect(getContrastRatio(bg, chosen)).toBeGreaterThanOrEqual(
        getContrastRatio(bg, other) as number
      );
    }
  });

  it("keeps the light option when the background cannot be parsed", () => {
    expect(getReadableForeground("bogus", LIGHT, DARK)).toBe(LIGHT);
  });

  it.each(["#777777", "#767676", "#808080", "#ff0000"])(
    "falls back to black or white when neither option reaches 4.5:1 on %s",
    (bg) => {
      expect(getContrastRatio(bg, LIGHT)).toBeLessThan(4.5);
      expect(getContrastRatio(bg, DARK)).toBeLessThan(4.5);
      const chosen = getReadableForeground(bg, LIGHT, DARK);
      expect(["#000000", "#ffffff"]).toContain(chosen);
      expect(getContrastRatio(bg, chosen)).toBeGreaterThanOrEqual(4.5);
    }
  );

  it("picks black on #777777, where it beats white", () => {
    expect(getReadableForeground("#777777", LIGHT, DARK)).toBe("#000000");
  });

  it("reaches 4.5:1 across a range of grays", () => {
    for (let v = 0; v <= 255; v += 5) {
      const bg = `rgb(${v}, ${v}, ${v})`;
      expect(getContrastRatio(bg, getReadableForeground(bg, LIGHT, DARK))).toBeGreaterThanOrEqual(
        4.5
      );
    }
  });
});
