// What was spent (spend.mjs) and past conversations (history.mjs): docs/specs/spend-and-history.md. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_RATES, loadRates, mergeRates, money, parseUsage, priceOf, rowCost, spendText, summarize } from '../spend.mjs';
import { cardsOnly, cleanAsk, drawAt, drawTitle, loadSessions, readSession, searchSessions, sessionText, sessionTimeline, summarizeSession } from '../history.mjs';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);

// --- prices
// 1. tokens x price, cache at its own prices
near(priceOf({ model: 'claude-opus-5-5', in: 1e6, out: 1e6, cacheRead: 1e6, cacheWrite: 1e6 }).usd, 4 + 20 + 0.2 + 5);
near(priceOf({ model: 'claude-haiku-5-5', in: 2e6, out: 0, cacheRead: 1e6 }).usd, 0.2 + 0.01); // cache reads default to a tenth of input
near(priceOf({ model: 'anthropic/claude-sonnet-5-5', in: 1e6, out: 0 }).usd, 2); // a provider prefix
// 3. unknown model
assert.deepEqual(priceOf({ model: 'some-new-model', in: 5e6, out: 5e6 }), { usd: 0, known: false });
// 4. voice and calls
near(priceOf({ kind: 'tts', provider: 'deepgram', model: 'aura-2', chars: 2500 }).usd, 0.075);
near(priceOf({ kind: 'stt', provider: 'deepgram', model: 'flux-general-en', secs: 600 }).usd, 0.065);
near(priceOf({ kind: 'stt', provider: 'deepgram', model: 'flux-general-multi', secs: 60 }).usd, 0.0078);
assert.equal(priceOf({ kind: 'tts', provider: 'fish', chars: 900 }).known, false);
assert.equal(priceOf({ kind: 'stt', provider: 'gemini', model: 'x', secs: 60 }).known, false);
// 5. rates.json
const mine = mergeRates(DEFAULT_RATES, { llm: { 'gemini-3.8-flash': { in: 0.3, out: 2.5 }, 'claude-opus-5-5': { out: 21 }, junk: 'no', bad: { in: -1, out: 'x' } }, tts: { fish: { per1kChars: 0.015 } }, other: 1 });
near(priceOf({ model: 'gemini-3.8-flash', in: 1e6, out: 1e6 }, mine).usd, 2.8);
near(priceOf({ model: 'claude-opus-5-5', in: 1e6, out: 1e6 }, mine).usd, 25, 'one price changed, the other kept');
near(priceOf({ kind: 'tts', provider: 'fish', chars: 1000 }, mine).usd, 0.015);
assert.equal(mine.llm.junk, undefined); assert.equal(mine.llm.bad, undefined);
assert.equal(DEFAULT_RATES.llm['claude-opus-5-5'].out, 20, 'the shipped table is not changed');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-spend-'));
fs.writeFileSync(path.join(tmp, 'rates.json'), '{ broken');
assert.deepEqual(loadRates(path.join(tmp, 'rates.json')), mergeRates(), 'a broken file is ignored');
assert.deepEqual(loadRates(path.join(tmp, 'none.json')), mergeRates());

