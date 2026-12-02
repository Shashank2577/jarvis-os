// How Jarvis is drawn, as stored in config: the JARVIS look's style (the LED globe it has always had, or the orb of
// moving dots, offered next to it), the accent colour everything glows in, and the theme of Settings, bubbles and cards. The overlay's side is showcase/jarvis/theme.js and orb.js.

export const STYLES = [['orb', 'Orb'], ['led', 'LED']];
export const DEFAULT_STYLE = 'led';
// 'terminal' is the LED-panel look the app started with; the others are plain and rounded (showcase/onboarding/themes.css).
export const THEMES = [['terminal', 'Terminal'], ['graphite', 'Graphite'], ['midnight', 'Midnight'], ['light', 'Light']];
export const DEFAULT_THEME = 'graphite';
export const DEFAULT_ACCENT = '#78ffe2';
// Until a colour is chosen, the clean themes draw in white (one ink, like the orb's dots); Terminal keeps its teal.
export const MONO_ACCENT = '#f2f5f7';

/** '#rrggbb' (any case, spaces around it) as lower case, or null for anything else. */
export const accentOf = (v) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v.trim()) ? v.trim().toLowerCase() : null);
/** The stored style; a hand-edited unknown one reads as the default. */
export const styleOf = (config) => (STYLES.some(([id]) => id === config?.jarvisStyle) ? config.jarvisStyle : DEFAULT_STYLE);
/** The stored accent; a hand-edited bad one reads as the default. */
export const accentNow = (config) => accentOf(config?.accent) ?? (themeOf(config) === 'terminal' ? DEFAULT_ACCENT : MONO_ACCENT);
/** The stored theme; a hand-edited unknown one reads as the default. */
export const themeOf = (config) => (THEMES.some(([id]) => id === config?.theme) ? config.theme : DEFAULT_THEME);
/** Sets the theme on config. False when it isn't one. */
export function setTheme(config, t) { if (!THEMES.some(([id]) => id === t)) return false; config.theme = t; return true; }
/** Sets the style on config. False when it isn't one. */
export function setStyle(config, s) { if (!STYLES.some(([id]) => id === s)) return false; config.jarvisStyle = s; return true; }
/** Sets the accent on config. False when it isn't a colour. */
export function setAccent(config, c) { const a = accentOf(c); if (!a) return false; config.accent = a; return true; }
