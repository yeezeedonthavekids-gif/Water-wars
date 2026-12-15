import type { Env } from "../env";
import { fetchT, daysUntil } from "../util";
import type { CheckResult } from "./types";

const BAD_STATUSES = ["redemption period", "pending delete", "client hold", "server hold", "pending restore"];

export interface RdapInfo { expiresAt: number | null; statuses: string[]; registrar: string | null }

export function parseRdap(json: any): RdapInfo {
  const events: any[] = Array.isArray(json?.events) ? json.events : [];
  const exp = events.find((e) => String(e?.eventAction || "").toLowerCase() === "expiration");
  const t = exp ? Date.parse(exp.eventDate) : NaN;
  const statuses: string[] = Array.isArray(json?.status) ? json.status.map((s: unknown) => String(s).toLowerCase()) : [];
  let registrar: string | null = null;
  for (const ent of Array.isArray(json?.entities) ? json.entities : []) {
    if (Array.isArray(ent?.roles) && ent.roles.includes("registrar")) {
      const fn = ent?.vcardArray?.[1]?.find?.((v: any) => v?.[0] === "fn");
      registrar = fn?.[3] ? String(fn[3]) : registrar;
    }
  }
  return { expiresAt: Number.isFinite(t) ? t : null, statuses, registrar };
}

export function evaluateDomain(domain: string, info: RdapInfo, nowTs = Date.now()): CheckResult {
  const bad = info.statuses.filter((s) => BAD_STATUSES.some((b) => s.includes(b)));
  const data = { domain, expiresAt: info.expiresAt, statuses: info.statuses, registrar: info.registrar };
  if (bad.length) {
    return { kind: "domain", level: "critical", summary: `${domain} has registry status "${bad[0]}" — the domain is not resolving normally or is about to be deleted`, data, daysLeft: info.expiresAt ? daysUntil(info.expiresAt, nowTs) : null };
  }
  if (info.expiresAt == null) {
    return { kind: "domain", level: "ok", summary: `${domain} is registered (this registry does not publish an expiry date)`, data, daysLeft: null };
  }
  const d = daysUntil(info.expiresAt, nowTs);
  if (d < 0) return { kind: "domain", level: "critical", summary: `${domain} expired ${-d} day(s) ago`, data, daysLeft: d };
  if (d <= 7) return { kind: "domain", level: "critical", summary: `${domain} expires in ${d} day(s)`, data, daysLeft: d };
  if (d <= 30) return { kind: "domain", level: "warn", summary: `${domain} expires in ${d} days`, data, daysLeft: d };
  return { kind: "domain", level: "ok", summary: `${domain} is registered until ${new Date(info.expiresAt).toISOString().slice(0, 10)} (${d} days)`, data, daysLeft: d };
}

/** Finds the registry RDAP server for a TLD using the IANA bootstrap file (cached a week in D1). */
async function rdapBase(env: Env, tld: string): Promise<string | null> {
  const row = await env.DB.prepare("SELECT value, updated_at FROM system_health WHERE key = 'rdap_bootstrap'").first<{ value: string; updated_at: number }>();
  let services: [string[], string[]][] | null = null;
  if (row && Date.now() - row.updated_at < 7 * 86_400_000) {
    try { services = JSON.parse(row.value); } catch { services = null; }
  }
  if (!services) {
    try {
      const res = await fetchT(env.RDAP_BOOTSTRAP_URL, {}, 10_000);
      if (res.ok) {
        const j: any = await res.json();
        services = j.services;
        await env.DB.prepare("INSERT OR REPLACE INTO system_health (key, value, updated_at) VALUES ('rdap_bootstrap', ?, ?)").bind(JSON.stringify(services), Date.now()).run();
      }
    } catch { /* fall through to rdap.org */ }
  }
  if (!services) return null;
  for (const [tlds, urls] of services) {
    if (tlds.includes(tld)) {
      const u = urls.find((x) => x.startsWith("https://")) || urls[0];
      return u.endsWith("/") ? u : u + "/";
    }
  }
  return null;
}

export async function checkDomain(env: Env, domain: string): Promise<CheckResult> {
  const tld = domain.split(".").pop()!;
  const base = await rdapBase(env, tld);
  const urls = [base ? `${base}domain/${domain}` : null, `${env.RDAP_FALLBACK_URL}${domain}`].filter(Boolean) as string[];
  let lastErr = "";
  for (const url of urls) {
    try {
      const res = await fetchT(url, { headers: { accept: "application/rdap+json, application/json" } }, 12_000);
      if (res.status === 404) {
        return { kind: "domain", level: "critical", summary: `${domain} was not found in the registry — it may have expired and been deleted`, data: { domain, rdap: url } };
      }
      if (!res.ok) { lastErr = `RDAP HTTP ${res.status}`; continue; }
      return evaluateDomain(domain, parseRdap(await res.json()));
    } catch (e) {
      lastErr = String((e as Error)?.message || e);
    }
  }
  return { kind: "domain", level: "unknown", summary: `Could not look up ${domain} registration right now (${lastErr || "no RDAP server"}); will retry`, data: { domain } };
}
