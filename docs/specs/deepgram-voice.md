# Spec: Deepgram for Jarvis's voice

Status: implemented in the sidecar and the Settings panel; not yet tried against the real Deepgram service or on a Mac
(see "What has not been verified").

## Why

Jarvis can think with a Claude subscription ("Sign in with Claude"), but its voice needs a separate paid key (Fish
Audio or Gemini), and the only hands-free mode is a Gemini Live call, which needs a Gemini key and uses Gemini as the
brain. Deepgram gives new accounts free credit and has both halves of a voice: text to speech (Aura) and streaming
speech to text with turn detection (Flux). This spec adds Deepgram in two steps:

1. **Step 1, voice out.** Deepgram is a fourth voice provider beside Fish Audio, Gemini and VoiceStudio.
2. **Step 2, hands-free.** A third voice mode beside Classic and Live: tap once, then just talk. Deepgram hears and
   decides when you have finished; the Classic brain (whichever model is picked, a Claude subscription included)
   answers; the picked voice provider speaks; talking over the answer stops it.

## Deepgram API facts this is built on

Checked against developers.deepgram.com on 2026-12-02.

| | Text to speech | Speech to text (Flux) |
|---|---|---|
| Socket | `wss://api.deepgram.com/v1/speak` | `wss://api.deepgram.com/v2/listen` |
| Auth | `Authorization: Token <key>` | the same |
| Query | `model`, `encoding=linear16`, `sample_rate=24000` | `model=flux-general-en` or `flux-general-multi`, `encoding=linear16`, `sample_rate=16000`, `eot_threshold`, `eot_timeout_ms`, `language_hint` (multi only) |
| Client sends | `{type:"Speak",text}`, `{type:"Flush"}`, `{type:"Clear"}`, `{type:"Close"}` | binary audio, about 80 ms a frame (2560 bytes); `{type:"CloseStream"}` |
| Server sends | binary audio; `Metadata`, `Flushed`, `Cleared`, `Warning` | `Connected`; `TurnInfo` with `event` (`StartOfTurn`, `Update`, `EagerEndOfTurn`, `TurnResumed`, `EndOfTurn`), `turn_index`, `transcript` (the whole turn so far) |
| Limits | 2000 characters a message, 2400 characters a minute, 20 flushes a minute, 60 minutes a socket | |

A key is checked with `GET https://api.deepgram.com/v1/projects` (`Authorization: Token <key>`).

## Step 1: Deepgram as a voice provider

### Behaviour

- Settings > Speaking > Voice provider lists **Deepgram**. Picking it with no key opens its key field. The key is
  checked, then saved in the same secret store as the other voice keys (name `deepgram`).
- With the key saved, replies are spoken in an Aura-2 voice, sentence by sentence as the reply streams, the same way
  Fish Audio and Gemini are. A voice is picked per look from a short list; the default is `aura-2-thalia-en`.
- Voice cues in the reply text (`[laughs]`, `[softly]`) are not sent: Aura would read them aloud. The face still
  follows them.
- A failed reply voice is reported once and the reply stays text, as with the other providers.

### Design

- `sidecar/deepgram.mjs`: `DeepgramVoice` (the same interface as `FishVoice`: `open`, `say`, `end`, `abort`,
  `rebind`, callbacks `onAudio`, `onEnd`, `onError`), `deepgramAccount(key)`, `DEEPGRAM_VOICES`.
  - One socket per reply. Each sentence is a `Speak`, followed by a `Flush` so it is spoken at once. Flushes are
    counted over a sliding minute: past 18, they are held and sent together when the window frees, so a long reply
    never hits the 20-a-minute limit.
  - The reply is over when `end()` was called, every flush sent has had its `Flushed`, and no text is unflushed.
  - Text over 1900 characters is split at a space.
- `sidecar/speaker.mjs`: a `deepgram` entry in `PROVIDERS`. Nothing else in the speaker changes.
- `sidecar/sidekick.mjs`: `deepgram` in the `TTS` registry, its key state, voice pick (`deepgramVoices` per look),
  menu actions `deepgramkey`, `deepgramkey_remove`, `deepgramvoice:<id>`, and `panel_deepgramkey`.
- `panel/panel.js`: the provider, its description, and the voice list.

### Acceptance

1. A sentence said before the socket opens is sent after it opens, as `Speak` then `Flush`.
2. Audio frames reach `onAudio` as whole 16-bit samples; a WAV header, if one arrives, is dropped.
3. `onEnd` fires once, after the last `Flushed`, and only after `end()`.
4. Bracket cues are not in any `Speak` text; a sentence that is only a cue sends nothing.
5. More than 18 sentences in a minute send at most 18 flushes at once; the rest follow in one later flush.
6. A socket that closes or errors before any audio fails with `heard: false`; after audio, `heard: true`.
7. `deepgramAccount` returns `{ok:true}` on 200, `{ok:false, reason:'key'}` on 401 or 403, `'network'` otherwise,
   and never throws.
