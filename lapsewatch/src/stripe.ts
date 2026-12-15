import type { Env, PlanId } from "./env";
import { PLANS, priceIdFor, planForPrice } from "./env";
import { hmacHex, timingSafeEqual, now, fetchT } from "./util";
import type { User } from "./auth";
import { track } from "./analytics";
import { enqueueEmail } from "./outbox";
import { enforcePlanLimits } from "./sites";

async function stripe(env: Env, method: string, path: string, params?: Record<string, string>): Promise<any> {
  if (!env.STRIPE_SECRET_KEY) throw new Error("Stripe is not configured (STRIPE_SECRET_KEY missing)");
  const res = await fetchT(`${env.STRIPE_API_BASE || "https://api.stripe.com"}/v1/${path}`, {
    method,
    headers: { authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, "content-type": "application/x-www-form-urlencoded" },
    body: params ? new URLSearchParams(params).toString() : undefined,
  }, 15_000);
  const j: any = await res.json();
  if (!res.ok) throw new Error(`Stripe ${res.status}: ${j?.error?.message || "error"}`);
  return j;
}

export async function createCheckout(env: Env, user: User, plan: PlanId): Promise<string> {
  const price = priceIdFor(env, plan);
  if (!price) throw new Error(`No Stripe price configured for plan ${plan}`);
  const params: Record<string, string> = {
    mode: "subscription",
    "line_items[0][price]": price,
    "line_items[0][quantity]": "1",
    client_reference_id: String(user.id),
    success_url: `${env.APP_URL}/dashboard?upgraded=1`,
    cancel_url: `${env.APP_URL}/pricing?canceled=1`,
    allow_promotion_codes: "true",
    "subscription_data[metadata][user_id]": String(user.id),
    "metadata[user_id]": String(user.id),
  };
  if (user.stripe_customer_id) params.customer = user.stripe_customer_id;
  else params.customer_email = user.email;
  const s = await stripe(env, "POST", "checkout/sessions", params);
  return s.url;
}

export async function createPortal(env: Env, user: User): Promise<string> {
  if (!user.stripe_customer_id) throw new Error("No billing account yet");
  const s = await stripe(env, "POST", "billing_portal/sessions", { customer: user.stripe_customer_id, return_url: `${env.APP_URL}/settings` });
  return s.url;
}

export async function verifyStripeSignature(secret: string, payload: string, header: string, toleranceSec = 300): Promise<boolean> {
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=", 2) as [string, string]));
  const t = Number(parts.t);
  const sigs = header.split(",").filter((p) => p.startsWith("v1=")).map((p) => p.slice(3));
  if (!t || !sigs.length) return false;
  if (Math.abs(Date.now() / 1000 - t) > toleranceSec) return false;
  const expected = await hmacHex(secret, `${t}.${payload}`);
  return sigs.some((s) => timingSafeEqual(s, expected));
}

async function userForCustomer(env: Env, customerId: string, fallbackUserId?: string | null) {
  let u = await env.DB.prepare("SELECT * FROM users WHERE stripe_customer_id = ?").bind(customerId).first<any>();
  if (!u && fallbackUserId) {
    u = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(Number(fallbackUserId)).first<any>();
    if (u) await env.DB.prepare("UPDATE users SET stripe_customer_id = ? WHERE id = ?").bind(customerId, u.id).run();
  }
  return u;
}

export async function handleStripeEvent(env: Env, event: any): Promise<string> {
  const o = event.data?.object ?? {};
  switch (event.type) {
    case "checkout.session.completed": {
      const u = await userForCustomer(env, o.customer, o.client_reference_id || o.metadata?.user_id);
      if (u && o.subscription) await env.DB.prepare("UPDATE users SET stripe_subscription_id = ? WHERE id = ?").bind(o.subscription, u.id).run();
      return "linked";
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted": {
      const u = await userForCustomer(env, o.customer, o.metadata?.user_id);
      if (!u) return "no-user";
      const priceId = o.items?.data?.[0]?.price?.id;
      const plan = planForPrice(env, priceId) ?? "free";
      const active = ["active", "trialing", "past_due"].includes(o.status) && event.type !== "customer.subscription.deleted";
      const newPlan: PlanId = active ? plan : "free";
      const prevPlan = u.plan as PlanId;
      await env.DB.prepare("UPDATE users SET plan = ?, plan_status = ?, stripe_subscription_id = ? WHERE id = ?").bind(newPlan, o.status, o.id, u.id).run();
      await enforcePlanLimits(env, u.id);
      if (newPlan !== prevPlan) {
        await track(env, PLANS[newPlan].priceCents > PLANS[prevPlan].priceCents ? "subscribed" : "downgraded", { userId: u.id, value: PLANS[newPlan].priceCents, path: `${prevPlan}->${newPlan}` });
        // Referral reward: the referrer gets 5 extra sites the first time a referred user pays.
        if (prevPlan === "free" && newPlan !== "free" && u.referred_by) {
          const rewarded = await env.DB.prepare("SELECT 1 FROM analytics WHERE name = 'referral_reward' AND user_id = ?").bind(u.id).first();
          if (!rewarded) {
            await env.DB.prepare("UPDATE users SET bonus_sites = bonus_sites + 5 WHERE id = ?").bind(u.referred_by).run();
            await track(env, "referral_reward", { userId: u.id });
            await enforcePlanLimits(env, u.referred_by);
          }
        }
      }
      return `plan=${newPlan}`;
    }
    case "invoice.paid": {
      if (o.amount_paid > 0) {
        await env.DB.prepare("INSERT OR IGNORE INTO ledger (at, kind, amount_cents, description, external_id) VALUES (?, 'revenue', ?, ?, ?)")
          .bind(now(), o.amount_paid, `Invoice ${o.number || o.id} (${o.customer_email || o.customer})`, o.id).run();
      }
      return "ledger";
    }
    case "charge.refunded": {
      await env.DB.prepare("INSERT OR IGNORE INTO ledger (at, kind, amount_cents, description, external_id) VALUES (?, 'refund', ?, ?, ?)")
        .bind(now(), -Math.abs(o.amount_refunded || 0), `Refund ${o.id}`, `refund:${o.id}`).run();
      return "refund";
    }
    case "invoice.payment_failed": {
      const u = await userForCustomer(env, o.customer);
      if (u) {
        await enqueueEmail(env, u.email, `Your ${env.APP_NAME} payment didn't go through`, {
          text: `Hi — the latest payment for your ${env.APP_NAME} subscription failed. Monitoring keeps running while Stripe retries. You can update your card here: ${env.APP_URL}/settings`,
          html: `<p>Hi — the latest payment for your ${env.APP_NAME} subscription failed. Monitoring keeps running while Stripe retries.</p><p><a href="${env.APP_URL}/settings">Update your card</a></p>`,
        });
      }
      return "notified";
    }
    default:
      return "ignored";
  }
}

export async function cancelSubscription(env: Env, subscriptionId: string): Promise<void> {
  await stripe(env, "DELETE", `subscriptions/${encodeURIComponent(subscriptionId)}`);
}
