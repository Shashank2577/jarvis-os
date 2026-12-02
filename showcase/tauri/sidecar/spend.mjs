// What Jarvis spent: an estimate from the counts in usage.jsonl and list prices. Counts only are stored (tokens,
// characters spoken, seconds on a call), never what was said. Spec: docs/specs/spend-and-history.md.
import fs from 'node:fs';

export const RATES_AS_OF = '2026-12-02';
// llm: US dollars per million tokens (cacheRead defaults to a tenth of `in`, cacheWrite to 1.25x `in`).
// tts: dollars per 1,000 characters, by provider or 'provider:model'. stt: dollars a minute, the same keys.
export const DEFAULT_RATES = {
  llm: {
    'claude-fable-5-2': { in: 8, out: 40, cacheRead: 0.2 },
    'claude-fable-5-1': { in: 10, out: 50 },
    'claude-fable-5': { in: 10, out: 50 },
    'claude-opus-5-5': { in: 4, out: 20, cacheRead: 0.2 },
    'claude-opus-5': { in: 5, out: 25 },
    'claude-opus-4-8': { in: 5, out: 25 },
    'claude-opus-4-7': { in: 5, out: 25 },
    'claude-opus-4-6': { in: 5, out: 25 },
    'claude-sonnet-5-5': { in: 2, out: 10, cacheRead: 0.1 },
    'claude-sonnet-5': { in: 2, out: 10 },
    'claude-sonnet-4-6': { in: 3, out: 15 },
    'claude-haiku-5-5': { in: 0.1, out: 0.5 },
    'claude-haiku-4-5': { in: 1, out: 5 },
  },
  tts: { deepgram: { per1kChars: 0.03 } },
  stt: { 'deepgram:flux-general-en': { perMin: 0.0065 }, 'deepgram:flux-general-multi': { perMin: 0.0078 } },
};
const NAMES = { deepgram: 'Deepgram', fish: 'Fish Audio', gemini: 'Gemini', voicestudio: 'VoiceStudio', anthropic: 'Claude', openai: 'OpenAI' };
const num = (v) => (Number.isFinite(v) && v > 0 ? v : 0);

