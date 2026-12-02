// Deepgram as a voice (deepgram.mjs): the socket's messages, the flush budget, cues left out, failures, the key check,
// and the speaker speaking through it. A fake socket plays Deepgram. Spec: docs/specs/deepgram-voice.md. Run: npm test
import assert from 'node:assert/strict';
import { DeepgramVoice, deepgramAccount, spokenText, DEEPGRAM_SPEAK, DEEPGRAM_RATE, DEEPGRAM_VOICES, DEEPGRAM_DEFAULT_VOICE } from '../deepgram.mjs';
import { PROVIDERS, createSpeaker, voiceWhy } from '../speaker.mjs';

class FakeWS {
  static last;
  constructor(url, opts) { this.url = url; this.opts = opts; this.sent = []; this.readyState = 0; FakeWS.last = this; }
  send(m) { this.sent.push(JSON.parse(m)); }
  close() { this.closed = true; this.readyState = 3; }
  open() { this.readyState = 1; this.onopen?.(); }
  json(m) { this.onmessage?.({ data: JSON.stringify(m) }); }
  bytes(a) { this.onmessage?.({ data: new Uint8Array(a).buffer }); }
  types() { return this.sent.map((m) => m.type); }
}
const run = (opts = {}) => {
  const got = { audio: [], ended: 0, errors: [] };
  const v = new DeepgramVoice({ key: 'dg-test', WebSocketImpl: FakeWS, onAudio: (a) => got.audio.push([...a]), onEnd: () => got.ended++, onError: (e) => got.errors.push(e), ...opts });
  return { v, got };
};

