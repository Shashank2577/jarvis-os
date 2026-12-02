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
    // The whole look: 'terminal' is the LED-panel world the app started with (stepped corners, dot grid, mono type);
    // the others are plain and rounded. On screen (bubbles, cards) every theme but terminal draws the 'clean' skin.
    THEMES: [['terminal', 'Terminal'], ['graphite', 'Graphite'], ['midnight', 'Midnight'], ['light', 'Light']],
    DEFAULT_THEME: 'graphite',
    name: 'graphite',
    get clean() { return T.name !== 'terminal'; },
    // Glass, text and quiet text for things drawn on screen. They sit over anything, so they stay dark in every theme.
    get GLASS() { return T.name === 'terminal' ? 'rgba(6,22,24,0.94)' : T.name === 'midnight' ? 'rgba(13,16,28,0.94)' : 'rgba(20,21,24,0.94)'; },
    get TEXT() { return T.clean ? '#f2f3f5' : '#dcfff6'; },
    get DIM() { return T.clean ? '#9a9fa8' : '#8ab8b0'; },
    // Speech bubbles and tags: in the clean themes they are light with dark words, so what Jarvis says stands apart
    // from the dark cards it draws.
    get BUBBLE() { return T.clean ? 'rgba(241,243,245,0.97)' : T.GLASS; },
    get BUBBLE_TEXT() { return T.clean ? '#14161a' : T.TEXT; },
    get BUBBLE_DIM() { return T.clean ? '#5d646f' : T.DIM; },
    /** A rounded box as a Path2D (the clean skin's shape wherever the terminal skin steps its corners). */
    round(x, y, w, h, r = 10) {
      const p = new Path2D(), k = Math.max(0, Math.min(r, w / 2, h / 2));
      p.moveTo(x + k, y); p.arcTo(x + w, y, x + w, y + h, k); p.arcTo(x + w, y + h, x, y + h, k); p.arcTo(x, y + h, x, y, k); p.arcTo(x, y, x + w, y, k); p.closePath();
      return p;
    },
    /** Sets the theme by name (anything else is the default). True when it changed. */
    setTheme(name) {
      const next = T.THEMES.some(([id]) => id === name) ? name : T.DEFAULT_THEME;
      if (next === T.name) return false;
      T.name = next; fonts(); T.css();
      for (const f of subs) { try { f(T); } catch (e) { console.error('theme', e); } }
      return true;
    },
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
      document.documentElement.setAttribute?.('data-theme', T.name);
      // For pages (Settings, the guide): the accent as it reads on that theme's background. On the light theme it is
      // darkened until it can be text on white.
      const c = parse(T.accent) ?? parse(DEFAULT), light = T.name === 'light';
      const dark = (k) => { const m = Math.max(...c, 1), f = Math.min(1, (k * 255) / m); return hex(c.map((v) => Math.round(v * f * (0.55 + 0.45 * (v / m))))); };
      s.setProperty('--ui-accent', light ? dark(0.62) : T.ACC); s.setProperty('--ui-accent-hi', light ? dark(0.5) : T.HOT); s.setProperty('--ui-accent-lo', light ? dark(0.72) : T.MID);
      s.setProperty('--jv-accent', T.ACC); s.setProperty('--jv-accent-rgb', T.pal[3].join(', '));
      s.setProperty('--jv-hot', T.HOT); s.setProperty('--jv-mid', T.MID); s.setProperty('--jv-deep', T.DEEP);
    },
  });
  // The overlay's few HTML pieces (the ask bar, the agent's home and its side panel) style themselves as LED panels.
  // In the clean themes this sheet rounds them and takes the tint and the mono type away.
  const SKIN = `
:root:not([data-theme="terminal"]) :is(.ah, .ahs, .rp, .ab) { --bg: #17181b; --panel: #1f2125; --ink: #f2f3f5; --ink-2: #c5c9d0; --ink-3: #969ca6; --line: #2f3238; --line-hi: #40444c; --line-hot: #5c626d;
  clip-path: none; border-radius: 12px; padding: 1px; background: rgba(255, 255, 255, .14); font-family: "Jarvis UI", system-ui, sans-serif; font-stretch: normal; letter-spacing: 0; }
:root:not([data-theme="terminal"]) :is(.ah, .ahs, .rp, .ab) :not(pre, code, pre *) { font-family: inherit; font-stretch: normal; }
:root:not([data-theme="terminal"]) :is(.ah-in, .ahs-in, .rp-in, .ab-in) { clip-path: none; border-radius: 11px; background: rgba(20, 21, 24, .97); }
:root[data-theme="midnight"] :is(.ah-in, .ahs-in, .rp-in, .ab-in) { background: rgba(13, 16, 28, .97); }
:root:not([data-theme="terminal"]) :is(.ah-chip, .ahs-chip) { clip-path: none; border-radius: 7px; background: #26282d; }
:root:not([data-theme="terminal"]) :is(.ah-chip.yes) { background: var(--accent); }
:root:not([data-theme="terminal"]) :is(.ah-dot, .rp-dot, .ab-mark) { border-radius: 50%; box-shadow: none; }`;
  if (typeof document !== 'undefined' && document.head) document.head.appendChild(Object.assign(document.createElement('style'), { textContent: SKIN }));
  // Canvas text names "Jarvis UI" and "Jarvis Display" first. In the terminal theme nothing has those names, so the
  // mono and LED fonts after them are used; the clean skin registers them as the computer's own sans-serif.
  const FACES = [];
  function fonts() {
    if (typeof FontFace === 'undefined' || typeof document === 'undefined' || !document.fonts) return;
    for (const f of FACES.splice(0)) document.fonts.delete(f);
    if (!T.clean) return;
    const names = ['Helvetica Neue', 'Segoe UI', 'Inter', 'Noto Sans', 'DejaVu Sans', 'Liberation Sans', 'Arial'];
    const src = (suffix) => names.flatMap((n) => (suffix ? [`local("${n} ${suffix}")`, `local("${n.replace(/ /g, '')}-${suffix}")`] : [`local("${n}")`])).join(', ');
    for (const fam of ['Jarvis UI', 'Jarvis Display']) {
      for (const [weight, suffix] of [['100 599', ''], ['600 900', 'Bold']]) {
        try { const f = new FontFace(fam, src(suffix), { weight }); FACES.push(f); document.fonts.add(f); f.load().catch(() => {}); } catch { /* no such font here: the next family is used */ }
      }
    }
  }
  // ?theme=graphite and ?accent=7cc8ff on a page's address, for trying a colour in a browser.
  const q = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('accent') : null;
  if (q) T.set(`#${q.replace(/^#/, '')}`);
  const qt = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('theme') : null;
  if (qt && T.THEMES.some(([id]) => id === qt)) T.name = qt;
  fonts(); T.css();
})();
