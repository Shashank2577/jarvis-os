// Voice mode: how Jarvis talks. 'classic' is on-device speech-to-text, the text brain, then text-to-speech; 'live' is a
// Gemini Live call (speech to speech). Stored in config as voiceMode; read at startup, flipped from Settings.
export const VOICE_MODES = ['classic', 'live'];
export const DEFAULT_VOICE_MODE = 'classic';
export const DEFAULT_LIVE_MODEL = 'gemini-3.8-live';

// The active mode: anything but 'live' (a missing field, a hand-edit gone wrong) is Classic.
export const voiceModeOf = (config) => (config?.voiceMode === 'live' ? 'live' : DEFAULT_VOICE_MODE);

// Sets the mode; false (nothing changed) for a value that is not a mode.
export function setVoiceMode(config, mode) {
  if (!VOICE_MODES.includes(mode)) return false;
  config.voiceMode = mode;
  return true;
}

// The Gemini Live voice: the one in config, else the Gemini voice the current look speaks in (closest to Jarvis today).
export const liveVoiceOf = (config, lookVoice) => config?.liveVoice || lookVoice;

// Picks the Live voice (setup's reply step in Live); false (nothing changed) for a name not in the prebuilt list.
export function setLiveVoice(config, voice, voices) {
  if (!voices.some((v) => v.id === voice)) return false;
  config.liveVoice = voice;
  return true;
}

// Live has two engines: 'gemini' (a Gemini Live call, speech to speech) and 'deepgram' (hands-free: Deepgram hears and
// finds the end of your turn, the Classic brain answers, the picked voice speaks). Stored as liveEngine beside
// voiceMode 'live', so the tap-to-call chord, the call mic and Esc work the same for both.
export const LIVE_ENGINES = ['gemini', 'deepgram'];
export const liveEngineOf = (config) => (config?.liveEngine === 'deepgram' ? 'deepgram' : 'gemini');

// What Settings shows as the voice mode: 'classic', 'live' (Gemini) or 'handsfree' (Deepgram).
export const VOICE_PICKS = ['classic', 'live', 'handsfree'];
export const voicePickOf = (config) => (voiceModeOf(config) !== 'live' ? 'classic' : liveEngineOf(config) === 'deepgram' ? 'handsfree' : 'live');

// Sets the mode and, for a Live one, its engine; false (nothing changed) for a value that is not a pick.
export function setVoicePick(config, pick) {
  if (!VOICE_PICKS.includes(pick)) return false;
  config.voiceMode = pick === 'classic' ? 'classic' : 'live';
  if (pick !== 'classic') config.liveEngine = pick === 'handsfree' ? 'deepgram' : 'gemini';
  return true;
}