8. The speaker, set to Deepgram, speaks a reply through the injected voice class at 24 kHz.

## Step 2: hands-free mode

### Behaviour

- Settings > Speaking > Voice mode has three picks: **Classic**, **Live** (Gemini) and **Hands-free** (Deepgram).
  Hands-free needs a Deepgram key; picking it without one opens the key field.
- A tap of the talk keys opens the call ("Hands-free · Listening…"); another tap or Esc hangs up. The wake word and
  the highlight keys open it the same way they open a Live call.
- While it is open the microphone streams to Deepgram. What you say shows in the listening bubble as you say it. When
  Deepgram decides you have finished, the words go to the Classic brain as a spoken message, and the reply is shown
  and spoken exactly as in Classic (same model, tools, Allow prompts, memory).
- Talking while Jarvis is thinking or speaking stops it; what you say becomes the next message.
- A circled or snapped area goes with the next thing you say.
- A failure hangs up and shows one card offering Classic.

### Design

The mode is stored as `voiceMode: 'live'` plus `liveEngine: 'gemini' | 'deepgram'`, so everything that already keys
on Live (the helper's tap-to-call chord, the call microphone, Esc, the wake word) applies to both engines unchanged.
The native voice helper is not changed.

- `sidecar/voicemode.mjs`: `liveEngineOf`, `voicePickOf` (`classic` | `live` | `handsfree`), `setVoicePick`.
- `sidecar/deepgramears.mjs`: `createEars({ key, emit, model, ... })`, the Flux socket. Mic frames (16 kHz 16-bit
  mono, bytes or base64) are regrouped into 80 ms frames. It emits `open`, `turn` (`event: 'start' | 'update' |
  'end'`, `text`, `index`) and `error` (`reason: 'key' | 'network' | 'dropped'`). A failure before the socket opens
  asks `deepgramAccount` whether the key is the cause.
- `sidecar/handsfree.mjs`: `createHandsFree(...)`, the call. It has the same surface as `createLiveCall` (`open`,
  `toggle`, `hangUp`, `fail`, `pcm`, `look`, `wakeOk`, ...), so the sidecar's call sites work for either.
  `pickCall(calls, current)` returns one object that sends each call to the open call, else to the configured one.
- **Her own voice.** The call's microphone can pick up Jarvis's voice from the speakers. The call is told about every
  chunk of speech sent to the overlay and works out until when it is playing. A turn that starts while she is
  audible counts only once the microphone has also been loud for a short hold (the same threshold a Live call uses,
  `CUT_IN`); otherwise it is taken for her echo and dropped, transcript included. A turn that starts in silence
  always counts.
- A turn that counts stops the running reply and its voice at its first words, not at its end.

### Acceptance

1. `toggle()` shows connecting, starts the mic (`live_capture` on) once the socket is open, and shows listening.
2. Mic frames reach the socket in 2560-byte frames; nothing is sent after hang-up.
3. A turn in silence: its words show in the bubble, and at its end `onTurn(text, image)` is called once.
4. An empty transcript at the end of a turn calls nothing.
5. A turn that starts while she is audible and the mic is quiet is dropped; with the mic loud for the hold, it stops
   her (`onCutIn`) and is delivered.
6. `look()` with no call opens one, and the picture goes with the next turn only.
7. An error hangs up, stops the mic, and asks once whether to switch to Classic.
8. `pickCall` routes to the open call even after the configured engine changes, and to the configured one otherwise.
9. `setVoicePick('handsfree')` stores `live` + `deepgram`; a hand-edited unknown engine reads as `gemini`.

## Out of scope

- The first-run setup guide (Deepgram is offered in Settings only).
- Windows and Linux for step 2: tap-to-call and the call microphone exist only in the macOS helper today. Step 1
  works on every platform.
- Flux's early end-of-turn events (replying before you have finished), and reconnecting a dropped call.
- Deepgram's Voice Agent API: it brings its own brain, so a Claude subscription could not be used with it.

## Privacy

Step 1 sends each reply's text to Deepgram. Step 2 streams the microphone to Deepgram for as long as the call is
open. `PRIVACY.md` says both.

## What has not been verified

Everything here was built and tested against fake sockets that follow the documented messages. None of it has
spoken to the real Deepgram service (this build environment cannot reach it and has no key), and step 2 has not run
on a Mac. To check on a real machine:

- A Deepgram key is accepted and a reply is heard, with no click or noise at the start (the WAV-header guard).
- Whether the flush limit is counted per socket or per account (the "One sec." beats are made on 34 short sockets).
- Hands-free: that Jarvis does not answer its own voice from the speakers, and that talking over it stops it
  promptly. `CUT_IN` is the same uncalibrated guess the Live call uses.
- How natural the end-of-turn timing feels (`eot_threshold` is left at Deepgram's default, 0.7).
