// CreaTEN: the page. Connects the rules (game.js), the save (save.js) and the sound (audio.js) to the screen.
(function () {
  "use strict";
  const C = window.CreaTEN;
  const $ = (id) => document.getElementById(id);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const WEB_VERSION = "ブラウザ試作版 0.1";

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
  const audio = new C.GameAudio({ folder: audioFolder, config });
  let persistenceAsked = false;

  // ---------- screens ----------
  function show(screen) {
    for (const id of ["title-screen", "play-screen", "result-screen"]) $(id).hidden = id !== screen;
    document.body.classList.remove("danger");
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
  const state = { game: null, clock: null, busy: false, started: 0, frame: 0, lastIds: new Set(),
                  picks: new Map(), lastText: "" };

  const KEYPAD = [
    ["(", ")", "_", "⌫", "^"],
    ["7", "8", "9", "÷", "!"],
    ["4", "5", "6", "×", "√"],
    ["1", "2", "3", "−", "log"],
    ["0", "+", "↵", "'"],
  ];
  const KEY_TOKENS = { "÷": "/", "×": "*", "−": "-", "√": "r" };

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

  function clearFormula() {
    $("formula").value = "";
    state.picks.clear();
    state.lastText = "";
    updatePreview();
    $("formula").focus();
  }

  // While a finished 10 is being shown, nothing can be pressed.
  function setBusy(busy) {
    state.busy = busy;
    $("formula").disabled = busy;
    $("draw-button").disabled = busy;
    $("give-up").disabled = busy;
    $("clear-formula").disabled = busy;
    $("keypad").querySelectorAll("button").forEach((button) => { button.disabled = busy; });
  }

  function insertText(text) {
    const input = $("formula");
    input.setRangeText(text, input.selectionStart, input.selectionEnd, "end");
    input.focus();
  }

  function cardLabel(symbol) {
    if (symbol === C.WILD_NUMBER) return "数 ✦";
    if (symbol === C.WILD_OPERATOR) return "式 ✦";
    return symbol;
  }

  function renderStack() {
    const game = state.game;
    const rack = $("rack");
    rack.textContent = "";
    const slots = Math.max(game.limit, game.stack.length);
    rack.style.gridTemplateColumns = `repeat(${Math.max(5, Math.ceil(slots / 3))}, 1fr)`;
    for (let i = 0; i < slots; i++) {
      const card = game.stack[i];
      const element = document.createElement("div");
      if (!card) {
        element.className = "card empty";
      } else {
        const operator = !/^[0-9]$/.test(card.symbol);
        element.className = `card${operator ? " operator" : ""}${card.symbol.length > 1 ? " wide" : ""}` +
          `${state.lastIds.has(card.id) ? "" : " new"}`;
        element.dataset.id = card.id;
        element.textContent = cardLabel(card.symbol);
        element.title = "クリックで式に入れる／もう一度クリックで外す";
        element.addEventListener("click", () => clickCard(card));
      }
      rack.append(element);
    }
    state.lastIds = new Set(game.stack.map((card) => card.id));
    const info = $("stack-info");
    const full = game.stack.length >= game.limit;
    info.textContent = full
      ? `スタック ${game.stack.length}/${game.limit}　満杯！ 次にドローするとゲームオーバー`
      : `スタック ${game.stack.length}/${game.limit}`;
    info.classList.toggle("full", full);
  }

  // Colour the cards the formula will use: the clicked ones (picked), and for typed symbols
  // the card that would be taken (matched). Say what is missing while typing.
  function updatePreview() {
    const game = state.game;
    if (!game) return;
    const text = $("formula").value;
    const preview = game.preview(text, new Set(state.picks.keys()));
    const used = new Set(preview.used.map((card) => card.id));
    $("rack").querySelectorAll(".card:not(.empty)").forEach((element) => {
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
      hint.textContent = typed ? "Enterで決定　Escで消す" : "何も入力せずにEnterでドロー";
      hint.className = "hint";
    }
    $("clear-formula").hidden = !text;
    const drawButton = $("draw-button");
    drawButton.textContent = typed ? "決定 ↵" : "次をドロー";
    drawButton.classList.toggle("confirm-button", typed);
    drawButton.classList.toggle("danger-button", !typed && game.stack.length >= game.limit);
  }

  function log(text, tone = "") {
    const line = document.createElement("p");
    line.textContent = text;
    if (tone) line.className = tone;
    const box = $("log");
    box.append(line);
    box.scrollTop = box.scrollHeight;
  }

  function floatText(text, anchor) {
    const rect = anchor.getBoundingClientRect();
    const label = document.createElement("div");
    label.className = "float";
    label.textContent = text;
    label.style.left = `${rect.left + 10}px`;
    label.style.top = `${rect.top - 4}px`;
    document.body.append(label);
    setTimeout(() => label.remove(), 1200);
  }

  function addTime(seconds) {
    const added = state.clock.add(seconds, performance.now());
    if (added >= 1) floatText(`+${Math.round(added)}秒`, $("clock-seconds"));
  }

  function updateCounters() {
    const game = state.game;
    $("draw-count").textContent = `ドロー ${game.score}回`;
    $("points").textContent = game.points;
  }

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
    profile.last_difficulty = difficultyKey;
    C.saveProfile(storage, profile);
    $("log").textContent = "";
    $("stage").textContent = "";
    $("formula").value = "";
    state.picks.clear();
    state.lastText = "";
    show("play-screen");
    if (game.difficulty.intro) audio.musicWithIntro(game.difficulty.intro, game.difficulty.music);
    else audio.music(game.difficulty.music);
    log(`${game.difficulty.name}でスタート！ 計算結果が10になる式を作りましょう。`);
    drawCard();
    $("formula").focus();
    cancelAnimationFrame(state.frame);
    tick();
  }

  function drawCard() {
    const game = state.game;
    if (!game || game.gameOver || state.busy) return;
    const card = game.draw();
    audio.effect("draw.mp3");
    addTime(game.difficulty.drawBonus);
    renderStack();
    updatePreview();
    updateCounters();
    if (game.gameOver) endGame("stack");
  }

  async function submitFormula() {
    const game = state.game;
    if (!game || state.busy || game.gameOver) return;
    const input = $("formula");
    const formula = input.value;
    if (!formula.trim()) return drawCard();
    let result;
    try {
      result = game.submit(formula, new Set(state.picks.keys()));
    } catch (error) {
      if (!(error instanceof C.ExpressionError)) throw error;
      audio.effect("error.mp3");
      if (error.fatal) {
        log(`致命的なルール違反: ${error.message}`, "bad");
        return endGame("zero");
      }
      log(`入力エラー: ${error.message}`, "bad");
      return;
    }
    input.value = "";
    state.picks.clear();
    state.lastText = "";
    setBusy(true);
    state.clock.pause(performance.now());
    await showCompletion(result.source, game.lastAwards, result.earned);
    state.clock.resume(performance.now());
    addTime(C.MAKE_TIME_BONUS);
    setBusy(false);
    renderStack();
    updatePreview();
    updateCounters();
    input.focus();
  }

  // The formula appears one character at a time, then "= 10", then each art award.
  async function showCompletion(source, awards, earned) {
    const stage = $("stage");
    stage.textContent = "";
    const line = document.createElement("div");
    line.className = "formula-reveal";
    stage.append(line);
    for (const [index, char] of [...source].entries()) {
      if (index) await sleep(200);
      line.append(char === "r" ? "√" : char);
      audio.effect("10kansei_open.mp3");
    }
    await sleep(400);
    const equal = document.createElement("span");
    equal.className = "equal";
    equal.textContent = " = 10";
    line.append(equal);
    await audio.effect("10kansei_equal.mp3");
    audio.effect("10kansei_last.mp3");
    for (const [index, [title, points]] of awards.entries()) {
      await sleep(500);
      const award = document.createElement("div");
      award.className = `award${title === "All Clear！" ? " all-clear" : ""}`;
      award.textContent = `${title} +${points}`;
      stage.append(award);
      audio.effect(title === "All Clear！" ? "Allclear.mp3" : `10kansei_gei${Math.min(index + 1, 5)}.mp3`);
    }
    const total = document.createElement("div");
    total.className = "earned";
    total.textContent = `+${earned}P`;
    stage.append(total);
    log(`10を作りました: ${source.replace(/r/g, "√")} = 10（+${earned}P）`, "good");
  }

  function tick() {
    const game = state.game;
    if (!game || game.gameOver) return;
    const now = performance.now();
    const remaining = state.clock.remaining(now);
    const seconds = $("clock-seconds");
    seconds.textContent = `${Math.ceil(remaining)} 秒`;
    seconds.classList.toggle("low", remaining <= 10);
    $("clock-bar").style.width = `${Math.min(100, (remaining / state.clock.cap) * 100)}%`;
    document.body.classList.toggle("danger", remaining <= 10 || game.stack.length >= game.limit);
    if (remaining <= 0 && !state.busy) return endGame("timeout");
    state.frame = requestAnimationFrame(tick);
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
    cancelAnimationFrame(state.frame);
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
    $("clear-formula").addEventListener("click", clearFormula);
    const input = $("formula");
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
      }
    });
    $("again").addEventListener("click", () => startGame(state.lastDifficulty || profile.last_difficulty));
    $("to-title").addEventListener("click", () => {
      audio.stopMusic();
      renderTitle();
      show("title-screen");
    });
    renderTitle();
    show("title-screen");
  }

  setUp();
})();
