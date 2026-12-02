// Hands-free mode: a call where Deepgram listens (deepgramears.mjs) and everything else is Classic. A tap of the talk
// chord opens or hangs up the call (toggle), the helper's mic frames go to the ears (pcm), what's being said shows in
// the listening bubble, and when the turn is over its words go to onTurn, which asks the Classic brain the way a held
// talk key would: same model, tools, Allow prompts, memory and voice. Talking over the reply stops it (onCutIn).
// It has the surface of a Live call (livecall.mjs), so the app's call sites work for either; pickCall chooses.
// Overlay messages (through ui) are the Live call's: {kind:'live', state, hint}, {kind:'live', heard},
// {kind:'live', turn:true}. The helper hears {type:'live_capture', on} (through send).
//
// Her own voice: the mic can hear the speakers. speech() is told every chunk of voice sent to the overlay, so the call
// knows until when she is audible. A turn that starts while she is counts only once the mic has also been loud for a
// short hold (CUT_IN, the Live call's threshold: an uncalibrated guess); otherwise it's her echo and is dropped.
import { CUT_IN, SWITCH_TO_CLASSIC, WAKE_SETTLE_MS } from './livecall.mjs';

const ERRORS = {
  key: 'Hands-free needs a Deepgram key. Add one on the Speaking page in Settings, or switch to Classic.',
  network: "I couldn't reach Deepgram. Check the internet, or switch to Classic.",
  dropped: 'The hands-free call dropped. Switch to Classic to keep talking?',
  mic: "I can't use the microphone for the hands-free call. Switch to Classic?",
  mic_permission: "macOS isn't letting me use the microphone for the hands-free call. Turn on Jarvis in the Privacy settings I just opened, or switch to Classic.",
};
export const handsFreeErrorText = (reason) => ERRORS[reason] ?? ERRORS.dropped;
// She still counts as audible this long after her voice should have finished playing (the player's own buffer), and a
// loud moment still vouches for a turn that starts this long after it.
export const ECHO_TAIL_MS = 300, LOUD_MEMORY_MS = 1500;

const frameLevel = (data) => {
  const b = Buffer.from(data, 'base64'), n = b.length >> 1;
  let sum = 0;
  for (let i = 0; i < n; i++) { const v = b.readInt16LE(i * 2) / 32768; sum += v * v; }
  return { rms: n ? Math.sqrt(sum / n) : 0, ms: n / 16 };
};

/**
 * makeEars(emit): the ears for one call (async: the key is looked up first; null when there is no key).
 * onTurn(text, image): their finished turn, with the picture they pointed at since the last one (or null).
 * onCutIn(): they started talking: stop a reply that is being made or spoken. ask, toClassic, hangUpHint, log: as in
 * createLiveCall.
 */
