#!/usr/bin/env node
// Weekly "where are people asking about this problem?" digest.
// Uses only official public APIs (HN Algolia search, Stack Exchange API) and only reads public posts.
// It never posts, messages or collects personal data: it produces a reading list for a human
// to answer helpfully (and disclose affiliation) where it's genuinely relevant.
// Usage: node scripts/prospects.mjs [days=7] > prospects.md
const days = Number(process.argv[2] || 7);
const since = Math.floor(Date.now() / 1000) - days * 86400;
const QUERIES = [
  "domain expired", "forgot to renew domain", "ssl certificate expired", "certificate renewal failed",
  "noindex production", "robots.txt disallow accidentally", "deindexed after deploy",
  "client domain expired", "MX records deleted", "DMARC record", "website care plan report",
];
const out = [];
async function hn(q) {
  const u = `https://hn.algolia.com/api/v1/search_by_date?query=${encodeURIComponent(q)}&tags=(story,comment)&numericFilters=created_at_i>${since}&hitsPerPage=20`;
  const j = await (await fetch(u)).json();
  return (j.hits || []).map((h) => ({ src: "Hacker News", title: h.title || h.story_title || "(comment)", url: `https://news.ycombinator.com/item?id=${h.objectID}`, text: (h.comment_text || h.story_text || "").replace(/<[^>]+>/g, " ").slice(0, 200) }));
}
async function se(q, site) {
  const u = `https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=creation&q=${encodeURIComponent(q)}&site=${site}&fromdate=${since}&pagesize=20`;
  const j = await (await fetch(u)).json();
  return (j.items || []).map((i) => ({ src: `StackExchange/${site}`, title: i.title, url: i.link, text: `${i.answer_count} answers, tags: ${(i.tags || []).join(", ")}` }));
}
for (const q of QUERIES) {
  for (const job of [hn(q), se(q, "webmasters"), se(q, "serverfault"), se(q, "wordpress")]) {
    try { for (const r of await job) out.push({ q, ...r }); } catch (e) { console.error(`skip ${q}: ${e.message}`); }
  }
  await new Promise((r) => setTimeout(r, 300)); // be polite to the APIs
}
const seen = new Set();
console.log(`# Prospect digest — last ${days} days\n\nRead, then answer only where you can genuinely help. Disclose that you run the tool if you mention it.\n`);
for (const r of out) {
  if (seen.has(r.url)) continue;
  seen.add(r.url);
  console.log(`- **${r.title.replace(/\n/g, " ")}** (${r.src}, query "${r.q}")\n  ${r.url}\n  ${r.text.replace(/\s+/g, " ")}`);
}
