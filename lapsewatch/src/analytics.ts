import type { Env } from "./env";
import { now } from "./util";

const BOT = /bot|crawl|spider|slurp|curl|wget|python|headless|monitor|preview|facebookexternalhit/i;

export async function track(env: Env, name: string, o: { path?: string; ref?: string | null; userId?: number | null; value?: number } = {}) {
  await env.DB.prepare("INSERT INTO analytics (at, name, path, ref, user_id, value_cents) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(now(), name, o.path ?? null, o.ref ?? null, o.userId ?? null, o.value ?? null).run();
}

/** Cookie-less pageview: stores only path and referring host, never IPs. */
export async function trackPageview(env: Env, req: Request, path: string) {
  if (BOT.test(req.headers.get("user-agent") || "")) return;
  let ref: string | null = null;
  try {
    const r = req.headers.get("referer");
    if (r) {
      const h = new URL(r).hostname;
      if (h !== new URL(env.APP_URL).hostname) ref = h;
    }
  } catch { /* ignore */ }
  const utm = new URL(req.url).searchParams.get("utm_source");
  await track(env, "pageview", { path, ref: utm ? `utm:${utm.slice(0, 40)}` : ref });
}
