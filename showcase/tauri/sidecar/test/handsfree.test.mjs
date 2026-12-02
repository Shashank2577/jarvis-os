// Hands-free mode: the voice picks (voicemode.mjs), Deepgram's listening socket (deepgramears.mjs) and the call
// (handsfree.mjs), with a fake socket playing Deepgram. Spec: docs/specs/deepgram-voice.md. Run: npm test
import assert from 'node:assert/strict';
import { createEars, earsModel, DEEPGRAM_LISTEN, EARS_FRAME } from '../deepgramears.mjs';
import { createHandsFree, handsFreeErrorText, pickCall } from '../handsfree.mjs';
import { SWITCH_TO_CLASSIC } from '../livecall.mjs';
import { liveEngineOf, setVoicePick, voiceModeOf, voicePickOf } from '../voicemode.mjs';

class FakeWS {
  static last;
  constructor(url, opts) { this.url = url; this.opts = opts; this.sent = []; this.readyState = 0; FakeWS.last = this; }
  send(m) { this.sent.push(m); }
  close() { this.closed = true; this.readyState = 3; }
  open() { this.readyState = 1; this.onopen?.(); }
  turn(event, transcript, turn_index = 0) { this.onmessage?.({ data: JSON.stringify({ type: 'TurnInfo', event, transcript, turn_index }) }); }
}
const tick = () => new Promise((r) => setTimeout(r, 5));
const pcm = (ms, level = 0) => { const b = Buffer.alloc(ms * 32); for (let i = 0; i < b.length; i += 2) b.writeInt16LE(Math.round(level * 32767), i); return b.toString('base64'); };

{ // 9: the picks.
  const c = {};
  assert.equal(voicePickOf(c), 'classic'); assert.equal(liveEngineOf(c), 'gemini');
  assert.ok(setVoicePick(c, 'handsfree')); assert.deepEqual(c, { voiceMode: 'live', liveEngine: 'deepgram' });
  assert.equal(voiceModeOf(c), 'live'); assert.equal(voicePickOf(c), 'handsfree');
  assert.ok(setVoicePick(c, 'live')); assert.equal(voicePickOf(c), 'live'); assert.equal(c.liveEngine, 'gemini');
  assert.ok(setVoicePick(c, 'classic')); assert.equal(voicePickOf(c), 'classic'); assert.equal(c.liveEngine, 'gemini', 'the engine is kept for next time');
  assert.equal(setVoicePick(c, 'nope'), false);
  assert.equal(liveEngineOf({ liveEngine: 'elevenlabs' }), 'gemini');
  assert.equal(voicePickOf({ voiceMode: 'live' }), 'live');
}
{ // The ears: the socket, 80 ms frames, turn events.
  assert.equal(earsModel('auto'), 'flux-general-en'); assert.equal(earsModel('en-GB'), 'flux-general-en'); assert.equal(earsModel('ar-SA'), 'flux-general-multi');
  const got = [];
  const ears = createEars({ key: 'dg', emit: (e) => got.push(e), WebSocketImpl: FakeWS, eotTimeoutMs: 3000 });
  ears.start();
  const ws = FakeWS.last;
  assert.equal(ws.url, `${DEEPGRAM_LISTEN}?model=flux-general-en&encoding=linear16&sample_rate=16000&eot_timeout_ms=3000`);
  assert.deepEqual(ws.opts.headers, { Authorization: 'Token dg' });
  ears.push(pcm(80)); assert.equal(ws.sent.length, 0, 'nothing before it opens');
  ws.open();
  assert.deepEqual(got, [{ type: 'open' }]);
  ears.push(pcm(50)); assert.equal(ws.sent.length, 0);
  ears.push(Buffer.from(pcm(50), 'base64')); // bytes as well as base64
  assert.equal(ws.sent.length, 1); assert.equal(ws.sent[0].length, EARS_FRAME);
  ears.push(pcm(220)); assert.equal(ws.sent.length, 4); assert.ok(ws.sent.every((f) => f.length === EARS_FRAME));
  ws.onmessage({ data: JSON.stringify({ type: 'Connected' }) });
  ws.turn('StartOfTurn', 'Hi I'); ws.turn('Update', 'Hi I need'); ws.turn('EagerEndOfTurn', 'Hi I need tea'); ws.turn('TurnResumed', 'Hi I need tea now'); ws.turn('EndOfTurn', 'Hi I need tea now.', 0);
  assert.deepEqual(got.slice(1).map((e) => [e.event, e.text]), [['start', 'Hi I'], ['update', 'Hi I need'], ['update', 'Hi I need tea'], ['update', 'Hi I need tea now'], ['end', 'Hi I need tea now.']]);
  ears.stop();
  assert.equal(ws.sent.at(-1), JSON.stringify({ type: 'CloseStream' })); assert.ok(ws.closed);
  ears.push(pcm(200)); ws.turn('StartOfTurn', 'late'); ws.onclose?.();
  assert.equal(got.length, 6, 'nothing after stop');
}
{ // The ears failing: before opening it's the key or the network; after, the call dropped.
  for (const [acct, reason] of [[{ ok: false, reason: 'key' }, 'key'], [{ ok: true }, 'network'], [{ ok: false, reason: 'network' }, 'network']]) {
    const got = [];
    createEars({ key: 'k', emit: (e) => got.push(e), WebSocketImpl: FakeWS, account: async () => acct }).start();
    FakeWS.last.onerror?.(); FakeWS.last.onclose?.();
    await tick();
    assert.deepEqual(got.map((e) => [e.type, e.reason]), [['error', reason]]);
  }
  const got = [];
  createEars({ key: 'k', emit: (e) => got.push(e), WebSocketImpl: FakeWS, account: async () => { throw new Error('never asked'); } }).start();
  FakeWS.last.open(); FakeWS.last.onmessage({ data: JSON.stringify({ type: 'Error', code: 'X', description: 'bad audio' }) });
  await tick();
  assert.deepEqual(got.at(-1), { type: 'error', reason: 'dropped', message: 'bad audio' });
  const slow = [];
  createEars({ key: 'k', emit: (e) => slow.push(e), WebSocketImpl: FakeWS, account: async () => ({ ok: true }), openTimeout: 15 }).start();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(slow[0].reason, 'network'); assert.match(slow[0].message, /too long/);
}

