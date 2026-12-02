// Past conversations, read back from ~/Jarvis/Data/sessions: a list, one conversation in order (asked, said, did,
// drew), a search, and a drawing's cards on their own so they can be shown again. Spec: docs/specs/spend-and-history.md.
import fs from 'node:fs/promises';
import path from 'node:path';
import { describe } from './activity.mjs';
import { CARDS } from './draw.mjs';

export const SESSION_ID = /^\d{8}-\d{6}-[a-z0-9]{6}$/;
const clip = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };
const textOf = (content) => (typeof content === 'string' ? content : Array.isArray(content) ? content.filter((p) => p?.type === 'text').map((p) => p.text).join(' ') : '');

/** A stored user message as they said it: { text, at }. The date stamp and the app's bracketed notes are taken off. */
export function cleanAsk(raw) {
  let t = String(raw ?? ''), at = null;
  const m = /^\[([^\]]{6,80})\]\s*/.exec(t);
  if (m) { at = m[1]; t = t.slice(m[0].length); }
  // Notes the app adds ride on their own lines in parentheses, after the words.
  t = t.split('\n').filter((l, i) => i === 0 || !/^\(.*\)$/.test(l.trim())).join('\n').trim();
  return { text: t, at };
}
// Messages that are the app talking to the model, not the user.
const isAppNote = (raw) => /^\[Summary of the earlier conversation/.test(raw) || /^\((Handoff|System|News)\b/.test(raw.replace(/^\[[^\]]*\]\s*/, ''));

/** What a draw call put up, in a few words: its cards' titles, or what it marked. */
export function drawTitle(args) {
  const marks = (args?.beats ?? []).flatMap((b) => b?.marks ?? []);
  const cards = marks.filter((m) => CARDS.includes(m?.kind));
  if (cards.length) return clip(cards.map((m) => m.title || m.text || m.kind).join(', '), 90);
  const said = (args?.beats ?? []).map((b) => b?.say).find(Boolean);
  return said ? clip(said, 90) : marks.length ? 'Marks on the screen' : 'A change to the drawing';
}
/** The draw call with only its cards (no screen marks, actions, waits or ties), or null when it had none. */
export function cardsOnly(args) {
  const beats = (args?.beats ?? []).map((b) => ({ say: b?.say, marks: (b?.marks ?? []).filter((m) => CARDS.includes(m?.kind)).map(({ tie, ...m }) => m) })).filter((b) => b.marks.length);
  return beats.length ? { beats, keep: true } : null;
}

/** The conversation in order: { kind: 'asked' | 'said' | 'did' | 'drew', text, at?, failed?, draw? } (draw: its index). */
export function sessionTimeline(session) {
  const out = [], failed = new Set();
  for (const m of session?.messages ?? []) if (m.role === 'tool') for (const r of m.content ?? []) if (r.isError) failed.add(r.toolCallId ?? r.id);
  let draws = 0;
  for (const m of session?.messages ?? []) {
    if (m.role === 'user') {
      const raw = textOf(m.content);
      if (!raw.trim() || isAppNote(raw)) continue;
      const { text, at } = cleanAsk(raw);
      if (text) out.push({ kind: 'asked', text, ...(at ? { at } : {}) });
    } else if (m.role === 'assistant') {
      const parts = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content ?? [];
      for (const p of parts) {
        if (p.type === 'text' && p.text?.trim()) out.push({ kind: 'said', text: p.text.trim() });
        else if (p.type === 'tool_call') {
          const bad = failed.has(p.id ?? p.toolCallId);
          if (p.name === 'draw') out.push({ kind: 'drew', text: drawTitle(p.args), draw: draws++, cards: !!cardsOnly(p.args), ...(bad ? { failed: true } : {}) });
          else if (p.name !== 'plan_steps') out.push({ kind: 'did', text: describe(p.name, p.args ?? {})?.[1] ?? `Used ${String(p.name).replace(/_/g, ' ')}`, ...(bad ? { failed: true } : {}) });
        }
      }
    }
  }
  return out;
}
/** The nth draw call's arguments in a conversation (as sessionTimeline numbers them), or null. */
export function drawAt(session, n) {
  let i = 0;
  for (const m of session?.messages ?? []) {
    if (m.role !== 'assistant' || typeof m.content === 'string') continue;
    for (const p of m.content ?? []) if (p.type === 'tool_call' && p.name === 'draw') { if (i === n) return p.args ?? null; i++; }
  }
  return null;
}

/** One line of the list: { id, startedAt, lastActiveAt, model, title, asks, did, drawings }. */
export function summarizeSession(session) {
  const tl = sessionTimeline(session), first = tl.find((e) => e.kind === 'asked');
  return {
    id: session.id, startedAt: session.startedAt ?? null, lastActiveAt: session.lastActiveAt ?? session.startedAt ?? null, model: session.model ?? null,
    title: first ? clip(first.text, 80) : session.kind === 'intro' ? 'Get to know me' : 'A conversation', asks: tl.filter((e) => e.kind === 'asked').length,
    did: tl.filter((e) => e.kind === 'did').length, drawings: tl.filter((e) => e.kind === 'drew').length,
  };
}

/** One saved conversation by id, or null (also for an id that isn't a session's). */
export async function readSession(dir, id) {
  if (!SESSION_ID.test(String(id))) return null;
  try { const s = JSON.parse(await fs.readFile(path.join(dir, `${id}.json`), 'utf8')); return s?.version === 1 && Array.isArray(s.messages) ? s : null; } catch { return null; }
}
/** Every saved conversation, newest first. */
export async function loadSessions(dir) {
  let names = [];
  try { names = (await fs.readdir(dir)).filter((n) => SESSION_ID.test(n.replace(/\.json$/, '')) && n.endsWith('.json')).sort().reverse(); } catch { return []; }
  const out = [];
  for (const n of names) { const s = await readSession(dir, n.slice(0, -5)); if (s) out.push(s); }
  return out;
}
/** The list for the panel and the model: summaries, newest first; with words, only conversations that have them all. */
export function searchSessions(sessions, query = '') {
  const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
  const rows = [];
  for (const s of sessions) {
    if (words.length) {
      const hay = sessionTimeline(s).map((e) => e.text).join('\n').toLowerCase();
      if (!words.every((w) => hay.includes(w))) continue;
    }
    rows.push(summarizeSession(s));
  }
  return rows;
}
/** A conversation as plain text for the model, newest part kept when it is long. */
export function sessionText(session, name = 'User', limit = 6000) {
  const lines = sessionTimeline(session).map((e) => (e.kind === 'asked' ? `${name}: ${e.text}` : e.kind === 'said' ? `You: ${e.text}` : e.kind === 'drew' ? `[you drew: ${e.text}]` : `[you ${e.failed ? 'tried: ' : 'did: '}${e.text}]`));
  const all = lines.join('\n');
  return all.length > limit ? `…\n${all.slice(-limit)}` : all;
}
