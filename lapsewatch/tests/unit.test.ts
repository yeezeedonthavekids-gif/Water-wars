import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeHost, registrableDomain, hmacHex } from "../src/util";
import { parseRdap, evaluateDomain } from "../src/checks/domain";
import { evaluateCert, certCovers, parseCrtSh } from "../src/checks/ssl";
import { parsePage, robotsBlocksAll } from "../src/checks/http";
import { evaluateEmail, evaluateNs } from "../src/checks/dns";
import { decide, dayBucket, type PrevState } from "../src/monitor";
import { verifyStripeSignature } from "../src/stripe";
import { autoAnswer } from "../src/pages/public";
import { suggestions } from "../src/pages/admin";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 15);

test("normalizeHost accepts URLs and rejects private/invalid input", () => {
  assert.equal(normalizeHost("https://Shop.Example.com/path?x=1"), "shop.example.com");
  assert.equal(normalizeHost("example.co.uk."), "example.co.uk");
  assert.equal(normalizeHost("bücher.de"), "xn--bcher-kva.de");
  for (const bad of ["localhost", "10.0.0.1", "foo", "http://[::1]/", "a.local", "x.internal", "user:pw@example.com", "exa mple.com", "1.2.3.4", "-bad.com", ""]) {
    assert.equal(normalizeHost(bad), null, bad);
  }
});

test("registrableDomain handles multi-label suffixes", () => {
  assert.equal(registrableDomain("www.shop.example.com"), "example.com");
  assert.equal(registrableDomain("shop.example.co.uk"), "example.co.uk");
  assert.equal(registrableDomain("example.com"), "example.com");
});

test("RDAP parsing and domain evaluation", () => {
  const json = {
    status: ["client transfer prohibited"],
    events: [{ eventAction: "registration", eventDate: "2010-01-01T00:00:00Z" }, { eventAction: "expiration", eventDate: new Date(NOW + 10 * DAY).toISOString() }],
    entities: [{ roles: ["registrar"], vcardArray: ["vcard", [["version", {}, "text", "4.0"], ["fn", {}, "text", "Example Registrar"]]] }],
  };
  const info = parseRdap(json);
  assert.equal(info.registrar, "Example Registrar");
  assert.equal(evaluateDomain("x.com", info, NOW).level, "warn");
  assert.equal(evaluateDomain("x.com", { ...info, expiresAt: NOW + 5 * DAY }, NOW).level, "critical");
  assert.equal(evaluateDomain("x.com", { ...info, expiresAt: NOW + 200 * DAY }, NOW).level, "ok");
  assert.equal(evaluateDomain("x.com", { ...info, expiresAt: NOW - 2 * DAY }, NOW).summary.includes("expired"), true);
  assert.equal(evaluateDomain("x.com", { ...info, statuses: ["redemption period"] }, NOW).level, "critical");
  assert.equal(evaluateDomain("x.de", { expiresAt: null, statuses: ["active"], registrar: null }, NOW).level, "ok");
});

test("certificate coverage and lifetime-scaled thresholds", () => {
  assert.ok(certCovers(["*.example.com"], "www.example.com"));
  assert.ok(!certCovers(["*.example.com"], "a.b.example.com"));
  assert.ok(certCovers(["example.com", "www.example.com"], "example.com"));
  const c = (lifeDays: number, leftDays: number) => [{ names: ["a.com"], notBefore: NOW - (lifeDays - leftDays) * DAY, notAfter: NOW + leftDays * DAY }];
  assert.equal(evaluateCert("a.com", c(90, 25), NOW).level, "ok");
  assert.equal(evaluateCert("a.com", c(90, 15), NOW).level, "warn");
  assert.equal(evaluateCert("a.com", c(90, 5), NOW).level, "critical");
  assert.equal(evaluateCert("a.com", c(45, 14), NOW).level, "ok"); // normal for 45-day certs
  assert.equal(evaluateCert("a.com", c(45, 10), NOW).level, "warn");
  assert.equal(evaluateCert("a.com", c(398, 30), NOW).level, "ok");
  assert.equal(evaluateCert("a.com", c(398, 15), NOW).level, "warn");
  assert.equal(evaluateCert("a.com", [], NOW).level, "unknown");
  // newest certificate wins
  const both = [...c(90, 3), ...c(90, 80)];
  assert.equal(evaluateCert("a.com", both, NOW).level, "ok");
  const rows = parseCrtSh([{ name_value: "a.com\nwww.a.com", not_before: "2026-11-01T00:00:00", not_after: "2027-01-30T00:00:00" }, { name_value: "other.com", not_before: "2026-11-01T00:00:00", not_after: "2027-01-30T00:00:00" }], "www.a.com");
  assert.equal(rows.length, 1);
});

test("page indexing signals", () => {
  assert.equal(parsePage(`<head><meta name="robots" content="noindex, follow"></head>`, null).metaNoindex, true);
  assert.equal(parsePage(`<meta content='NOINDEX' name='googlebot'>`, null).metaNoindex, true);
  assert.equal(parsePage(`<meta name="robots" content="index,follow">`, null).metaNoindex, false);
  assert.equal(parsePage(`<meta name="description" content="noindex is bad">`, null).metaNoindex, false);
  assert.equal(parsePage("", "noindex, nofollow").headerNoindex, true);
  assert.equal(parsePage("", "googlebot: noindex").headerNoindex, true);
  assert.equal(parsePage("", "otherbot: noindex").headerNoindex, false);
  assert.equal(parsePage("", "noarchive").headerNoindex, false);
  assert.equal(parsePage(`<link rel="canonical" href="https://staging.x.com/">`, null).canonical, "https://staging.x.com/");
});

