// Mock of the external world for end-to-end tests: IANA bootstrap, RDAP, DNS-over-HTTPS,
// crt.sh and three websites. State can be changed at runtime via /__set?key=value.
import http from "node:http";
const PORT = Number(process.env.MOCK_PORT || 9999);
const DAY = 86400000;
const state = { goodNoindex: "0", goodMx: "1", stripe: [] };
const iso = (t) => new Date(t).toISOString();
const rdap = {
  "good.com": { expires: Date.now() + 400 * DAY, status: ["active"] },
  "expiring.com": { expires: Date.now() + 5 * DAY, status: ["active"] },
  "staging.com": { expires: Date.now() + 200 * DAY, status: ["active"] },
};
const sites = {
  "good.com": () => ({ html: `<html><head><title>Good</title>${state.goodNoindex === "1" ? '<meta name="robots" content="noindex">' : ""}<link rel="canonical" href="https://good.com/"></head><body>ok</body></html>`, robots: "User-agent: *\nDisallow: /admin\n" }),
  "expiring.com": () => ({ html: "<html><head></head><body>hi</body></html>", robots: "" }),
  "staging.com": () => ({ html: "<html><head></head><body>staging</body></html>", robots: "User-agent: *\nDisallow: /\n" }),
};
function dns(name, type) {
  const n = name.replace(/\.$/, "");
  const ans = [];
  const T = { A: 1, NS: 2, MX: 15, TXT: 16 };
  const base = n.replace(/^_dmarc\./, "");
  if (!rdap[base]) return { Status: 3, Answer: [] };
  if (type === "NS" && !n.startsWith("_dmarc")) ans.push({ type: 2, data: `ns1.${base}.` }, { type: 2, data: `ns2.${base}.` });
  if (type === "MX" && !(base === "good.com" && state.goodMx === "0")) ans.push({ type: 15, data: `10 mx.${base}.` });
  if (type === "TXT" && n.startsWith("_dmarc") && base === "good.com") ans.push({ type: 16, data: '"v=DMARC1; p=none"' });
  if (type === "TXT" && !n.startsWith("_dmarc")) ans.push({ type: 16, data: '"v=spf1 include:_spf.example.net ~all"' });
  return { Status: 0, Answer: ans.map((a) => ({ name: n, TTL: 300, ...a })) };
}
http.createServer((req, res) => {
  const u = new URL(req.url, `http://localhost:${PORT}`);
  const send = (code, body, type = "application/json") => { res.writeHead(code, { "content-type": type }); res.end(typeof body === "string" ? body : JSON.stringify(body)); };
  if (u.pathname === "/__set") { for (const [k, v] of u.searchParams) state[k] = v; return send(200, state); }
  if (u.pathname === "/iana/dns.json") return send(200, { services: [[["com"], [`http://127.0.0.1:${PORT}/rdap/`]]] });
  if (u.pathname.startsWith("/rdap/domain/") || u.pathname.startsWith("/rdapfb/")) {
    const d = u.pathname.split("/").pop();
    const r = rdap[d];
    if (!r) return send(404, { errorCode: 404 });
    return send(200, { objectClassName: "domain", ldhName: d, status: r.status, events: [{ eventAction: "expiration", eventDate: iso(r.expires) }], entities: [{ roles: ["registrar"], vcardArray: ["vcard", [["fn", {}, "text", "Mock Registrar"]]] }] });
  }
  if (u.pathname === "/dns-query") return send(200, dns(u.searchParams.get("name"), u.searchParams.get("type")));
  if (u.pathname === "/crt/") {
    const q = u.searchParams.get("q");
    const left = q === "expiring.com" ? 4 : 60;
    return send(200, [{ name_value: `${q}\nwww.${q}`, not_before: iso(Date.now() - (90 - left) * DAY).replace("Z", ""), not_after: iso(Date.now() + left * DAY).replace("Z", "") }]);
  }
  if (u.pathname === "/v1/checkout/sessions" && req.method === "POST") {
    let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => { state.stripe.push(Object.fromEntries(new URLSearchParams(b))); send(200, { id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1" }); }); return;
  }
  if (u.pathname === "/v1/billing_portal/sessions") return send(200, { url: "https://billing.stripe.com/p/session/test" });
  if (u.pathname === "/__stripe") return send(200, state.stripe);
  if (u.pathname === "/certspotter") return send(200, []);
  if (u.pathname === "/resend") { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => send(200, { id: "x" })); return; }
  const m = u.pathname.match(/^\/web\/([^/]+)(\/.*)$/);
  if (m && sites[m[1]]) {
    const s = sites[m[1]]();
    if (m[2] === "/robots.txt") return s.robots ? send(200, s.robots, "text/plain") : send(404, "nf", "text/plain");
    return send(200, s.html, "text/html");
  }
  send(404, { error: "not found", path: u.pathname });
}).listen(PORT, () => console.log(`mock on ${PORT}`));
