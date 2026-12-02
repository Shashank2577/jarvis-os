// The orb style and the accent colour: what config stores (appearance.mjs), the colour ramp every drawing reads
// (showcase/jarvis/theme.js), which animation the orb plays for what Jarvis is doing (orb.js), and the wiring.
// Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { DEFAULT_ACCENT, THEMES, accentNow, accentOf, setAccent, setStyle, setTheme, styleOf, themeOf } from '../appearance.mjs';

const src = (p) => fs.readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8');

// --- config
assert.equal(styleOf({}), 'led', 'the original JARVIS stays the default; the orb is an addition');
assert.equal(styleOf({ jarvisStyle: 'orb' }), 'orb');
assert.equal(styleOf({ jarvisStyle: 'led' }), 'led');
assert.equal(styleOf({ jarvisStyle: 'neon' }), 'led', 'a hand-edited unknown style reads as the default');
// The theme: graphite unless chosen; terminal (the original) is still there.
assert.equal(themeOf({}), 'graphite');
assert.equal(themeOf({ theme: 'terminal' }), 'terminal');
assert.equal(themeOf({ theme: 'vaporwave' }), 'graphite');
assert.deepEqual(THEMES.map(([id]) => id), ['terminal', 'graphite', 'midnight', 'light']);
{ const c = {}; assert.equal(setTheme(c, 'light'), true); assert.equal(c.theme, 'light'); assert.equal(setTheme(c, 'x'), false); assert.equal(c.theme, 'light'); }
assert.equal(accentNow({ theme: 'terminal' }), DEFAULT_ACCENT);
assert.equal(accentNow({ theme: 'terminal', accent: 'red' }), DEFAULT_ACCENT);
assert.equal(accentNow({}), '#f2f5f7', 'the clean themes are white ink until a colour is picked');
assert.equal(accentNow({ accent: '#7CC8FF' }), '#7cc8ff');
assert.equal(accentOf(' #FF8AD1 '), '#ff8ad1');
for (const bad of ['#fff', 'ff8ad1', '#ff8ad1; x', 'url(x)', null, 7]) assert.equal(accentOf(bad), null, String(bad));
const cfg = {};
assert.equal(setStyle(cfg, 'led'), true); assert.equal(cfg.jarvisStyle, 'led');
assert.equal(setStyle(cfg, 'x'), false); assert.equal(cfg.jarvisStyle, 'led');
assert.equal(setAccent(cfg, '#7CC8FF'), true); assert.equal(cfg.accent, '#7cc8ff');
assert.equal(setAccent(cfg, 'javascript:1'), false); assert.equal(cfg.accent, '#7cc8ff');

