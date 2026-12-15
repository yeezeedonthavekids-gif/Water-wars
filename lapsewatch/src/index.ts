import type { Env, PlanId } from "./env";
import { PLANS } from "./env";
import { currentUser, createLoginToken, consumeLoginToken, createSession, clearSessionCookie, destroySession, rateLimit, type User } from "./auth";
import { createCheckout, createPortal, verifyStripeSignature, handleStripeEvent, cancelSubscription } from "./stripe";
import { addSites, enforcePlanLimits } from "./sites";
import { track, trackPageview } from "./analytics";
import { enqueueEmail, validWebhookUrl } from "./outbox";
import { runAllChecks, runCron, healthSnapshot, processSite, adminNotice } from "./monitor";
import { normalizeHost, esc, randomToken, now } from "./util";
import { FAVICON, ogImage, page } from "./pages/layout";
import { homePage, pricingPage, checkResultPage, loginPage, authConfirmPage, supportPage, docsPage, legalPage, autoAnswer } from "./pages/public";
import { GUIDES, guidesIndex, guidePage } from "./pages/guides";
import { dashboardPage, sitePage, reportPage, settingsPage } from "./pages/app";
import { adminPage } from "./pages/admin";

const SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; form-action 'self' https://checkout.stripe.com https://billing.stripe.com; frame-ancestors 'none'; base-uri 'none'; script-src 'unsafe-inline'",
};

function withHeaders(res: Response, env: Env): Response {
  const r = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) if (!r.headers.has(k)) r.headers.set(k, v);
  if (env.APP_URL.startsWith("https://")) r.headers.set("strict-transport-security", "max-age=31536000; includeSubDomains");
  return r;
}

const redirect = (to: string, headers: Record<string, string> = {}) => new Response(null, { status: 303, headers: { location: to, ...headers } });
const text = (body: string, status = 200, type = "text/plain; charset=utf-8") => new Response(body, { status, headers: { "content-type": type } });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body, null, 2), { status, headers: { "content-type": "application/json" } });

function sameOrigin(req: Request, env: Env): boolean {
  const origin = req.headers.get("origin");
  const appOrigin = new URL(env.APP_URL).origin;
  if (origin) return origin === appOrigin || origin === new URL(req.url).origin;
  const site = req.headers.get("sec-fetch-site");
  return !site || site === "same-origin" || site === "none";
}

function clientIp(req: Request): string {
  return req.headers.get("cf-connecting-ip") || "local";
}

function notFound(env: Env, user: User | null) {
  const r = page(env, { title: "Not found", user, noindex: true }, `<h1>Page not found</h1><p><a href="/">Go home</a></p>`);
  return new Response(r.body, { status: 404, headers: r.headers });
}

const isAdmin = (env: Env, u: User | null) => !!u && !!env.ADMIN_EMAIL && u.email.toLowerCase() === env.ADMIN_EMAIL.toLowerCase();

