// Jarvis's ears in hands-free mode: Deepgram's Flux speech-to-text socket (wss://api.deepgram.com/v2/listen). The
// call's mic goes in as 16 kHz 16-bit mono PCM; Flux sends back what is being said and decides when the turn is over.
// Everything is told through emit():
//   {type:'open'}                       the socket is up: start the mic
//   {type:'turn', event, text, index}   event: start (first words) | update | end (they've finished); text is the
//                                       whole turn so far
//   {type:'error', reason, message}     reason: key | network | dropped; the socket is closed
// Messages and settings: docs/specs/deepgram-voice.md.
import { deepgramAccount } from './deepgram.mjs';

export const DEEPGRAM_LISTEN = 'wss://api.deepgram.com/v2/listen';
export const EARS_RATE = 16000;
export const EARS_FRAME = 2560; // 80 ms at 16 kHz, 16-bit: the size Flux asks for

// The Flux model for the language talking is recognised in ('auto' or a locale like 'ar-SA'): English unless a
// language other than English was picked.
export const earsModel = (lang) => (typeof lang === 'string' && lang !== 'auto' && !/^en\b/i.test(lang) ? 'flux-general-multi' : 'flux-general-en');

const EVENTS = { StartOfTurn: 'start', Update: 'update', EagerEndOfTurn: 'update', TurnResumed: 'update', EndOfTurn: 'end' };

export function createEars({ key, emit, model = 'flux-general-en', WebSocketImpl = globalThis.WebSocket, account = deepgramAccount, openTimeout = 8000, eotThreshold = null, eotTimeoutMs = null }) {
  let ws = null, state = 'new', timer = null; // new → opening → open → closed
  let buf = Buffer.alloc(0);
  const shut = () => {
    state = 'closed';
    clearTimeout(timer);
    buf = Buffer.alloc(0);
    try { ws?.close(); } catch { /* already closed */ }
  };
  // Failed before it opened: the key, if Deepgram says so, else the network. After: the call dropped.
  async function fail(message) {
    if (state === 'closed') return;
    const was = state;
    shut();
    let reason = 'dropped';
    if (was !== 'open') reason = (await account(key).catch(() => ({ ok: false, reason: 'network' }))).reason === 'key' ? 'key' : 'network';
    emit({ type: 'error', reason, message: String(message) });
  }
  return {
    get state() { return state; },
    start() {
      if (state !== 'new') return;
      state = 'opening';
      const q = new URLSearchParams({ model, encoding: 'linear16', sample_rate: String(EARS_RATE) });
      if (eotThreshold != null) q.set('eot_threshold', String(eotThreshold));
      if (eotTimeoutMs != null) q.set('eot_timeout_ms', String(eotTimeoutMs));
      try { ws = new WebSocketImpl(`${DEEPGRAM_LISTEN}?${q}`, { headers: { Authorization: `Token ${key}` } }); }
      catch (e) { fail(e?.message ?? e); return; }
      timer = setTimeout(() => fail('Deepgram took too long to connect'), openTimeout);
      ws.onopen = () => {
        if (state !== 'opening') return;
        state = 'open';
        clearTimeout(timer);
        emit({ type: 'open' });
      };
      ws.onmessage = (e) => {
        if (state !== 'open' || typeof e.data !== 'string') return;
        let m;
        try { m = JSON.parse(e.data); } catch { return; }
        if (m.type === 'TurnInfo' && EVENTS[m.event]) emit({ type: 'turn', event: EVENTS[m.event], text: String(m.transcript ?? ''), index: m.turn_index ?? 0 });
        else if (m.type === 'Error' || m.type === 'FatalError') fail(m.description ?? m.message ?? m.code ?? 'Deepgram error');
      };
      ws.onerror = () => fail(state === 'open' ? 'Deepgram connection dropped' : 'Could not reach Deepgram');
      ws.onclose = () => fail('Deepgram closed the connection');
    },
    /** Mic audio: 16 kHz 16-bit mono PCM, as bytes or base64. Sent on in 80 ms frames. */
    push(pcm) {
      if (state !== 'open') return;
      const b = typeof pcm === 'string' ? Buffer.from(pcm, 'base64') : Buffer.from(pcm.buffer ?? pcm, pcm.byteOffset ?? 0, pcm.byteLength ?? pcm.length);
      buf = buf.length ? Buffer.concat([buf, b]) : b;
      let at = 0;
      for (; buf.length - at >= EARS_FRAME; at += EARS_FRAME) ws.send(buf.subarray(at, at + EARS_FRAME));
      buf = at ? Buffer.from(buf.subarray(at)) : buf;
    },
    /** Hangs up, silently. */
    stop() {
      if (state === 'closed') return;
      try { if (state === 'open') ws.send(JSON.stringify({ type: 'CloseStream' })); } catch { /* closing anyway */ }
      shut();
    },
  };
}
