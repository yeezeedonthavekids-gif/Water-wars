export type Level = "ok" | "warn" | "critical" | "unknown";
export type CheckKind = "domain" | "ssl" | "http" | "indexing" | "dns" | "email";

export interface CheckResult {
  kind: CheckKind;
  level: Level;
  summary: string;
  data: Record<string, unknown>;
  /** Stable value; a change against the stored baseline is reported once. */
  fingerprint?: string;
  /** For date-based checks: days left, used to bucket repeat reminders. */
  daysLeft?: number | null;
}

export const KIND_LABEL: Record<CheckKind, string> = {
  domain: "Domain registration",
  ssl: "SSL certificate",
  http: "Homepage response",
  indexing: "Search engine indexing",
  dns: "Nameservers",
  email: "Email DNS (MX/SPF/DMARC)",
};

export const LEVEL_RANK: Record<Level, number> = { ok: 0, unknown: 1, warn: 2, critical: 3 };