export function createHandsFree({ makeEars, ui, send, ask, toClassic, onTurn, onCutIn = () => {}, hangUpHint = '', log = () => {}, cutIn = CUT_IN, echoTailMs = ECHO_TAIL_MS, loudMemoryMs = LOUD_MEMORY_MS, now = Date.now }) {
  let ears = null, call = 0, opening = false, capturing = false;
  let image = null; // the picture for the next turn
  let playEnd = 0, wakeAfter = 0; // when her voice sent so far ends playing; no wake opens a call before wakeAfter
  let loudMs = 0, loudAt = -Infinity; // how long the mic has been loud while she's audible, and when it last held
  let turn = null; // their turn in progress: { real, text }
  const newStats = () => ({ ms: 0, sq: 0, peak: 0, turns: 0, echoes: 0, heard: 0 });
  let stats = newStats();
  const audible = () => now() < playEnd + echoTailMs;
  const hint = () => `Hands-free · Listening… ${typeof hangUpHint === 'function' ? hangUpHint() : hangUpHint}`.trim();
  const capture = (on) => { if (capturing !== on) { capturing = on; send({ type: 'live_capture', on }); } };
  // The turn is theirs: stop her, and show what they've said so far.
  const accept = () => {
    turn.real = true;
    onCutIn();
    if (turn.text) ui({ kind: 'live', heard: turn.text });
  };

  function onEvent(me, e) {
    if (me !== call) return; // a call already hung up
    if (e.type === 'open') {
      opening = false;
      log('handsfree_start', {});
      capture(true);
      ui({ kind: 'live', state: 'listening', hint: hint() });
      return;
    }
    if (e.type === 'error') return void fail(e.reason, e.message);
    if (e.type !== 'turn') return;
    // Flux sends an Update every quarter second, words or not: only words start a turn.
    if (e.event === 'start' || (!turn && e.text.trim())) {
      turn = { real: false, text: e.text };
      if (!audible() || now() - loudAt <= loudMemoryMs) accept();
    } else if (!turn) return;
    else {
      // Her voice has ended and they are still going: it's them after all.
      const grew = e.text !== turn.text;
      turn.text = e.text;
      if (!turn.real && grew && !audible()) accept();
      else if (turn.real && grew) ui({ kind: 'live', heard: e.text });
    }
    if (e.event !== 'end') return;
    const t = turn, text = e.text.trim();
    turn = null;
    if (!t.real) { stats.echoes++; return; }
    if (!text) return;
    stats.turns++; stats.heard += text.length;
    ui({ kind: 'live', turn: true });
    const img = image; image = null;
    try { Promise.resolve(onTurn(text, img)).catch((err) => console.error('[handsfree] turn', err?.message)); } catch (err) { console.error('[handsfree] turn', err?.message); }
  }

  const callStats = () => ({ micSecs: +(stats.ms / 1000).toFixed(1), micRms: +(stats.ms ? Math.sqrt(stats.sq / stats.ms) : 0).toFixed(4),
    micPeak: +stats.peak.toFixed(4), turns: stats.turns, echoes: stats.echoes, heardChars: stats.heard });

  function hangUp(why = 'tap') {
    if (!ears && !opening) return false;
    const e = ears;
    ears = null; opening = false; call++;
    e?.stop();
    capture(false);
    turn = null; image = null; loudMs = 0;
    wakeAfter = Math.max(now(), playEnd) + WAKE_SETTLE_MS;
    ui({ kind: 'live', state: 'closed' });
    log('handsfree_end', { why, ...callStats() });
    return true;
  }

  async function fail(reason, message) {
    if (hangUp(reason)) log('handsfree_error', { reason, message: String(message ?? '').slice(0, 200) });
    const yes = await ask({ placeholder: handsFreeErrorText(reason), choices: [SWITCH_TO_CLASSIC, 'Not now'] });
    if (yes) toClassic();
  }

  const hold = (data, mimeType = 'image/png') => { image = { type: 'image', mediaType: mimeType, data: typeof data === 'string' ? data : Buffer.from(data).toString('base64') }; };

  return {
    get open() { return !!ears || opening; },
    /** Whether a wake word may open a call now: none is open, and her last voice has had time to play out. */
    wakeOk() { return !ears && !opening && now() >= wakeAfter; },
    /** Opens the call, or hangs up the open one. */
    async toggle() {
      if (ears || opening) return hangUp('tap');
      const me = ++call;
      opening = true;
      stats = newStats();
      ui({ kind: 'live', state: 'connecting', hint: 'Hands-free · Connecting…' });
      let e;
      try { e = await makeEars((ev) => onEvent(me, ev)); } catch (err) {
        if (me !== call) return;
        return fail('network', err?.message);
      }
      if (me !== call) return e?.stop(); // hung up while the key was looked up
      if (!e) return fail('key', 'no key');
      ears = e;
      e.start();
    },
    hangUp,
    /** A problem outside the call itself (the helper's mic): hang up and show the card. */
    fail,
    pcm(data) {
      if (!ears || opening) return;
      ears.push(data);
      const { rms, ms } = frameLevel(data);
      stats.ms += ms; stats.sq += rms * rms * ms; stats.peak = Math.max(stats.peak, rms);
      if (!audible()) { loudMs = 0; return; }
      loudMs = rms >= cutIn.rms ? loudMs + ms : 0;
      if (loudMs < cutIn.holdMs) return;
      loudAt = now();
      if (turn && !turn.real) accept(); // they are talking over her
    },
    /** Every message of her voice on its way to the overlay ({kind:'speech', ...}): how long she'll be audible. */
    speech(m) {
      if (m?.kind !== 'speech') return;
      if (m.stop) { playEnd = Math.min(playEnd, now()); return; }
      if (typeof m.pcm === 'string') playEnd = Math.max(playEnd, now()) + (Buffer.byteLength(m.pcm, 'base64') / 2 / (m.rate || 24000)) * 1000;
    },
    pushImage: hold,
    /** A crop for the call: it goes with the next thing they say; it opens a call when there is none. */
    async look(data, mimeType) {
      const fresh = !ears && !opening;
      if (fresh) await this.toggle();
      if (ears || opening) hold(data, mimeType);
    },
    // The rest of a Live call's surface. Replies here are Classic's, so drawings, their spoken lines and agents' news
    // go the Classic way, and "busy" is Classic's own.
    say: () => false,
    holdDraw: () => false,
    busy: () => false,
    news: () => false,
  };
}

/**
 * One call object for the app: each use goes to the call that is open, else to the one current() names (a key of
 * calls). hangUp reaches every call, so a change of engine never leaves one open behind it.
 */
export function pickCall(calls, current) {
  const all = Object.values(calls);
  const active = () => all.find((c) => c.open) ?? calls[current()] ?? all[0];
  return new Proxy({}, {
    get(_, k) {
      if (k === 'hangUp') return (...a) => all.map((c) => c.hangUp(...a)).some(Boolean);
      const c = active(), v = c[k];
      return typeof v === 'function' ? v.bind(c) : v;
    },
  });
}
