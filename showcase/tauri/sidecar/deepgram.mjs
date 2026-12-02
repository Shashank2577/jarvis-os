// Spoken replies through Deepgram's text-to-speech socket (wss://api.deepgram.com/v1/speak, JSON in, raw PCM out).
// One socket per reply, opened as soon as the request starts. Each sentence is a Speak followed by a Flush, so it's
// spoken straight away; Deepgram allows 20 flushes a minute, so past FLUSH_BUDGET they're held and sent as one when
// the minute frees up. Messages and limits: docs/specs/deepgram-voice.md.

export const DEEPGRAM_API = 'https://api.deepgram.com';
export const DEEPGRAM_SPEAK = 'wss://api.deepgram.com/v1/speak';
export const DEEPGRAM_RATE = 24000;
export const DEEPGRAM_MODELS = ['aura-2']; // one family; the voice id names the model
// The voices offered (Aura-2, English), from Deepgram's model list.
export const DEEPGRAM_VOICES = [
  ['aura-2-thalia-en', 'Thalia', 'Clear, confident'],
  ['aura-2-andromeda-en', 'Andromeda', 'Casual, expressive'],
  ['aura-2-helena-en', 'Helena', 'Caring, natural'],
  ['aura-2-pandora-en', 'Pandora', 'British, calm'],
  ['aura-2-theia-en', 'Theia', 'Australian, sincere'],
  ['aura-2-apollo-en', 'Apollo', 'Confident, casual'],
  ['aura-2-arcas-en', 'Arcas', 'Natural, smooth'],
  ['aura-2-aries-en', 'Aries', 'Warm, energetic'],
  ['aura-2-draco-en', 'Draco', 'British, warm'],
  ['aura-2-hyperion-en', 'Hyperion', 'Australian, warm'],
].map(([id, name, style]) => ({ id, name, style }));
export const DEEPGRAM_DEFAULT_VOICE = DEEPGRAM_VOICES[0].id;
const FLUSH_BUDGET = 18, FLUSH_WINDOW_MS = 60_000; // Deepgram's limit is 20 a minute
const MAX_TEXT = 1900; // its limit is 2000 characters a message

/** Is the key good? { ok: true, credit: null } or { ok: false, reason: 'key' | 'network' }. Never throws. */
export async function deepgramAccount(key, { fetchImpl = fetch, timeout = 6000 } = {}) {
  try {
    const r = await fetchImpl(`${DEEPGRAM_API}/v1/projects`, { headers: { Authorization: `Token ${key}` }, signal: AbortSignal.timeout(timeout) });
    if (r.status === 401 || r.status === 403) return { ok: false, reason: 'key' };
    if (!r.ok) return { ok: false, reason: 'network' };
    return { ok: true, credit: null };
  } catch {
    return { ok: false, reason: 'network' };
  }
}

// What is sent for a sentence: voice cues ("[laughs]") are for voices that act them out; Aura would read them aloud.
export const spokenText = (text) => String(text ?? '').replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();

// Text longer than Deepgram takes in one message, cut at spaces.
function pieces(text) {
  const out = [];
  let rest = text;
  while (rest.length > MAX_TEXT) {
    const at = rest.lastIndexOf(' ', MAX_TEXT);
    const cut = at > 0 ? at : MAX_TEXT;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).trimStart();
  }
  if (rest) out.push(rest);
  return out;
}

/**
 * One reply's voice: the same shape as FishVoice. say() as many times as needed, then end(). abort() stops at once,
 * silently. onAudio(Uint8Array) gets PCM (whole 16-bit samples, 24 kHz mono); onEnd() once after the last audio;
 * onError(err) instead of onEnd when it fails (err.heard: whether any audio had arrived).
 */
export class DeepgramVoice {
  constructor({ key, voice = DEEPGRAM_DEFAULT_VOICE, rate = DEEPGRAM_RATE, WebSocketImpl = globalThis.WebSocket, onAudio, onEnd, onError, openTimeout = 6000, audioTimeout = 8000,
    flushBudget = FLUSH_BUDGET, flushWindow = FLUSH_WINDOW_MS, now = () => Date.now() }) {
    Object.assign(this, { key, voice: voice || DEEPGRAM_DEFAULT_VOICE, rate, WebSocketImpl, onAudio, onEnd, onError, openTimeout, audioTimeout, flushBudget, flushWindow, now });
    this.queue = []; // messages waiting for the socket to open
    this.state = 'new'; // new → opening → open → ending → done
    this.heard = false;
    this.said = 0;
    this.dirty = false; // text sent since the last flush
    this.owed = 0; // flushes sent that haven't had their Flushed
    this.flushes = []; // when each flush of the last minute was sent
    this.flushTimer = null;
    this.first = true; // the next audio frame is the first (a WAV header is dropped from it)
    this.odd = null; // a byte left over from a chunk with an odd length
    this.timer = null;
  }

