// The orb: JARVIS drawn as a cloud of dots that moves the way it's thinking (the thinking-orbs engine, orb-engine.js:
// MIT, by Jakub Antalik). Smooth and drawn straight onto the canvas, not on the LED grid. 10-dither.js calls paint()
// when the look is JARVIS and the style is 'orb'; everything else about the sidekick (following, bubbles, tags, tools,
// sizes) is unchanged.
//
// What it's doing picks the animation, and one fades into the next:
//   waiting → breathing (a ring)        listening → a wave that rises with your voice
//   thinking → solving (a turning cube) reading the screen, files, the web → searching (a globe)
//   running or writing → working (orbits)   another tool → connecting (a web)
//   drawing a card or chart → shaping   speaking → composing (a ribbon that swells with its voice)
// The colour is the accent (theme.js). The dots lean away from the pointer when it comes close, gather from a scatter
// when it appears, and scatter when it goes.
(() => {
  const R = window.Jarvis, T = window.TOrbs;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const hash = (i, s) => { const x = Math.sin(i * 127.1 + s * 311.7) * 43758.5453; return x - Math.floor(x); };
  const FADE = 0.35; // seconds from one animation to the next
  const TOOLS = { look: 'searching', screenshot: 'searching', read: 'searching', web: 'searching', run: 'working', write: 'working' };
  const presets = {};
  const preset = (state, small) => (presets[state + small] ??= T.resolvePreset(state, small ? 20 : 64));

  /** The animation for what it's doing. st: the kit's state (mode, tool, ink, act, sleepy). */
  const stateOf = (st) => {
    if (st.mode === 'listen') return 'listening';
    if (st.ink) return 'shaping';
    if (st.tool) return TOOLS[st.tool] ?? 'connecting';
    if (st.mode === 'talk') return 'composing';
    if (st.mode === 'think') return 'solving';
    if (st.act === 'hype' || st.act === 'motivate') return 'working';
    return 'breathing';
  };

  // One animation's dots. fx: { scatter 0..1, repel: [x, y, radius, push], grow: dot size, jitter: px }.
  function dots(ctx, cx, cy, size, state, clock, alpha, fx, ink, hot) {
    if (alpha <= 0.01) return;
    const p = preset(state, size <= 30);
    const f = T.MODE_FRAMES[p.mode](size, clock * p.speed, p.opts);
    const ox = cx - size / 2, oy = cy - size / 2, sc = fx.scatter, rp = fx.repel;
    ctx.fillStyle = ink; ctx.strokeStyle = ink;
    for (const l of f.lines) {
      ctx.globalAlpha = Math.min(1, alpha * (l.a ?? 1) * (0.4 + 0.6 * (1 - clamp(l.white, 0, 1))) * (1 - sc));
      ctx.lineWidth = l.w; ctx.beginPath(); ctx.moveTo(ox + l.x1, oy + l.y1); ctx.lineTo(ox + l.x2, oy + l.y2); ctx.stroke();
    }
    let i = 0;
    for (const d of f.dots) {
      i++;
      let x = ox + d.x, y = oy + d.y;
      if (sc > 0) {
        const dx = x - cx, dy = y - cy, h = hash(i, 1);
        const a = Math.atan2(dy, dx) + (h - 0.5) * 1.8 * sc, m = Math.hypot(dx, dy) * (1 + sc * (1.2 + 3.2 * h));
        x = cx + Math.cos(a) * m; y = cy + Math.sin(a) * m;
      }
      if (rp) {
        const dx = x - rp[0], dy = y - rp[1], dd = Math.hypot(dx, dy);
        if (dd < rp[2] && dd > 0.01) { const k = 1 - dd / rp[2]; x += (dx / dd) * k * k * rp[3]; y += (dy / dd) * k * k * rp[3]; }
      }
      if (fx.jitter) { x += (hash(i, clock) - 0.5) * fx.jitter; y += (hash(i, clock + 7) - 0.5) * fx.jitter; }
      // Every dot is lit: the far ones at about half, the near ones in full with a halo and a near-white core.
      const lit = 1 - clamp(d.white, 0, 1), a = Math.min(1, alpha * (d.a ?? 1) * (0.45 + 0.55 * lit) * (1 - sc)), r = d.r * fx.grow;
      if (lit > 0.35 && !fx.small) { ctx.globalAlpha = a * 0.2 * lit; ctx.beginPath(); ctx.arc(x, y, r * 2.7, 0, 6.2832); ctx.fill(); }
      ctx.globalAlpha = a; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.2832); ctx.fill();
      if (lit > 0.6 && hot) { ctx.fillStyle = hot; ctx.globalAlpha = a * (lit - 0.6) * 2; ctx.beginPath(); ctx.arc(x, y, r * 0.6, 0, 6.2832); ctx.fill(); ctx.fillStyle = ink; }
    }
  }

  R.orb = {
    ready: !!T?.MODE_FRAMES,
    stateOf,
    /** How far the picture reaches from the centre, in px, for a body of radius rad (the halo included). */
    reach: (rad, cursor) => (cursor ? 26 : rad * 1.8),
    /**
     * Paints the orb centred on (cx, cy). rad: the body's radius in px. st: the kit's state; it keeps the orb's own
     * (which animation, how far the fade is) on st.orb. o: { cursor: the small form, appear: 0 gone .. 1 here,
     * pointer: [x, y] or null }.
     */
    paint(ctx, cx, cy, rad, st, o = {}) {
      if (!this.ready) return;
      const th = R.theme, appear = clamp(o.appear ?? 1, 0, 1);
      if (appear <= 0.01) return;
      const size = o.cursor ? 26 : rad * 2.15;
      const me = (st.orb ??= { state: stateOf(st), prev: null, fade: 1, clock: 0 });
      const dt = Math.min(0.1, st.dt ?? 0.016), sleepy = st.sleepy > 0.5;
      const want = stateOf(st);
      if (want !== me.state) { me.prev = me.state; me.state = want; me.fade = 0; }
      me.fade = Math.min(1, me.fade + dt / FADE);
      me.clock += dt * (sleepy ? 0.35 : st.act === 'hype' ? 1.8 : 1);
      // Its voice (or yours, while it listens) swells it; a bounce squashes it; anger shakes it.
      const voice = st.mode === 'talk' ? (st.voice ?? 0.35 + 0.3 * Math.abs(Math.sin(st.t * 9))) : st.mode === 'listen' ? (st.heard ?? 0.3) : 0;
      const pulse = 1 + 0.07 * clamp(voice, 0, 1) + (st.mode ? 0 : 0.015 * Math.sin(st.t * 1.4));
      const angry = st.feel === 'angry' || st.feel === 'shout' || st.act === 'upset';
      const ease = appear * appear * (3 - 2 * appear);
      const fx = { scatter: 1 - ease, repel: null, grow: 1.22 + 0.45 * clamp(voice, 0, 1), jitter: angry ? size * 0.03 : 0, small: !!o.cursor };
      if (o.pointer && !o.cursor) fx.repel = [o.pointer[0], o.pointer[1], size * 0.62, size * 0.16];
      // It leans a little toward what it's looking at.
      const lx = cx + (st.look?.[0] ?? 0) * size * 0.035, ly = cy + (st.look?.[1] ?? 0) * size * 0.035;
      ctx.save();
      // A soft dark backing so the dots read on any wallpaper, and the accent's glow over it.
      if (!o.cursor) {
        const g = ctx.createRadialGradient(lx, ly, size * 0.08, lx, ly, size * 0.8);
        g.addColorStop(0, th ? th.rgba(0.5 * ease, 0) : `rgba(4,16,18,${0.5 * ease})`);
        g.addColorStop(0.62, th ? th.rgba(0.32 * ease, 0) : `rgba(4,16,18,${0.32 * ease})`);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(lx, ly, size * 0.8, 0, 6.2832); ctx.fill();
        const glow = ctx.createRadialGradient(lx, ly, 0, lx, ly, size * 0.78);
        glow.addColorStop(0, th ? th.rgba((0.34 + 0.2 * clamp(voice, 0, 1)) * ease) : 'rgba(120,255,226,0.34)');
        glow.addColorStop(0.5, th ? th.rgba((0.13 + 0.08 * clamp(voice, 0, 1)) * ease) : 'rgba(120,255,226,0.13)');
        glow.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(lx, ly, size * 0.78, 0, 6.2832); ctx.fill();
        ctx.globalCompositeOperation = 'source-over';
      }
      ctx.translate(lx, ly); ctx.scale(pulse * (1 + (st.sq ?? 0) * 0.05), pulse * (1 - (st.sq ?? 0) * 0.04)); ctx.translate(-lx, -ly);
      const ink = th?.ACC ?? '#78ffe2', hot = th?.HOT ?? '#e6fffa', a = (sleepy ? 0.6 : 1) * appear;
      ctx.globalCompositeOperation = 'lighter';
      if (me.prev && me.fade < 1) dots(ctx, lx, ly, size, me.prev, me.clock, a * (1 - me.fade), fx, ink, hot);
      dots(ctx, lx, ly, size, me.state, me.clock, a * me.fade, fx, ink, hot);
      ctx.restore();
    },
  };
})();
