import type { Env } from "../env";
import { fetchT, daysUntil } from "../util";
import type { CheckResult } from "./types";

export interface CertInfo { names: string[]; notBefore: number; notAfter: number }

export function certCovers(names: string[], host: string): boolean {
  return names.some((n) => {
    n = n.trim().toLowerCase();
    if (n === host) return true;
    if (n.startsWith("*.")) {
      const rest = n.slice(2);
      const hostRest = host.split(".").slice(1).join(".");
      return hostRest === rest;
    }
    return false;
  });
}

export function parseCrtSh(rows: any[], host: string): CertInfo[] {
  return (Array.isArray(rows) ? rows : [])
    .map((r) => ({
      names: String(r.name_value || r.common_name || "").split(/\n/),
      notBefore: Date.parse(String(r.not_before) + (String(r.not_before).endsWith("Z") ? "" : "Z")),
      notAfter: Date.parse(String(r.not_after) + (String(r.not_after).endsWith("Z") ? "" : "Z")),
    }))
    .filter((c) => Number.isFinite(c.notAfter) && certCovers(c.names, host));
}

export function parseCertSpotter(rows: any[], host: string): CertInfo[] {
  return (Array.isArray(rows) ? rows : [])
    .map((r) => ({ names: Array.isArray(r.dns_names) ? r.dns_names : [], notBefore: Date.parse(r.not_before), notAfter: Date.parse(r.not_after) }))
    .filter((c) => Number.isFinite(c.notAfter) && certCovers(c.names, host));
}

/** Thresholds scale with certificate lifetime so 90-day, 45-day and 1-year certs are all judged fairly. */
export function evaluateCert(host: string, certs: CertInfo[], nowTs = Date.now()): CheckResult {
  const valid = certs.filter((c) => c.notBefore <= nowTs + 3_600_000);
  if (!valid.length) {
    return { kind: "ssl", level: "unknown", summary: `No public certificate record found for ${host} yet`, data: {} };
  }
  const best = valid.reduce((a, b) => (b.notAfter > a.notAfter ? b : a));
  const lifetimeDays = Math.max(1, (best.notAfter - best.notBefore) / 86_400_000);
  const d = daysUntil(best.notAfter, nowTs);
  const warnAt = Math.min(lifetimeDays * 0.25, 21);
  const critAt = Math.min(lifetimeDays * 0.1, 7);
  const data = { notAfter: best.notAfter, notBefore: best.notBefore, lifetimeDays: Math.round(lifetimeDays) };
  const date = new Date(best.notAfter).toISOString().slice(0, 10);
  if (d < 0) return { kind: "ssl", level: "critical", summary: `SSL certificate for ${host} expired on ${date}`, data, daysLeft: d };
  if (d < critAt) return { kind: "ssl", level: "critical", summary: `SSL certificate for ${host} expires in ${d} day(s) and has not been renewed`, data, daysLeft: d };
  if (d < warnAt) return { kind: "ssl", level: "warn", summary: `SSL certificate for ${host} expires in ${d} days — automatic renewal may have failed`, data, daysLeft: d };
  return { kind: "ssl", level: "ok", summary: `SSL certificate valid until ${date} (${d} days)`, data, daysLeft: d };
}

/**
 * Expiry is read from public Certificate Transparency logs (every publicly trusted
 * certificate is logged). If renewal fails, no newer certificate appears and the
 * remaining days fall — which is exactly the failure we want to catch. A broken
 * certificate on the live site is caught separately by the HTTPS fetch in http.ts.
 */
export async function checkSsl(env: Env, host: string): Promise<CheckResult> {
  try {
    const url = `${env.CT_URL}?q=${encodeURIComponent(host)}&output=json&exclude=expired&deduplicate=Y`;
    const res = await fetchT(url, { headers: { accept: "application/json" } }, 15_000);
    if (res.ok) {
      const certs = parseCrtSh(await res.json(), host);
      if (certs.length) return evaluateCert(host, certs);
    }
  } catch { /* try fallback */ }
  try {
    const url = `${env.CERTSPOTTER_URL}?domain=${encodeURIComponent(host)}&match_wildcards=true&expand=dns_names`;
    const res = await fetchT(url, { headers: { accept: "application/json" } }, 12_000);
    if (res.ok) return evaluateCert(host, parseCertSpotter(await res.json(), host));
  } catch { /* unknown */ }
  return { kind: "ssl", level: "unknown", summary: `Certificate logs unavailable right now; will retry`, data: {} };
}
