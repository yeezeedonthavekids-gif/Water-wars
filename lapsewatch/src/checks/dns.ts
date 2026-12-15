import type { Env } from "../env";
import { fetchT } from "../util";
import type { CheckResult } from "./types";

export async function doh(env: Env, name: string, type: string): Promise<string[]> {
  const url = `${env.DOH_URL}?name=${encodeURIComponent(name)}&type=${type}`;
  const res = await fetchT(url, { headers: { accept: "application/dns-json" } }, 8_000);
  if (!res.ok) throw new Error(`DNS HTTP ${res.status}`);
  const j: any = await res.json();
  if (j.Status !== 0 && j.Status !== 3) throw new Error(`DNS status ${j.Status}`); // 3 = NXDOMAIN
  const typeNum: Record<string, number> = { A: 1, NS: 2, CNAME: 5, MX: 15, TXT: 16, AAAA: 28 };
  return (j.Answer || [])
    .filter((a: any) => a.type === typeNum[type])
    .map((a: any) => String(a.data).replace(/^"|"$/g, "").replace(/"\s*"/g, "").replace(/\.$/, "").toLowerCase())
    .sort();
}

export function evaluateNs(domain: string, ns: string[]): CheckResult {
  if (!ns.length) return { kind: "dns", level: "critical", summary: `${domain} has no nameservers — the domain cannot resolve`, data: { ns }, fingerprint: "" };
  return { kind: "dns", level: "ok", summary: `Nameservers: ${ns.join(", ")}`, data: { ns }, fingerprint: ns.join(",") };
}

export function evaluateEmail(domain: string, mx: string[], txt: string[], dmarcTxt: string[]): CheckResult {
  const spf = txt.filter((t) => t.startsWith("v=spf1"));
  const dmarc = dmarcTxt.filter((t) => t.startsWith("v=dmarc1"));
  const mxHosts = mx.map((m) => m.split(" ").pop()!).sort();
  const data = { mx: mxHosts, spf, dmarc };
  const fingerprint = JSON.stringify(data);
  const notes: string[] = [];
  let level: CheckResult["level"] = "ok";
  if (!mxHosts.length) {
    return { kind: "email", level: "ok", summary: `${domain} does not receive email (no MX records)`, data, fingerprint };
  }
  if (spf.length > 1) { level = "warn"; notes.push(`${spf.length} SPF records (only one is allowed — SPF will fail)`); }
  if (!spf.length) { level = "warn"; notes.push("no SPF record"); }
  if (!dmarc.length) { level = "warn"; notes.push("no DMARC record (Gmail, Yahoo and Outlook require one for bulk senders)"); }
  if (level === "ok") return { kind: "email", level, summary: `Email DNS looks healthy (MX: ${mxHosts.join(", ")})`, data, fingerprint };
  return { kind: "email", level, summary: `Email DNS issue: ${notes.join("; ")}`, data, fingerprint };
}

export async function checkDns(env: Env, domain: string): Promise<CheckResult[]> {
  try {
    const [ns, mx, txt, dmarc] = await Promise.all([
      doh(env, domain, "NS"),
      doh(env, domain, "MX"),
      doh(env, domain, "TXT"),
      doh(env, `_dmarc.${domain}`, "TXT"),
    ]);
    return [evaluateNs(domain, ns), evaluateEmail(domain, mx, txt, dmarc)];
  } catch (e) {
    const msg = String((e as Error)?.message || e);
    return [
      { kind: "dns", level: "unknown", summary: `DNS lookup failed (${msg}); will retry`, data: {} },
      { kind: "email", level: "unknown", summary: `DNS lookup failed (${msg}); will retry`, data: {} },
    ];
  }
}
