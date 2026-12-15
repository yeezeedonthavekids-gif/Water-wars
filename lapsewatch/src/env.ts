export interface Env {
  DB: D1Database;
  APP_NAME: string;
  APP_URL: string;
  EMAIL_FROM: string;
  CHECK_BATCH: string;
  RDAP_BOOTSTRAP_URL: string;
  RDAP_FALLBACK_URL: string;
  DOH_URL: string;
  CT_URL: string;
  CERTSPOTTER_URL: string;
  STRIPE_PRICE_FREELANCER: string;
  STRIPE_PRICE_AGENCY: string;
  STRIPE_PRICE_STUDIO: string;
  EMAIL_DAILY_CAP?: string;
  HTTP_BASE_OVERRIDE?: string;
  STRIPE_API_BASE?: string;
  // secrets
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  RESEND_API_KEY?: string;
  ADMIN_EMAIL?: string;
  SESSION_PEPPER?: string;
}

export type PlanId = "free" | "freelancer" | "agency" | "studio";

export interface Plan {
  id: PlanId;
  name: string;
  priceCents: number;
  sites: number;
  whiteLabel: boolean;
  webhooks: boolean;
  blurb: string;
}

export const PLANS: Record<PlanId, Plan> = {
  free: { id: "free", name: "Free", priceCents: 0, sites: 3, whiteLabel: false, webhooks: false, blurb: "For your own sites" },
  freelancer: { id: "freelancer", name: "Freelancer", priceCents: 900, sites: 25, whiteLabel: false, webhooks: true, blurb: "For freelancers with a handful of clients" },
  agency: { id: "agency", name: "Agency", priceCents: 2900, sites: 150, whiteLabel: true, webhooks: true, blurb: "White-label client reports" },
  studio: { id: "studio", name: "Studio", priceCents: 7900, sites: 500, whiteLabel: true, webhooks: true, blurb: "For large client portfolios" },
};

export function priceIdFor(env: Env, plan: PlanId): string {
  if (plan === "freelancer") return env.STRIPE_PRICE_FREELANCER;
  if (plan === "agency") return env.STRIPE_PRICE_AGENCY;
  if (plan === "studio") return env.STRIPE_PRICE_STUDIO;
  return "";
}

export function planForPrice(env: Env, priceId: string): PlanId | null {
  for (const p of ["freelancer", "agency", "studio"] as PlanId[]) {
    if (priceId && priceIdFor(env, p) === priceId) return p;
  }
  return null;
}
