import type { Env } from "../env";
import { esc } from "../util";

const CSS = `
:root{--ink:#0f172a;--muted:#475569;--line:#e2e8f0;--bg:#f8fafc;--brand:#0f766e;--brand2:#115e59;--warn:#b45309;--crit:#b91c1c;--ok:#15803d;--card:#fff}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;font:16px/1.6 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--ink);background:var(--bg)}
a{color:var(--brand)}a:hover{color:var(--brand2)}
.wrap{max-width:1080px;margin:0 auto;padding:0 20px}
header.top{background:#fff;border-bottom:1px solid var(--line)}
header.top .wrap{display:flex;align-items:center;gap:20px;height:60px}
.logo{font-weight:800;font-size:19px;color:var(--ink);text-decoration:none;display:flex;align-items:center;gap:8px}
.logo i{display:inline-block;width:22px;height:22px;border-radius:6px;background:linear-gradient(135deg,#14b8a6,#0f766e);position:relative}
.logo i:after{content:"";position:absolute;left:6px;top:4px;width:6px;height:10px;border:solid #fff;border-width:0 3px 3px 0;transform:rotate(45deg)}
nav.main{margin-left:auto;display:flex;gap:18px;align-items:center;flex-wrap:wrap}
nav.main a{color:var(--muted);text-decoration:none;font-size:15px}nav.main a:hover{color:var(--ink)}
.btn{display:inline-block;background:var(--brand);color:#fff!important;border:0;border-radius:8px;padding:10px 18px;font:600 15px/1.2 inherit;cursor:pointer;text-decoration:none;font-family:inherit}
.btn:hover{background:var(--brand2)}.btn.ghost{background:#fff;color:var(--ink)!important;border:1px solid var(--line)}.btn.ghost:hover{background:var(--bg)}
.btn.small{padding:6px 12px;font-size:14px}.btn.danger{background:var(--crit)}
main{padding:36px 0 60px}
h1{font-size:clamp(30px,5vw,50px);line-height:1.1;letter-spacing:-.02em;margin:0 0 16px}
h2{font-size:28px;letter-spacing:-.01em;margin:44px 0 14px}h3{margin:0 0 6px;font-size:18px}
.lead{font-size:19px;color:var(--muted);max-width:720px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:22px}
.grid{display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(240px,1fr))}
.muted{color:var(--muted)}.small{font-size:14px}
input[type=text],input[type=email],input[type=url],textarea,select{width:100%;padding:11px 12px;border:1px solid #cbd5e1;border-radius:8px;font:inherit;background:#fff}
textarea{min-height:110px}label{font-weight:600;display:block;margin:12px 0 6px}
.row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}.row>input{flex:1;min-width:220px}
table{width:100%;border-collapse:collapse;background:#fff}th,td{text-align:left;padding:10px 12px;border-bottom:1px solid var(--line);vertical-align:top}th{font-size:13px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted)}
.pill{display:inline-block;padding:2px 10px;border-radius:999px;font-size:13px;font-weight:600;white-space:nowrap}
.l-ok{background:#dcfce7;color:var(--ok)}.l-warn{background:#fef3c7;color:var(--warn)}.l-critical{background:#fee2e2;color:var(--crit)}.l-unknown,.l-pending{background:#e2e8f0;color:#334155}
.notice{padding:12px 16px;border-radius:8px;background:#ecfeff;border:1px solid #a5f3fc;margin:0 0 18px}.notice.err{background:#fef2f2;border-color:#fecaca}
.price{font-size:40px;font-weight:800}.price small{font-size:16px;color:var(--muted);font-weight:500}
.plan.hl{border:2px solid var(--brand)}
ul.ticks{padding-left:0;list-style:none}ul.ticks li{padding-left:24px;position:relative;margin:6px 0}ul.ticks li:before{content:"✓";position:absolute;left:0;color:var(--brand);font-weight:800}
footer{border-top:1px solid var(--line);background:#fff;padding:28px 0;color:var(--muted);font-size:14px}footer a{color:var(--muted);margin-right:14px}
.hero{display:grid;gap:30px;grid-template-columns:1.2fr 1fr;align-items:center}@media(max-width:820px){.hero{grid-template-columns:1fr}}
.kbd{font-family:ui-monospace,Menlo,monospace;background:#f1f5f9;padding:1px 6px;border-radius:4px;font-size:.92em}
article{max-width:740px}article h2{font-size:24px}
details{background:#fff;border:1px solid var(--line);border-radius:10px;padding:12px 16px;margin:8px 0}summary{cursor:pointer;font-weight:600}
`;

