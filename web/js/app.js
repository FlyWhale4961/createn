// CreaTEN: the page. Connects the rules (game.js), the save (save.js) and the sound (audio.js) to the screen.
(function () {
  "use strict";
  const C = window.CreaTEN;
  const $ = (id) => document.getElementById(id);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const WEB_VERSION = "ブラウザ試作版 0.2";

  // localStorage can be missing or blocked; then the game still runs, it only forgets.
  const storage = (() => {
    try {
      const store = window.localStorage;
      store.getItem("createn.test");
      return store;
    } catch {
      const memory = {};
      return { getItem: (key) => memory[key] ?? null, setItem: (key, value) => { memory[key] = String(value); } };
    }
  })();

  let profile = C.loadProfile(storage);
  const config = C.loadConfig(storage);
  // Where the mp3 files are: next to the game files' folder when opened from this folder,
  // and audio/ on the published site (the publishing workflow rewrites the meta tag).
  const audioFolder = document.querySelector('meta[name="createn-audio-folder"]')?.content || "../";
  const audio = C.createAudio({ folder: audioFolder, config, protocol: location.protocol,
                                hasWebAudio: Boolean(window.AudioContext || window.webkitAudioContext) });
  // Sounds of a made 10, read in advance so the first one is not late.
  const EFFECT_FILES = ["draw.mp3", "error.mp3", "10kansei_open.mp3", "10kansei_equal.mp3", "10kansei_last.mp3",
    "10kansei_gei1.mp3", "10kansei_gei2.mp3", "10kansei_gei3.mp3", "10kansei_gei4.mp3", "10kansei_gei5.mp3",
    "Allclear.mp3", "gameover.mp3", "item.mp3", "createn.mp3"];
  let persistenceAsked = false;

  // ---------- screens ----------
  function show(screen) {
    for (const id of ["title-screen", "play-screen", "result-screen"]) $(id).hidden = id !== screen;
  }

  // ---------- title ----------
  function renderTitle() {
    $("version").textContent = WEB_VERSION;
    const buttons = $("difficulty-buttons");
    buttons.textContent = "";
    for (const difficulty of C.DIFFICULTIES) {
      const locked = difficulty.key === "mathematics" && !profile.unlocked.game_clear_hard;
      const button = document.createElement("button");
      button.type = "button";
      button.className = `button ${difficulty.key === profile.last_difficulty && !locked ? "gold" : "mint"}`;
      button.disabled = locked;
      const name = document.createElement("span");
      name.textContent = locked ? `🔒 ${difficulty.name}` : difficulty.name;
      const detail = document.createElement("small");
      detail.textContent = locked
        ? "ハードをクリアすると解禁"
        : `スタック${difficulty.stackLimit}枚・開始${difficulty.thinkingTime}秒・ドローで+${difficulty.drawBonus}秒`;
      button.append(name, detail);
      button.addEventListener("click", () => startGame(difficulty.key));
      buttons.append(button);
    }
    renderRecords();
    $("bgm-volume").value = audio.bgmVolume;
    $("se-volume").value = audio.seVolume;
    $("bgm-value").textContent = `${audio.bgmVolume}%`;
    $("se-value").textContent = `${audio.seVolume}%`;
  }

  function renderRecords() {
    const box = $("records");
    box.textContent = "";
    box.className = "records";
    const plays = document.createElement("p");
    plays.className = "note";
    plays.textContent = `これまでのプレイ回数：${profile.plays}回`;
    const table = document.createElement("table");
    table.innerHTML = "<tr><th>難易度</th><th>ドロー</th><th>10作成</th><th>ポイント</th></tr>";
    for (const difficulty of C.DIFFICULTIES) {
      const best = profile.bests[difficulty.key];
      const row = document.createElement("tr");
      const cells = [difficulty.name, best?.score ?? "—", best?.makes ?? "—", best?.total ?? "—"];
      cells.forEach((text, index) => {
        const cell = document.createElement("td");
        cell.textContent = text;
        if (index) cell.className = "number";
        row.append(cell);
      });
      table.append(row);
    }
    const caption = document.createElement("p");
    caption.className = "note";
    caption.textContent = "自己ベスト（難易度ごと）";
    box.append(plays, caption, table);
  }

  function setVolume(channel, input, label) {
    const volume = Number(input.value);
    audio.setVolume(channel, volume);
    config[`${channel}_volume`] = volume;
    label.textContent = `${volume}%`;
    C.saveConfig(storage, config);
    if (channel === "se") audio.effect("item.mp3");
  }

  function exportSave() {
    const blob = new Blob([C.exportProfile(profile)], { type: "application/json" });
    const link = document.createElement("a");
    const date = new Date();
    const stamp = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, "0")}${String(date.getDate()).padStart(2, "0")}`;
    link.href = URL.createObjectURL(blob);
    link.download = `createn-save-${stamp}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    $("save-status").textContent = "セーブデータを書き出しました。";
  }

  async function importSave(file) {
    try {
      const imported = C.importProfile(await file.text());
      const ok = window.confirm(
        `「${file.name}」を読み込みます（プレイ回数 ${imported.plays}回）。\n今このブラウザにある記録は置き換わります。よろしいですか？`
      );
      if (!ok) return;
      profile = imported;
      C.saveProfile(storage, profile);
      $("save-status").textContent = "セーブデータを読み込みました。";
      renderTitle();
    } catch (error) {
      $("save-status").textContent = error.message;
    }
  }

  // ---------- play ----------
  // picks: card id -> [start, end] of the symbol that card put into the formula (as in the window version).
  // recall: the formula last cleared with ✕ / Esc, with its picks, for ↶ / ↑ (recall_formula).
  // shownPoints: the points on screen; during a 10 they rise with each scoring sound.
  const state = {
    game: null, clock: null, busy: false, started: 0, lastIds: new Set(),
    picks: new Map(), lastText: "", recall: null, shownPoints: 0,
    stagePhase: null, stageRun: 0, kick: 0, danger: 0, phase: 0, flash: 0, lastTick: 0,
  };
  const FX = C.EFFECTS;
  const COLORS = C.COLORS;
  const narrowScreen = () => window.matchMedia("(max-width: 900px)").matches;
  const touchScreen = window.matchMedia("(pointer: coarse)").matches;

  const KEYPAD = [
    ["(", ")", "_", "⌫", "^"],
    ["7", "8", "9", "÷", "!"],
    ["4", "5", "6", "×", "√"],
    ["1", "2", "3", "−", "log"],
    ["0", "+", "↵", "'"],
  ];
  const KEY_TOKENS = { "÷": "/", "×": "*", "−": "-", "√": "r" };
  const keyButtons = {}; // "(" ")" "_" fly from their key into the formula

  function buildKeypad() {
    const pad = $("keypad");
    for (const row of KEYPAD) {
      for (const key of row) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = key;
        button.className = `button ${/^[0-9]$/.test(key) ? "digit" : "mint"}${key === "0" ? " wide" : ""}`;
        button.addEventListener("click", () => pressKey(key));
        pad.append(button);
        keyButtons[KEY_TOKENS[key] ?? key] = button;
      }
    }
  }

  function pressKey(key) {
    if (!state.game || state.busy) return;
    const input = $("formula");
    if (key === "↵") return submitFormula();
    if (key === "⌫") {
      const start = input.selectionStart;
      const end = input.selectionEnd;
      if (start !== end) input.setRangeText("", start, end, "end");
      else if (start > 0) input.setRangeText("", start - 1, start, "end");
    } else {
      insertText(KEY_TOKENS[key] ?? key);
    }
    input.focus();
    syncPicks();
    updatePreview();
  }

  // ---------- picking stack cards into the formula ----------
  // A clicked card is remembered with the place of its symbol in the formula. Clicking it again
  // takes the symbol back out. Typing over a picked symbol un-picks that card.
  function clickCard(card) {
    if (state.busy || !state.game) return;
    if (state.picks.has(card.id)) unpick(card.id);
    else pick(card.id, card.symbol === "√" ? "r" : card.symbol);
    updatePreview();
  }

  function pick(id, token) {
    const input = $("formula");
    if (input.selectionStart !== input.selectionEnd) {
      input.setRangeText("", input.selectionStart, input.selectionEnd, "start");
      syncPicks(); // a picked symbol inside the selection is gone now
    }
    let at = input.selectionStart;
    for (const [start, end] of state.picks.values()) {
      if (start < at && at < end) at = end; // never split another card's symbol (log)
    }
    input.setRangeText(token, at, at, "end");
    for (const span of state.picks.values()) {
      if (span[0] >= at) {
        span[0] += token.length;
        span[1] += token.length;
      }
    }
    state.picks.set(id, [at, at + token.length]);
    state.lastText = input.value;
    input.focus();
  }

  function unpick(id) {
    const input = $("formula");
    const [start, end] = state.picks.get(id);
    state.picks.delete(id);
    input.setRangeText("", start, end, "start");
    for (const span of state.picks.values()) {
      if (span[0] >= end) {
        span[0] -= end - start;
        span[1] -= end - start;
      }
    }
    state.lastText = input.value;
    input.focus();
  }

  // After any other edit: keep the picks in step with the text (WindowPresenter.track_picks).
  function syncPicks() {
    const now = $("formula").value;
    const old = state.lastText;
    state.lastText = now;
    if (now === old) return;
    let prefix = 0;
    while (prefix < Math.min(old.length, now.length) && old[prefix] === now[prefix]) prefix++;
    let suffix = 0;
    while (suffix < Math.min(old.length, now.length) - prefix &&
           old[old.length - 1 - suffix] === now[now.length - 1 - suffix]) suffix++;
    const oldEnd = old.length - suffix;
    const delta = now.length - old.length;
    for (const [id, span] of [...state.picks]) {
      if (span[1] <= prefix) continue; // before the change
      if (span[0] >= oldEnd) {
        span[0] += delta; // after the change: shift
        span[1] += delta;
      } else {
        state.picks.delete(id); // the change touched this symbol
      }
    }
  }

  function setFormula(text, picks = new Map()) {
    $("formula").value = text;
    state.picks = picks;
    state.lastText = text;
  }

  // Keep the formula and which cards made it, so ↶ 復元 can bring both back (remember_attempt).
  function rememberFormula() {
    const text = $("formula").value;
    if (text) state.recall = { text, picks: new Map([...state.picks].map(([id, span]) => [id, [...span]])) };
  }

  // ✕ 全解除 / Esc: empty the formula; ↶ 復元 / ↑ can bring it back with its cards (clear_formula).
  function clearFormula() {
    if (state.busy || !state.game) return;
    rememberFormula();
    setFormula("");
    updatePreview();
    $("formula").focus();
  }

  function recallFormula() {
    const recall = state.recall;
    if (!recall || state.busy || !state.game) return;
    const ids = new Set(state.game.stack.map((card) => card.id));
    const picks = new Map([...recall.picks].filter(([id]) => ids.has(id)).map(([id, span]) => [id, [...span]]));
    setFormula(recall.text, picks);
    const input = $("formula");
    input.setSelectionRange(input.value.length, input.value.length);
    input.focus();
    updatePreview();
  }

  // While a finished 10 is being shown, nothing can be pressed.
  function setBusy(busy) {
    state.busy = busy;
    $("formula").disabled = busy;
    $("draw-button").disabled = busy;
    $("give-up").disabled = busy;
    $("recall-button").disabled = busy;
    $("clear-button").disabled = busy;
    $("keypad").querySelectorAll("button").forEach((button) => { button.disabled = busy; });
    $("rack").classList.toggle("locked", busy);
  }

  function insertText(text) {
    const input = $("formula");
    input.setRangeText(text, input.selectionStart, input.selectionEnd, "end");
    input.focus();
  }

  function isWild(symbol) {
    return symbol === C.WILD_NUMBER || symbol === C.WILD_OPERATOR;
  }

  function cardLabel(symbol) {
    if (symbol === C.WILD_NUMBER) return "数 ✦";
    if (symbol === C.WILD_OPERATOR) return "式 ✦";
    return symbol;
  }

  function cardElement(id) {
    return $("rack").querySelector(`.card[data-id="${id}"]`);
  }

  function renderStack() {
    const game = state.game;
    const rack = $("rack");
    rack.textContent = "";
    const slots = Math.max(game.limit, game.stack.length);
    // Never more than three rows: a bigger bag widens the rack instead (rack_shape).
    const columns = Math.max(5, Math.ceil(slots / 3));
    rack.style.gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`;
    const narrow = window.matchMedia("(max-width: 600px)").matches;
    rack.style.setProperty("--card-font", `${((narrow ? 1.6 : 2) * Math.min(1, 5 / columns)).toFixed(3)}rem`);
    for (let i = 0; i < slots; i++) {
      const card = game.stack[i];
      const element = document.createElement("div");
      if (!card) {
        element.className = "card empty";
      } else {
        const operator = !/^[0-9]$/.test(card.symbol);
        element.className = `card${operator ? " operator" : ""}${isWild(card.symbol) ? " wild" : ""}` +
          `${card.symbol.length > 1 ? " wide" : ""}`;
        element.dataset.id = card.id;
        element.textContent = cardLabel(card.symbol);
        if (card.symbol.length === 1) {
          for (const place of ["top", "bottom"]) {
            const corner = document.createElement("span");
            corner.className = `corner ${place}`;
            // Upside down, a 6 would read as 9: both get a dot, as on playing cards.
            corner.textContent = "69".includes(card.symbol) ? `${card.symbol}.` : card.symbol;
            corner.setAttribute("aria-hidden", "true");
            element.append(corner);
          }
        }
        element.title = "クリックで式に入れる／もう一度クリックで外す";
        element.addEventListener("click", () => clickCard(card));
      }
      rack.append(element);
    }
    const fresh = game.stack.filter((card) => !state.lastIds.has(card.id));
    state.lastIds = new Set(game.stack.map((card) => card.id));
    const full = game.stack.length >= game.limit;
    const info = $("stack-info");
    info.textContent = full ? `スタック ${game.stack.length}/${game.limit}　満杯！ 次のドローでゲームオーバー`
      : `スタック ${game.stack.length}/${game.limit}`;
    info.classList.toggle("full", full);
    return fresh;
  }

  // New cards travel from the deck (the draw button) to their place (fly_in).
  function flyIn(cards, source) {
    if (!FX.cardMotion) return;
    const box = source.getBoundingClientRect();
    for (const card of cards) {
      const element = cardElement(card.id);
      if (!element) continue;
      element.classList.add("arriving");
      const target = element.getBoundingClientRect();
      C.fly(element, { x: target.left + target.width / 2, y: target.top + target.height / 2 },
            { duration: 280, origin: { x: box.left + box.width / 2, y: box.top + box.height / 2 } })
        .then(() => element.classList.remove("arriving"));
    }
  }

  // Colour the cards the formula will use: the clicked ones (picked), and for typed symbols
  // the card that would be taken (matched). Say what is missing while typing.
  function updatePreview() {
    const game = state.game;
    if (!game) return;
    const text = $("formula").value;
    const preview = game.preview(text, new Set(state.picks.keys()));
    const used = new Set(preview.used.map((card) => card.id));
    $("rack").querySelectorAll(".card[data-id]").forEach((element) => {
      const id = Number(element.dataset.id);
      element.classList.toggle("picked", state.picks.has(id));
      element.classList.toggle("matched", used.has(id) && !state.picks.has(id));
    });
    const typed = Boolean(text.trim());
    const hint = $("hint");
    if (typed && preview.missing.length) {
      hint.textContent = `スタックに「${preview.missing[0]}」がありません`;
      hint.className = "hint bad";
    } else {
      const recallKey = touchScreen ? "↶" : "↑";
      hint.textContent = typed ? "Enterで決定　Escで全解除" : state.recall ? `何も入力せずにEnterでドロー　${recallKey}で復元`
        : "何も入力せずにEnterでドロー";
      hint.className = "hint";
    }
    // Right after a mistake the reason also shows under the field (on a phone the messages are far below).
    if (typed || !state.game) state.errorHint = "";
    if (state.errorHint) {
      hint.textContent = state.errorHint;
      hint.className = "hint bad";
    }
    // The helpers light up only when they would do something (update_confirm).
    $("clear-button").disabled = state.busy || !text;
    $("recall-button").disabled = state.busy || !state.recall || text === state.recall.text;
    const drawButton = $("draw-button");
    drawButton.textContent = typed ? "決定 ↵" : "次をドロー";
    drawButton.classList.toggle("confirm-button", typed);
    drawButton.classList.toggle("danger-button", !typed && game.stack.length >= game.limit);
  }

  // The paper on the right keeps only this draw's messages, as in the window version.
  function log(text, tone = "") {
    const line = document.createElement("p");
    line.textContent = text;
    if (tone) line.className = tone;
    const box = $("log");
    box.append(line);
    box.scrollTop = box.scrollHeight;
  }

  // ---------- points, time and combo ----------
  let pointPulse = Promise.resolve();
  function setPoints(value, { pulse = false } = {}) {
    const element = $("points");
    if (pulse && value > state.shownPoints) {
      const rect = element.getBoundingClientRect();
      C.floatLabel(`+${value - state.shownPoints}P`, rect.right + 10, rect.bottom + 6, COLORS.AMBER);
      // Pulses queue up, so two scores in a row show two beats (animate_points).
      pointPulse = pointPulse.then(() => C.pulse(element, { peak: 37 / 28, color: COLORS.AMBER }));
    }
    state.shownPoints = value;
    element.textContent = `${value}P`;
  }

  // "+5秒" rises from the end of the timer bar, where the added time just landed (float_time).
  function addTime(seconds, { pulse = false } = {}) {
    const added = state.clock.add(seconds, performance.now());
    if (added < 0.5) return;
    showClock(performance.now());
    const track = $("clock-track").getBoundingClientRect();
    const fill = $("clock-bar").getBoundingClientRect();
    const x = Math.min(Math.max(fill.right - 30, track.left + 8), track.right - 70);
    C.floatLabel(`+${Math.round(added)}秒`, x, track.top - 2, COLORS.GOLD);
    if (pulse) {
      state.clockFlash = true;
      C.pulse($("clock-seconds"), { peak: 37 / 28, duration: 240 }).then(() => { state.clockFlash = false; });
    }
  }

  function showClock(now) {
    const remaining = state.clock.remaining(now);
    const seconds = $("clock-seconds");
    seconds.textContent = `${Math.ceil(remaining)} 秒`;
    seconds.style.color = state.clockFlash ? COLORS.GOLD : remaining <= 10 ? COLORS.DANGER : COLORS.MINT;
    $("clock-bar").style.width = `${Math.min(100, (remaining / state.clock.cap) * 100)}%`;
    return remaining;
  }

  // The combo badge under the points (draw_combo).
  function renderCombo() {
    const game = state.game;
    const box = $("combo");
    box.textContent = "";
    if (!game) return;
    const badge = C.comboBadge({ combo: game.comboCount, since: game.drawsSinceMake, window: game.comboWindow });
    if (!badge) return;
    const pill = document.createElement("div");
    pill.className = `badge-pill${badge.last ? " last" : ""}`;
    // Narrow screens show the shorter words (the "compact" badge of the window version).
    const words = (full, compact, className) => {
      const span = document.createElement("span");
      span.className = className;
      for (const [text, size] of [[full, "full"], [compact, "compact"]]) {
        const part = document.createElement("span");
        part.className = size;
        part.textContent = text;
        span.append(part);
      }
      return span;
    };
    pill.append(words(badge.head, badge.compactHead, "badge-head"), words(badge.note, badge.compactNote, "badge-note"));
    const gauge = document.createElement("span");
    gauge.className = "gauge";
    for (let step = 0; step < badge.steps; step++) {
      const square = document.createElement("i");
      if (step < badge.lit) square.className = badge.last && step === badge.lit - 1 ? "lit blink" : "lit";
      gauge.append(square);
    }
    pill.append(gauge);
    box.append(pill);
  }

  function updateCounters() {
    const game = state.game;
    renderCombo();
  }

  // ---------- the stage: a made 10 is celebrated over the paper ----------
  function showStage() {
    state.stageRun += 1;
    state.stagePhase = "animating";
    const stage = $("stage");
    $("stage-formula").textContent = "";
    $("stage-formula").style.fontSize = "";
    $("stage-lines").textContent = "";
    state.particles.clear();
    stage.hidden = false;
    stage.classList.remove("leaving");
  }

  function hideStage() {
    if (state.stagePhase === null) return;
    state.stagePhase = null;
    state.particles.clear();
    $("stage").hidden = true;
  }

  // Add one character (or "=10") to the big formula; returns its centre in page pixels.
  function stageAddChar(text) {
    const line = $("stage-formula");
    const span = document.createElement("span");
    span.textContent = text;
    if (text === "=10") span.className = "equal";
    line.append(span);
    // Long formulas shrink to fit (stage_add_char): 2pt steps down to 18pt.
    let size = parseFloat(getComputedStyle(line).fontSize);
    while (size > 24 && line.scrollWidth > line.clientWidth) {
      size -= 2.66;
      line.style.fontSize = `${size}px`;
    }
    const box = span.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2, span };
  }

  function stageAddLine(text) {
    const line = document.createElement("div");
    line.className = text.startsWith("All Clear") ? "award all-clear" : "award";
    line.textContent = text;
    $("stage-lines").append(line);
    return line;
  }

  // A burst on the stage at the page point (x, y).
  function burstAt(x, y, count, power) {
    const canvas = $("stage-particles").getBoundingClientRect();
    state.particles.burst(x - canvas.left, y - canvas.top, count, power);
  }

  // The 10 is revealed one character at a time; each used card leaves its place and flies into the
  // formula; then "=10", then each award, each with its sound, points and burst (show_ten_completion).
  async function celebrate(source, positions, awards, pointsBefore, combo) {
    showStage();
    const cards = [...$("rack").children];
    let next = 0;
    for (const [index, char] of [...source].entries()) {
      if (index) await sleep(200);
      const shown = char === "r" ? "√" : char;
      const target = stageAddChar(shown);
      // The three letters of log use one card; ( ) and _ are not cards: they come from their key.
      const consumes = !"()_lo".includes(char);
      if (consumes) {
        const element = cards[positions[next++]];
        if (element) {
          C.fly(element, target, { duration: 160 });
          element.classList.add("gone");
        }
      } else if (keyButtons[char] && !narrowScreen()) {
        C.fly(keyButtons[char], target, { duration: 160 });
      }
      audio.effect("10kansei_open.mp3");
    }
    await sleep(400);
    const equal = stageAddChar("=10");
    await audio.effect("10kansei_equal.mp3");
    audio.effect("10kansei_last.mp3");
    let shown = pointsBefore + 1;
    setPoints(shown, { pulse: true });
    const strength = Math.min(combo, 5);
    const box = equal.span.getBoundingClientRect();
    burstAt(box.right - 30, box.top + box.height / 2, 26 + 8 * strength, 1 + 0.12 * strength);
    state.kick = Math.min(1.6, 0.7 + 0.2 * combo);
    for (const [index, [title, points]] of awards.entries()) {
      await sleep(500);
      const line = stageAddLine(`${title}+${points}`);
      const allClear = title === "All Clear！";
      audio.effect(allClear ? "Allclear.mp3" : `10kansei_gei${Math.min(index + 1, 5)}.mp3`);
      shown += points;
      setPoints(shown, { pulse: true });
      const rect = line.getBoundingClientRect();
      const right = rect.left + measureText(line);
      if (allClear) {
        burstAt(right + 12, rect.top + rect.height / 2, 34, 1.1);
        if (FX.particles) state.flash = 1; // the paper flashes gold with the All Clear sound
      } else {
        burstAt(right + 12, rect.top + rect.height / 2, 12, 0.6);
      }
    }
    state.stagePhase = "done";
    // On a phone the stage covers the cards, so it steps aside once the celebration is over.
    if (narrowScreen()) {
      const run = state.stageRun;
      setTimeout(() => {
        if (state.stageRun === run && state.stagePhase === "done") hideStage();
      }, 1400);
    }
  }

  function measureText(element) {
    const range = document.createRange();
    range.selectNodeContents(element);
    return range.getBoundingClientRect().width;
  }

  // ---------- the game ----------
  async function startGame(difficultyKey) {
    if (!persistenceAsked) {
      persistenceAsked = true;
      C.requestPersistence(navigator); // ask once, from this click
    }
    const game = new C.Game({ difficulty: difficultyKey });
    state.game = game;
    setBusy(false);
    state.lastIds = new Set();
    state.started = performance.now();
    state.clock = new C.Clock(game.difficulty.thinkingTime, game.difficulty.timeCap, performance.now());
    state.recall = null;
    state.kick = 0;
    profile.last_difficulty = difficultyKey;
    C.saveProfile(storage, profile);
    hideStage();
    setFormula("");
    show("play-screen");
    setPoints(0);
    if (game.difficulty.intro) audio.musicWithIntro(game.difficulty.intro, game.difficulty.music);
    else audio.music(game.difficulty.music);
    drawCard();
    log(`${game.difficulty.name}でスタート！ 計算結果が10になる式を作りましょう。`);
    $("formula").focus();
  }

  function drawCard() {
    const game = state.game;
    if (!game || game.gameOver || state.busy) return;
    const card = game.draw();
    audio.effect("draw.mp3");
    hideStage();
    state.errorHint = "";
    $("log").textContent = "";
    $("draw-info").textContent = `ドロー ${game.score}：${cardLabel(card.symbol)}`;
    const fresh = renderStack();
    flyIn(fresh, $("draw-button"));
    addTime(game.difficulty.drawBonus);
    updatePreview();
    renderCombo();
    if (game.gameOver) endGame("stack");
  }

  async function submitFormula() {
    const game = state.game;
    if (!game || state.busy || game.gameOver) return;
    const input = $("formula");
    const formula = input.value;
    if (!formula.trim()) return drawCard();
    const before = game.stack.slice();
    const pointsBefore = game.points;
    let result;
    try {
      result = game.submit(formula, new Set(state.picks.keys()));
    } catch (error) {
      if (!(error instanceof C.ExpressionError)) throw error;
      audio.effect("error.mp3");
      if (state.stagePhase === "done") hideStage(); // a new message: back to the log
      if (error.fatal) {
        log(`致命的なルール違反: ${error.message}`, "bad");
        return endGame("zero");
      }
      // As in the window version, the field empties (so the next Enter can draw) and ↶ 復元 brings
      // the formula back. The message shows the formula, so what went wrong can still be seen.
      rememberFormula();
      setFormula("");
      log(`入力エラー：${formula.trim().replace(/r/g, "√")}`, "bad formula-line");
      log(error.message, "bad");
      state.errorHint = `${error.message}（${touchScreen ? "↶" : "↑"}で復元）`;
      updatePreview();
      return;
    }
    setFormula("");
    state.recall = null; // the formula worked; its cards are gone
    setBusy(true);
    $("hint").textContent = "";
    state.clock.pause(performance.now());
    const positions = result.used.map((card) => before.indexOf(card));
    log(`10を作りました: ${result.source.replace(/r/g, "√")} = 10（+${result.earned}P）`, "good");
    await celebrate(result.source, positions, game.lastAwards, pointsBefore, game.comboCount);
    setPoints(game.points);
    state.clock.resume(performance.now());
    addTime(C.MAKE_TIME_BONUS, { pulse: true });
    setBusy(false);
    renderStack();
    updatePreview();
    updateCounters();
    input.focus();
  }

  // ---------- one loop for everything that moves (tick) ----------
  function tick(now) {
    const dt = Math.min(0.1, (now - (state.lastTick || now)) / 1000);
    state.lastTick = now;
    const game = state.game;
    const playing = game && !game.gameOver && !$("play-screen").hidden;
    let target = 0;
    if (playing) {
      const remaining = showClock(now);
      if (FX.dangerTint) {
        target = C.dangerTarget({ stackLeft: game.limit - game.stack.length, remaining: state.busy ? null : remaining });
      }
      if (remaining <= 0 && !state.busy) endGame("timeout");
    }
    // The background breathes towards wine red, faster as danger grows.
    state.danger += (target - state.danger) * Math.min(1, dt * 3);
    state.phase += (dt * Math.PI * 2) / (1.9 - 1.1 * state.danger);
    const breath = 0.5 + 0.5 * Math.sin(state.phase);
    const background = state.danger > 0.01
      ? C.mix(COLORS.INK, COLORS.WINE, state.danger * (0.4 + 0.6 * breath)) : COLORS.INK;
    document.body.style.backgroundColor = background;
    // Drifting symbols; a made 10 gives them a push and a golden glint.
    if (FX.backdrop) state.backdrop.step(dt, background, state.kick);
    state.kick = Math.max(0, state.kick - dt * 1.4);
    if (state.flash > 0) state.flash = Math.max(0, state.flash - dt * 2.2);
    const paper = C.mix(COLORS.PAPER, COLORS.GOLD, state.flash * 0.7);
    $("stage").style.backgroundColor = paper;
    if (state.particles.active) state.particles.step(dt, paper);
    requestAnimationFrame(tick);
  }

  const HEADLINES = {
    stack: (game) => [`ゲームオーバー！ スタックが上限の${game.limit}個を超えました。`, ""],
    timeout: () => ["ゲームオーバー！ 残り時間が0秒になりました。", ""],
    zero: () => ["ゲームオーバー！ 0除算を行おうとしました。", "Guiltyyyyyy!!!!!!!"],
    give_up: () => ["ゲームオーバー！ ギブアップしました。", ""],
  };

  function endGame(reason) {
    const game = state.game;
    if (!game) return;
    game.over = reason;
    hideStage();
    audio.music("gameover.mp3", { loop: false });
    const seconds = (performance.now() - state.started) / 1000;
    const record = C.makeRecord(game, reason, seconds);
    const beaten = C.recordResult(profile, record);
    const saved = C.saveProfile(storage, profile);
    showResult(game, reason, seconds, beaten, saved);
    state.game = null;
  }

  function showResult(game, reason, seconds, beaten, saved) {
    const [headline, sub] = HEADLINES[reason](game);
    $("result-headline").textContent = headline;
    $("result-sub").textContent = sub || `難易度: ${game.difficulty.name}`;
    const stats = $("result-stats");
    stats.textContent = "";
    const minutes = Math.floor(seconds / 60);
    for (const [label, value] of [
      ["最終スコア（ドロー回数）", `${game.score}`],
      ["10を作った回数", `${game.makes}`],
      ["獲得ポイント", `${game.totalPoints}P`],
      ["プレイ時間", minutes ? `${minutes}分${Math.floor(seconds % 60)}秒` : `${Math.floor(seconds)}秒`],
    ]) {
      const dt = document.createElement("dt");
      dt.textContent = label;
      const dd = document.createElement("dd");
      dd.textContent = value;
      stats.append(dt, dd);
    }
    const awards = $("result-awards");
    awards.textContent = "";
    for (const [title, count] of Object.entries(game.artAwardCounts)) {
      const chip = document.createElement("span");
      chip.textContent = `${title} ×${count}`;
      awards.append(chip);
    }
    const highlight = $("result-highlight");
    highlight.textContent = "";
    if (game.highlight) {
      highlight.append(`${game.highlight.expression.replace(/r/g, "√")} = 10`);
      const note = document.createElement("small");
      note.textContent = `このゲームのハイライト（${game.highlight.awards.join(" / ") || "芸術点なし"}）`;
      highlight.append(note);
    }
    $("result-bests").textContent = [
      beaten.length ? `自己ベスト更新！ ${beaten.join(" / ")}` : "",
      saved ? "" : "このブラウザでは記録を保存できませんでした。",
    ].filter(Boolean).join("　");
    state.lastDifficulty = game.difficulty.key;
    show("result-screen");
  }

  // ---------- wiring ----------
  function setUp() {
    buildKeypad();
    $("bgm-volume").addEventListener("change", () => setVolume("bgm", $("bgm-volume"), $("bgm-value")));
    $("se-volume").addEventListener("change", () => setVolume("se", $("se-volume"), $("se-value")));
    $("export-save").addEventListener("click", exportSave);
    $("import-save").addEventListener("click", () => $("import-file").click());
    $("import-file").addEventListener("change", (event) => {
      const [file] = event.target.files;
      if (file) importSave(file);
      event.target.value = "";
    });
    $("draw-button").addEventListener("click", () => ($("formula").value.trim() ? submitFormula() : drawCard()));
    $("give-up").addEventListener("click", () => state.game && !state.busy && endGame("give_up"));
    $("clear-button").addEventListener("click", clearFormula);
    $("recall-button").addEventListener("click", recallFormula);
    const input = $("formula");
    if (window.matchMedia("(pointer: coarse)").matches) input.inputMode = "none";
    input.addEventListener("input", () => {
      syncPicks();
      updatePreview();
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        submitFormula();
      } else if (event.key === "Escape") {
        clearFormula();
      } else if (event.key === "ArrowUp" && !input.value) {
        event.preventDefault();
        recallFormula();
      }
    });
    $("again").addEventListener("click", () => startGame(state.lastDifficulty || profile.last_difficulty));
    $("to-title").addEventListener("click", () => {
      audio.stopMusic();
      renderTitle();
      show("title-screen");
    });
    // Turning a phone or resizing the window can change the card size (see renderStack).
    window.matchMedia("(max-width: 600px)").addEventListener("change", () => {
      if (state.game && !state.busy) {
        renderStack();
        updatePreview();
      }
    });
    // Sound may start only after the player has done something: get it ready at the first touch.
    const unlock = () => {
      audio.unlock();
      audio.preload(EFFECT_FILES);
    };
    window.addEventListener("pointerdown", unlock, { once: true, capture: true });
    window.addEventListener("keydown", unlock, { once: true, capture: true });
    state.backdrop = new C.Backdrop($("backdrop"));
    state.particles = new C.Particles($("stage-particles"));
    requestAnimationFrame(tick);
    renderTitle();
    show("title-screen");
  }

  setUp();
})();
