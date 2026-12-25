// CreaTEN: 約束の理が示されたときの演出 (2026-12-26): the temple's great door. Its seal of ten points (the
// tetractys) blinks at this temple's point; the 10 made is drawn into it and it turns red (the heart); sparks
// fly to the other nine; the points leave the seal and become the boss's constellation (CONSTELLATIONS: placed
// by the owner with the constellation editor), joined step by step from the heart outwards; a flash, the emblem;
// the door opens down the middle, splitting it, with the boss dimly seen inside; 「約束の理は示された」.
// Drawn on a canvas over the page. Times below are at speed 1; it is played at 0.5 (as the owner chose).
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CreaTEN = Object.assign(root.CreaTEN || {}, api);
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // Per boss (its temple's digit): ten points in the emblem's 100 x 130 units, the heart first, and the lines
  // [from, to, step] (a line is drawn from its first point; the lines of one step together).
  const CONSTELLATIONS = {"0":{"points":[[50,60],[41.8,97.8],[50.8,20.3],[17.5,62.3],[76.3,33.6],[79.8,78.1],[24,88.6],[25,32.8],[81.5,58.3],[60.5,97.6]],"links":[[9,1,5],[7,2,9],[6,3,7],[4,8,2],[8,5,3],[1,6,6],[3,7,8],[5,9,4],[2,4,1]]},
    "1":{"points":[[51,71],[9,101],[93,101],[51,25],[17.8,100.8],[81.8,101.8],[27.5,74.8],[70.5,68.1],[73,99],[27.2,100.8]],"links":[[0,7,1],[0,6,1],[7,3,2],[6,3,2],[6,4,2],[7,5,2],[4,1,3],[4,9,3],[5,8,3],[5,2,3]]},
    "2":{"points":[[50,58],[62,98.8],[27.5,22.3],[85,70.6],[77,42.1],[82.8,92.3],[66.3,57.1],[26.5,99.6],[28,55.8],[58.5,23.6]],"links":[[7,1,3],[2,9,4],[5,3,5],[9,4,5],[1,5,4],[0,8,1],[8,2,2],[8,7,2],[3,6,6],[6,0,7],[4,6,6]]},
    "3":{"points":[[32,62],[85,21],[33.8,93.3],[19,101],[30.8,23.8],[45,99],[33,39],[29,75.8],[60,23.6],[85,37]],"links":[[8,1,4],[0,6,1],[0,7,1],[4,8,3],[1,9,5],[6,4,2],[7,2,2],[2,5,3],[2,3,3]]},
    "4":{"points":[[50,97],[51,25],[31,61],[11,101],[89,101],[69,63],[21,83],[79,83],[39,43],[61,45]],"links":[[0,4,1],[0,3,1],[3,6,2],[6,2,3],[2,8,4],[8,1,5],[4,7,2],[7,5,3],[5,9,4],[9,1,5]]},
    "5":{"points":[[28,60],[85,99],[83,21],[17,19],[17,99],[65,57],[51,95],[49,25],[29,37],[29,81]],"links":[[6,1,4],[7,2,4],[8,3,2],[9,4,2],[0,5,1],[4,6,3],[3,7,3],[0,8,1],[0,9,1]]},
    "6":{"points":[[17,60],[87,31],[71,101],[43,19],[29,101],[51,85],[21,35],[25,79],[69,21],[45,99]],"links":[[8,1,4],[9,2,4],[6,3,2],[9,4,4],[7,5,2],[0,6,1],[0,7,1],[3,8,3],[5,9,3]]},
    "7":{"points":[[50,61],[15,21],[87,99],[79,21],[19,99],[53,95],[47,25],[65,41],[35,79],[71,95]],"links":[[6,1,4],[9,2,5],[7,3,2],[8,4,2],[4,5,3],[3,6,3],[0,7,1],[0,8,1],[5,9,4]]},
    "8":{"points":[[50,60],[11,19],[89,19],[11,99],[89,99],[21,49],[79,49],[23,75],[77,75],[33,21]],"links":[[6,2,3],[7,3,2],[8,4,2],[7,5,2],[8,6,2],[0,7,1],[0,8,1],[5,9,3],[5,1,3]]},
    "9":{"points":[[50,60],[49,21],[38.3,96.6],[17,59],[78.5,81.1],[62.3,97.6],[27,35],[21.8,83.1],[83,59.6],[74,38.3]],"links":[[0,3,1],[0,8,1],[3,6,2],[3,7,2],[8,9,2],[8,4,2],[7,2,3],[4,5,3],[9,1,3],[6,1,3],[2,5,4]]}};

  const W = 420, H = 560;
  const GOLD = "#e6c36a", INK = "#e8e3d4", BG = "#171c2b";
  const T5 = { cx: 210, cy: 300, sealR: 92, doorL: 95, doorR: 325, top: 128, bottom: 468 };
  const EM5 = { w: 176, h: 229, x: 210 - 88, y: 300 - 118 }; // the emblem on the door (and its constellation)

  const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
  const seg = (t, a, b) => clamp((t - a) / (b - a));
  const ease = (x) => 1 - Math.pow(1 - x, 3);
  const easeIn = (x) => x * x * x;
  const easeIO = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
  const lerp = (a, b, x) => a + (b - a) * x;

  function tetractys(cx, cy, gap) {
    const pts = [];
    const rows = [[0], [1, 2], [3, 4, 5], [6, 7, 8, 9]];
    rows.forEach((row, r) => row.forEach((_, i) => pts.push([cx + (i - (row.length - 1) / 2) * gap, cy + (r - 1.5) * gap * 0.9])));
    return pts;
  }

  // Smooth noise (−1..1) that never repeats: for the braziers' flames.
  function noise(x) {
    const i = Math.floor(x), f = x - i;
    const h = (n) => { const v = Math.sin(n * 127.1 + 311.7) * 43758.5453; return (v - Math.floor(v)) * 2 - 1; };
    const u = f * f * (3 - 2 * f);
    return h(i) * (1 - u) + h(i + 1) * u;
  }
  const flicker = (x) => noise(x) * 0.6 + noise(x * 2.3 + 17) * 0.3 + noise(x * 5.1 + 41) * 0.1;

  function emblemImage(svg, body, accent, bg) {
    const text = svg.replace(/currentColor/g, body)
      .replace(/var\(--boss-gold,\s*#[0-9a-fA-F]+\)/g, accent)
      .replace(/var\(--boss-bg,\s*#[0-9a-fA-F]+\)/g, bg);
    const img = new Image();
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(text);
    return img;
  }

  // The timeline (seconds at speed 1); the lines take longer for a constellation of more steps. Where a sound
  // sets the length, it is given in real seconds (sec(): at the speed it is played at): the points' shake
  // (temple_dotshake, 1.04 s), their move (temple_dotmove: the last one lands at 4.68 s), the flash (temple_flash:
  // bright at 0.6 s, clearing for 3.5 s), the door (temple_opening: it opens for 9.2 s and stops with a thud).
  function timeline(steps, speed = 0.5) {
    const sec = (s) => s * speed;
    const T = { absorb: 0.9, red: 1.5, burst: 2.4, shake: 3.9 }; // (absorb..red: the 10 flies into the point)
    T.moveFrom = T.shake + sec(1.04);
    T.moveTo = T.moveFrom + sec(4.68) - 0.24; // (the points set off 0.03 apart: the last lands 0.24 later)
    T.plot = T.moveTo + 0.24;
    T.linkFrom = T.plot + 0.3;
    T.linkTo = T.linkFrom + Math.max(1.1, steps * 0.32);
    T.flash = T.linkTo + 0.5; // the light at its brightest
    T.flashSound = T.flash - sec(0.6);
    T.flashClear = sec(3.5);
    T.openFrom = T.flash + 0.5;
    T.openTo = T.openFrom + sec(9.2);
    T.words = T.openTo + 0.25;
    T.length = T.words + 1.6;
    return T;
  }

  // Draws it over the page (or in container). digit: the temple's; glyph: its boss's emblem (BOSS_GLYPHS[digit]);
  // onSound(name, detail): at each moment with a sound (the page plays them, TEMPLE_DOOR_SOUNDS):
  //   absorb (the 10 goes into the point), scatter {index} x9 (a spark sets off for its point), wobble (the points
  //   start to shake), move (they move), plot (they all stand at their places), link {step} (a step's lines
  //   start), reach {step} (they reach their points), flash (the light and the emblem: a little before it is
  //   brightest), rumble (the door starts to open; its sound runs till it stands open), words
  //   (「約束の理は示された」). Resolves when it is over.
  // container: where it is drawn (the page's stage, over the messages); the whole page when not given.
  // onBoss: called when the boss inside is touched, once the door stands open (to fight it at once).
  // backdrop: the door as the whole page's background, behind everything (the page fades its own things out for
  // the scene); the scene is fitted to the screen, the night sky beyond it on either side.
  function templeDoor({ digit, glyph, speed = 0.5, onSound = () => {}, container = null, onBoss = null, backdrop = false }) {
    const data = CONSTELLATIONS[digit];
    const steps = Math.max(1, ...data.links.map((link) => link[2]));
    const T = timeline(steps, speed);
    const overlay = document.createElement("div");
    overlay.className = backdrop ? "temple-door-backdrop" : container ? "temple-door-stage" : "temple-door-overlay";
    const canvas = document.createElement("canvas");
    canvas.width = W * 2; canvas.height = H * 2;
    overlay.append(canvas);
    if (backdrop) document.body.prepend(overlay); // (under the page: before #app)
    else (container || document.body).append(overlay);
    // where the scene (W x H) sits in the canvas: fitted, in the middle (CSS pixels)
    const view = { scale: 1, ox: 0, oy: 0, dpr: 1, cw: W, ch: H };
    const stars = Array.from({ length: 140 }, (_, i) => [((i * 0.6180339) % 1), ((i * 0.7548776) % 1) * 0.8, 0.4 + ((i * 0.37) % 1) * 1.1, (i * 1.7) % 6.28]);
    const screenFlash = document.createElement("div");
    screenFlash.className = "temple-screen-flash";
    const ctx = canvas.getContext("2d");
    const gold = emblemImage(glyph.upper, GOLD, "#fff1c4", BG);
    const dim = emblemImage(glyph.upper, "#8a7a5a", "#ff7a5c", "#2a2418");
    const points = data.points.map(([x, y]) => [EM5.x + x * EM5.w / 100, EM5.y + y * EM5.h / 130]);
    const heartIndex = Number(digit);
    const seal = tetractys(T5.cx, T5.cy + 10, 44);
    const home = seal[heartIndex];
    const order = seal.map((_, i) => i).filter((i) => i !== heartIndex); // the seal's other nine -> points 1..9
    const said = new Set();
    const cue = (name, at, detail = {}, key = name) => { // once, when the time comes
      if (!said.has(key) && currentT >= at) { said.add(key); onSound(name, detail); }
    };
    let currentT = 0;
    function cues() {
      cue("absorb", T.red);
      order.forEach((_, k) => cue("scatter", T.burst + k * 0.03, { index: k }, `scatter${k}`)); // as each spark sets off
      cue("wobble", T.shake);
      cue("move", T.moveFrom);
      cue("plot", T.plot);
      const per = (T.linkTo - T.linkFrom) / steps;
      for (let step = 1; step <= steps; step++) {
        cue("link", T.linkFrom + (step - 1) * per, { step, steps }, `link${step}`);
        cue("reach", T.linkFrom + step * per - 0.02, { step, steps }, `reach${step}`);
      }
      cue("flash", T.flashSound);
      cue("rumble", T.openFrom);
      cue("words", T.words);
    }

    const dot = (x, y, r, color, glow = 0, alpha = 1) => {
      ctx.save();
      ctx.globalAlpha = alpha;
      if (glow) { ctx.shadowColor = color; ctx.shadowBlur = glow; }
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    };
    const strokePart = (a, b, f, color, width, glow) => {
      if (f <= 0) return;
      ctx.save();
      ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineCap = "round";
      ctx.shadowColor = color; ctx.shadowBlur = glow;
      ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(lerp(a[0], b[0], f), lerp(a[1], b[1], f)); ctx.stroke();
      ctx.restore();
    };

    // A brazier's fire at (x, y): tongues that leap, sway and narrow on their own, and sparks flying up.
    const sparks = [];
    function flame(x, y, clock) {
      const tall = 1 + 0.55 * flicker(clock * 2.1), sway = flicker(clock * 1.6 + 9) * 6, wide = 1 + 0.25 * flicker(clock * 3.3 + 4);
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      const glowR = 30 + 10 * flicker(clock * 1.2 + 2);
      const halo = ctx.createRadialGradient(x, y - 14, 2, x, y - 14, glowR);
      halo.addColorStop(0, "rgba(255,150,60,0.35)"); halo.addColorStop(1, "rgba(255,150,60,0)");
      ctx.fillStyle = halo; ctx.fillRect(x - glowR, y - 14 - glowR, glowR * 2, glowR * 2);
      // three tongues, each with its own height and lean
      for (const [dx, k, color] of [[-4, 0.75, "rgba(255,110,40,0.85)"], [4, 0.8, "rgba(255,120,45,0.85)"], [0, 1, "rgba(255,170,70,0.9)"]]) {
        const h = 26 * k * (1 + 0.5 * flicker(clock * 2.7 + dx * 3)) * tall, lean = sway + flicker(clock * 2.2 + dx) * 4;
        const w = 8 * wide * k;
        ctx.fillStyle = color;
        ctx.beginPath(); ctx.moveTo(x + dx - w, y);
        ctx.quadraticCurveTo(x + dx - w * 0.8 + lean * 0.4, y - h * 0.55, x + dx + lean, y - h);
        ctx.quadraticCurveTo(x + dx + w * 0.8 + lean * 0.4, y - h * 0.55, x + dx + w, y);
        ctx.closePath(); ctx.fill();
      }
      const core = 14 * (1 + 0.4 * flicker(clock * 3.9 + 1)) * tall;
      ctx.fillStyle = "rgba(255,240,180,0.95)";
      ctx.beginPath(); ctx.moveTo(x - 4, y); ctx.quadraticCurveTo(x - 3 + sway * 0.2, y - core * 0.6, x + sway * 0.5, y - core);
      ctx.quadraticCurveTo(x + 3 + sway * 0.2, y - core * 0.6, x + 4, y); ctx.closePath(); ctx.fill();
      // sparks now and then
      if (Math.random() < 0.08) sparks.push({ x: x + (Math.random() - 0.5) * 8, y: y - 18, vx: (Math.random() - 0.5) * 18, vy: -30 - Math.random() * 40, born: clock });
      for (let i = sparks.length - 1; i >= 0; i--) {
        const sp = sparks[i], age = clock - sp.born;
        if (Math.abs(sp.x - x) > 40) continue; // (the other brazier's)
        if (age > 1.1 || age < 0) { sparks.splice(i, 1); continue; }
        ctx.fillStyle = `rgba(255,200,110,${1 - age / 1.1})`;
        ctx.beginPath(); ctx.arc(sp.x + sp.vx * age, sp.y + sp.vy * age, 1.3, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }

    function temple(t, open, shake, glow, emblemAlpha, sealDots) {
      const sx = shake ? (Math.random() - 0.5) * shake : 0, sy = shake ? (Math.random() - 0.5) * shake * 0.5 : 0;
      ctx.save();
      ctx.translate(sx, sy);
      const stone = "#56606b", stoneLight = "#6b7681", line = "#a99a76";
      // inside, behind the door: dark, a faint light, and the boss, dimly
      const g = ctx.createRadialGradient(T5.cx, T5.cy, 10, T5.cx, T5.cy, 230);
      g.addColorStop(0, `rgba(255,226,160,${0.55 * open})`); g.addColorStop(1, "rgba(8,9,14,1)");
      ctx.fillStyle = g; ctx.fillRect(T5.doorL, T5.top, T5.doorR - T5.doorL, T5.bottom - T5.top);
      if (open > 0.15 && dim.complete) {
        ctx.save();
        const clock = performance.now() / 1000;
        ctx.globalAlpha = (0.5 + (t >= T.words ? 0.18 : 0)) * ease(seg(open, 0.15, 1)) * (0.82 + 0.18 * Math.sin(clock * 1.6));
        ctx.filter = "blur(3px)";
        ctx.drawImage(dim, T5.cx - 95, T5.cy - 129, 190, 247);
        ctx.restore();
      }
      // the roof: a pediment with a relief of the ten points, a cornice of dentils, acroteria
      ctx.fillStyle = stone; ctx.strokeStyle = line; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(42, 116); ctx.lineTo(210, 34); ctx.lineTo(378, 116); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = "#4b545e";
      ctx.beginPath(); ctx.moveTo(78, 108); ctx.lineTo(210, 50); ctx.lineTo(342, 108); ctx.closePath(); ctx.fill(); ctx.stroke();
      for (const [x, y] of tetractys(210, 86, 11)) dot(x, y, 2.4, `rgba(185,165,122,${0.55 + 0.45 * glow})`, glow * 8);
      ctx.strokeStyle = "rgba(169,154,118,0.45)";
      for (const r of [16, 24]) { ctx.beginPath(); ctx.arc(210, 86, r, Math.PI * 1.08, Math.PI * 1.92); ctx.stroke(); }
      ctx.strokeStyle = line;
      for (const [x, y, flip] of [[42, 116, 1], [378, 116, -1]]) {
        ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(x + 4 * flip, y - 16, x + 14 * flip, y - 12); ctx.stroke();
      }
      ctx.beginPath(); ctx.moveTo(210, 34); ctx.lineTo(204, 22); ctx.lineTo(210, 14); ctx.lineTo(216, 22); ctx.closePath();
      ctx.fillStyle = stoneLight; ctx.fill(); ctx.stroke();
      // the architrave with a meander band, and the dentils
      ctx.fillStyle = stoneLight; ctx.fillRect(40, 116, 340, 22); ctx.strokeRect(40, 116, 340, 22);
      ctx.strokeStyle = "rgba(169,154,118,0.8)"; ctx.lineWidth = 1.3;
      for (let x = 46; x < 372; x += 14) {
        ctx.beginPath(); ctx.moveTo(x, 133); ctx.lineTo(x, 121); ctx.lineTo(x + 10, 121); ctx.lineTo(x + 10, 129); ctx.lineTo(x + 4, 129); ctx.lineTo(x + 4, 125); ctx.stroke();
      }
      ctx.fillStyle = "#4b545e";
      for (let x = 44; x < 376; x += 8) ctx.fillRect(x, 139, 5, 5);
      ctx.strokeStyle = line; ctx.lineWidth = 2;
      // the columns: fluted, with scrolls and a base
      for (const x of [56, 328]) {
        const w = 36;
        ctx.fillStyle = stoneLight; ctx.fillRect(x, 150, w, 314); ctx.strokeRect(x, 150, w, 314);
        ctx.strokeStyle = "rgba(169,154,118,0.5)"; ctx.lineWidth = 1;
        for (const dx of [7, 13, 18, 23, 29]) { ctx.beginPath(); ctx.moveTo(x + dx, 162); ctx.lineTo(x + dx, 452); ctx.stroke(); }
        ctx.strokeStyle = line; ctx.lineWidth = 2;
        ctx.fillStyle = stone; ctx.fillRect(x - 6, 144, w + 12, 10); ctx.strokeRect(x - 6, 144, w + 12, 10);
        for (const cx of [x - 2, x + w + 2]) {
          ctx.beginPath(); ctx.arc(cx, 158, 5, 0, Math.PI * 2); ctx.stroke();
          ctx.beginPath(); ctx.arc(cx, 158, 2, 0, Math.PI * 2); ctx.stroke();
        }
        ctx.fillStyle = stone; ctx.fillRect(x - 5, 458, w + 10, 10); ctx.strokeRect(x - 5, 458, w + 10, 10);
      }
      ctx.strokeStyle = "#8b7d5f"; ctx.lineWidth = 6;
      ctx.strokeRect(T5.doorL - 4, T5.top - 4, T5.doorR - T5.doorL + 8, T5.bottom - T5.top + 8);
      ctx.strokeStyle = line; ctx.lineWidth = 2;
      // the steps, and a brazier on each side
      ctx.fillStyle = stoneLight;
      ctx.fillRect(46, 470, 328, 14); ctx.strokeRect(46, 470, 328, 14);
      ctx.fillRect(34, 484, 352, 16); ctx.strokeRect(34, 484, 352, 16);
      ctx.fillRect(22, 500, 376, 16); ctx.strokeRect(22, 500, 376, 16);
      for (const bx of [26, 394]) {
        ctx.fillStyle = stone;
        ctx.beginPath(); ctx.moveTo(bx - 4, 500); ctx.lineTo(bx + 4, 500); ctx.lineTo(bx + 2, 470); ctx.lineTo(bx - 2, 470); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(bx - 12, 462); ctx.lineTo(bx + 12, 462); ctx.lineTo(bx + 6, 472); ctx.lineTo(bx - 6, 472); ctx.closePath(); ctx.fill(); ctx.stroke();
        flame(bx, 462, performance.now() / 1000 + bx * 3.7);
      }
      // the two leaves, each turning on its hinge (drawn whole, then narrowed towards the hinge)
      const half = (T5.doorR - T5.doorL) / 2;
      const k = Math.cos(open * 1.38);
      for (const side of [-1, 1]) {
        const hinge = side < 0 ? T5.doorL : T5.doorR;
        ctx.save();
        ctx.translate(hinge, 0); ctx.scale(k, 1); ctx.translate(-hinge, 0);
        const lx = side < 0 ? T5.doorL : T5.cx;
        ctx.beginPath(); ctx.rect(lx, T5.top, half, T5.bottom - T5.top); ctx.clip();
        const leaf = ctx.createLinearGradient(lx, 0, lx + half, 0);
        const shade = 1 - open * 0.45;
        leaf.addColorStop(0, `rgb(${Math.round(78 * shade)},${Math.round(88 * shade)},${Math.round(96 * shade)})`);
        leaf.addColorStop(1, `rgb(${Math.round(98 * shade)},${Math.round(108 * shade)},${Math.round(116 * shade)})`);
        ctx.fillStyle = leaf; ctx.fillRect(lx, T5.top, half, T5.bottom - T5.top);
        ctx.strokeStyle = line; ctx.lineWidth = 1.5;
        ctx.strokeRect(lx + 10, T5.top + 10, half - 20, T5.bottom - T5.top - 20);
        ctx.strokeStyle = "rgba(169,154,118,0.55)";
        ctx.strokeRect(lx + 16, T5.top + 16, half - 32, T5.bottom - T5.top - 32);
        ctx.strokeStyle = line;
        const mx = lx + half / 2;
        for (const [y, dir] of [[T5.top + 58, 1], [T5.bottom - 58, -1]]) {
          ctx.beginPath(); ctx.moveTo(mx - 30, y - dir * 18); ctx.lineTo(mx + 30, y - dir * 18); ctx.lineTo(mx, y + dir * 22); ctx.closePath(); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(mx - 18, y - dir * 10); ctx.lineTo(mx + 18, y - dir * 10); ctx.lineTo(mx, y + dir * 10); ctx.closePath(); ctx.stroke();
          for (const [px, py] of [[-20, -12], [0, -12], [20, -12], [-10, 0], [10, 0], [0, 12]]) dot(mx + px * 0.9, y + dir * py * 0.9 - dir * 2, 1.6, "rgba(185,165,122,0.8)");
        }
        for (const y of [T5.top + 104, T5.bottom - 104]) {
          ctx.fillStyle = "#6e5d3e"; ctx.fillRect(lx + 4, y - 5, half - 8, 10);
          ctx.strokeStyle = "rgba(0,0,0,0.35)"; ctx.strokeRect(lx + 4, y - 5, half - 8, 10);
          for (let x = lx + 12; x < lx + half - 6; x += 16) dot(x, y, 2.2, "#c8a967");
          ctx.strokeStyle = line;
        }
        const rx = side < 0 ? T5.cx - 16 : T5.cx + 16;
        ctx.strokeStyle = "#b39256"; ctx.lineWidth = 2.5;
        dot(rx, T5.cy + 112, 4, "#8a7040");
        ctx.beginPath(); ctx.arc(rx, T5.cy + 124, 9, 0, Math.PI * 2); ctx.stroke();
        // the seal (its half on this leaf)
        ctx.fillStyle = "#1b222b";
        ctx.beginPath(); ctx.arc(T5.cx, T5.cy, T5.sealR, 0, Math.PI * 2); ctx.fill();
        ctx.lineWidth = 4; ctx.strokeStyle = "#b9a57a";
        ctx.beginPath(); ctx.arc(T5.cx, T5.cy, T5.sealR, 0, Math.PI * 2); ctx.stroke();
        ctx.lineWidth = 1; ctx.setLineDash([3, 4]); ctx.strokeStyle = "rgba(185,165,122,0.6)";
        ctx.beginPath(); ctx.arc(T5.cx, T5.cy, T5.sealR - 10, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
        ctx.lineWidth = 2; ctx.strokeStyle = "#8b7d5f";
        ctx.beginPath(); ctx.arc(T5.cx, T5.cy, T5.sealR + 8, 0, Math.PI * 2); ctx.stroke();
        for (let i = 0; i < 10; i++) {
          const ang = -Math.PI / 2 + i * Math.PI / 5;
          ctx.beginPath(); ctx.moveTo(T5.cx + Math.cos(ang) * (T5.sealR + 2), T5.cy + Math.sin(ang) * (T5.sealR + 2));
          ctx.lineTo(T5.cx + Math.cos(ang) * (T5.sealR + 12), T5.cy + Math.sin(ang) * (T5.sealR + 12)); ctx.stroke();
          const mid = ang + Math.PI / 10;
          dot(T5.cx + Math.cos(mid) * (T5.sealR + 8), T5.cy + Math.sin(mid) * (T5.sealR + 8), 1.8, "#b9a57a");
        }
        ctx.strokeStyle = `rgba(169,154,118,${0.7 + glow * 0.3})`; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(...seal[0]); ctx.lineTo(...seal[6]); ctx.lineTo(...seal[9]); ctx.closePath(); ctx.stroke();
        sealDots();
        if (emblemAlpha > 0 && gold.complete) {
          ctx.save(); ctx.globalAlpha = emblemAlpha; ctx.shadowColor = GOLD; ctx.shadowBlur = 16;
          ctx.drawImage(gold, EM5.x, EM5.y, EM5.w, EM5.h);
          ctx.restore();
        }
        ctx.restore();
      }
      if (open < 0.01) { ctx.strokeStyle = "rgba(0,0,0,0.45)"; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(T5.cx, T5.top); ctx.lineTo(T5.cx, T5.bottom); ctx.stroke(); }
      ctx.restore();
    }

    // The canvas fills its place; the scene is drawn fitted in it, the sky and the ground carried on beyond.
    function fitView() {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cw = canvas.clientWidth || W, ch = canvas.clientHeight || H;
      if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
        canvas.width = Math.round(cw * dpr); canvas.height = Math.round(ch * dpr);
      }
      const room = backdrop ? ch - 64 : ch; // (the page's way back goes under it)
      const scale = Math.min(cw / W, room / H);
      Object.assign(view, { scale, ox: (cw - W * scale) / 2, oy: (room - H * scale) / 2, dpr, cw, ch });
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = BG; ctx.fillRect(0, 0, cw, ch);
      if (backdrop) { // a night sky with stars, and the ground on either side of the temple
        const clock = performance.now() / 1000;
        for (const [x, y, r, ph] of stars) {
          ctx.globalAlpha = 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(clock * 0.8 + ph));
          ctx.fillStyle = "#cfd6ea";
          ctx.beginPath(); ctx.arc(x * cw, y * ch, r, 0, Math.PI * 2); ctx.fill();
        }
        ctx.globalAlpha = 1;
        const ground = view.oy + 516 * scale;
        const g = ctx.createLinearGradient(0, ground, 0, ch);
        g.addColorStop(0, "#232a38"); g.addColorStop(1, "#0d111b");
        ctx.fillStyle = g; ctx.fillRect(0, ground, cw, ch - ground);
      }
      ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * view.ox, dpr * view.oy);
    }

    function frame(t) {
      fitView();
      const open = easeIO(seg(t, T.openFrom, T.openTo));
      const shake = t >= T.openFrom && t < T.openTo ? 2.6 * (1 - seg(t, T.openTo - 0.5, T.openTo)) : 0;
      const solid = ease(seg(t, T.flash - 0.2, T.flash + 0.3));
      // the points tremble on the seal before they leave it, settling as they set off
      const wobble = (i) => (t >= T.shake && t < T.moveFrom + 0.3
        ? Math.sin((t - T.shake) * 26 + i * 1.7) * 2.6 * seg(t, T.shake, T.shake + 0.15) * (1 - seg(t, T.moveFrom, T.moveFrom + 0.3)) : 0);
      const where = (i) => {
        const target = i === heartIndex ? points[0] : points[1 + order.indexOf(i)];
        const delay = i === heartIndex ? 0 : order.indexOf(i) * 0.03;
        const m = easeIO(seg(t, T.moveFrom + delay, T.moveTo + delay));
        return [lerp(seal[i][0], target[0], m) + wobble(i), lerp(seal[i][1], target[1], m) + wobble(i + 3)];
      };
      const sealDots = () => {
        if (t >= T.shake) return; // (from here they are drawn on top, trembling, then moving)
        seal.forEach((p, i) => {
          if (i === heartIndex) {
            if (t < T.red) { const on = 0.5 + 0.5 * Math.sin(t * Math.PI * 2 / 0.9); dot(...p, 6.5, GOLD, 18 * on, 0.35 + 0.65 * on); }
            return;
          }
          const lit = t >= T.burst + 0.25 + order.indexOf(i) * 0.03;
          dot(...p, lit ? 6 : 5, lit ? GOLD : "#5a6370", lit ? 12 : 0);
        });
      };
      temple(t, open, shake, seg(t, T.burst, T.burst + 0.4), solid, sealDots);
      currentT = t;
      cues();
      // the red point, the burst to the other nine
      if (t >= T.red && solid < 1) {
        const [hx, hy] = t >= T.shake ? where(heartIndex) : home;
        const pop = seg(t, T.red, T.red + 0.35);
        dot(hx, hy, 7 * (1 + Math.sin(pop * Math.PI) * 0.9), "#ff5a48", 24, 1 - solid);
        if (pop < 1) dot(hx, hy, 7 + 24 * pop, "#ff5a48", 0, 0.5 * (1 - pop));
        if (t >= T.burst && t < T.burst + 0.6) {
          order.forEach((i, k) => {
            const f = ease(seg(t, T.burst + k * 0.03, T.burst + 0.25 + k * 0.03));
            if (f > 0 && f < 1) dot(lerp(home[0], seal[i][0], f), lerp(home[1], seal[i][1], f), 3.5, "#fff1c4", 12);
          });
        }
      }
      // the constellation: the points moving, then joined step by step
      if (t >= T.shake && solid < 1) {
        if (t >= T.linkFrom) {
          const per = (T.linkTo - T.linkFrom) / steps;
          for (const [i, j, step] of data.links) {
            strokePart(points[i], points[j], ease(seg(t, T.linkFrom + (step - 1) * per, T.linkFrom + step * per)), "rgba(255,226,150,0.9)", 2.2, 10);
          }
        }
        order.forEach((i) => dot(...where(i), 6, GOLD, 14, 1 - solid));
        dot(...where(heartIndex), 7.5, "#ff5a48", 24, 1 - solid);
      }
      // the flash
      // the flash: up to its brightest with its sound, then clearing slowly
      const rise = seg(t, T.flashSound, T.flash), fl = seg(t, T.flash, T.flash + T.flashClear);
      const light = t < T.flash ? rise * rise : 1 - ease(fl) * 0.98 - (fl >= 1 ? 0.02 : 0);
      if (t >= T.flashSound && light > 0) {
        ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.fillStyle = `rgba(255,241,196,${0.92 * light})`; ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.restore();
      }
      // ...and over the whole screen, not only the door
      const glare = t >= T.flashSound && light > 0.002 ? light : 0;
      if (glare && !screenFlash.isConnected) document.body.append(screenFlash);
      if (!glare && screenFlash.isConnected) screenFlash.remove();
      if (glare) screenFlash.style.opacity = String(0.85 * glare);
      if (t >= T.words) {
        ctx.save();
        ctx.globalAlpha = ease(seg(t, T.words, T.words + 0.7));
        ctx.fillStyle = GOLD;
        ctx.font = `700 22px "Hiragino Mincho ProN", "Yu Mincho", "Noto Serif JP", serif`;
        ctx.textAlign = "center";
        ctx.fillText("約束の理は示された", W / 2, 542);
        if (onBoss) { // what the boss inside is for
          ctx.globalAlpha = ease(seg(t, T.words + 0.8, T.words + 1.5)) * (0.55 + 0.25 * Math.sin(performance.now() / 1000 * 2.4));
          ctx.font = `600 12px "Hiragino Sans", "Yu Gothic UI", "Noto Sans JP", sans-serif`;
          ctx.fillText("直ちに挑みたくば主に触れよ", W / 2, 556);
        }
        ctx.restore();
      }
    }

    // Until run(): the door waits, its point blinking. run(): the 10 is on its way into the point (the page
    // flies it there in flightSeconds: homePoint() is where, on the page); then all the rest, resolving at the
    // end. The door stays as it ends (its fires burning, the boss inside: onBoss when it is touched) until remove().
    const created = performance.now();
    let runStart = null, finished = null, gone = false;
    const timeNow = (now) => (runStart === null ? ((now - created) / 1000 * speed) % 0.9 : T.absorb + (now - runStart) / 1000 * speed);
    const tick = (now) => {
      if (gone) return;
      const t = timeNow(now);
      frame(Math.min(t, T.length));
      if (finished && t >= T.length) { const done = finished; finished = null; done(); }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    // the boss inside: touched once the door stands open
    const inDoor = (event) => {
      const box = canvas.getBoundingClientRect();
      const x = (event.clientX - box.left - view.ox) / view.scale, y = (event.clientY - box.top - view.oy) / view.scale;
      return x >= T5.doorL && x <= T5.doorR && y >= T5.top && y <= T5.bottom;
    };
    canvas.addEventListener("click", (event) => {
      if (onBoss && runStart !== null && timeNow(performance.now()) >= T.words && inDoor(event)) onBoss();
    });
    canvas.addEventListener("pointermove", (event) => {
      canvas.style.cursor = onBoss && runStart !== null && timeNow(performance.now()) >= T.words && inDoor(event) ? "pointer" : "";
    });
    return {
      element: overlay,
      flightSeconds: (T.red - T.absorb) / speed,
      homePoint() {
        const box = canvas.getBoundingClientRect();
        return { x: box.left + view.ox + home[0] * view.scale, y: box.top + view.oy + home[1] * view.scale, scale: view.scale };
      },
      run() {
        runStart = performance.now();
        return new Promise((resolve) => { finished = resolve; });
      },
      remove() {
        gone = true;
        overlay.remove();
        screenFlash.remove();
      },
    };
  }

  return { CONSTELLATIONS, templeDoor, templeDoorTimeline: timeline };
});