export interface PageOpts { title: string; description?: string; user?: { email: string } | null; canonical?: string; noindex?: boolean; brand?: string | null; bare?: boolean }

export function page(env: Env, o: PageOpts, body: string): Response {
  const name = env.APP_NAME;
  const nav = o.bare ? "" : o.user
    ? `<a href="/dashboard">Dashboard</a><a href="/settings">Settings</a><a href="/docs">Docs</a><form method="post" action="/logout" style="margin:0"><button class="btn ghost small">Log out</button></form>`
    : `<a href="/#checks">What we check</a><a href="/pricing">Pricing</a><a href="/docs">Docs</a><a href="/guides">Guides</a><a href="/login">Log in</a><a class="btn small" href="/login?signup=1">Start free</a>`;
  const logo = o.brand ? `<span class="logo">${esc(o.brand)}</span>` : `<a class="logo" href="/"><i></i>${esc(name)}</a>`;
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(o.title)}</title><meta name="description" content="${esc(o.description || `${name} watches your clients' websites for expiring domains, failing SSL renewals, accidental noindex and broken email DNS.`)}">
${o.canonical ? `<link rel="canonical" href="${esc(env.APP_URL + o.canonical)}">` : ""}${o.noindex ? `<meta name="robots" content="noindex">` : ""}
<meta property="og:title" content="${esc(o.title)}"><meta property="og:type" content="website"><meta property="og:image" content="${esc(env.APP_URL)}/og.svg">
<link rel="icon" href="/favicon.svg" type="image/svg+xml"><style>${CSS}</style></head><body>
<header class="top"><div class="wrap">${logo}<nav class="main">${nav}</nav></div></header>
<main><div class="wrap">${body}</div></main>
<footer><div class="wrap">${o.brand ? `Report generated by ${esc(o.brand)}` : `<a href="/pricing">Pricing</a><a href="/docs">Docs</a><a href="/guides">Guides</a><a href="/support">Support</a><a href="/terms">Terms</a><a href="/privacy">Privacy</a><span>© ${new Date().getFullYear()} ${esc(name)}</span>`}</div></footer>
</body></html>`;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
}

export function pill(level: string): string {
  const label: Record<string, string> = { ok: "OK", warn: "Warning", critical: "Critical", unknown: "Checking", pending: "Pending" };
  return `<span class="pill l-${esc(level)}">${esc(label[level] ?? level)}</span>`;
}

export const FAVICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#0f766e"/><path d="M9 16.5l5 5 9-11" stroke="#fff" stroke-width="3.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

export function ogImage(name: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630"><rect width="1200" height="630" fill="#0f172a"/><rect x="80" y="80" width="96" height="96" rx="22" fill="#14b8a6"/><path d="M104 130l22 22 38-48" stroke="#fff" stroke-width="14" fill="none" stroke-linecap="round" stroke-linejoin="round"/><text x="200" y="150" font-family="Arial,sans-serif" font-size="64" font-weight="700" fill="#fff">${esc(name)}</text><text x="80" y="300" font-family="Arial,sans-serif" font-size="54" font-weight="700" fill="#fff">Catch the quiet website failures</text><text x="80" y="370" font-family="Arial,sans-serif" font-size="54" font-weight="700" fill="#fff">before your clients do.</text><text x="80" y="470" font-family="Arial,sans-serif" font-size="32" fill="#94a3b8">Domain expiry · SSL renewals · Accidental noindex · Email DNS</text></svg>`;
}
