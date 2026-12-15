import type { Env } from "../env";
import { fetchT, readLimited } from "../util";
import type { CheckResult } from "./types";


export interface PageSignals {
  metaNoindex: boolean;
  headerNoindex: boolean;
  canonical: string | null;
}

export function parsePage(html: string, xRobots: string | null): PageSignals {
  const head = html.slice(0, 200_000);
  let metaNoindex = false;
  let canonical: string | null = null;
  for (const m of head.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    const name = /\bname\s*=\s*["']?([^"'\s>]+)/i.exec(tag)?.[1]?.toLowerCase();
    const content = /\bcontent\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1]?.toLowerCase() || "";
    if ((name === "robots" || name === "googlebot") && /\b(noindex|none)\b/.test(content)) metaNoindex = true;
  }
  for (const m of head.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    if (/\brel\s*=\s*["']?canonical\b/i.test(tag)) {
      canonical = /\bhref\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1] || null;
      break;
    }
  }
  const xr = (xRobots || "").toLowerCase();
  const headerNoindex = xr.split(",").some((part) => {
    const p = part.trim();
    // "googlebot: noindex" or plain "noindex"
    const val = p.includes(":") && !/^(noindex|none)/.test(p) ? p.split(":").slice(1).join(":") : p;
    const agent = p.includes(":") && !/^(noindex|none)/.test(p) ? p.split(":")[0].trim() : "*";
    return (agent === "*" || agent === "googlebot") && /\b(noindex|none)\b/.test(val);
  });
  return { metaNoindex, headerNoindex, canonical };
}

/** True when robots.txt blocks the whole site for Googlebot (or all bots when no Googlebot group exists). */
export function robotsBlocksAll(txt: string): boolean {
  type Group = { agents: string[]; rules: { allow: boolean; path: string }[] };
  const groups: Group[] = [];
  let cur: Group | null = null;
  let lastWasAgent = false;
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    if (!line) continue;
    const i = line.indexOf(":");
    if (i < 0) continue;
    const key = line.slice(0, i).trim().toLowerCase();
    const val = line.slice(i + 1).trim();
    if (key === "user-agent") {
      if (!cur || !lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
    } else if ((key === "disallow" || key === "allow") && cur) {
      cur.rules.push({ allow: key === "allow", path: val });
      lastWasAgent = false;
    } else {
      lastWasAgent = false;
    }
  }
  const google = groups.filter((g) => g.agents.some((a) => a === "googlebot"));
  const applicable = google.length ? google : groups.filter((g) => g.agents.includes("*"));
  const rules = applicable.flatMap((g) => g.rules);
  const blocksRoot = rules.some((r) => !r.allow && (r.path === "/" || r.path === "/*"));
  const allowsRoot = rules.some((r) => r.allow && (r.path === "/" || r.path === "/$" || r.path === "/*"));
  return blocksRoot && !allowsRoot;
}

function hostOf(u: string, base: string): string | null {
  try { return new URL(u, base).hostname.toLowerCase(); } catch { return null; }
}

export async function checkHttp(env: Env, host: string): Promise<CheckResult[]> {
  // HTTP_BASE_OVERRIDE is only for local end-to-end tests (points checks at a mock server).
  const base = env.HTTP_BASE_OVERRIDE ? `${env.HTTP_BASE_OVERRIDE}/${host}` : `https://${host}`;
  const UA = `Mozilla/5.0 (compatible; ${env.APP_NAME.replace(/\W/g, "")}Bot/1.0; +${env.APP_URL}/bot)`;
  let res: Response;
  const started = Date.now();
  try {
    res = await fetchT(`${base}/`, { headers: { "user-agent": UA, accept: "text/html" }, redirect: "follow" }, 15_000);
  } catch (e) {
    const msg = String((e as Error)?.message || e);
    const tls = /tls|ssl|certificate|handshake/i.test(msg);
    return [
      { kind: "http", level: "critical", summary: tls ? `HTTPS failed for ${host}: certificate or TLS error (${msg})` : `Could not reach https://${host}/ (${msg})`, data: { error: msg } },
      { kind: "indexing", level: "unknown", summary: "Skipped: homepage unreachable", data: {} },
    ];
  }
  const ms = Date.now() - started;
  const finalUrl = env.HTTP_BASE_OVERRIDE ? `https://${host}/` : res.url || `https://${host}/`;
  const html = await readLimited(res);
  const httpData = { status: res.status, finalUrl, ms };
  // Cloudflare returns 525/526 when an origin certificate is invalid.
  const httpResult: CheckResult =
    res.status === 525 || res.status === 526
      ? { kind: "http", level: "critical", summary: `HTTPS certificate error at origin (HTTP ${res.status})`, data: httpData }
      : res.status >= 500
        ? { kind: "http", level: "critical", summary: `Homepage returns a server error (HTTP ${res.status})`, data: httpData }
        : res.status >= 400
          ? { kind: "http", level: "critical", summary: `Homepage returns HTTP ${res.status}`, data: httpData }
          : { kind: "http", level: "ok", summary: `Homepage OK (HTTP ${res.status} in ${ms} ms${finalUrl.replace(/\/$/, "") !== `https://${host}` ? `, redirects to ${finalUrl}` : ""})`, data: httpData };

  if (res.status >= 400) {
    return [httpResult, { kind: "indexing", level: "unknown", summary: "Skipped: homepage returned an error", data: {} }];
  }

  const sig = parsePage(html, res.headers.get("x-robots-tag"));
  let robotsBlocked = false;
  let robotsStatus = 0;
  try {
    const origin = env.HTTP_BASE_OVERRIDE ? base : new URL(finalUrl).origin;
    const r = await fetchT(`${origin}/robots.txt`, { headers: { "user-agent": UA } }, 10_000);
    robotsStatus = r.status;
    if (r.ok) robotsBlocked = robotsBlocksAll(await readLimited(r, 100_000));
  } catch { /* robots unreachable = treated as allow, like Google does for 4xx */ }

  const finalHost = hostOf(finalUrl, finalUrl);
  const canonicalHost = sig.canonical ? hostOf(sig.canonical, finalUrl) : null;
  const strip = (h: string | null) => (h || "").replace(/^www\./, "");
  const canonicalElsewhere = !!canonicalHost && strip(canonicalHost) !== strip(finalHost);

  const problems: string[] = [];
  if (sig.metaNoindex) problems.push("homepage has a robots noindex meta tag");
  if (sig.headerNoindex) problems.push("homepage sends an X-Robots-Tag: noindex header");
  if (robotsBlocked) problems.push("robots.txt blocks the entire site (Disallow: /)");
  const data = { ...sig, robotsBlocked, robotsStatus, canonicalHost, finalUrl };
  const fingerprint = JSON.stringify({ n: sig.metaNoindex || sig.headerNoindex, r: robotsBlocked, c: canonicalHost });
  let indexing: CheckResult;
  if (problems.length) {
    indexing = { kind: "indexing", level: "critical", summary: `Hidden from Google: ${problems.join("; ")}`, data, fingerprint };
  } else if (canonicalElsewhere) {
    indexing = { kind: "indexing", level: "warn", summary: `Homepage canonical points to another domain (${canonicalHost})`, data, fingerprint };
  } else {
    indexing = { kind: "indexing", level: "ok", summary: "Indexable: no noindex, robots.txt allows crawling", data, fingerprint };
  }
  return [httpResult, indexing];
}