  open() {
    if (this.state !== 'new') return this;
    this.state = 'opening';
    let ws;
    const url = `${DEEPGRAM_SPEAK}?model=${encodeURIComponent(this.voice)}&encoding=linear16&sample_rate=${this.rate}`;
    try { ws = new this.WebSocketImpl(url, { headers: { Authorization: `Token ${this.key}` } }); }
    catch (e) { return this.fail(e), this; }
    this.ws = ws;
    ws.binaryType = 'arraybuffer';
    this.arm(this.openTimeout, 'Deepgram took too long to connect');
    ws.onopen = () => {
      if (this.state === 'done') return;
      this.state = this.state === 'ending' ? 'ending' : 'open';
      this.clear();
      for (const m of this.queue.splice(0)) ws.send(m);
      if (this.said) this.arm(this.audioTimeout, 'Deepgram stopped sending audio');
    };
    ws.onmessage = (e) => {
      if (this.state === 'done') return;
      if (typeof e.data !== 'string') return this.audio(e.data);
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m.type === 'Flushed') { this.owed = Math.max(0, this.owed - 1); this.settle(); }
      else if (m.type === 'Error') this.fail(new Error(`Deepgram: ${m.description ?? m.message ?? m.err_msg ?? 'error'}`));
    };
    ws.onerror = () => this.fail(new Error(this.heard ? 'Deepgram connection dropped' : 'Could not reach Deepgram'));
    ws.onclose = () => { if (this.state !== 'done') this.fail(new Error('Deepgram closed the connection')); };
    return this;
  }

  audio(data) {
    let b = data instanceof Uint8Array ? data : new Uint8Array(data);
    // Raw PCM is asked for; if a WAV header comes anyway, it would play as a click.
    if (this.first) { this.first = false; if (b.length >= 44 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46) b = b.subarray(44); }
    if (!b.length) return;
    this.heard = true;
    // After the last sentence, keep watching until it finishes; before that, a gap is the model thinking.
    if (this.state === 'ending') this.arm(this.audioTimeout, 'Deepgram stopped sending audio'); else this.clear();
    const pcm = this.whole(b);
    if (pcm.length) this.onAudio?.(pcm);
  }

  send(msg) {
    const m = JSON.stringify(msg);
    if (this.ws?.readyState === 1 && this.state !== 'opening') this.ws.send(m); else this.queue.push(m);
  }

  // A flush now if the last minute has room for one, else one when it does (however many sentences are waiting).
  flush() {
    if (!this.dirty || this.state === 'done') return;
    const t = this.now();
    this.flushes = this.flushes.filter((at) => t - at < this.flushWindow);
    if (this.flushes.length >= this.flushBudget) {
      if (!this.flushTimer) {
        this.flushTimer = setTimeout(() => { this.flushTimer = null; this.flush(); }, Math.max(10, this.flushes[0] + this.flushWindow - t));
        this.flushTimer.unref?.();
      }
      return;
    }
    this.flushes.push(t);
    this.dirty = false; this.owed++;
    this.send({ type: 'Flush' });
    if (this.state === 'ending' && this.ws?.readyState === 1 && !this.timer) this.arm(this.audioTimeout, 'Deepgram stopped sending audio');
  }

  say(text) {
    if (this.state === 'done' || this.state === 'ending') return;
    const t = spokenText(text);
    if (!/[\p{L}\p{N}]/u.test(t)) return; // a lone cue or "…": nothing to say
    if (this.state === 'new') this.open();
    if (this.state === 'done') return;
    this.said++;
    for (const p of pieces(t)) this.send({ type: 'Speak', text: `${p} ` });
    this.dirty = true;
    this.flush();
    if (this.state !== 'opening' && !this.timer) this.arm(this.audioTimeout, 'Deepgram stopped sending audio');
  }

  end() {
    if (this.state === 'done' || this.state === 'ending') return;
    if (!this.said) return this.close(), this.onEnd?.();
    this.state = 'ending';
    this.flush();
    this.settle();
  }

  // Over once everything said has been flushed and every flush answered.
  settle() {
    if (this.state !== 'ending' || this.dirty || this.owed) return;
    this.finish();
  }

  abort() { this.close(); }

  // A socket opened before its reply (speaker.prewarm) takes the reply's callbacks. False once it has closed.
  rebind({ onAudio, onEnd, onError }) {
    if (this.state === 'done') return false;
    Object.assign(this, { onAudio, onEnd, onError });
    return true;
  }

  // PCM samples are 2 bytes; a chunk can end mid-sample, so carry the odd byte into the next one.
  whole(bytes) {
    let b = bytes;
    if (this.odd != null) { const c = new Uint8Array(b.length + 1); c[0] = this.odd; c.set(b, 1); b = c; this.odd = null; }
    if (b.length % 2) { this.odd = b[b.length - 1]; b = b.subarray(0, b.length - 1); }
    return b;
  }

  arm(ms, why) { this.clear(); this.timer = setTimeout(() => this.fail(new Error(why)), ms); }
  clear() { clearTimeout(this.timer); this.timer = null; }

  close() {
    if (this.state === 'done') return;
    const ws = this.ws, was = this.state;
    this.state = 'done';
    this.clear();
    clearTimeout(this.flushTimer); this.flushTimer = null;
    this.queue.length = 0;
    try { if (ws?.readyState === 1 && was !== 'opening') ws.send(JSON.stringify({ type: 'Close' })); } catch { /* closing anyway */ }
    try { ws?.close(); } catch { /* already closed */ }
  }

  finish() { if (this.state === 'done') return; this.close(); this.onEnd?.(); }

  fail(err) {
    if (this.state === 'done') return;
    this.close();
    err.heard = this.heard;
    this.onError?.(err);
  }
}