async function route(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = req.method;

  // Machine endpoints first (no session needed).
  if (path === "/stripe/webhook" && method === "POST") {
    if (!env.STRIPE_WEBHOOK_SECRET) return text("not configured", 503);
    const payload = await req.text();
    const ok = await verifyStripeSignature(env.STRIPE_WEBHOOK_SECRET, payload, req.headers.get("stripe-signature") || "");
    if (!ok) return text("bad signature", 400);
    try {
      const result = await handleStripeEvent(env, JSON.parse(payload));
      return json({ received: true, result });
    } catch (e) {
      console.error("stripe webhook error", e);
      return text("error", 500); // Stripe retries automatically
    }
  }
  if (path === "/health") {
    const h = await healthSnapshot(env);
    return json({ ok: h.ok, problems: h.problems, cronAgeMin: h.cronAgeMin, overdue: h.overdue }, h.ok ? 200 : 503);
  }
  if (path === "/favicon.svg" || path === "/favicon.ico") return text(FAVICON, 200, "image/svg+xml");
  if (path === "/og.svg") return text(ogImage(env.APP_NAME), 200, "image/svg+xml");
  if (path === "/robots.txt") return text(`User-agent: *\nDisallow: /dashboard\nDisallow: /sites\nDisallow: /settings\nDisallow: /admin\nDisallow: /r/\nDisallow: /check\nSitemap: ${env.APP_URL}/sitemap.xml\n`);
  if (path === "/sitemap.xml") {
    const urls = ["/", "/pricing", "/docs", "/guides", "/support", "/terms", "/privacy", ...GUIDES.map((g) => `/guides/${g.slug}`)];
    return text(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((u) => `<url><loc>${env.APP_URL}${u}</loc></url>`).join("")}</urlset>`, 200, "application/xml");
  }
  if (path === "/bot") return text(`${env.APP_NAME} checks the homepage and robots.txt of sites that its users monitor, about once a day. To stop, contact us at ${env.APP_URL}/support.`);

  if (method === "POST" && !sameOrigin(req, env)) return text("Cross-site request blocked", 403);

  const user = await currentUser(env, req);
  const form = method === "POST" ? await req.formData().catch(() => new FormData()) : null;
  const f = (k: string) => String(form?.get(k) ?? "").trim();

  if (method === "GET" && !path.startsWith("/r/") && !["/dashboard", "/settings", "/admin"].includes(path) && !path.startsWith("/sites")) {
    ctx.waitUntil(trackPageview(env, req, path).catch(() => {}));
  }

  // ---------- public pages ----------
  if (path === "/" && method === "GET") {
    const ref = url.searchParams.get("ref");
    const res = homePage(env, user, PLANS.free.sites);
    if (ref && /^[a-z0-9x]{4,16}$/.test(ref)) res.headers.append("set-cookie", `lw_ref=${ref}; Path=/; Max-Age=2592000; SameSite=Lax; HttpOnly`);
    return res;
  }
  if (path === "/pricing") return pricingPage(env, user, url.searchParams.get("canceled") ? "Checkout canceled. You have not been charged." : undefined);
  if (path === "/docs") return docsPage(env, user);
  if (path === "/guides") return guidesIndex(env, user);
  if (path.startsWith("/guides/")) {
    const g = GUIDES.find((x) => `/guides/${x.slug}` === path);
    return g ? guidePage(env, user, g) : notFound(env, user);
  }
  if (path === "/terms") return legalPage(env, user, "terms");
  if (path === "/privacy") return legalPage(env, user, "privacy");

  if (path === "/check" && method === "GET") {
    const raw = url.searchParams.get("host") || "";
    if (!raw) return checkResultPage(env, user, "", null, "Enter a domain to check.");
    const host = normalizeHost(raw);
    if (!host) return checkResultPage(env, user, raw.slice(0, 100), null, "That doesn't look like a public domain name.");
    if (!(await rateLimit(env, `check:${clientIp(req)}`, 10, 3_600_000))) return checkResultPage(env, user, host, null, "You've run a lot of checks. Please try again in an hour, or create a free account to monitor sites automatically.");
    const results = await runAllChecks(env, host);
    ctx.waitUntil(track(env, "free_check", { path: host }));
    return checkResultPage(env, user, host, results);
  }

  if (path === "/support") {
    if (method === "GET") return supportPage(env, user);
    if (f("website")) return supportPage(env, user, { sent: true }); // honeypot
    const email = f("email").toLowerCase();
    const message = f("message").slice(0, 4000);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200 || message.length < 5) return supportPage(env, user, { error: "Please enter a valid email and a message." });
    if (!(await rateLimit(env, `support:${clientIp(req)}`, 5, 3_600_000))) return supportPage(env, user, { error: "Too many messages. Please try again later." });
    const answer = autoAnswer(message);
    await env.DB.prepare("INSERT INTO support_messages (at, email, message, auto_answer, user_id) VALUES (?, ?, ?, ?, ?)").bind(now(), email, message, answer, user?.id ?? null).run();
    await enqueueEmail(env, email, `We received your message — ${env.APP_NAME}`, {
      text: `Thanks for writing in. ${answer ? `\n\nThis may help right away:\n${answer}\n\nIf it doesn't, reply and a human will follow up.` : "We usually reply within one business day."}\n\nYour message:\n${message}`,
      html: `<p>Thanks for writing in.</p>${answer ? `<p><b>This may help right away:</b><br>${esc(answer)}</p><p>If it doesn't, reply and a human will follow up.</p>` : "<p>We usually reply within one business day.</p>"}<p style="color:#666">Your message:<br>${esc(message).replace(/\n/g, "<br>")}</p>`,
    });
    if (env.ADMIN_EMAIL) await enqueueEmail(env, env.ADMIN_EMAIL, `[${env.APP_NAME} support] ${email}`, { text: `${message}\n\nAuto-answer: ${answer ?? "none"}`, html: `<p>${esc(message)}</p><p>Auto-answer: ${esc(answer ?? "none")}</p>` });
    return supportPage(env, user, { sent: true, answer });
  }

  // ---------- auth ----------
  if (path === "/login") {
    if (method === "GET") {
      if (user) return redirect("/dashboard");
      const ref = (req.headers.get("cookie") || "").match(/lw_ref=([a-z0-9x]+)/)?.[1];
      return loginPage(env, { signup: !!url.searchParams.get("signup"), plan: url.searchParams.get("plan") || "", host: url.searchParams.get("host") || "", ref });
    }
    if (f("website")) return loginPage(env, { sent: true });
    const email = f("email").toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 200) return loginPage(env, { error: "Please enter a valid email address." });
    if (!(await rateLimit(env, `login:${clientIp(req)}`, 8, 3_600_000)) || !(await rateLimit(env, `login:${email}`, 4, 3_600_000))) {
      return loginPage(env, { error: "Too many sign-in attempts. Please wait a while and try again." });
    }
    const token = await createLoginToken(env, email);
    const next = new URLSearchParams();
    if (f("plan") && f("plan") in PLANS) next.set("plan", f("plan"));
    if (f("host")) next.set("host", f("host").slice(0, 200));
    if (/^[a-z0-9x]{4,16}$/.test(f("ref"))) next.set("ref", f("ref"));
    const link = `${env.APP_URL}/auth?token=${encodeURIComponent(token)}${next.toString() ? `&next=${encodeURIComponent(next.toString())}` : ""}`;
    await enqueueEmail(env, email, `Your ${env.APP_NAME} sign-in link`, {
      text: `Click to sign in to ${env.APP_NAME}:\n${link}\n\nThis link expires in 30 minutes and works once. If you didn't request it, ignore this email.`,
      html: `<div style="font-family:system-ui,sans-serif"><p>Click to sign in to ${esc(env.APP_NAME)}:</p><p><a href="${esc(link)}" style="display:inline-block;background:#0f766e;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">Sign in</a></p><p style="color:#666;font-size:13px">This link expires in 30 minutes and works once. If you didn't request it, ignore this email.</p></div>`,
    });
    return loginPage(env, { sent: true });
  }
  if (path === "/auth") {
    if (method === "GET") return authConfirmPage(env, url.searchParams.get("token") || "", url.searchParams.get("next") || "");
    const next = new URLSearchParams(f("next"));
    const result = await consumeLoginToken(env, f("token"), next.get("ref"));
    if (!result) return loginPage(env, { error: "That sign-in link has expired or was already used. Request a new one below." });
    const cookie = await createSession(env, result.userId);
    if (result.isNew) await track(env, "signup", { userId: result.userId, ref: next.get("ref") });
    let dest = "/dashboard";
    const host = next.get("host") ? normalizeHost(next.get("host")!) : null;
    if (host) {
      const r = await addSites(env, result.userId, host);
      if (r.added.length) await track(env, "sites_added", { userId: result.userId, value: 1 });
      dest = "/dashboard?added=" + encodeURIComponent(host);
    }
    const plan = next.get("plan");
    if (plan && plan !== "free" && plan in PLANS) dest = `/billing/start?plan=${plan}`;
    if (result.isNew && env.ADMIN_EMAIL) ctx.waitUntil(adminNotice(env, `signup:${result.userId}`, "New signup", `A new user signed up (user #${result.userId}).`, 0).catch(() => {}));
    return redirect(dest, { "set-cookie": cookie });
  }
  if (path === "/logout" && method === "POST") {
    await destroySession(env, req);
    return redirect("/", { "set-cookie": clearSessionCookie(env) });
  }

  // ---------- report (public, token-protected) ----------
  if (path.startsWith("/r/") && method === "GET") {
    const r = await reportPage(env, path.slice(3));
    if (!r) return notFound(env, user);
    r.headers.set("x-robots-tag", "noindex, nofollow");
    r.headers.set("cache-control", "private, max-age=300");
    return r;
  }

  // ---------- everything below needs a session ----------
  if (!user) {
    if (method === "GET" && ["/dashboard", "/settings", "/admin", "/billing/start"].includes(path) || path.startsWith("/sites")) return redirect("/login");
    return notFound(env, null);
  }

  if (path === "/dashboard" && method === "GET") {
    const added = url.searchParams.get("added");
    const notice = url.searchParams.get("upgraded") ? "Thanks for upgrading! Your new plan is active (it can take a few seconds to show)." : added ? `Added ${added}. The first check runs within a few minutes.` : undefined;
    return dashboardPage(env, user, notice);
  }
  if (path === "/sites" && method === "POST") {
    const r = await addSites(env, user.id, f("hosts"));
    if (r.added.length) await track(env, "sites_added", { userId: user.id, value: r.added.length });
    const parts = [
      r.added.length ? `Added ${r.added.length} site(s).` : "",
      r.duplicate.length ? `${r.duplicate.length} already monitored.` : "",
      r.invalid.length ? `Skipped invalid: ${r.invalid.slice(0, 5).join(", ")}${r.invalid.length > 5 ? "…" : ""}.` : "",
      r.overLimit.length ? `${r.overLimit.length} not added: your plan's site limit is reached. Upgrade on the Pricing page.` : "",
    ].filter(Boolean);
    return dashboardPage(env, user, parts.join(" ") || "Nothing to add.");
  }
  const siteMatch = path.match(/^\/sites\/(\d+)(?:\/(recheck|rotate|label|pause|delete))?$/);
  if (siteMatch) {
    const id = Number(siteMatch[1]);
    const action = siteMatch[2];
    const own = await env.DB.prepare("SELECT * FROM sites WHERE id = ? AND user_id = ?").bind(id, user.id).first<any>();
    if (!own) return notFound(env, user);
    if (!action && method === "GET") return (await sitePage(env, user, id, url.searchParams.get("n") || undefined))!;
    if (method !== "POST") return notFound(env, user);
    if (action === "recheck") {
      if (own.paused) return redirect(`/sites/${id}?n=${encodeURIComponent("Resume monitoring first.")}`);
      if (!(await rateLimit(env, `recheck:${user.id}`, 20, 3_600_000))) return redirect(`/sites/${id}?n=${encodeURIComponent("Re-check limit reached; try again later.")}`);
      await processSite(env, own);
      return redirect(`/sites/${id}?n=${encodeURIComponent("Re-checked just now. A new problem is confirmed by a second check about 15 minutes later before you're alerted.")}`);
    }
    if (action === "rotate") {
      await env.DB.prepare("UPDATE sites SET report_token = ? WHERE id = ?").bind(randomToken(18), id).run();
      return redirect(`/sites/${id}?n=${encodeURIComponent("New report link created. The old link no longer works.")}`);
    }
    if (action === "label") {
      await env.DB.prepare("UPDATE sites SET label = ? WHERE id = ?").bind(f("label").slice(0, 80) || null, id).run();
      return redirect(`/sites/${id}?n=Saved`);
    }
    if (action === "pause") {
      if (own.paused) {
        await env.DB.prepare("UPDATE sites SET paused = 0, next_check_at = 0 WHERE id = ?").bind(id).run();
        await enforcePlanLimits(env, user.id);
      } else {
        await env.DB.prepare("UPDATE sites SET paused = 1 WHERE id = ?").bind(id).run();
      }
      return redirect(`/sites/${id}`);
    }
    if (action === "delete") {
      await env.DB.batch([
        env.DB.prepare("DELETE FROM check_state WHERE site_id = ?").bind(id),
        env.DB.prepare("DELETE FROM events WHERE site_id = ?").bind(id),
        env.DB.prepare("DELETE FROM sites WHERE id = ?").bind(id),
      ]);
      await enforcePlanLimits(env, user.id);
      return redirect("/dashboard");
    }
  }

  if (path === "/settings") {
    if (method === "GET") return settingsPage(env, user, url.searchParams.get("n") || undefined);
    const plan = PLANS[user.plan as PlanId] ?? PLANS.free;
    const webhook = f("alert_webhook");
    if (plan.webhooks && webhook && !validWebhookUrl(webhook)) return settingsPage(env, user, "Webhook must be a public https:// URL.");
    await env.DB.prepare("UPDATE users SET alerts_enabled = ?, monthly_report = ?, alert_webhook = ?, brand_name = ? WHERE id = ?").bind(
      f("alerts_enabled") ? 1 : 0, f("monthly_report") ? 1 : 0,
      plan.webhooks ? webhook || null : user.alert_webhook,
      plan.whiteLabel ? f("brand_name").slice(0, 60) || null : user.brand_name, user.id,
    ).run();
    return redirect("/settings?n=Saved");
  }
  if (path === "/account/delete" && method === "POST") {
    if (user.stripe_subscription_id && user.plan !== "free") {
      try { await cancelSubscription(env, user.stripe_subscription_id); } catch (e) { console.error("cancel failed", e); }
    }
    await env.DB.batch([
      env.DB.prepare("DELETE FROM check_state WHERE site_id IN (SELECT id FROM sites WHERE user_id = ?)").bind(user.id),
      env.DB.prepare("DELETE FROM events WHERE site_id IN (SELECT id FROM sites WHERE user_id = ?)").bind(user.id),
      env.DB.prepare("DELETE FROM sites WHERE user_id = ?").bind(user.id),
      env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id),
      env.DB.prepare("DELETE FROM users WHERE id = ?").bind(user.id),
    ]);
    return redirect("/", { "set-cookie": clearSessionCookie(env) });
  }

  // ---------- billing ----------
  if ((path === "/billing/checkout" && method === "POST") || (path === "/billing/start" && method === "GET")) {
    const plan = (method === "POST" ? f("plan") : url.searchParams.get("plan") || "") as PlanId;
    if (!(plan in PLANS) || plan === "free") return redirect("/pricing");
    if (user.plan === plan) return redirect("/settings?n=" + encodeURIComponent("You're already on that plan."));
    if (user.stripe_subscription_id && user.plan !== "free") {
      // Existing subscribers change plans in the Stripe portal (handles proration).
      try { return redirect(await createPortal(env, user)); } catch { /* fall through to checkout */ }
    }
    try {
      const checkoutUrl = await createCheckout(env, user, plan);
      await track(env, "checkout_start", { userId: user.id, path: plan, value: PLANS[plan].priceCents });
      return redirect(checkoutUrl);
    } catch (e) {
      console.error("checkout error", e);
      return pricingPage(env, user, "Payments are temporarily unavailable. Please try again in a few minutes.");
    }
  }
  if (path === "/billing/portal" && method === "POST") {
    try { return redirect(await createPortal(env, user)); }
    catch { return redirect("/settings?n=" + encodeURIComponent("Billing portal unavailable right now.")); }
  }

  // ---------- admin ----------
  if (path === "/admin" && method === "GET") return isAdmin(env, user) ? adminPage(env, user) : notFound(env, user);
  if (path === "/admin/expense" && method === "POST" && isAdmin(env, user)) {
    const cents = Math.round(Number(f("amount").replace(/[$,]/g, "")) * 100);
    if (!Number.isFinite(cents) || cents <= 0 || cents > 10_000_000) return adminPage(env, user, "Invalid amount.");
    await env.DB.prepare("INSERT INTO ledger (at, kind, amount_cents, description) VALUES (?, 'expense', ?, ?)").bind(now(), cents, f("description").slice(0, 120)).run();
    return redirect("/admin");
  }

  return notFound(env, user);
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    try {
      return withHeaders(await route(req, env, ctx), env);
    } catch (e) {
      console.error("unhandled", e);
      ctx.waitUntil(adminNotice(env, "5xx", "Unhandled server error", `${req.method} ${new URL(req.url).pathname}\n${(e as Error)?.stack || e}`, 3_600_000).catch(() => {}));
      return withHeaders(text("Something went wrong. Please try again.", 500), env);
    }
  },
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runCron(env));
  },
} satisfies ExportedHandler<Env>;