// --- theme.js
const css = {};
const window = { Jarvis: {} };
const ctx = { window, Math, Set, URLSearchParams, console, parseInt, document: { documentElement: { style: { setProperty: (k, v) => { css[k] = v; } } } }, location: { search: '' } };
vm.runInNewContext(src('jarvis/theme.js'), ctx);
const T = window.Jarvis.theme;
assert.equal(T.accent, '#78ffe2');
assert.deepEqual(JSON.parse(JSON.stringify(T.pal)), [[4, 16, 18], [14, 92, 96], [40, 196, 184], [120, 255, 226], [230, 255, 250]], 'the default is the teal the app always had');
const held = T.pal[3]; let told = 0;
T.on(() => told++);
assert.equal(T.set('#ff8ad1'), true);
assert.equal(told, 1);
assert.deepEqual([...held], [255, 138, 209], 'the palette changes in place, so drawings holding it follow');
assert.equal(css['--jv-accent'], '#ff8ad1');
assert.equal(css['--jv-accent-rgb'], '255, 138, 209');
assert.equal(T.set('#ff8ad1'), false, 'the same colour again is no change');
assert.ok(T.pal[0].every((v) => v < 40) && T.pal[4].every((v) => v > 200), 'near black to near white');
T.set('#200000');
assert.equal(Math.max(...T.pal[3]), 150, 'a colour too dark to glow is lifted');
T.set('nonsense');
assert.equal(T.accent, '#78ffe2', 'anything that is not a colour is the default');
assert.deepEqual([...T.pal[3]], [120, 255, 226]);
assert.ok(T.PRESETS.length >= 6 && T.PRESETS.every(([c, n]) => /^#[0-9a-f]{6}$/.test(c) && n));

// --- orb.js, with the real engine
const octx = { window, Math, console, Object, Array, Number, Float32Array, Float64Array, Uint8Array, Map, Set, performance };
octx.globalThis = octx; octx.self = octx;
vm.runInNewContext(src('jarvis/orb-engine.js'), octx);
window.TOrbs ??= octx.TOrbs;
vm.runInNewContext(src('jarvis/orb.js'), octx);
const orb = window.Jarvis.orb;
assert.equal(orb.ready, true, 'the engine loaded');
const S = orb.stateOf;
assert.equal(S({ mode: 'listen', tool: 'run' }), 'listening', 'listening wins');
assert.equal(S({ mode: 'think', ink: true }), 'shaping');
assert.equal(S({ mode: 'think', tool: 'web' }), 'searching');
assert.equal(S({ mode: 'think', tool: 'run' }), 'working');
assert.equal(S({ mode: 'think', tool: 'something_new' }), 'connecting');
assert.equal(S({ mode: 'talk' }), 'composing');
assert.equal(S({ mode: 'think' }), 'solving');
assert.equal(S({}), 'breathing');
// It paints every state, at both sizes, without throwing, and draws something.
let drew = 0;
const g = new Proxy({}, { get: (t, k) => (k in t ? t[k] : k === 'createRadialGradient' ? () => ({ addColorStop() {} }) : () => { drew++; }), set: (t, k, v) => { t[k] = v; return true; } });
for (const st of [{}, { mode: 'listen', heard: 0.6 }, { mode: 'think' }, { mode: 'think', tool: 'web' }, { mode: 'talk', voice: 0.5 }, { ink: true }]) {
  for (const cursor of [false, true]) {
    const s = { t: 1, dt: 0.016, ...st };
    for (let i = 0; i < 3; i++) orb.paint(g, 100, 100, 40, s, { cursor, appear: i ? 1 : 0.5, pointer: [110, 100] });
    assert.ok(s.orb, 'keeps its own state on the kit state');
  }
}
assert.ok(drew > 100);
assert.ok(orb.reach(40, false) > 40 && orb.reach(40, true) >= 13);

// --- wiring
const side = src('tauri/sidecar/sidekick.mjs'), host = src('jarvis/host.js'), panel = src('panel/panel.js'), kit = src('jarvis/10-dither.js');
assert.match(side, /ui\(\{ kind: 'theme', style: styleOf\(config\), accent: accentNow\(config\), theme: themeOf\(config\) \}\)/);
assert.match(side, /id\.startsWith\('theme:'\)\) \{ if \(setTheme\(config, id\.slice\(6\)\)\)/);
assert.match(side, /id\.startsWith\('style:'\)\) \{ if \(setStyle\(config, id\.slice\(6\)\)\)/);
assert.match(side, /id\.startsWith\('accent:'\)\) \{ if \(setAccent\(config, id\.slice\(7\)\)\)/);
assert.match(side, /ui\(\{ kind: 'look', look: config\.look \?\? DEFAULT_LOOK \}\);\n\s+themeUi\(\);/, 'sent when the overlay loads');
assert.match(host, /m\.kind === 'theme'\) \{ Jarvis\.theme\?\.set\(m\.accent\);/);
assert.match(panel, /act\(`style:\$\{style\}`\)/, 'the Orb tile picks the style');
assert.match(panel, /act\(`theme:\$\{id\}`\)/);
assert.match(panel, /act\(`accent:\$\{c\}`\)/);
assert.match(kit, /look === 'jarvis' && style === 'orb'/, 'the orb is a style of the JARVIS look only');
for (const page of ['desktop.html', 'panel/index.html', 'onboarding/index.html']) {
  const h = src(page);
  for (const f of ['theme.js', 'orb-engine.js', 'orb.js']) assert.ok(h.includes(f), `${page} loads ${f}`);
  assert.ok(h.indexOf('theme.js') < h.indexOf('orb.js') && h.indexOf('orb-engine.js') < h.indexOf('orb.js'), `${page} order`);
}
assert.match(fs.readFileSync(new URL('../../../../THIRD_PARTY_NOTICES.md', import.meta.url), 'utf8'), /thinking-orbs/);

console.log('orbtheme ok');

// --- themes: graphite by default, the clean skin everywhere but terminal, and both sides agree on the list
assert.equal(T.name, 'graphite'); assert.equal(T.clean, true);
assert.equal(T.THEMES.map(([id]) => id).join(), THEMES.map(([id]) => id).join(), 'theme.js and appearance.mjs list the same themes');
{ let seen = 0; T.on(() => seen++);
  assert.equal(T.setTheme('terminal'), true); assert.equal(T.clean, false); assert.equal(T.GLASS, 'rgba(6,22,24,0.94)', 'terminal keeps the original glass');
  assert.equal(T.setTheme('terminal'), false);
  assert.equal(T.setTheme('nope'), true); assert.equal(T.name, 'graphite', 'an unknown theme is the default');
  assert.equal(seen, 2);
  T.setTheme('light'); assert.notEqual(css['--ui-accent'], T.ACC, 'on the light theme the page accent is darkened to read on white'); T.setTheme('graphite'); assert.equal(css['--ui-accent'], T.ACC); }
const themesCss = src('onboarding/themes.css');
for (const [id] of THEMES) if (id !== 'terminal') assert.match(themesCss, new RegExp(`\\[data-theme="${id}"\\]`), `themes.css styles ${id}`);
for (const page of ['panel/index.html', 'onboarding/index.html']) assert.match(src(page), /themes\.css/, `${page} loads the themes`);
assert.match(src('jarvis/host.js'), /Jarvis\.theme\?\.setTheme\(m\.theme\)/);
assert.match(src('jarvis/ink.js'), /const flock = orbStyle\(\) && !reduced\(\)/, 'bar charts gather from dots only with the orb');
assert.match(src('jarvis/ink.js'), /R\.orb\.flock\(spots\.length/, 'the dots come from the orb itself');
assert.match(src('jarvis/orb.js'), /flock\(n, at, o = \{\}\)/);
assert.match(src('jarvis/agent.js'), /k\.form !== 'cursor' && !k\.vector/, 'the orb keeps its body while it draws');
assert.equal(T.BUBBLE_TEXT, '#14161a', 'clean themes: light bubbles with dark words');
console.log('themes ok');

// --- the study's design, the rest: sans-serif bubbles, dotted strokes, every card from the orb, the spoken-words pill
{ const agentJs = src('jarvis/agent.js'), inkJs = src('jarvis/ink.js');
  assert.match(agentJs, /const wrapB = \(text, cols, kind\) => \(prop\(\) \? wrapPx\(/, 'clean themes wrap bubble text by measured width');
  assert.match(agentJs, /const pill = prop\(\) && k\.vector && R\.ink\?\.heard/, 'with the orb, your words go to the pill');
  assert.match(inkJs, /if \(CLEAN && orbStyle\(\)\) \{\n      const ds = /, 'strokes are lines of dots with the orb');
  assert.match(inkJs, /a card first appears as its dots/);
  // Every card's content is built from the orb's dots: read back off screen, flown to, then faded in under them.
  assert.match(inkJs, /const pts = thin\(sample\(99\), 520\);/, 'the content is sampled for dots');
  assert.match(inkJs, /if \(o\.build === false \|\| !orbStyle\(\) \|\| reduced\(\) \|\| !R\.orb\?\.flock\) return;/, 'only with the orb, and not with reduced motion');
  assert.match(inkJs, /await build\(\);/, 'a card waits for its dots');
  assert.match(inkJs, /if \(veil > 0\) inner\.call\(this, b, l, t, x, y \+ bar - this\.sy, t - this\.done\)/, 'hidden while they fly');
  assert.match(inkJs, /send\(thin\(sample\(t - this\.done\), 140\), 0\.5, 0\.12\)/, 'what is drawn later gets its dots too');
  assert.match(inkJs, /title: m\.title \|\| 'bars', build: false/, 'bars keep their own build');
  assert.match(inkJs, /if \(o\.feed !== false\) c\.feed = now\(\) \+ 9;/, 'a turning model is built once, not chased');
  assert.match(inkJs, /live: \(\) => !!view3d && !reduced\(\), feed: false/);
  assert.match(kit, /!plug\?\.calm\?\.\(\) && !orbOn\(\)\) \{/, 'no LED readout beside the orb');
  assert.match(src('jarvis/minis.js'), /if \(orbLook\(\)\) return miniOrb\(ctx, /, 'agents are small orbs with the orb');
  assert.match(src('jarvis/ask-bar.js'), /put\(R\.askBarPlace\(cursor, size, bounds\(\), orbArea\(\)\)\)/, 'the ask bar keeps off the orb');
  assert.match(kit, /get body\(\) \{ return orbOn\(\) && pres\.state !== 'hidden'/);
  assert.match(inkJs, /heard\(text\) \{/);
  assert.match(src('jarvis/glass.js'), /roundPath\(x, y, w, h, c, null\)/, 'clean bubbles have no tail'); }
console.log('study design ok');
