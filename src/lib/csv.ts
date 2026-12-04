const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

/**
 * Neutralize spreadsheet formula injection prefixes (`=`, `+`, `-`, `@`, `\t`, `\r`)
 * and wrap the value in RFC-4180 CSV double quotes.
 */
export function escapeCsvCell(value: unknown): string {
  const str = String(value ?? "");
  const safe = FORMULA_PREFIX_RE.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}