// The call, with real ears on the fake socket. t: the clock.
const setup = ({ key = 'dg', answer = null } = {}) => {
  const s = { uis: [], sends: [], turns: [], cuts: 0, asks: [], switched: 0, logs: [], t: 100_000 };
  s.call = createHandsFree({
    makeEars: async (emit) => (key ? createEars({ key, emit, WebSocketImpl: FakeWS, account: async () => ({ ok: true }) }) : null),
    ui: (m) => s.uis.push(m), send: (m) => s.sends.push(m),
    ask: async (o) => { s.asks.push(o); return answer; }, toClassic: () => s.switched++,
    onTurn: (text, image) => s.turns.push([text, image]), onCutIn: () => s.cuts++,
    hangUpHint: () => 'tap ⌃⌥ or Esc to hang up', log: (k, d) => s.logs.push([k, d]), now: () => s.t,
  });
  s.openCall = async () => { await s.call.toggle(); s.ws = FakeWS.last; s.ws.open(); };
  s.heard = () => s.uis.filter((m) => m.heard != null).map((m) => m.heard);
  return s;
};

{ // 1, 2, 3, 4: a call, a turn in silence, an empty turn, hang-up.
  const s = setup();
  assert.equal(s.call.open, false); assert.ok(s.call.wakeOk());
  const opening = s.call.toggle();
  assert.deepEqual(s.uis, [{ kind: 'live', state: 'connecting', hint: 'Hands-free · Connecting…' }]);
  assert.ok(s.call.open); assert.equal(s.call.wakeOk(), false);
  await opening;
  const ws = FakeWS.last;
  assert.deepEqual(s.sends, [], 'the mic waits for the socket');
  s.call.pcm(pcm(80)); assert.equal(ws.sent.length, 0);
  ws.open();
  assert.deepEqual(s.sends, [{ type: 'live_capture', on: true }]);
  assert.deepEqual(s.uis.at(-1), { kind: 'live', state: 'listening', hint: 'Hands-free · Listening… tap ⌃⌥ or Esc to hang up' });
  s.call.pcm(pcm(80)); s.call.pcm(pcm(80));
  assert.equal(ws.sent.length, 2);
  ws.turn('Update', ''); ws.turn('Update', '   '); // silence: Flux still sends updates
  assert.equal(s.cuts, 0); assert.deepEqual(s.heard(), []);
  ws.turn('StartOfTurn', 'What is');
  assert.equal(s.cuts, 1, 'their first words stop a reply');
  ws.turn('Update', 'What is the time'); ws.turn('Update', 'What is the time');
  assert.deepEqual(s.heard(), ['What is', 'What is the time']);
  assert.equal(s.turns.length, 0);
  ws.turn('EndOfTurn', 'What is the time? ');
  assert.deepEqual(s.turns, [['What is the time?', null]]);
  assert.deepEqual(s.uis.at(-1), { kind: 'live', turn: true });
  ws.turn('StartOfTurn', ' ', 1); ws.turn('EndOfTurn', '', 1); // 4: nothing in it
  assert.equal(s.turns.length, 1);
  assert.equal(s.call.busy(), false); assert.equal(s.call.news('x'), false); assert.equal(s.call.say(), false); assert.equal(s.call.holdDraw({}), false);
  assert.equal(s.call.hangUp('tap'), true);
  assert.deepEqual(s.sends.at(-1), { type: 'live_capture', on: false });
  assert.deepEqual(s.uis.at(-1), { kind: 'live', state: 'closed' });
  assert.ok(ws.closed); assert.equal(s.call.open, false);
  const n = ws.sent.length;
  s.call.pcm(pcm(80)); ws.turn('StartOfTurn', 'late'); ws.turn('EndOfTurn', 'late');
  assert.equal(ws.sent.length, n); assert.equal(s.turns.length, 1, 'nothing after hang-up');
  assert.equal(s.call.hangUp(), false);
  const end = s.logs.find(([k]) => k === 'handsfree_end')[1];
  assert.equal(end.turns, 1); assert.equal(end.heardChars, 17); assert.equal(end.micSecs, 0.2);
  assert.ok(!JSON.stringify(s.logs).includes('What is'), 'no words in the log');
}
{ // 5: her own voice. Quiet mic while she's audible: dropped. Loud for the hold: it's them, and it stops her.
  const s = setup();
  await s.openCall();
  const second = pcm(1000); // 1 s at 16 kHz, played as 16 kHz
  s.call.speech({ kind: 'speech', id: 's1', rate: 16000, pcm: second }); // audible until t+1000 (+ tail)
  s.call.pcm(pcm(80, 0.01));
  s.ws.turn('StartOfTurn', 'It is ten past'); s.ws.turn('Update', 'It is ten past four');
  assert.equal(s.cuts, 0); assert.deepEqual(s.heard(), []);
  s.ws.turn('EndOfTurn', 'It is ten past four.');
  assert.deepEqual(s.turns, [], 'her echo is not a turn');
  // They talk over her: loud, but not yet for the hold.
  s.ws.turn('StartOfTurn', 'Stop', 1);
  s.call.pcm(pcm(80, 0.2)); assert.equal(s.cuts, 0);
  s.call.pcm(pcm(80, 0.2)); assert.equal(s.cuts, 1);
  assert.deepEqual(s.heard(), ['Stop']);
  s.call.speech({ kind: 'speech', stop: true }); // what stopping her does
  s.ws.turn('EndOfTurn', 'Stop, thanks.', 1);
  assert.deepEqual(s.turns.map(([t]) => t), ['Stop, thanks.']);
  // Loud first, the words a moment later: still them.
  s.call.speech({ kind: 'speech', id: 's2', rate: 16000, pcm: second });
  s.call.pcm(pcm(80, 0.2)); s.call.pcm(pcm(80, 0.2));
  s.t += 600;
  s.ws.turn('StartOfTurn', 'Wait', 2);
  assert.equal(s.cuts, 2);
  s.ws.turn('EndOfTurn', 'Wait.', 2);
  // A turn that began as her echo but goes on after she has finished is theirs.
  s.t += 10_000;
  s.call.speech({ kind: 'speech', id: 's3', rate: 16000, pcm: second });
  s.ws.turn('StartOfTurn', 'and that is all', 3);
  assert.equal(s.cuts, 2);
  s.t += 2000;
  s.ws.turn('Update', 'and that is all okay so', 3);
  assert.equal(s.cuts, 3);
  s.ws.turn('EndOfTurn', 'and that is all okay so next', 3);
  assert.equal(s.turns.length, 3);
  // After a hang-up the wake word waits for her voice to play out.
  s.call.speech({ kind: 'speech', id: 's4', rate: 16000, pcm: second });
  s.call.hangUp();
  assert.equal(s.call.wakeOk(), false);
  s.t += 2100; assert.ok(s.call.wakeOk());
  assert.equal(s.logs.find(([k]) => k === 'handsfree_end')[1].echoes, 1);
}
{ // 6: a picture opens a call and goes with the next turn only.
  const s = setup();
  const looking = s.call.look(Buffer.from('png!'), 'image/png');
  await tick(); FakeWS.last.open(); await looking;
  assert.ok(s.call.open);
  const ws = FakeWS.last;
  ws.turn('StartOfTurn', 'What'); ws.turn('EndOfTurn', 'What is this?');
  ws.turn('StartOfTurn', 'And', 1); ws.turn('EndOfTurn', 'And now?', 1);
  assert.deepEqual(s.turns, [['What is this?', { type: 'image', mediaType: 'image/png', data: Buffer.from('png!').toString('base64') }], ['And now?', null]]);
  s.call.pushImage('QUJD', 'image/jpeg');
  ws.turn('StartOfTurn', 'This', 2); ws.turn('EndOfTurn', 'This one.', 2);
  assert.deepEqual(s.turns.at(-1)[1], { type: 'image', mediaType: 'image/jpeg', data: 'QUJD' });
  s.call.hangUp();
}
{ // 7: failures hang up and offer Classic once.
  const s = setup({ answer: SWITCH_TO_CLASSIC });
  await s.openCall();
  s.ws.onerror?.(); s.ws.onclose?.();
  await tick();
  assert.equal(s.call.open, false);
  assert.deepEqual(s.sends, [{ type: 'live_capture', on: true }, { type: 'live_capture', on: false }]);
  assert.deepEqual(s.asks, [{ placeholder: handsFreeErrorText('dropped'), choices: [SWITCH_TO_CLASSIC, 'Not now'] }]);
  assert.equal(s.switched, 1);
  const nokey = setup({ key: null });
  await nokey.call.toggle();
  assert.equal(nokey.call.open, false);
  assert.equal(nokey.asks[0].placeholder, handsFreeErrorText('key')); assert.equal(nokey.switched, 0);
  assert.deepEqual(nokey.uis.at(-1), { kind: 'live', state: 'closed' });
  const mic = setup();
  await mic.openCall();
  await mic.call.fail('mic_permission', 'denied');
  assert.match(mic.asks[0].placeholder, /Privacy settings/); assert.equal(mic.call.open, false);
  // A second tap while it is still connecting hangs up; the socket made meanwhile is never used.
  const quick = setup();
  const a = quick.call.toggle();
  await quick.call.toggle();
  await a;
  assert.equal(quick.call.open, false); assert.deepEqual(quick.sends, []);
}
{ // 8: one call object for the app.
  const mk = (name) => ({ name, open: false, hung: 0, toggle() { this.open = !this.open; return name; }, hangUp() { this.hung++; const was = this.open; this.open = false; return was; }, busy: () => name === 'gemini' });
  const calls = { gemini: mk('gemini'), deepgram: mk('deepgram') };
  let engine = 'gemini';
  const call = pickCall(calls, () => engine);
  assert.equal(call.open, false); assert.equal(call.busy(), true);
  assert.equal(call.toggle(), 'gemini'); assert.ok(call.open);
  engine = 'deepgram';
  assert.equal(call.name, 'gemini', 'the open call keeps being the one used');
  assert.equal(call.hangUp('switch'), true);
  assert.deepEqual([calls.gemini.hung, calls.deepgram.hung], [1, 1]);
  assert.equal(call.name, 'deepgram'); assert.equal(call.busy(), false);
  assert.equal(call.hangUp(), false);
  const seen = new WeakSet([call]); assert.ok(seen.has(call));
}
console.log('handsfree.test.mjs ok');