test("robots.txt full-site block detection", () => {
  assert.equal(robotsBlocksAll("User-agent: *\nDisallow: /"), true);
  assert.equal(robotsBlocksAll("User-agent: *\nDisallow:"), false);
  assert.equal(robotsBlocksAll("User-agent: *\nDisallow: /admin\n"), false);
  assert.equal(robotsBlocksAll("User-agent: badbot\nDisallow: /\n\nUser-agent: *\nAllow: /"), false);
  assert.equal(robotsBlocksAll("User-agent: Googlebot\nDisallow: /\n"), true);
  assert.equal(robotsBlocksAll("User-agent: *\nDisallow: /\n\nUser-agent: Googlebot\nAllow: /\n"), false); // Googlebot group overrides *
  assert.equal(robotsBlocksAll("User-agent: Googlebot\nUser-agent: Bingbot\nDisallow: / # all\n"), true);
  assert.equal(robotsBlocksAll("# comment only"), false);
});

test("email and NS evaluation", () => {
  assert.equal(evaluateEmail("x.com", ["10 mx.x.com"], ["v=spf1 include:_spf.google.com ~all"], ["v=dmarc1; p=none"]).level, "ok");
  assert.equal(evaluateEmail("x.com", ["10 mx.x.com"], ["v=spf1 a ~all", "v=spf1 mx ~all"], ["v=dmarc1; p=none"]).level, "warn");
  assert.match(evaluateEmail("x.com", ["10 mx.x.com"], ["v=spf1 a ~all"], []).summary, /DMARC/);
  assert.equal(evaluateEmail("x.com", [], [], []).level, "ok");
  assert.equal(evaluateNs("x.com", []).level, "critical");
});

test("decide: problems must be confirmed before alerting", () => {
  const r = { kind: "indexing" as const, level: "critical" as const, summary: "noindex", data: {} };
  const first = decide(null, r);
  assert.equal(first.alert, null);
  assert.equal(first.needsRecheck, true);
  const prev: PrevState = { level: first.level, summary: first.summary, baseline: first.baseline, confirmations: first.confirmations, alerted_key: first.alertedKey };
  const second = decide(prev, r);
  assert.equal(second.alert?.type, "problem");
  const prev2: PrevState = { ...prev, confirmations: second.confirmations, alerted_key: second.alertedKey };
  assert.equal(decide(prev2, r).alert, null, "no duplicate alert");
  const rec = decide(prev2, { ...r, level: "ok", summary: "fine" });
  assert.equal(rec.alert?.type, "recovered");
  assert.equal(rec.alertedKey, null);
});

test("decide: unknown never overwrites known state; expiry reminders re-alert per bucket", () => {
  const prev: PrevState = { level: "ok", summary: "fine", baseline: null, confirmations: 2, alerted_key: null };
  const d = decide(prev, { kind: "domain", level: "unknown", summary: "rdap down", data: {} });
  assert.equal(d.store, false);
  assert.equal(d.level, "ok");
  const w: PrevState = { level: "warn", summary: "", baseline: null, confirmations: 5, alerted_key: "warn:30" };
  assert.equal(decide(w, { kind: "domain", level: "warn", summary: "14 days", data: {}, daysLeft: 13 }).alert?.type, "problem");
  assert.equal(decide(w, { kind: "domain", level: "warn", summary: "29 days", data: {}, daysLeft: 29 }).alert, null);
  assert.equal(dayBucket(-1), "expired");
  assert.equal(dayBucket(2), "3");
});

test("decide: MX removal reported once after two observations", () => {
  const fpOld = JSON.stringify({ mx: ["mx.x.com"], spf: [], dmarc: [] });
  const prev: PrevState = { level: "ok", summary: "", baseline: JSON.stringify({ fp: fpOld }), confirmations: 2, alerted_key: null };
  const r = { kind: "email" as const, level: "ok" as const, summary: "no mx", data: { mx: [], spf: [], dmarc: [] }, fingerprint: JSON.stringify({ mx: [], spf: [], dmarc: [] }) };
  const a = decide(prev, r);
  assert.equal(a.alert, null);
  const b = decide({ ...prev, baseline: a.baseline }, r);
  assert.equal(b.alert?.type, "change");
  assert.equal(b.alert?.level, "critical");
  const c = decide({ ...prev, baseline: b.baseline }, r);
  assert.equal(c.alert, null);
});

test("Stripe signature verification", async () => {
  const secret = "whsec_test";
  const payload = '{"id":"evt_1"}';
  const t = Math.floor(Date.now() / 1000);
  const sig = await hmacHex(secret, `${t}.${payload}`);
  assert.equal(await verifyStripeSignature(secret, payload, `t=${t},v1=${sig}`), true);
  assert.equal(await verifyStripeSignature(secret, payload + " ", `t=${t},v1=${sig}`), false);
  assert.equal(await verifyStripeSignature(secret, payload, `t=${t - 1000},v1=${await hmacHex(secret, `${t - 1000}.${payload}`)}`), false);
  assert.equal(await verifyStripeSignature(secret, payload, "garbage"), false);
});

test("support auto-answers and admin suggestions", () => {
  assert.match(autoAnswer("How do I cancel my subscription?")!, /cancel/i);
  assert.match(autoAnswer("can I connect slack?")!, /webhook/i);
  assert.equal(autoAnswer("hello there"), null);
  const base = { pageviews: 50, freeChecks: 0, signups: 0, activated: 0, checkoutStarts: 0, subscribed: 0, downgraded: 0 };
  assert.match(suggestions({ funnel: base } as any)[0], /Traffic/);
});
