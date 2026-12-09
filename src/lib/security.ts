import net from "node:net";

export const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/**
 * Validate a 6-digit `#RRGGBB` hex color and fall back safely if invalid
 * to prevent CSS injection / Stored XSS in inline `<style>` tags.
 */
export function sanitizeHexColor(
  value: string | null | undefined,
  fallback: string,
): string {
  if (typeof value === "string" && HEX_COLOR_RE.test(value.trim())) {
    return value.trim();
  }
  return fallback;
}

/**
 * Validate `logoUrl` allows only `http:`, `https:`, or relative `/uploads/...`
 * paths (blocking `javascript:`, `data:`, `vbscript:`, protocol-relative `//`, and `..`).
 */
export function isSafeLogoUrl(rawUrl: string): boolean {
  const value = rawUrl.trim();
  if (!value) return true;

  if (value.startsWith("/uploads/")) {
    return (
      !value.startsWith("//") &&
      !value.includes("..") &&
      !value.includes("\\")
    );
  }

  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let num = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const oct = Number(part);
    if (oct < 0 || oct > 255) return null;
    num = (num << 8) | oct;
  }
  return num >>> 0;
}

function inCidr4(ipInt: number, baseIp: string, prefixLen: number): boolean {
  const baseInt = ipv4ToInt(baseIp);
  if (baseInt === null) return false;
  const mask = prefixLen === 0 ? 0 : (~0 << (32 - prefixLen)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

/**
 * Return true if `ip` belongs to loopback, private, link-local, carrier-grade NAT,
 * multicast, or unspecified address space.
 */
export function isPrivateIpAddress(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().split("%")[0];
  const version = net.isIP(ip);
  if (version === 0) return false;

  if (version === 4) {
    const n = ipv4ToInt(ip);
    if (n === null) return true;
    return (
      inCidr4(n, "0.0.0.0", 8) || // "this" network
      inCidr4(n, "10.0.0.0", 8) || // RFC 1918
      inCidr4(n, "100.64.0.0", 10) || // CGNAT
      inCidr4(n, "127.0.0.0", 8) || // Loopback
      inCidr4(n, "169.254.0.0", 16) || // Link-local / cloud metadata
      inCidr4(n, "172.16.0.0", 12) || // RFC 1918
      inCidr4(n, "192.0.0.0", 24) || // IETF protocol assignments
      inCidr4(n, "192.168.0.0", 16) || // RFC 1918
      inCidr4(n, "198.18.0.0", 15) || // Benchmarking
      inCidr4(n, "224.0.0.0", 4) || // Multicast
      inCidr4(n, "240.0.0.0", 4) // Reserved / broadcast
    );
  }

  // IPv6 checks
  if (ip === "::" || ip === "::1") return true;
  if (ip.startsWith("::ffff:")) {
    return isPrivateIpAddress(ip.slice("::ffff:".length));
  }
  // Unique local addresses (fc00::/7 -> fc.. or fd..)
  if (/^f[cd][0-9a-f]{2}:/.test(ip) || /^f[cd][0-9a-f]{2}$/.test(ip)) {
    return true;
  }
  // Link-local (fe80::/10 -> fe80..febf)
  if (/^fe[89ab][0-9a-f]:/.test(ip)) return true;
  // Multicast (ff00::/8)
  if (ip.startsWith("ff")) return true;

  return false;
}

/**
 * Return true if `hostname` is a loopback/internal name or a private IP literal.
 */
export function isPrivateHostnameOrIp(rawHostname: string): boolean {
  const host = rawHostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;

  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localdomain")
  ) {
    return true;
  }

  // Reject decimal/hex/octal obfuscated IP literals like http://2130706433 or 0x7f000001
  if (/^(0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(host)) {
    return true;
  }

  return isPrivateIpAddress(host);
}

/**
 * Validate S3/R2 storage endpoint URL: must use `https://`, omit embedded credentials,
 * and point to a public non-private host.
 */
export function validateStorageEndpoint(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("Invalid storage endpoint URL");
  }

  if (parsed.protocol !== "https:") {
    throw new Error("Storage endpoint must use https://");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Storage endpoint must not contain credentials");
  }
  if (isPrivateHostnameOrIp(parsed.hostname)) {
    throw new Error("Storage endpoint cannot target private or local addresses");
  }

  return parsed;
}

/**
 * Validate public CDN/storage URL (`http:` or `https:`, non-private host).
 */
export function isSafePublicStorageUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return true;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return false;
    }
    if (parsed.username || parsed.password) return false;
    return !isPrivateHostnameOrIp(parsed.hostname);
  } catch {
    return false;
  }
}