/** The shipped prices with the user's own on top, entry by entry. Anything that isn't a price is skipped. */
export function mergeRates(base = DEFAULT_RATES, over = null) {
  const out = { llm: { ...base.llm }, tts: { ...base.tts }, stt: { ...base.stt } };
  if (!over || typeof over !== 'object') return out;
  for (const k of ['llm', 'tts', 'stt']) {
    if (!over[k] || typeof over[k] !== 'object') continue;
    for (const [id, r] of Object.entries(over[k])) {
      if (!r || typeof r !== 'object') continue;
      const clean = Object.fromEntries(Object.entries(r).filter(([, v]) => Number.isFinite(v) && v >= 0));
      if (Object.keys(clean).length) out[k][id] = { ...out[k][id], ...clean };
    }
  }
  return out;
}
/** Prices from a rates.json beside the usage file; the shipped ones when it is missing or broken. */
export function loadRates(file) {
  try { return mergeRates(DEFAULT_RATES, JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { return mergeRates(); }
}

const kindOf = (r) => (r.kind === 'tts' || r.kind === 'stt' ? r.kind : 'llm');
// A model's price: its id, or the id without a provider prefix ("anthropic/claude-opus-5-5") or a "-fast" ending.
function llmRate(model, rates) {
  const id = String(model ?? '');
  return rates.llm[id] ?? rates.llm[id.replace(/^.*\//, '')] ?? null;
}
const voiceRate = (table, r) => table[`${r.provider}:${r.model}`] ?? table[r.provider] ?? null;

/** One line's cost: { usd, known }. usd is 0 when no price is known (known: false). */
export function priceOf(rec, rates = DEFAULT_RATES) {
  const k = kindOf(rec);
  if (k === 'tts') { const p = voiceRate(rates.tts, rec); return p?.per1kChars != null ? { usd: (num(rec.chars) / 1000) * p.per1kChars, known: true } : { usd: 0, known: false }; }
  if (k === 'stt') { const p = voiceRate(rates.stt, rec); return p?.perMin != null ? { usd: (num(rec.secs) / 60) * p.perMin, known: true } : { usd: 0, known: false }; }
  const p = llmRate(rec.model, rates);
  if (!p || p.in == null || p.out == null) return { usd: 0, known: false };
  const usd = (num(rec.in) * p.in + num(rec.out) * p.out + num(rec.cacheRead) * (p.cacheRead ?? p.in * 0.1) + num(rec.cacheWrite) * (p.cacheWrite ?? p.in * 1.25)) / 1e6;
  return { usd, known: true };
}

/** usage.jsonl's text as records; lines that aren't one are skipped. */
export function parseUsage(text) {
  const out = [];
  for (const l of String(text ?? '').split('\n')) {
    if (!l.trim()) continue;
    try { const r = JSON.parse(l); if (r && Number.isFinite(r.t)) out.push(r); } catch { /* a torn line */ }
  }
  return out;
}

const startOfDay = (ms) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
function total(records, rates) {
  const rows = new Map();
  const sum = { usd: 0, planValue: 0, unpriced: 0, requests: 0, rows: [] };
  for (const r of records) {
    const kind = kindOf(r), plan = kind === 'llm' && r.plan === true;
    const who = kind === 'llm' ? String(r.model ?? 'unknown') : `${r.provider ?? 'unknown'}${r.model ? `:${r.model}` : ''}`;
    const key = `${kind}|${who}|${plan ? 'plan' : ''}`;
    const row = rows.get(key) ?? { kind, provider: r.provider ?? null, model: r.model ?? null, plan, requests: 0, tokens: 0, chars: 0, secs: 0, usd: 0, known: true,
      label: kind === 'llm' ? String(r.model ?? 'Unknown model') : `${NAMES[r.provider] ?? r.provider ?? 'Voice'} ${kind === 'tts' ? 'voice' : 'listening'}` };
    rows.set(key, row);
    const p = priceOf(r, rates);
    row.requests++; row.tokens += num(r.in) + num(r.out) + num(r.cacheRead) + num(r.cacheWrite); row.chars += num(r.chars); row.secs += num(r.secs);
    row.usd += p.usd; if (!p.known) row.known = false;
    if (kind === 'llm') sum.requests++;
    if (!p.known) sum.unpriced++;
    else if (plan) sum.planValue += p.usd;
    else sum.usd += p.usd;
  }
  sum.rows = [...rows.values()].sort((a, b) => (b.plan ? 0 : b.usd) - (a.plan ? 0 : a.usd) || b.usd - a.usd || b.requests - a.requests);
  return sum;
}

/**
 * Totals for today (since local midnight), the last 7 days and the last 30, each { usd, planValue, unpriced,
 * requests, rows }, and bySession: conversation id → { usd, planValue } over everything on file.
 */
export function summarize(records, { now = Date.now(), rates = DEFAULT_RATES } = {}) {
  const since = (t) => records.filter((r) => r.t >= t && r.t <= now);
  const bySession = {};
  for (const r of records) {
    if (!r.session) continue;
    const p = priceOf(r, rates), s = (bySession[r.session] ??= { usd: 0, planValue: 0 });
    if (p.known) { if (kindOf(r) === 'llm' && r.plan === true) s.planValue += p.usd; else s.usd += p.usd; }
  }
  return { asOf: RATES_AS_OF, today: total(since(startOfDay(now)), rates), week: total(since(now - 7 * 864e5), rates), month: total(since(now - 30 * 864e5), rates), bySession };
}

/** $0.00 for nothing, four places under a cent, two above. */
export const money = (usd) => (usd <= 0 ? '$0.00' : usd < 0.01 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(2)}`);
const count = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(Math.round(n)));
/** What a row used, in words: tokens, characters or minutes. */
export const rowUse = (row) => (row.kind === 'tts' ? `${count(row.chars)} characters` : row.kind === 'stt' ? `${(row.secs / 60).toFixed(1)} min` : `${row.requests} request${row.requests === 1 ? '' : 's'}, ${count(row.tokens)} tokens`);
/** A row's cost in words: a price, "plan (worth $x)" or "no price set". */
export const rowCost = (row) => (!row.known ? 'no price set' : row.plan ? `on your plan (worth ${money(row.usd)} at API prices)` : money(row.usd));

/** The summary as plain text, for the model to read out of. period: 'today' | 'week' | 'month'. */
export function spendText(summary, period = 'today') {
  const names = { today: 'Today', week: 'The last 7 days', month: 'The last 30 days' };
  const p = names[period] ? period : 'today', s = summary[p];
  if (!s.rows.length) return `${names[p]}: nothing used yet.`;
  const lines = [`${names[p]}: about ${money(s.usd)} billed by usage${s.planValue > 0 ? `, plus ${money(s.planValue)} worth of use covered by a subscription (no extra charge)` : ''}.`];
  for (const r of s.rows) lines.push(`- ${r.label}: ${rowUse(r)}, ${rowCost(r)}`);
  if (s.unpriced) lines.push('Rows with no price set are not in the total; prices can be added in rates.json in the Data folder.');
  lines.push(`Estimated from counts and list prices checked ${summary.asOf}; the provider's own bill is the truth (free credit and discounts aren't known here).`);
  return lines.join('\n');
}