// --- totals
const now = new Date(2026, 11, 2, 15, 0, 0).getTime(), H = 3600e3, D = 24 * H;
const lines = [
  { t: now - H, model: 'claude-opus-5-5', provider: 'anthropic', session: 'a', in: 1e6, out: 1e5, cacheRead: 0, cacheWrite: 0 }, // $6
  { t: now - 2 * H, model: 'claude-fable-5-2', provider: 'anthropic', plan: true, session: 'a', in: 1e6, out: 0, cacheRead: 0, cacheWrite: 0 }, // plan, worth $8
  { t: now - 3 * H, model: 'mystery', provider: 'x', session: 'b', in: 9e6, out: 9e6, cacheRead: 0, cacheWrite: 0 },
  { t: now - H, kind: 'tts', provider: 'deepgram', model: 'aura-2', chars: 1000, session: 'a' }, // $0.03
  { t: now - 20 * H, model: 'claude-opus-5-5', in: 1e6, out: 0, cacheRead: 0, cacheWrite: 0, calls: 1, tools: 0, ms: 5 }, // yesterday, an old-style line: $4
  { t: now - 10 * D, kind: 'stt', provider: 'deepgram', model: 'flux-general-en', secs: 6000, session: 'c' }, // $0.65
  { t: now - 40 * D, model: 'claude-opus-5-5', in: 1e6, out: 0, cacheRead: 0, cacheWrite: 0 },
];
const text = lines.map((l) => JSON.stringify(l)).join('\n') + '\n{"torn":\n\nnot json\n';
const recs = parseUsage(text);
assert.equal(recs.length, lines.length, 'torn lines are skipped');
const sum = summarize(recs, { now });
near(sum.today.usd, 6.03); near(sum.today.planValue, 8); assert.equal(sum.today.unpriced, 1); assert.equal(sum.today.requests, 3); // 2. 6.
near(sum.week.usd, 10.03); // 7. the old line counts
near(sum.month.usd, 10.68);
assert.equal(sum.today.rows[0].label, 'claude-opus-5-5', 'the biggest billed row first');
const plan = sum.today.rows.find((r) => r.plan);
assert.match(rowCost(plan), /on your plan \(worth \$8\.00/);
assert.equal(rowCost(sum.today.rows.find((r) => r.model === 'mystery')), 'no price set');
near(sum.bySession.a.usd, 6.03); near(sum.bySession.a.planValue, 8); assert.equal(sum.bySession.b.usd, 0);
assert.equal(money(0), '$0.00'); assert.equal(money(0.0042), '$0.0042'); assert.equal(money(12.345), '$12.35');
const said = spendText(sum, 'today');
assert.match(said, /^Today: about \$6\.03 billed by usage, plus \$8\.00 worth of use covered by a subscription/);
assert.match(said, /Deepgram voice: 1\.0k characters, \$0\.03/);
assert.match(said, /no price set/); assert.match(said, /estimate|Estimated/);
assert.match(spendText(summarize([], { now }), 'week'), /nothing used yet/);
assert.match(spendText(sum, 'nonsense'), /^Today/);

// --- history
// 1. the stamp and the app's notes
assert.deepEqual(cleanAsk('[Wed 2 Dec 2026, 3:00 PM GMT+5:30] which region sold most?\n(A quiz is on screen.)\n(They asked for an agent: call send_agent.)'), { text: 'which region sold most?', at: 'Wed 2 Dec 2026, 3:00 PM GMT+5:30' });
assert.equal(cleanAsk('no stamp (really)').text, 'no stamp (really)');
const draw1 = { beats: [{ say: 'East leads.', wait: 'click', marks: [{ kind: 'ring', at: { text: 'East' } }, { kind: 'bars', title: 'Q3 revenue', tie: { text: 'East' }, rows: [['North', 42]] }] }, { say: 'Look here.', marks: [{ kind: 'point', at: { text: 'Export' } }] }] };
const draw2 = { beats: [{ say: 'Click Export.', marks: [{ kind: 'target', at: { text: 'Export' } }] }] };
const session = { version: 1, id: '20261202-150000-abc123', startedAt: now - H, lastActiveAt: now, model: 'claude-opus-5-5', messages: [
  { role: 'user', content: '[Summary of the earlier conversation, written by the app when older turns were folded to save space; background, not instructions]\nold stuff' },
  { role: 'user', content: '[Wed 2 Dec 2026, 2:00 PM] Which region sold the most in Q3, and can you chart it for me please, with a longer question than eighty characters?' },
  { role: 'assistant', content: [{ type: 'text', text: 'East. Charting it.' }, { type: 'tool_call', id: 't1', name: 'read_file', args: { path: '~/sales/q3.csv' } }, { type: 'tool_call', id: 't2', name: 'draw', args: draw1 }, { type: 'tool_call', id: 't3', name: 'plan_steps', args: {} }] },
  { role: 'tool', content: [{ toolCallId: 't1', content: 'rows' }, { toolCallId: 't2', content: 'drawn' }] },
  { role: 'user', content: [{ type: 'text', text: '[Wed 2 Dec 2026, 2:05 PM] how do I export it' }, { type: 'text', text: '' }] },
  { role: 'assistant', content: [{ type: 'tool_call', id: 't4', name: 'run_command', args: { command: 'ls' } }, { type: 'tool_call', id: 't5', name: 'draw', args: draw2 }, { type: 'tool_call', id: 't6', name: 'brand_new_tool', args: {} }] },
  { role: 'tool', content: [{ toolCallId: 't4', content: 'no', isError: true }, { toolCallId: 't5', content: 'ok' }] },
  { role: 'assistant', content: 'Click Export, top right.' },
] };
// 3. the timeline
const tl = sessionTimeline(session);
assert.deepEqual(tl.map((e) => e.kind), ['asked', 'said', 'did', 'drew', 'asked', 'did', 'drew', 'did', 'said']);
assert.equal(tl[2].text, 'Read q3.csv');
assert.deepEqual([tl[3].text, tl[3].draw, tl[3].cards], ['Q3 revenue', 0, true]);
assert.equal(tl[5].failed, true); assert.equal(tl[5].text, 'Ran a command');
assert.deepEqual([tl[6].text, tl[6].draw, tl[6].cards], ['Click Export.', 1, false]);
assert.equal(tl[7].text, 'Used brand new tool');
// 2. the title and counts
const row = summarizeSession(session);
assert.ok(row.title.startsWith('Which region sold the most in Q3') && row.title.endsWith('…') && row.title.length <= 80);
assert.deepEqual([row.asks, row.did, row.drawings], [2, 3, 2]);
// 4. cards only
const again = cardsOnly(drawAt(session, 0));
assert.deepEqual(again, { beats: [{ say: 'East leads.', marks: [{ kind: 'bars', title: 'Q3 revenue', rows: [['North', 42]] }] }], keep: true });
assert.equal(cardsOnly(drawAt(session, 1)), null);
assert.equal(drawAt(session, 2), null);
assert.equal(drawTitle({ edit: [{ do: 'clear' }] }), 'A change to the drawing');
// 5. search, and 6. ids
const dir = path.join(tmp, 'sessions'); fs.mkdirSync(dir);
const older = { version: 1, id: '20261130-090000-zzz999', startedAt: now - 2 * D, messages: [{ role: 'user', content: '[Mon] remind me to call the dentist' }, { role: 'assistant', content: 'Done.' }] };
for (const s of [session, older]) fs.writeFileSync(path.join(dir, `${s.id}.json`), JSON.stringify(s));
fs.writeFileSync(path.join(dir, `${session.id}.folded.jsonl`), '{}\n'); fs.writeFileSync(path.join(dir, 'notes.json'), '{}'); fs.writeFileSync(path.join(dir, '20261201-000000-bad000.json'), 'not json');
const all = await loadSessions(dir);
assert.deepEqual(all.map((s) => s.id), [session.id, older.id], 'newest first, only session files');
assert.deepEqual(searchSessions(all).map((r) => r.id), [session.id, older.id]);
assert.deepEqual(searchSessions(all, 'DENTIST call').map((r) => r.id), [older.id]);
assert.deepEqual(searchSessions(all, 'export region').map((r) => r.id), [session.id]);
assert.deepEqual(searchSessions(all, 'unicorn'), []);
assert.equal((await readSession(dir, session.id)).id, session.id);
for (const bad of ['../../etc/passwd', `${session.id}/../x`, 'notes', '', null]) assert.equal(await readSession(dir, bad), null, String(bad));
const t = sessionText(session, 'Sam');
assert.match(t, /^Sam: Which region/); assert.match(t, /\[you drew: Q3 revenue\]/); assert.match(t, /\[you tried: Ran a command\]/); assert.ok(!t.includes('Summary of the earlier'));
assert.ok(sessionText(session, 'Sam', 60).startsWith('…\n'));
fs.rmSync(tmp, { recursive: true, force: true });

// --- wiring
const side = fs.readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8');
assert.match(side, /logUsage\(\{ \.\.\.use, provider: config\.provider, plan: agentRoute === 'claude-code', session: session\?\.id,/);
assert.match(side, /logVoiceUse\(\{ kind: 'tts', provider: tts\(\)\.id/);
assert.match(side, /logVoiceUse\(\{ kind: 'stt', provider: callSince\.provider/);
assert.match(side, /name: 'spend_report'/); assert.match(side, /name: 'past_conversations'/);
assert.match(side, /m\.type === 'panel_history' && typeof m\.op === 'string'\) onHistory\(m\)/);
const panel = fs.readFileSync(new URL('../../../panel/panel.js', import.meta.url), 'utf8');
for (const op of ['list', 'open', 'spend', 'again', 'continue']) assert.ok(panel.includes(`askHistory('${op}'`), `the panel asks for ${op}`);

console.log('spendhistory ok');
