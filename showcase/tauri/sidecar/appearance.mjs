// How Jarvis is drawn, as stored in config: the JARVIS look's style (the smooth orb, or the LED globe it had before)
// and the accent colour everything glows in. The overlay's side is showcase/jarvis/theme.js and orb.js.

export const STYLES = [['orb', 'Orb'], ['led', 'LED']];
export const DEFAULT_STYLE = 'orb';
export const DEFAULT_ACCENT = '#78ffe2';

/** '#rrggbb' (any case, spaces around it) as lower case, or null for anything else. */
export const accentOf = (v) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v.trim()) ? v.trim().toLowerCase() : null);
/** The stored style; a hand-edited unknown one reads as the default. */
export const styleOf = (config) => (STYLES.some(([id]) => id === config?.jarvisStyle) ? config.jarvisStyle : DEFAULT_STYLE);
/** The stored accent; a hand-edited bad one reads as the default. */
export const accentNow = (config) => accentOf(config?.accent) ?? DEFAULT_ACCENT;
/** Sets the style on config. False when it isn't one. */
export function setStyle(config, s) { if (!STYLES.some(([id]) => id === s)) return false; config.jarvisStyle = s; return true; }
/** Sets the accent on config. False when it isn't a colour. */
export function setAccent(config, c) { const a = accentOf(c); if (!a) return false; config.accent = a; return true; }
