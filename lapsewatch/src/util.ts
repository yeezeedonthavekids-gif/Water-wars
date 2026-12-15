export const now = () => Date.now();
export const DAY = 86_400_000;
export const HOUR = 3_600_000;
export const MINUTE = 60_000;

export function esc(s: unknown): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function randomToken(bytes = 32): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return btoa(String.fromCharCode(...a)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function hmacHex(key: string, msg: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(msg));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

const BLOCKED_SUFFIXES = [".local", ".localhost", ".internal", ".lan", ".home", ".corp", ".test", ".invalid", ".example", ".arpa"];

/** Turns user input ("https://Shop.Example.com/path") into a hostname, or null if unusable. */
export function normalizeHost(input: string): string | null {
  let s = String(input || "").trim().toLowerCase();
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//.test(s)) s = "http://" + s;
  let host: string;
  try {
    const u = new URL(s);
    if (u.username || u.password) return null;
    host = u.hostname.replace(/\.$/, "");
  } catch {
    return null;
  }
  if (host.length > 253 || !host.includes(".")) return null;
  if (/^[0-9.]+$/.test(host) || host.includes(":") || host.startsWith("[")) return null; // IPs
  if (host === "localhost" || BLOCKED_SUFFIXES.some((x) => host.endsWith(x))) return null;
  if (!host.split(".").every((l) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(l))) return null;
  if (/^[0-9]+$/.test(host.split(".").pop()!)) return null;
  return host;
}

// Common multi-label public suffixes. Anything else uses the last two labels.
const MULTI_SUFFIXES = new Set([
  "co.uk", "org.uk", "me.uk", "ltd.uk", "plc.uk", "net.uk", "ac.uk", "gov.uk",
  "com.au", "net.au", "org.au", "edu.au", "gov.au", "asn.au", "id.au",
  "co.nz", "net.nz", "org.nz", "co.za", "org.za", "co.in", "net.in", "org.in", "firm.in",
  "co.jp", "ne.jp", "or.jp", "com.br", "net.br", "org.br", "com.mx", "org.mx",
  "com.ar", "com.co", "com.tr", "com.sg", "com.my", "com.hk", "com.tw", "com.cn",
  "co.kr", "or.kr", "co.il", "org.il", "com.pl", "co.id", "or.id", "com.ph", "com.vn",
  "com.pk", "com.ng", "com.eg", "co.th", "in.th", "com.ua", "com.pe", "com.ec", "co.ke",
]);

export function registrableDomain(host: string): string {
  const parts = host.split(".");
  if (parts.length <= 2) return host;
  const last2 = parts.slice(-2).join(".");
  if (MULTI_SUFFIXES.has(last2)) return parts.slice(-3).join(".");
  return last2;
}

export function daysUntil(ts: number, from = Date.now()): number {
  return Math.floor((ts - from) / 86_400_000);
}

export function fmtDate(ts: number | null | undefined): string {
  if (!ts) return "—";
  return new Date(ts).toISOString().slice(0, 10);
}

export function fmtMoney(cents: number): string {
  return (cents < 0 ? "-" : "") + "$" + (Math.abs(cents) / 100).toFixed(2);
}

/** fetch with a timeout. */
export async function fetchT(url: string, init: RequestInit = {}, ms = 10_000): Promise<Response> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort("timeout"), ms);
  try {
    return await fetch(url, { ...init, signal: ctl.signal });
  } finally {
    clearTimeout(t);
  }
}

/** Reads at most `max` bytes of a response body as text. */
export async function readLimited(res: Response, max = 262_144): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < max) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    chunks.push(value);
    total += value.length;
  }
  try { await reader.cancel(); } catch { /* ignore */ }
  const buf = new Uint8Array(Math.min(total, max));
  let off = 0;
  for (const c of chunks) {
    const take = Math.min(c.length, buf.length - off);
    buf.set(c.subarray(0, take), off);
    off += take;
    if (off >= buf.length) break;
  }
  return new TextDecoder("utf-8").decode(buf);
}
