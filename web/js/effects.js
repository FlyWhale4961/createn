// CreaTEN: the effects of the window version (createn_ui.pyw), for the page.
//   Backdrop   – faint digits and operators drifting upwards behind everything (Backdrop)
//   Particles  – the burst when a 10 is made (burst / the particle part of tick)
//   fly        – a card travelling across the page (fly / fly_in)
//   floatLabel – "+1P" / "+5秒" rising and fading (float_label)
//   dangerTarget, comboBadge, mix – the plain rules behind the danger tint, the combo badge and colours.
// The plain rules also load in Node.js for the tests; the parts that draw need a browser.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CreaTEN = Object.assign(root.CreaTEN || {}, api);
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const COLORS = {
    INK: "#192e38",
    PAPER: "#f6f3e8",
    MINT: "#a8ead2",
    GOLD: "#ffc86a",
    AMBER: "#c47f00",
    DANGER: "#ff7777",
    WINE: "#5a1c2a",
    PICK: "#ff9f7a",
  };

  // Which effects are on (EFFECTS in createn_ui.pyw).
  const EFFECTS = { backdrop: true, dangerTint: true, particles: true, cardMotion: true };

  // Blend two #rrggbb colours; t=0 gives a, t=1 gives b.
  function mix(a, b, t) {
    t = Math.max(0, Math.min(1, t));
    let out = "#";
    for (const i of [1, 3, 5]) {
      const x = parseInt(a.slice(i, i + 2), 16);
      const y = parseInt(b.slice(i, i + 2), 16);
      out += Math.round(x + (y - x) * t).toString(16).padStart(2, "0");
    }
    return out;
  }

  // 0 = calm, 1 = the stack is full or the clock is about to run out (danger_target).
  function dangerTarget({ stackLeft, remaining = null }) {
    let level = stackLeft <= 0 ? 1 : stackLeft === 1 ? 0.4 : 0;
    if (remaining !== null && remaining <= 10) {
      level = Math.max(level, 0.5 + (0.5 * (10 - Math.max(0, remaining))) / 10);
    }
    return level;
  }

  // The combo badge under the points (draw_combo), or null when there is no combo to show.
  // Each draw without a 10 empties one step of the gauge; with one step left it turns red.
  function comboBadge({ combo, since, window = 2, double = 0 }) {
    if (!(combo > 0 && since < window)) return null;
    const last = since === window - 1;
    const bonus = combo * (double ? 2 : 1); // the next 10 adds コンボ！ +combo
    return {
      head: `コンボ ×${combo}`,
      note: last ? "次のドローで終了" : `次の10で +${bonus}P`,
      compactHead: `コンボ×${combo}`,
      compactNote: last ? "次で終了" : `+${bonus}P`,
      steps: window,
      lit: window - since,
      last,
    };
  }

  const easeOutCubic = (t) => 1 - (1 - t) ** 3;

  // ---------- drawing (browser only) ----------

  // A canvas that matches its element's size on screen, sharp on high-density screens.
  function fitCanvas(canvas) {
    const ratio = Math.min(2, (typeof devicePixelRatio === "number" && devicePixelRatio) || 1);
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    const context = canvas.getContext("2d");
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    return { context, width, height };
  }

  class Backdrop {
    constructor(canvas, { count = 30, random = Math.random } = {}) {
      this.canvas = canvas;
      this.items = [];
      // { symbols, share }: that share of the floating symbols show one of these instead while it is set
      // (a boss's letter in its fight, the special operators in マスマティクス).
      this.alt = null;
      // Stars for a night sky (a boss fight): small, dim, each twinkling at its own pace.
      this.stars = Array.from({ length: 110 }, () => ({ x: random(), y: random(), r: 0.5 + random() * 1.1,
                                                        pace: 0.6 + random() * 1.4, phase: random() * Math.PI * 2 }));
      this.clock = 0;
      const symbols = "0123456789+−×÷";
      const sizes = [20, 26, 34, 44, 58, 76];
      for (let i = 0; i < count; i++) {
        const size = sizes[Math.floor(random() * sizes.length)];
        // Bigger symbols are "closer": they move faster and are a little brighter.
        this.items.push({
          text: symbols[Math.floor(random() * symbols.length)],
          size: size * 1.33, // the window version's sizes are points
          angle: ((random() * 50 - 25) * Math.PI) / 180,
          x: random(),
          y: random(),
          vy: 5 + size * 0.22,
          vx: random() * 10 - 5,
          tone: 0.07 + (size / 76) * 0.1,
          roll: (i * 0.618034) % 1, // spread evenly: whether this one takes an alternative symbol
          pick: i,
        });
      }
    }

    // night: { frenzy } for the stars of a night sky behind the symbols (a boss fight), or null.
    step(dt, background, kick, random = Math.random, night = null) {
      const { context, width, height } = fitCanvas(this.canvas);
      context.clearRect(0, 0, width, height);
      if (!width || !height) return;
      this.clock += dt;
      if (night) {
        const quick = night.frenzy ? 3 : 1; // (they twinkle faster in a frenzy)
        for (const star of this.stars) {
          context.globalAlpha = (night.frenzy ? 0.24 : 0.18) + 0.32 * (0.5 + 0.5 * Math.sin(this.clock * star.pace * quick + star.phase));
          context.fillStyle = night.frenzy ? "#ffb3a8" : "#c9d3ee"; // (reddened in a frenzy)
          context.beginPath(); context.arc(star.x * width, star.y * height, star.r, 0, Math.PI * 2); context.fill();
        }
        context.globalAlpha = 1;
      }
      const speed = 1 + 4 * kick;
      context.textAlign = "center";
      context.textBaseline = "middle";
      for (const item of this.items) {
        item.y -= (item.vy * speed * dt) / height;
        item.x += (item.vx * dt) / width;
        if (item.y < -0.08) {
          item.y = 1.08;
          item.x = random();
        }
        context.save();
        context.translate((((item.x % 1) + 1) % 1) * width, item.y * height);
        context.rotate(-item.angle);
        context.font = `700 ${item.size}px Consolas, Menlo, monospace`;
        // A made 10 gives the symbols a golden glint.
        // (at night the symbols take a pale moonlight colour; reddish in a frenzy)
        const light = night ? (night.frenzy ? "#f0c4c8" : "#c9d4f2") : COLORS.PAPER;
        context.fillStyle = mix(mix(background, light, item.tone * (night ? 1.15 : 1)), COLORS.GOLD, kick * 0.45);
        const alt = this.alt && item.roll < this.alt.share ? this.alt.symbols[item.pick % this.alt.symbols.length] : null;
        context.fillText(alt || item.text, 0, 0);
        context.restore();
      }
    }
  }

  class Particles {
    constructor(canvas) {
      this.canvas = canvas;
      this.items = [];
    }

    // Coordinates are in the canvas's own pixels (from its top-left corner).
    burst(x, y, count, power = 1, random = Math.random) {
      if (!EFFECTS.particles) return;
      const colors = [COLORS.GOLD, COLORS.AMBER, COLORS.MINT, COLORS.PICK, "#6fc7ae", COLORS.INK];
      for (let i = 0; i < count; i++) {
        const angle = random() * Math.PI * 2;
        const speed = (90 + random() * 290) * power;
        this.items.push({
          x, y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 120 * power,
          size: 5 + random() * 8,
          round: random() < 0.5,
          color: colors[Math.floor(random() * colors.length)],
          age: 0,
          life: 0.6 + random() * 0.5,
        });
      }
    }

    get active() {
      return this.items.length > 0;
    }

    clear() {
      this.items = [];
      const { context, width, height } = fitCanvas(this.canvas);
      context.clearRect(0, 0, width, height);
    }

    // background: what the particles fade into (the paper, or gold while it flashes).
    step(dt, background = COLORS.PAPER) {
      const { context, width, height } = fitCanvas(this.canvas);
      context.clearRect(0, 0, width, height);
      this.items = this.items.filter((p) => {
        p.age += dt;
        const t = p.age / p.life;
        if (t >= 1) return false;
        p.vy += 620 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        const size = p.size * (1 - 0.6 * t);
        context.fillStyle = mix(p.color, background, t * t); // fall, shrink and fade into the paper
        if (p.round) {
          context.beginPath();
          context.arc(p.x + size / 2, p.y + size / 2, size / 2, 0, Math.PI * 2);
          context.fill();
        } else {
          context.fillRect(p.x, p.y, size, size);
        }
        return true;
      });
    }
  }

  // Move a copy of `from` (an element) across the page so its centre ends at `to` ({x, y}, page pixels).
  // It starts over `from`, or centred on `origin` when given. Resolves when it lands.
  // The copy passes over everything.
  function fly(from, to, { duration = 220, size = null, origin = null } = {}) {
    if (!EFFECTS.cardMotion || !from) return Promise.resolve();
    const own = from.getBoundingClientRect();
    const box = origin
      ? { left: origin.x - own.width / 2, top: origin.y - own.height / 2, width: own.width, height: own.height }
      : own;
    const ghost = from.cloneNode(true);
    ghost.classList.remove("picked", "matched", "arriving", "gone");
    ghost.classList.add("flying");
    // Custom properties such as the card size come from the card's place on the page: carry them along.
    const cardFont = getComputedStyle(from).getPropertyValue("--card-font");
    if (cardFont) ghost.style.setProperty("--card-font", cardFont);
    const width = size ? size.width : box.width;
    const height = size ? size.height : box.height;
    Object.assign(ghost.style, {
      position: "fixed",
      left: `${box.left + box.width / 2 - width / 2}px`,
      top: `${box.top + box.height / 2 - height / 2}px`,
      width: `${width}px`,
      height: `${height}px`,
      margin: "0",
      zIndex: "50",
      pointerEvents: "none",
    });
    document.body.append(ghost);
    const dx = to.x - (box.left + box.width / 2);
    const dy = to.y - (box.top + box.height / 2);
    const animation = ghost.animate(
      [{ transform: "translate(0, 0)" }, { transform: `translate(${dx}px, ${dy}px)` }],
      { duration, easing: "cubic-bezier(0.33, 1, 0.68, 1)", fill: "forwards" }
    );
    return animation.finished.catch(() => {}).then(() => ghost.remove());
  }

  // "+1P" / "+5秒": rises from (x, y) (page pixels, bottom-left of the text) and fades out.
  const recentFloats = [];
  function floatLabel(text, x, y, color) {
    const now = performance.now();
    while (recentFloats.length && now - recentFloats[0].at > 350) recentFloats.shift();
    // Two at the same spot within a moment start a little apart, so both stay readable.
    const shift = recentFloats.filter((f) => Math.abs(f.x - x) < 1).length * 16;
    recentFloats.push({ x, at: now });
    const label = document.createElement("div");
    label.className = "float";
    label.textContent = text;
    label.style.color = color;
    label.style.left = `${x + shift}px`;
    label.style.top = `${y}px`;
    document.body.append(label);
    const animation = label.animate(
      [
        { transform: "translate(0, -100%)", opacity: 1, offset: 0 },
        { opacity: 1, offset: 0.35 },
        { transform: "translate(0, calc(-100% - 64px))", opacity: 0, offset: 1 },
      ],
      { duration: 1400, easing: "cubic-bezier(0.33, 1, 0.68, 1)", fill: "forwards" }
    );
    animation.finished.catch(() => {}).then(() => label.remove());
  }

  // A short grow-and-shrink, as the window version does with font sizes (animate_points, pulse_clock).
  function pulse(element, { peak = 1.32, color = null, duration = 180 } = {}) {
    if (!element) return Promise.resolve();
    const base = getComputedStyle(element).color;
    const frames = [1, 1 + (peak - 1) * 0.55, peak, 1 + (peak - 1) * 0.65, 1 + (peak - 1) * 0.3, 1].map(
      (scale, index) => {
        const frame = { transform: `scale(${scale})` };
        if (color) frame.color = index >= 1 && index <= 3 ? color : base;
        return frame;
      }
    );
    const animation = element.animate(frames, { duration, easing: "linear" });
    return animation.finished.catch(() => {});
  }

  return { COLORS, EFFECTS, mix, dangerTarget, comboBadge, easeOutCubic, Backdrop, Particles, fly, floatLabel, pulse };
});
