// The accent colour, in one place. Everything that glows (the orb, the LED looks, bubbles' edges, tags, charts, the
// pen) reads it from here, so Settings > Appearance > Colour changes them together. The default is the teal the app
// has always had, level for level; any other colour gets the same five-step ramp built from it:
//   pal[0] near black, tinted · pal[1] deep · pal[2] mid · pal[3] the accent · pal[4] near white, tinted
// pal's arrays are changed in place, so a drawing that holds them (the LED kit) follows without being told.
(() => {
  const R = window.Jarvis;
  const DEFAULT = '#78ffe2';
  const BASE = [[4, 16, 18], [14, 92, 96], [40, 196, 184], [120, 255, 226], [230, 255, 250]];
  const hex = (c) => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
  // '#rrggbb' → [r, g, b], or null for anything else.
  const parse = (s) => (typeof s === 'string' && /^#[0-9a-f]{6}$/i.test(s) ? [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16)) : null);
  // A colour too dark to glow on a dark bubble is lifted until its strongest channel is bright enough.
  const lift = (c) => { const m = Math.max(...c); return m >= 150 ? c : m === 0 ? [150, 150, 150] : c.map((v) => Math.round((v * 150) / m)); };
  const ramp = (c) => [mix([0, 0, 0], c, 0.09), mix([0, 0, 0], c, 0.42), mix([0, 0, 0], c, 0.8), c, mix(c, [255, 255, 255], 0.82)];
  const subs = new Set();
  const T = (R.theme = {
    DEFAULT,
    // What Settings offers; any '#rrggbb' works.
    PRESETS: [['#78ffe2', 'Teal'], ['#7cc8ff', 'Sky'], ['#8f9bff', 'Indigo'], ['#c79bff', 'Violet'], ['#ff8ad1', 'Pink'], ['#ff8a7a', 'Coral'], ['#ffcf5c', 'Amber'], ['#b6f36b', 'Lime'], ['#f2f5f7', 'White']],
    accent: DEFAULT,
    pal: BASE.map((c) => c.slice()),
    get ACC() { return hex(T.pal[3]); }, get HOT() { return hex(T.pal[4]); }, get MID() { return hex(T.pal[2]); }, get DEEP() { return hex(T.pal[1]); },
    rgba: (a = 1, level = 3) => `rgba(${T.pal[level].join(',')},${a})`,
    parse, ramp,
    /** Sets the accent ('#rrggbb'; anything else is the default). True when it changed. */
    set(color) {
      const c = parse(color), next = c ? hex(lift(c)) : DEFAULT;
      if (next === T.accent) return false;
      T.accent = next;
      const pal = next === DEFAULT ? BASE : ramp(parse(next));
      T.pal.forEach((p, i) => { p[0] = pal[i][0]; p[1] = pal[i][1]; p[2] = pal[i][2]; });
      T.css();
      for (const f of subs) { try { f(T); } catch (e) { console.error('theme', e); } }
      return true;
    },
    /** f(theme) runs on every change. Returns the theme. */
    on(f) { subs.add(f); return T; },
    // The same colours for stylesheets: --jv-accent and friends on the page's root.
    css() {
      const s = typeof document !== 'undefined' ? document.documentElement?.style : null;
      if (!s) return;
      s.setProperty('--jv-accent', T.ACC); s.setProperty('--jv-accent-rgb', T.pal[3].join(', '));
      s.setProperty('--jv-hot', T.HOT); s.setProperty('--jv-mid', T.MID); s.setProperty('--jv-deep', T.DEEP);
    },
  });
  // ?accent=7cc8ff on a page's address, for trying a colour in a browser.
  const q = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('accent') : null;
  if (q) T.set(`#${q.replace(/^#/, '')}`);
})();
