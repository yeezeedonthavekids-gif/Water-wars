// USAGE: how much each AI has been used, per day: requests, tokens, errors and rate limits.
// API models report real token counts; command-line AIs (Claude Code, Codex…) don't, so
// their tokens are estimated from the text length (about 4 characters per token).
import { readJSON, writeJSON } from "./store.js";
import { emit } from "./events.js";

const FILE = "usage.json";
const KEEP_DAYS = 30;
const state = readJSON(FILE, { days: {}, limitedAt: {} });
state.limitedAt ??= {};

export const today = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const estimateTokens = (text) => Math.ceil(String(text ?? "").length / 4);
const blank = () => ({ calls: 0, errors: 0, limited: 0, tokensIn: 0, tokensOut: 0, estimated: false, ms: 0 });

let saveTimer;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => writeJSON(FILE, state), 500);
  emit("usage.change");
}

/** Record one call to an AI. */
export function record(agentId, { ok = true, limited = false, tokensIn = 0, tokensOut = 0, estimated = false, ms = 0 } = {}) {
  const day = today();
  state.days[day] ??= {};
  const u = (state.days[day][agentId] ??= blank());
  u.calls++;
  if (!ok) u.errors++;
  if (limited) {
    u.limited++;
    state.limitedAt[agentId] = Date.now();
  }
  u.tokensIn += tokensIn;
  u.tokensOut += tokensOut;
  u.estimated ||= estimated;
  u.ms += ms;
  const days = Object.keys(state.days).sort();
  for (const d of days.slice(0, Math.max(0, days.length - KEEP_DAYS))) delete state.days[d];
  persist();
}

/** Rest an AI without counting a request (e.g. it shares a rate-limited key). */
export function markLimited(agentId) {
  state.limitedAt[agentId] = Date.now();
  persist();
}

export const forDay = (agentId, day = today()) => ({ ...(state.days[day]?.[agentId] ?? blank()) });
/** Rate-limited within the last hour? */
export const recentlyLimited = (agentId) => Date.now() - (state.limitedAt[agentId] ?? 0) < 60 * 60_000;

/** Per-AI usage today and over the last 7 days, plus hive totals. */
export function summary(agents) {
  const days = [...Array(7)].map((_, i) => today(new Date(Date.now() - i * 86_400_000))).reverse();
  const rows = agents.map((a) => {
    const t = forDay(a.id);
    const week = days.map((d) => forDay(a.id, d).calls);
    return {
      id: a.id,
      num: a.num,
      name: a.name,
      color: a.color,
      today: t,
      week,
      weekTokens: days.reduce((s, d) => s + forDay(a.id, d).tokensIn + forDay(a.id, d).tokensOut, 0),
      dailyLimit: a.dailyLimit || 0,
      limitedRecently: recentlyLimited(a.id),
    };
  });
  const sum = (k) => rows.reduce((s, r) => s + r.today[k], 0);
  return { day: today(), days, rows, totals: { calls: sum("calls"), tokens: sum("tokensIn") + sum("tokensOut"), errors: sum("errors"), limited: sum("limited") } };
}

export function reset() {
  state.days = {};
  state.limitedAt = {};
  persist();
}