{ // 1, 2, 3: said before it opens is sent after, each sentence flushed; audio as whole samples; over after the last Flushed.
  const { v, got } = run();
  v.open();
  const ws = FakeWS.last;
  assert.equal(ws.url, `${DEEPGRAM_SPEAK}?model=${DEEPGRAM_DEFAULT_VOICE}&encoding=linear16&sample_rate=${DEEPGRAM_RATE}`);
  assert.deepEqual(ws.opts.headers, { Authorization: 'Token dg-test' });
  v.say('Sure, one sec.');
  assert.equal(ws.sent.length, 0);
  ws.open();
  assert.deepEqual(ws.sent, [{ type: 'Speak', text: 'Sure, one sec. ' }, { type: 'Flush' }]);
  ws.bytes([1, 2, 3]); ws.bytes([4, 5, 6]); // odd lengths: the spare byte waits for the next frame
  assert.deepEqual(got.audio, [[1, 2], [3, 4, 5, 6]]);
  ws.json({ type: 'Flushed' });
  assert.equal(got.ended, 0, 'not over before end()');
  v.say('It is 36.'); v.end();
  assert.deepEqual(ws.types(), ['Speak', 'Flush', 'Speak', 'Flush']);
  assert.equal(got.ended, 0);
  ws.json({ type: 'Metadata', request_id: 'r' }); ws.json({ type: 'Warning', warn_code: 'x', warn_msg: 'y' }); // neither ends it
  ws.json({ type: 'Flushed' });
  assert.equal(got.ended, 1); assert.equal(got.errors.length, 0); assert.ok(ws.closed);
  assert.equal(ws.sent.at(-1).type, 'Close');
  ws.bytes([9, 9]); assert.equal(got.audio.length, 2, 'late audio is ignored');
}
{ // 2: a WAV header on the first frame is dropped.
  const { v, got } = run();
  v.open(); FakeWS.last.open(); v.say('Hi.');
  const wav = new Uint8Array(48); wav.set([0x52, 0x49, 0x46, 0x46]); wav.set([7, 8, 9, 10], 44);
  FakeWS.last.bytes(wav);
  assert.deepEqual(got.audio, [[7, 8, 9, 10]]);
  v.abort();
}
{ // 4: cues are never sent; a sentence that is only a cue sends nothing; nothing said ends at once.
  assert.equal(spokenText('[laughs] Well, [softly] hello.'), 'Well, hello.');
  const { v, got } = run();
  v.open(); const ws = FakeWS.last; ws.open();
  v.say('[sighs]'); v.say('…');
  assert.equal(ws.sent.length, 0);
  v.say('[laughs] Okay then.');
  assert.deepEqual(ws.sent[0], { type: 'Speak', text: 'Okay then. ' });
  const b = run(); b.v.open(); FakeWS.last.open(); b.v.say('[sighs]'); b.v.end();
  assert.equal(b.got.ended, 1); assert.deepEqual(FakeWS.last.sent.filter((m) => m.type !== 'Close'), []);
  v.abort(); assert.equal(got.ended, 0); assert.equal(got.errors.length, 0, 'abort is silent');
}
{ // 5: past the budget, flushes wait for the minute to free up and go as one.
  let t = 1000;
  const { v, got } = run({ flushBudget: 3, flushWindow: 40, now: () => t });
  v.open(); const ws = FakeWS.last; ws.open();
  for (let i = 0; i < 6; i++) v.say(`Sentence ${i}.`);
  assert.equal(ws.types().filter((x) => x === 'Speak').length, 6);
  assert.equal(ws.types().filter((x) => x === 'Flush').length, 3);
  v.end();
  for (let i = 0; i < 3; i++) ws.json({ type: 'Flushed' });
  assert.equal(got.ended, 0, 'text is still unflushed');
  t += 50;
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(ws.types().filter((x) => x === 'Flush').length, 4);
  ws.json({ type: 'Flushed' });
  assert.equal(got.ended, 1);
}
{ // Long text is cut under Deepgram's message limit, at spaces.
  const { v } = run();
  v.open(); const ws = FakeWS.last; ws.open();
  v.say(Array.from({ length: 700 }, (_, i) => `word${i}`).join(' '));
  const speaks = ws.sent.filter((m) => m.type === 'Speak');
  assert.ok(speaks.length > 1 && speaks.every((m) => m.text.length <= 1901));
  assert.ok(speaks.map((m) => m.text.trim()).join(' ').endsWith('word699'));
  v.abort();
}
{ // 6: failures say whether anything was heard; the socket never opening times out.
  const a = run(); a.v.open(); FakeWS.last.open(); a.v.say('Hi.'); FakeWS.last.onclose?.();
  assert.equal(a.got.errors.length, 1); assert.equal(a.got.errors[0].heard, false);
  const b = run(); b.v.open(); FakeWS.last.open(); b.v.say('Hi.'); FakeWS.last.bytes([1, 2]); FakeWS.last.onerror?.();
  assert.equal(b.got.errors[0].heard, true); assert.match(b.got.errors[0].message, /dropped/);
  FakeWS.last.onclose?.(); assert.equal(b.got.errors.length, 1, 'reported once');
  const c = run({ openTimeout: 20 }); c.v.open(); c.v.say('Hi.');
  await new Promise((r) => setTimeout(r, 60));
  assert.match(c.got.errors[0].message, /too long to connect/);
  const d = run({ audioTimeout: 20 }); d.v.open(); FakeWS.last.open(); d.v.say('Hi.'); d.v.end();
  await new Promise((r) => setTimeout(r, 60));
  assert.match(d.got.errors[0].message, /stopped sending audio/);
  const e = run(); e.v.open(); FakeWS.last.open(); e.v.say('Hi.'); FakeWS.last.json({ type: 'Error', description: 'bad model' });
  assert.equal(e.got.errors[0].message, 'Deepgram: bad model');
  assert.equal(voiceWhy(e.got.errors[0].message), 'bad model');
}
{ // A warm socket takes a reply's callbacks.
  const { v } = run();
  v.open(); FakeWS.last.open();
  const heard = [];
  assert.equal(v.rebind({ onAudio: (a) => heard.push(a.length) }), true);
  v.say('Hi.'); FakeWS.last.bytes([1, 2]);
  assert.deepEqual(heard, [2]);
  v.abort(); assert.equal(v.rebind({}), false);
}
{ // 7: the key check.
  const res = (status) => async (url, o) => { assert.equal(url, 'https://api.deepgram.com/v1/projects'); assert.equal(o.headers.Authorization, 'Token k'); return { status, ok: status < 300 }; };
  assert.deepEqual(await deepgramAccount('k', { fetchImpl: res(200) }), { ok: true, credit: null });
  assert.deepEqual(await deepgramAccount('k', { fetchImpl: res(401) }), { ok: false, reason: 'key' });
  assert.deepEqual(await deepgramAccount('k', { fetchImpl: res(403) }), { ok: false, reason: 'key' });
  assert.deepEqual(await deepgramAccount('k', { fetchImpl: res(500) }), { ok: false, reason: 'network' });
  assert.deepEqual(await deepgramAccount('k', { fetchImpl: async () => { throw new Error('offline'); } }), { ok: false, reason: 'network' });
}
{ // 8: the speaker, set to Deepgram, speaks a reply through it at 24 kHz.
  assert.equal(PROVIDERS.deepgram.rate, 24000);
  assert.ok(DEEPGRAM_VOICES.some((v) => v.id === PROVIDERS.deepgram.defaultVoice));
  const made = [], out = [];
  class V { constructor(o) { this.o = o; this.said = []; made.push(this); } open() { return this; } say(s) { this.said.push(s); this.o.onAudio(new Uint8Array([1, 0, 2, 0])); } end() { this.o.onEnd(); } abort() {} }
  const speaker = createSpeaker({ emit: (m) => out.push(m), providers: { deepgram: { ...PROVIDERS.deepgram, Voice: V, account: async () => ({ ok: true, credit: null }), warmDelay: 0 } }, beatPhrases: [], bundled: () => null });
  speaker.setProvider('deepgram'); speaker.setVoice('aura-2-apollo-en'); speaker.setKey('k');
  assert.equal(speaker.provider, 'deepgram'); assert.ok(speaker.on);
  assert.deepEqual(await speaker.check(), { ok: true, credit: null });
  const r = speaker.start();
  r.say('Hello there.'); r.end();
  const v = made.at(-1);
  assert.equal(v.o.voice, 'aura-2-apollo-en'); assert.deepEqual(v.said, ['Hello there.']);
  const pcm = out.find((m) => m.kind === 'speech' && m.pcm);
  assert.equal(pcm.rate, 24000);
  assert.ok(out.some((m) => m.kind === 'speech' && m.end && m.chars === 12));
}
console.log('deepgram.test.mjs ok');
