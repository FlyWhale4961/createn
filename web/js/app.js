// CreaTEN: the page. Connects the rules (game.js), the save (save.js) and the sound (audio.js) to the screen.
(function () {
  "use strict";
  const C = window.CreaTEN;
  const $ = (id) => document.getElementById(id);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const WEB_VERSION = "ブラウザ試作版 0.6";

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
    "Allclear.mp3", "gameover.mp3", "item.mp3", "createn.mp3", C.ACHIEVEMENT_SOUND];
  let persistenceAsked = false;
  let welcomeDismissed = false;

  // ---------- achievements ----------
  // Unlocks are shown at the top right. While a 10 is being celebrated they wait, so the achievement
  // sound never lands on the scoring sounds; several close together play the sound once (AchievementAnnouncer).
  const announcer = {
    held: false,
    pending: [],
    lastSound: -Infinity,
    announce(achievement) {
      if (this.held) this.pending.push(achievement);
      else this.show([achievement]);
    },
    hold() {
      this.held = true;
    },
    release() {
      this.held = false;
      const waiting = this.pending;
      this.pending = [];
      if (waiting.length) this.show(waiting);
    },
    show(unlocked) {
      for (const achievement of unlocked) showToast(achievement);
      const now = performance.now();
      if (now - this.lastSound < 1200) return;
      this.lastSound = now;
      audio.effect(C.ACHIEVEMENT_SOUND);
    },
  };

  const RARITY_COLOR = { C: "#a9b8bc", B: "#a8ead2", A: "#8fd0ff", S: "#ffc86a", SS: "#ff8fd8" };

  function showToast(achievement) {
    const toast = document.createElement("div");
    toast.className = "toast";
    toast.style.setProperty("--rarity", RARITY_COLOR[achievement.rarity] || COLORS_PAPER);
    const parts = [["toast-head", `★ 実績解除　${achievement.rarity}`], ["toast-name", achievement.name],
                   ["toast-condition", achievement.condition]];
    if (achievement.reward) parts.push(["toast-reward", "報酬：" + achievement.reward]);
    for (const [className, text] of parts) {
      const line = document.createElement("div");
      line.className = className;
      line.textContent = text;
      toast.append(line);
    }
    $("toasts").append(toast);
    setTimeout(() => toast.remove(), 4000);
  }
  const COLORS_PAPER = "#f6f3e8";

  // 「どうしようもないよね」's proof runs a little at a time beside the game; at the end it hurries.
  let proofOptions = null;
  const tracker = new C.Tracker({
    profile, catalog: C.SHOP_CATALOG, difficulties: C.DIFFICULTIES,
    save: () => C.saveProfile(storage, tracker.profile),
    notify: (achievement) => announcer.announce(achievement),
    prover: (cards) => {
      proofOptions = { timeLimit: 20, slice: 4 };
      return C.provesNoTen(cards, proofOptions);
    },
  });

  // ---------- screens ----------
  function show(screen) {
    for (const id of ["title-screen", "play-screen", "result-screen", "achievements-screen", "records-screen",
                      "manual-screen", "quiz-screen", "info-screen"]) {
      $(id).hidden = id !== screen;
    }
    window.scrollTo(0, 0);
  }

  // ---------- title ----------
  function renderTitle() {
    $("version").textContent = WEB_VERSION;
    const buttons = $("difficulty-buttons");
    buttons.textContent = "";
    // The tutorial sits above the difficulties, as 0, for whoever has never played (difficulty_menu).
    const done = tracker.isUnlocked("tutorial");
    const tutorialButton = document.createElement("button");
    tutorialButton.type = "button";
    tutorialButton.className = "button tutorial-button";
    const tutorialName = document.createElement("span");
    tutorialName.textContent = "0　チュートリアル" + (done ? "　✓" : "");
    const tutorialNote = document.createElement("small");
    tutorialNote.textContent = done ? "クリア済み" : "はじめての方におすすめ";
    tutorialButton.append(tutorialName, tutorialNote);
    tutorialButton.addEventListener("click", () => startTutorial());
    buttons.append(tutorialButton);
    // On the first visit (no game played, tutorial not done) the tutorial is offered (offer_tutorial).
    $("welcome").hidden = !(profile.plays === 0 && !done && !welcomeDismissed);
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
      button.addEventListener("click", () => startGame(difficulty.key, state.titleCommands || []));
      buttons.append(button);
    }
    renderRecords();
    const rows = tracker.rows();
    $("open-achievements").textContent = `実績（${rows.filter(([, when]) => when).length} / ${rows.length}）`;
    $("bgm-volume").value = audio.bgmVolume;
    $("se-volume").value = audio.seVolume;
    $("bgm-value").textContent = `${audio.bgmVolume}%`;
    $("se-value").textContent = `${audio.seVolume}%`;
    renderTitleCommands();
  }

  // ---------- hidden commands (裏コマンド): typed at the title or on the result ----------
  // Anyone may type them (as in the window version); the achievements only tell what they are.
  const commandFields = {};

  // With a keyboard, the page types into the field itself (as in the formula), so Japanese input
  // never starts; on a touch screen it is an ordinary field with the phone's keyboard.
  function makeCommandField(inputId, formId, onEnter) {
    const input = $(inputId);
    if (!touchScreen) input.readOnly = true;
    const enter = () => {
      const text = input.value;
      input.value = "";
      onEnter(text);
    };
    $(formId).addEventListener("submit", (event) => {
      event.preventDefault();
      enter();
    });
    return {
      input,
      clear() { input.value = ""; },
      // A key pressed on the screen (not in another field). Returns true when it was used.
      key(event) {
        const key = event.key;
        if (key === "Enter") {
          if (!input.value.trim()) return false;
          enter();
          return true;
        }
        if (key === "Backspace") {
          if (!input.value) return false;
          input.value = input.value.slice(0, -1);
          return true;
        }
        if (key === "Escape") {
          if (!input.value) return false;
          input.value = "";
          return true;
        }
        if (key.length === 1) {
          if (input.value.length < 40) input.value += toHalfWidth(key);
          return true;
        }
        return false;
      },
    };
  }

  // The commands in typed text, in their usual order, or null.
  function readCommands(text) {
    const commands = C.modeCommands(toHalfWidth(text));
    return commands && C.MODE_COMMANDS.filter((command) => commands.includes(command));
  }

  function commandStatus(id, text, bad = false) {
    const line = $(id);
    line.textContent = text;
    line.classList.toggle("bad", bad);
  }

  // At the title: the command waits for a difficulty to be chosen (start_menu).
  function titleCommand(text) {
    if (!text.trim()) return;
    const commands = readCommands(text);
    if (!commands) {
      audio.effect("error.mp3");
      commandStatus("title-command-status", "そのコマンドはありません。", true);
      return;
    }
    audio.effect("item.mp3");
    state.titleCommands = commands;
    renderTitleCommands();
  }

  function renderTitleCommands() {
    const commands = state.titleCommands || [];
    $("difficulty-buttons").classList.toggle("mode-on", commands.length > 0);
    commandStatus("title-command-status", commands.length
      ? `裏コマンド ${commandLabel(commands)}：難易度を選ぶと、このモードで始まります（Escで取り消し）` : "");
  }

  // On the result: Enter alone plays again in the same mode; a command starts that mode (ask_continue).
  function resultCommand(text) {
    if (!text.trim()) {
      $("again").click();
      return;
    }
    const word = toHalfWidth(text).trim().toLowerCase();
    if (["y", "yes"].includes(word)) return $("again").click();
    if (["q", "quit", "n", "no", "m", "menu", "メニュー"].includes(word)) return $("to-title").click();
    const commands = readCommands(text);
    if (!commands) {
      audio.effect("error.mp3");
      commandStatus("result-command-status", "そのコマンドはありません。", true);
      return;
    }
    startGame(state.lastDifficulty || profile.last_difficulty, commands);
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
      tracker.profile = profile;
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
    // scene: "play" or "shop". shop: the open shop ({ offers, phase, deadline, readyAt, ... }).
    scene: "play", shop: null, shopHeld: false, roundStarted: false,
    scratch: null, // { position, marks: Set of card ids } while choosing cards for スクラッチ
    clearNoted: false,
    // mode: "game", "tutorial" or "quiz". practice: the tutorial step / quiz problem being played.
    // next: what Enter (or the big button) does once a tutorial step or a quiz is over.
    mode: "game", practice: null, next: null,
    // The hidden commands: waiting at the title, of this game, and of the last game (for もう一度).
    titleCommands: [], commands: [], lastCommands: [],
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
  function clickCard(card, element) {
    if (state.busy || !state.game || state.scene !== "play") return;
    if (state.scratch) return toggleScratchMark(card.id);
    closeWildMenu();
    if (state.picks.has(card.id)) unpick(card.id);
    else if (isWild(card.symbol)) return openWildMenu(card, element); // a wild card asks what it stands for
    else pick(card.id, card.symbol === "√" ? "r" : card.symbol);
    updatePreview();
  }

  // ---------- wild cards ----------
  const WILD_TOKENS = {
    [C.WILD_NUMBER]: [..."0123456789"],
    [C.WILD_OPERATOR]: ["+", "-", "*", "/", "^", "!", "r", "log", "'"],
  };

  function openWildMenu(card, element) {
    const menu = $("wild-menu");
    menu.textContent = "";
    for (const token of WILD_TOKENS[card.symbol]) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `button ${/[0-9]/.test(token) ? "digit" : "mint"}`;
      button.textContent = token === "r" ? "√" : token;
      button.addEventListener("click", () => {
        closeWildMenu();
        if (!state.game || state.busy) return;
        pick(card.id, token);
        updatePreview();
      });
      menu.append(button);
    }
    menu.hidden = false;
    const box = element.getBoundingClientRect();
    const width = menu.offsetWidth;
    menu.style.left = `${Math.max(6, Math.min(window.innerWidth - width - 6, box.left + box.width / 2 - width / 2))}px`;
    menu.style.top = `${box.bottom + 6}px`;
  }

  function closeWildMenu() {
    $("wild-menu").hidden = true;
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

  // One key in the formula field. Returns true when the page used it (the browser then does nothing).
  // Editing keys work as in any text field; selections made with the mouse or Shift work too.
  function formulaKey(event) {
    const input = $("formula");
    const key = event.key;
    if (fieldKey(key)) return true;
    if (state.busy || input.disabled || !state.game) return false;
    const start = input.selectionStart;
    const end = input.selectionEnd;
    const length = input.value.length;
    if (event.ctrlKey || event.metaKey) {
      const lower = key.toLowerCase();
      if (lower === "x" && start !== end) { // cut (copying a selection works by itself)
        navigator.clipboard?.writeText(input.value.slice(start, end)).catch(() => {});
        editFormula("", start, end);
        return true;
      }
      return false; // select all, copy and paste are the browser's
    }
    if (key === "Backspace" || key === "Delete") {
      if (start !== end) editFormula("", start, end);
      else if (key === "Backspace" && start > 0) editFormula("", start - 1, start);
      else if (key === "Delete" && start < length) editFormula("", start, start + 1);
      return true;
    }
    if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(key)) {
      const caret = caretOf(input);
      const step = { ArrowLeft: caret - 1, ArrowRight: caret + 1, Home: 0, End: length }[key];
      const to = Math.max(0, Math.min(length, step));
      if (event.shiftKey) { // grow or shrink the selection from its fixed end
        const anchor = input.selectionDirection === "backward" ? end : start;
        input.setSelectionRange(Math.min(anchor, to), Math.max(anchor, to), to < anchor ? "backward" : "forward");
      } else if (start !== end && (key === "ArrowLeft" || key === "ArrowRight")) {
        const edge = key === "ArrowLeft" ? start : end; // an arrow first collapses a selection
        input.setSelectionRange(edge, edge);
      } else {
        input.setSelectionRange(to, to);
      }
      showCaret();
      return true;
    }
    if (key.length === 1) {
      typeIntoFormula(toHalfWidth(key));
      return true;
    }
    return false;
  }

  // Where the caret is: the moving end of a selection.
  function caretOf(input) {
    return input.selectionDirection === "backward" ? input.selectionStart : input.selectionEnd;
  }

  function typeIntoFormula(text) {
    const input = $("formula");
    editFormula(text, input.selectionStart, input.selectionEnd);
  }

  function editFormula(text, start, end) {
    const input = $("formula");
    input.setRangeText(text, start, end, "end");
    syncPicks();
    updatePreview();
    showCaret();
  }

  // A read-only field shows no caret of its own, so the page draws one (the formula is in a
  // fixed-width font, so the place of each character is known).
  let measure = null;
  function showCaret() {
    const input = $("formula");
    const caret = $("caret");
    if (!caret) return;
    const visible = document.activeElement === input && !input.disabled && input.selectionStart === input.selectionEnd;
    caret.hidden = !visible;
    if (!visible) return;
    measure = measure || document.createElement("canvas").getContext("2d");
    const style = getComputedStyle(input);
    measure.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const before = input.value.slice(0, input.selectionStart);
    const x = input.offsetLeft + parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth)
      + measure.measureText(before).width - input.scrollLeft;
    caret.style.left = `${Math.round(x)}px`;
    caret.style.top = `${input.offsetTop + (input.offsetHeight - caret.offsetHeight) / 2}px`;
    caret.style.animation = "none"; // restart the blink, so the caret is on right after a move
    void caret.offsetWidth;
    caret.style.animation = "";
  }

  // Enter, Esc and ↑ in the formula field. Returns true when the key was used.
  function fieldKey(key) {
    const input = $("formula");
    if (key === "Enter") {
      submitFormula();
      return true;
    }
    if (key === "Escape") {
      clearFormula();
      return true;
    }
    if (key === "ArrowUp" && !input.value) {
      recallFormula();
      return true;
    }
    return false;
  }

  // Full-width letters and symbols (and ー, ×, ÷, −, ’) as the game's own symbols, one for one.
  function toHalfWidth(text) {
    const special = { "ー": "-", "−": "-", "‐": "-", "×": "*", "÷": "/", "’": "'", "′": "'", "　": " ", "√": "r" };
    return text.replace(/[\uFF01-\uFF5Eー−‐×÷’′　√]/g, (char) =>
      special[char] ?? String.fromCharCode(char.charCodeAt(0) - 0xFEE0));
  }

  function setFormula(text, picks = new Map()) {
    $("formula").value = text;
    state.picks = picks;
    state.lastText = text;
    showCaret();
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
    renderItems();
  }

  function insertText(text) {
    const input = $("formula");
    input.setRangeText(text, input.selectionStart, input.selectionEnd, "end");
    input.focus();
    showCaret();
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
        element.addEventListener("click", () => clickCard(card, element));
      }
      rack.append(element);
    }
    const fresh = game.stack.filter((card) => !state.lastIds.has(card.id));
    state.lastIds = new Set(game.stack.map((card) => card.id));
    const full = game.stack.length >= game.limit;
    const info = $("stack-info");
    info.textContent = state.mode !== "game" ? `カード ${game.stack.length}枚`
      : game.stack.length > game.limit ? `スタック ${game.stack.length}/${game.limit}　上限を超えました！`
      : full ? `スタック ${game.stack.length}/${game.limit}　満杯！ 次のドローでゲームオーバー`
      : `スタック ${game.stack.length}/${game.limit}`;
    info.classList.toggle("full", full && state.mode === "game");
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
    const hint = game.currentHint();
    const marks = state.scratch ? state.scratch.marks : new Set();
    $("rack").querySelectorAll(".card[data-id]").forEach((element) => {
      const id = Number(element.dataset.id);
      element.classList.toggle("picked", state.picks.has(id));
      element.classList.toggle("matched", used.has(id) && !state.picks.has(id));
      element.classList.toggle("hinted", hint.has(id));
      element.classList.toggle("marked", marks.has(id));
    });
    const typed = Boolean(text.trim());
    const canDraw = state.mode === "game"
      || (state.mode === "tutorial" && state.practice.step.draw && !state.practice.drawn);
    const hintLine = $("hint");
    if (typed && preview.missing.length && !/^a\d/i.test(text.trim())) {
      hintLine.textContent = `スタックに「${preview.missing[0]}」がありません`;
      hintLine.className = "hint bad";
    } else {
      const recallKey = touchScreen ? "↶" : "↑";
      const empty = canDraw ? "何も入力せずにEnterでドロー" : "式を入力してEnterで決定";
      hintLine.textContent = typed ? "Enterで決定　Escで全解除" : state.recall ? `${empty}　${recallKey}で復元` : empty;
      hintLine.className = "hint";
    }
    // Right after a mistake the reason also shows under the field (on a phone the messages are far below).
    if (typed || !state.game) state.errorHint = "";
    if (state.errorHint) {
      hintLine.textContent = state.errorHint;
      hintLine.className = "hint bad";
    }
    hintLine.hidden = Boolean(state.scratch);
    // The helpers light up only when they would do something (update_confirm).
    $("clear-button").disabled = state.busy || !text;
    $("recall-button").disabled = state.busy || !state.recall || text === state.recall.text;
    showCaret();
    const drawButton = $("draw-button");
    if (state.next) return; // a finished step or problem: the button moves on
    drawButton.textContent = typed || !canDraw ? "決定 ↵" : "次をドロー";
    drawButton.disabled = state.busy || (!typed && !canDraw);
    drawButton.classList.toggle("confirm-button", typed || !canDraw);
    drawButton.classList.toggle("danger-button", state.mode === "game" && !typed && game.stack.length >= game.limit);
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
    if (state.game && state.game.unlimitedTime) return; // time: no clock to add to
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
  // The badges under the points (draw_combo): the combo, and ポイント増幅器 when it is working.
  // They stay on one line. When they do not fit, they get shorter words step by step, the combo
  // badge first but its words last of all (they say what to do next), as in the window version.
  const BADGE_PLANS = [["full", "full"], ["compact", "full"], ["compact", "compact"],
    ["compact", "tiny"], ["compact", "gauge"], ["gauge", "gauge"]];

  function renderCombo() {
    const game = state.game;
    const box = $("combo");
    box.textContent = "";
    if (!game) return;
    const badges = [];
    const combo = C.comboBadge({ combo: game.comboCount, since: game.drawsSinceMake, window: game.comboWindow,
                                 double: game.doubleMakesRemaining });
    if (combo) {
      badges.push({ kind: "combo-badge", last: combo.last, steps: combo.steps, lit: combo.lit, big: true,
                    words: { full: [combo.head, combo.note], compact: [combo.compactHead, combo.compactNote],
                             tiny: [combo.compactHead, combo.compactNote] } });
    }
    const double = game.doubleMakesRemaining;
    if (double > 0) { // how many more 10s are doubled, as a five-step gauge emptied by each 10
      badges.push({ kind: "amplifier", last: false, steps: 5, lit: Math.min(double, 5), big: false,
                    words: { full: ["ポイント×2", `あと${double}回`], compact: ["2倍", `あと${double}回`], tiny: ["2倍", ""] } });
    }
    if (!badges.length) return;
    for (const plan of BADGE_PLANS) {
      box.textContent = "";
      badges.forEach((badge, index) => box.append(badgePill(badge, plan[index])));
      if (badgesWidth(box) <= box.clientWidth + 1) return;
    }
    box.textContent = "";
    box.append(badgePill(badges[0], "gauge")); // at the very least the first gauge
  }

  // The width the badges need side by side (measured, since a right-aligned row hides its overflow).
  function badgesWidth(box) {
    const pills = [...box.children];
    const gap = parseFloat(getComputedStyle(box).columnGap) || 0;
    return pills.reduce((sum, pill) => sum + pill.getBoundingClientRect().width, 0) + gap * (pills.length - 1);
  }

  function badgePill(badge, level) {
    const pill = document.createElement("div");
    pill.className = `badge-pill ${badge.kind}${badge.last ? " last" : ""}`;
    if (level !== "gauge") {
      const [head, note] = badge.words[level];
      const headSpan = document.createElement("span");
      headSpan.className = "badge-head";
      headSpan.textContent = head;
      pill.append(headSpan);
      if (note) {
        const noteSpan = document.createElement("span");
        noteSpan.className = "badge-note";
        noteSpan.textContent = note;
        pill.append(noteSpan);
      }
    }
    const gauge = document.createElement("span");
    gauge.className = `gauge${badge.big ? " big" : ""}`;
    for (let step = 0; step < badge.steps; step++) {
      const square = document.createElement("i");
      if (step < badge.lit) square.className = badge.last && step === badge.lit - 1 ? "lit blink" : "lit";
      gauge.append(square);
    }
    pill.append(gauge);
    return pill;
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
  async function celebrate(source, positions, awards, pointsBefore, combo, multiplier = 1, { points = true } = {}) {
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
    let shown = pointsBefore + multiplier;
    if (points) setPoints(shown, { pulse: true });
    const strength = Math.min(combo, 5);
    const box = equal.span.getBoundingClientRect();
    burstAt(box.right - 30, box.top + box.height / 2, 26 + 8 * strength, 1 + 0.12 * strength);
    state.kick = Math.min(1.6, 0.7 + 0.2 * combo);
    for (const [index, [title, points]] of awards.entries()) {
      await sleep(500);
      const line = stageAddLine(`${title}+${points}`);
      const allClear = title === "All Clear！";
      audio.effect(allClear ? "Allclear.mp3" : `10kansei_gei${Math.min(index + 1, 5)}.mp3`);
      shown += points * multiplier;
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
    announcer.release();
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
  // commands: the hidden commands of this game (["time", "operator", "number"], in that order).
  async function startGame(difficultyKey, commands = []) {
    if (!persistenceAsked) {
      persistenceAsked = true;
      C.requestPersistence(navigator); // ask once, from this click
    }
    const game = new C.Game({ difficulty: difficultyKey });
    game.unlimitedTime = commands.includes("time");
    game.operatorsUnleashed = commands.includes("operator");
    game.numbersUnleashed = commands.includes("number");
    state.commands = commands;
    state.titleCommands = [];
    state.game = game;
    setBusy(false);
    state.lastIds = new Set();
    state.started = performance.now();
    state.awayAtStart = awayTime();
    state.clock = new C.Clock(game.difficulty.thinkingTime, game.difficulty.timeCap, performance.now());
    state.recall = null;
    state.kick = 0;
    state.scene = "play";
    state.shop = null;
    state.shopHeld = false;
    state.roundStarted = false;
    state.scratch = null;
    state.clearNoted = false;
    state.clearOffer = null;
    state.holdClear = false;
    state.freePlay = false;
    state.ending = false;
    proofOptions = null;
    setMode("game");
    tracker.gameStarted(game);
    game.listener = (event, data) => tracker.handle(game, event, data);
    game.showShopLock = config.show_shop_lock === true;
    showShopPanel(false);
    renderItems();
    renderShopLock();
    profile.last_difficulty = difficultyKey;
    C.saveProfile(storage, profile);
    hideStage();
    setFormula("");
    show("play-screen");
    setPoints(0);
    if (game.difficulty.intro) audio.musicWithIntro(game.difficulty.intro, game.difficulty.music);
    else audio.music(game.difficulty.music);
    // operator and number together clear the game at once: the clear screen comes before the first draw.
    game.checkClear();
    if (!(await settleClear()) || state.game !== game) return;
    drawCard();
    log(`${game.difficulty.name}でスタート！ 計算結果が10になる式を作りましょう。`);
    $("formula").focus();
  }

  // The draw button (or Enter on an empty field). As in play_one_game: the round that ends may
  // open the shop first; then the next card is drawn; going over the limit may open a last shop.
  async function drawCard() {
    const game = state.game;
    if (state.next && !state.busy) return state.next();
    if (!game || game.gameOver || state.busy || state.scene !== "play") return;
    if (state.mode !== "game") return practiceDraw();
    endScratch();
    closeWildMenu();
    if (state.roundStarted && !state.shopHeld && !game.shopLocked && game.rng.random() < game.shopChance) {
      await runShop();
      if (!(await settleClear()) || state.game !== game || game.gameOver) return;
    }
    const card = game.draw();
    state.roundStarted = true;
    state.shopHeld = false;
    audio.effect(isWild(card.symbol) ? "draw_w.mp3" : "draw.mp3");
    hideStage();
    state.errorHint = "";
    $("log").textContent = "";
    $("draw-info").textContent = `ドロー ${game.score}：${cardLabel(card.symbol)}`;
    afterChange($("draw-button"));
    addTime(game.difficulty.drawBonus);
    if (game.stackOver) {
      // Over the limit: the shop may still open once, a last chance for セーフティーネット.
      state.shopHeld = true;
      if (!game.shopLocked && game.rng.random() < game.shopChance) {
        state.holdClear = true; // a clear bought here is offered after the shop is fully settled
        await runShop();
        if (state.game !== game) return;
        game.catchOverflow(); // a safety net bought in this very shop still saves the run
        afterChange();
        tracker.gameOverShopClosed(game);
        state.holdClear = false;
        if (!(await settleClear()) || state.game !== game) return;
      }
      if (game.stackOver) endGame("stack");
    }
  }

  // ---------- the clear (offer_clear_reward) ----------
  // Once both 解き放たれた数字 and 演算子 are on, the clear screen asks whether to play on freely.
  // Resolves true to play on (or when there is nothing to settle), false when the game ended there.
  function settleClear() {
    const game = state.game;
    if (game && game.clearResult && !state.clearNoted && !state.shop && !state.holdClear) {
      state.clearNoted = true;
      state.clearOffer = offerClear(game);
    }
    return state.clearOffer || Promise.resolve(true);
  }

  // The clear comes first with its result and jingle; then 自由プレイ or back to the title.
  function offerClear(game) {
    state.clock.pause(performance.now());
    tracker.cleared(game);
    endScratch();
    closeWildMenu();
    hideStage();
    audio.music(game.difficulty.clearMusic, { loop: false });
    showClearScreen(game);
    return new Promise((resolve) => {
      state.clearChoice = (playOn) => {
        state.clearChoice = null;
        if (state.game !== game) return;
        state.resultParticles.clear();
        $("result-stamp").classList.remove("on");
        if (playOn) {
          state.freePlay = true;
          tracker.enterFreePlay(); // nothing more is unlocked once the game is cleared
          if (game.difficulty.intro) audio.musicWithIntro(game.difficulty.intro, game.difficulty.music);
          else audio.music(game.difficulty.music);
          show("play-screen");
          state.clock.resume(performance.now());
          log("自由プレイを続けます。", "good");
          updatePreview();
          $("formula").focus();
          resolve(true);
        } else {
          resolve(false);
          endGame("clear", { toTitle: true }); // the clear was the result: straight back to the title
        }
      };
    });
  }

  // After the stack, the points or the items changed: show it all again. New cards fly in from `source`.
  function afterChange(source = null) {
    const game = state.game;
    if (!game) return;
    if (game.safetyNetFired) {
      game.safetyNetFired = false;
      log("セーフティーネットが発動！ スタックをすべて消去しました。", "good");
      state.kick = 1.6; // the backdrop surges, like a narrow escape
    }
    state.clock.cap = game.mainTimeCap;
    const fresh = renderStack();
    if (source) flyIn(fresh.slice(-2), source); // one or two new cards fly; a whole new stack just appears
    setPoints(game.points, { pulse: game.points > state.shownPoints });
    renderItems();
    renderCombo();
    updatePreview();
    settleClear();
  }

  async function submitFormula() {
    const game = state.game;
    if (!game || state.busy || game.gameOver) return;
    const input = $("formula");
    const formula = input.value;
    if (!formula.trim()) return drawCard();
    // The commands of the window version still work when typed.
    const command = formula.trim().toLowerCase();
    const activation = /^a(\d+)((?:\s+\d+)*)$/.exec(command);
    if (activation) {
      setFormula("");
      return useItem(Number(activation[1]), activation[2].split(/\s+/).filter(Boolean).map(Number), { typed: true });
    }
    if (command === "q") return giveUp();
    if (command === "shop" && game.showShopLock) {
      setFormula("");
      return toggleShopLock();
    }
    if (state.mode !== "game") return practiceSubmit(formula);
    // A hidden command the player has found, typed in play: 任意コード実行？ (command_typed).
    const typedCommands = C.modeCommands(toHalfWidth(formula));
    if (typedCommands && tracker.commandTyped(typedCommands)) {
      setFormula("");
      state.errorHint = "";
      updatePreview();
      return;
    }
    const before = game.stack.slice();
    const pointsBefore = game.points;
    let result;
    // Achievements unlocked by this 10 wait until its celebration is over.
    announcer.hold();
    try {
      result = game.submit(formula, new Set(state.picks.keys()));
    } catch (error) {
      announcer.release();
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
    await celebrate(result.source, positions, game.lastAwards, pointsBefore, game.comboCount, result.multiplier);
    setPoints(game.points);
    state.clock.resume(performance.now());
    addTime(C.MAKE_TIME_BONUS, { pulse: true });
    setBusy(false);
    renderStack();
    updatePreview();
    updateCounters();
    renderItems();
    input.focus();
  }

  // ---------- items ----------
  // The rules give the Python version's messages (so the two can be compared). A few are worded
  // for the terminal; the page shows them without the parts the screen already shows.
  function forScreen(text) {
    return text.replace(/^(現在と今後のスタックを解き放ちました): .*$/m, "$1。");
  }
  function renderItems() {
    const game = state.game;
    const box = $("item-slots");
    box.textContent = "";
    if (!game) return;
    $("items-title").textContent = `アイテム（${game.inventory.length}/${game.inventoryLimit}）`;
    const exchanging = state.shop?.phase === "exchange";
    for (let i = 0; i < game.inventoryLimit; i++) {
      const held = game.inventory[i];
      const button = document.createElement("button");
      button.type = "button";
      const passive = Boolean(held) && C.PASSIVE_ITEM_KEYS.has(held.key);
      button.className = `button item-slot${held ? "" : " empty"}${passive ? " passive" : ""}${exchanging ? " exchange" : ""}`
        + `${state.scratch && state.scratch.position === i + 1 ? " scratching" : ""}`;
      const name = document.createElement("span");
      name.className = "item-name";
      name.textContent = `a${i + 1}: ${held ? game.itemLabel(i) : "空"}${passive ? "　◆常時" : ""}`;
      button.append(name);
      if (held) {
        const description = document.createElement("span");
        description.className = "item-desc";
        description.textContent = held.description;
        button.append(description);
        button.title = `${held.name}\n${held.description}`;
      }
      // Passive items cannot be used, but they can still be given up in the shop.
      const usable = Boolean(held) && (exchanging
        || (state.scene === "play" && !state.busy && !passive && !game.gameOver));
      button.disabled = !usable;
      button.addEventListener("click", () => (exchanging ? chooseExchange(i + 1) : pressItem(i + 1, button)));
      box.append(button);
    }
  }

  // An item button. スクラッチ takes the picked cards with it; with none picked it starts choosing.
  function pressItem(position, button) {
    const game = state.game;
    if (!game || state.busy || state.scene !== "play") return;
    const held = game.inventory[position - 1];
    if (!held) return;
    if (held.key === "scratch") {
      if (state.scratch) return finishScratch(); // second press: remove what was chosen
      if (state.picks.size) {
        if (state.picks.size > 3) {
          audio.effect("error.mp3");
          return log("スクラッチで消せるのは3枚までです。", "bad");
        }
        const targets = game.stack.map((card, index) => (state.picks.has(card.id) ? index + 1 : 0)).filter(Boolean);
        return useItem(position, targets, { source: button });
      }
      return startScratch(position);
    }
    endScratch();
    return useItem(position, [], { source: button });
  }

  async function useItem(position, targets, { source = null } = {}) {
    const game = state.game;
    if (!game || state.busy || state.scene !== "play" || game.gameOver) return;
    closeWildMenu();
    const held = game.inventory[position - 1];
    const options = {};
    if (held && held.key === "cheat_sheet") {
      // The search runs a little at a time so the page keeps moving; the clock waits for it.
      setBusy(true);
      state.clock.pause(performance.now());
      $("hint").textContent = "カンニングペーパー：10を作れるカードを探しています…";
      options.cheatExpression = await C.findTenExpressionAsync(game.stack, { timeLimit: 5 });
      state.clock.resume(performance.now());
      setBusy(false);
      if (state.game !== game || game.gameOver) return;
    }
    // As in the window version, using an item empties the field; ↶ 復元 brings the formula back.
    rememberFormula();
    setFormula("");
    const scoreBefore = game.score;
    let result;
    try {
      result = game.activateItem(position, targets, options);
    } catch (error) {
      if (!(error instanceof C.ItemError)) throw error;
      audio.effect("error.mp3");
      log(error.message, "bad");
      state.errorHint = error.message;
      updatePreview();
      return;
    }
    audio.effect("item.mp3");
    if (game.itemAllClear) {
      game.itemAllClear = false;
      audio.effect("Allclear.mp3");
      state.kick = 1.2;
    }
    if (game.score > scoreBefore) {
      const drawn = game.stack.find((card) => card.id === game.lastDrawnId);
      if (drawn) audio.effect(isWild(drawn.symbol) ? "draw_w.mp3" : "draw.mp3"); // none: a safety net took it
    }
    if (held && held.key === "cheat_sheet" && game.currentHint().size) {
      result = "光っているカードで10が作れます。"; // the cards themselves show which ones
    }
    hideStage();
    for (const [index, line] of forScreen(result).split("\n").filter(Boolean).entries()) {
      log(index ? line : `アイテム発動: ${line}`, "item-line");
    }
    afterChange(source || $("items"));
    if (game.score > scoreBefore) addTime((game.score - scoreBefore) * game.difficulty.drawBonus);
    if (!(await settleClear()) || state.game !== game) return;
    if (game.shopRequested) {
      game.shopRequested = false;
      await runShop();
      if (!(await settleClear()) || state.game !== game) return;
    }
    if (game.stackOver) endGame("stack");
  }

  // ---------- スクラッチ: choosing the cards to remove ----------
  function scratchLimit() {
    return Math.min(3, state.game.stack.length);
  }

  function startScratch(position) {
    if (!state.game.stack.length) {
      audio.effect("error.mp3");
      return log("消せるカードがありません。", "bad");
    }
    state.scratch = { position, marks: new Set() };
    $("mode-bar").hidden = false;
    refreshScratch();
    renderItems();
  }

  function toggleScratchMark(id) {
    const marks = state.scratch.marks;
    if (marks.has(id)) marks.delete(id);
    else if (marks.size < scratchLimit()) marks.add(id);
    refreshScratch();
  }

  function refreshScratch() {
    if (!state.scratch) return;
    const count = state.scratch.marks.size;
    $("mode-text").textContent = `スクラッチ：消すカードをクリック（${count}/${scratchLimit()}枚）。`
      + "もう一度スクラッチを押すか「選んだカードを消す」で確定、Escでやめる";
    $("mode-confirm").disabled = !count;
    updatePreview();
  }

  function finishScratch() {
    const scratch = state.scratch;
    if (!scratch || !scratch.marks.size) return; // nothing chosen yet: keep choosing
    const targets = state.game.stack.map((card, index) => (scratch.marks.has(card.id) ? index + 1 : 0)).filter(Boolean);
    endScratch();
    useItem(scratch.position, targets, { source: $("items") });
  }

  // Stop choosing (after removing, on やめる / Esc, or when something else happens).
  function endScratch() {
    if (!state.scratch) return;
    state.scratch = null;
    $("mode-bar").hidden = true;
    renderItems();
    updatePreview();
  }

  // ---------- ショップ縛り (shown only when turned on in the settings) ----------
  function renderShopLock() {
    const game = state.game;
    const button = $("shop-lock");
    button.hidden = !(game && game.showShopLock);
    if (game) button.textContent = `ショップ縛り：${game.shopLocked ? "ON" : "OFF"}`;
  }

  function toggleShopLock() {
    const game = state.game;
    if (!game || !game.showShopLock) return;
    game.shopLocked = !game.shopLocked;
    if (game.shopLocked) tracker.shopLockOn(game); // セールスお断り
    renderShopLock();
    updatePreview();
  }

  // ---------- the shop (run_shop) ----------
  const SHOP_GUARD = 1000; // ms after opening before anything can be bought (a draw click may still be going)

  function runShop() {
    const game = state.game;
    if (!game || game.shopLocked) return Promise.resolve();
    return new Promise((resolve) => {
      endScratch();
      closeWildMenu();
      audio.effect("shop_enter.mp3");
      const offers = game.shopOffers();
      tracker.shopOpened(game, offers);
      state.clock.pause(performance.now()); // the main clock waits while shopping
      state.shop = { offers, phase: "buy", item: null, resolve, readyAt: performance.now() + SHOP_GUARD,
                     deadline: game.unlimitedTime ? null : performance.now() + C.SHOP_TIME_LIMIT * 1000 };
      state.scene = "shop";
      rememberFormula();
      setFormula("");
      hideStage();
      $("log").textContent = "";
      log(`ショップ（${C.SHOP_TIME_LIMIT}秒）`, "heading");
      log("買えるのは1回に1つです。赤字はポイント不足です。");
      $("shop-title").textContent = "ショップ";
      showShopPanel(true);
      renderShop();
      renderItems();
      setTimeout(() => state.shop && renderShop(), SHOP_GUARD + 20);
    });
  }

  function showShopPanel(open) {
    // The shop takes the place of the hint line and the keys, at exactly their height,
    // so the page below it does not move while shopping.
    if (open && !$("controls").hidden) {
      const top = $("formula-row-end").getBoundingClientRect().bottom;
      const bottom = $("controls").getBoundingClientRect().bottom;
      $("shop").style.height = `${Math.round(bottom - top)}px`;
    }
    $("hint").hidden = open;
    $("shop").hidden = !open;
    $("give-up").disabled = open || state.busy; // as in the window version, not while shopping
    $("shop-lock").disabled = open;
    $("controls").hidden = open;
    $("formula").disabled = open || state.busy;
    $("rack").classList.toggle("locked", open || state.busy);
    for (const id of ["recall-button", "clear-button"]) if (open) $(id).disabled = true;
  }

  function renderShop() {
    const game = state.game;
    const shop = state.shop;
    if (!game || !shop) return;
    const ready = performance.now() >= shop.readyAt && shop.phase === "buy";
    const box = $("shop-offers");
    box.textContent = "";
    box.classList.toggle("many", shop.offers.length > 6);
    shop.offers.forEach((entry, index) => {
      const price = game.priceOf(entry);
      const listed = game.listPrice(entry);
      const affordable = price <= game.points;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "button offer";
      const span = (className, text) => {
        const element = document.createElement("span");
        element.className = className;
        element.textContent = text;
        return element;
      };
      // Name and price share the first line, so two rows of offers fit without scrolling.
      const top = document.createElement("span");
      top.className = "offer-top";
      top.append(span("offer-name", `${index + 1}. ${entry.name}`),
                 span(`offer-price${affordable ? "" : " short"}`, price !== listed ? `${listed}→${price}P` : `${price}P`));
      button.append(top, span("offer-desc", entry.description));
      const status = game.itemStatus(entry);
      if (status) button.append(span("offer-status", `▶ 今 ${status.split(" ").slice(1).join(" ")}`));
      button.title = `${entry.name}（${price}P）\n${entry.description}`;
      button.disabled = !(ready && affordable);
      button.addEventListener("click", () => buyOffer(index));
      box.append(button);
    });
    const leave = $("shop-leave");
    leave.hidden = shop.phase === "wait";
    leave.disabled = performance.now() < shop.readyAt;
    leave.textContent = shop.phase === "exchange" ? "購入を諦める" : "購入を見送る";
    document.querySelector(".shop-head").classList.toggle("exchange", shop.phase === "exchange");
    $("shop-caption").textContent = shop.phase === "exchange"
      ? "入れ替えるアイテムを右（スマホでは下）から選ぶ"
      : shop.phase === "wait" ? "" : "買う品を選ぶ（1〜9のキーでも選べます）";
    if (shop.phase === "buy" && !shop.scrolled) {
      shop.scrolled = true;
      box.scrollTop = 0; // a new shop starts at the top of its list
    }
  }

  function buyOffer(index, replace = null) {
    const game = state.game;
    const shop = state.shop;
    if (!game || !shop || performance.now() < shop.readyAt) return;
    if (shop.phase === "buy") shop.item = shop.offers[index];
    if (!shop.item) return;
    let result;
    try {
      result = game.buy(shop.item, replace);
    } catch (error) {
      if (error instanceof C.InventoryFullError) {
        const held = game.inventory.map((_, i) => `a${i + 1}:${game.itemLabel(i)}`).join(" / ") || "（空）";
        log(`インベントリは最大${game.inventoryLimit}個です: ${held}`);
        shop.phase = "exchange";
        renderShop();
        renderItems();
        return;
      }
      if (!(error instanceof C.ItemError)) throw error;
      audio.effect("error.mp3");
      log(error.message, "bad");
      return;
    }
    tracker.shopPurchase(game, shop.item.key);
    purchased(shop.item, result);
  }

  function chooseExchange(position) {
    if (state.shop?.phase === "exchange") buyOffer(null, position);
  }

  function purchased(entry, result) {
    const game = state.game;
    const shop = state.shop;
    audio.effect("shop_buy.mp3");
    if (game.lastDiscount) {
      const [listed, paid] = game.lastDiscount;
      const left = game.vipUsesLeft();
      log(`VIP会員証を使いました: ${listed}P → ${paid}P` + (left.length ? `（残り${left[0]}回）` : "（使い切りました）"));
    }
    if (result === null) {
      log(`「${entry.name}」を入手しました！（${entry.description}）`, "good");
    } else {
      log(`「${entry.name}」を購入し、即時発動しました！（${entry.description}）`, "good");
      for (const line of forScreen(result).split("\n")) log(line);
    }
    shop.phase = "wait";
    afterChange();
    renderShop();
    if (config.shop_purchase_wait === false) return closeShop();
    shop.waitUntil = performance.now() + C.PURCHASE_MESSAGE_SECONDS * 1000;
  }

  function leaveShop() {
    const shop = state.shop;
    if (!shop || shop.phase === "wait" || performance.now() < shop.readyAt) return;
    audio.effect("shop_no.mp3");
    log(shop.phase === "exchange" ? "購入を諦めました。ポイントは消費されません。" : "ショップを退出しました。");
    closeShop();
  }

  function shopTimedOut() {
    const shop = state.shop;
    audio.effect("shop_no.mp3");
    log(shop.phase === "exchange" ? "ショップの制限時間が終了しました。ポイントを消費せず退出します。"
      : "ショップの制限時間が終了しました。何も買わずに退出します。");
    closeShop();
  }

  function closeShop() {
    const shop = state.shop;
    if (!shop) return;
    state.shop = null;
    state.scene = "play";
    showShopPanel(false);
    state.clock.resume(performance.now());
    afterChange();
    renderShopLock();
    $("formula").focus();
    shop.resolve();
  }

  // The clock line while the shop is open: the shop's own 20 seconds, then the 5-second wait.
  function tickShop(now) {
    const shop = state.shop;
    const seconds = $("clock-seconds");
    let remaining;
    let limit;
    if (shop.phase === "wait") {
      remaining = Math.max(0, (shop.waitUntil - now) / 1000);
      limit = C.PURCHASE_MESSAGE_SECONDS;
      $("shop-caption").textContent = `残り ${state.game.points}P　${Math.ceil(remaining)}秒後にゲームへ戻ります`;
      if (remaining <= 0) return closeShop();
    } else if (shop.deadline === null) {
      seconds.textContent = "∞";
      return;
    } else {
      remaining = Math.max(0, (shop.deadline - now) / 1000);
      limit = C.SHOP_TIME_LIMIT;
      if (remaining <= 0) return shopTimedOut();
    }
    seconds.textContent = `${Math.ceil(remaining)} 秒`;
    seconds.style.color = remaining <= 5 ? COLORS.DANGER : COLORS.GOLD;
    $("clock-bar").style.width = `${Math.min(100, (remaining / limit) * 100)}%`;
  }

  // ---------- one loop for everything that moves (tick) ----------
  function tick(now) {
    const dt = Math.min(0.1, (now - (state.lastTick || now)) / 1000);
    state.lastTick = now;
    const game = state.game;
    // While the last-chance shop is open the stack is over its limit, but the game is not over yet.
    const playing = game && (state.shop || !game.gameOver) && !$("play-screen").hidden;
    let target = 0;
    if (playing && state.shop) {
      tickShop(now);
      if (FX.dangerTint) target = C.dangerTarget({ stackLeft: game.limit - game.stack.length });
    } else if (playing && game.unlimitedTime) {
      $("clock-seconds").textContent = "∞";
      $("clock-seconds").style.color = COLORS.MINT;
      $("clock-bar").style.width = "100%";
      if (FX.dangerTint && state.mode === "game") target = C.dangerTarget({ stackLeft: game.limit - game.stack.length });
    } else if (playing) {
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
    if (state.resultParticles && state.resultParticles.active) state.resultParticles.step(dt, COLORS.PAPER);
    requestAnimationFrame(tick);
  }

  const HEADLINES = {
    stack: (game) => [`ゲームオーバー！ スタックが上限の${game.limit}個を超えました。`, ""],
    timeout: () => ["ゲームオーバー！ 残り時間が0秒になりました。", ""],
    zero: () => ["ゲームオーバー！ 0除算を行おうとしました。", "Guiltyyyyyy!!!!!!!"],
    give_up: () => ["ゲームオーバー！ ギブアップしました。", ""],
    clear: () => ["GAME CLEAR！ クリア時のリザルト", state.freePlay ? "括弧内はクリア後の自由プレイ分です。" : ""],
  };

  // reason: how the game stopped. A cleared game is kept as a clear, however its free play ended.
  async function endGame(reason, { toTitle = false } = {}) {
    const game = state.game;
    if (!game || state.ending) return;
    state.ending = true;
    const shownReason = reason;
    if (game.clearResult) reason = "clear";
    game.over = reason;
    hideStage();
    endScratch();
    closeWildMenu();
    if (state.shop) {
      state.shop = null;
      state.scene = "play";
      showShopPanel(false);
    }
    setBusy(true);
    if (toTitle) audio.stopMusic();
    else audio.music("gameover.mp3", { loop: false }); // the clear had its jingle at the moment of clearing
    const seconds = (performance.now() - state.started - (awayTime() - state.awayAtStart)) / 1000;
    if (proofOptions) proofOptions.slice = 40; // finish the first-ten proof at full speed
    await tracker.gameEnded(game, reason);
    const record = C.makeRecord(game, reason, seconds, new Date(), tracker.thisGame.map((entry) => entry.name),
                                state.commands);
    const beaten = C.recordResult(profile, record);
    const saved = C.saveProfile(storage, profile);
    state.lastDifficulty = game.difficulty.key;
    state.lastCommands = state.commands;
    if (toTitle) {
      state.game = null;
      state.ending = false;
      setBusy(false);
      renderTitle();
      show("title-screen");
      $("save-status").textContent = saved ? "クリアの記録を保存しました。" : "このブラウザでは記録を保存できませんでした。";
      return;
    }
    showResult(game, shownReason, seconds, beaten, saved);
    state.game = null;
    state.ending = false;
  }

  // reason: how the game stopped (after a clear, how its free play ended).
  function showResult(game, reason, seconds, beaten, saved) {
    $("result-card").classList.remove("cleared");
    const [headline, sub] = HEADLINES[reason](game);
    $("result-headline").textContent = headline;
    $("result-sub").textContent = game.clearResult
      ? `クリア済み（自由プレイ）・難易度: ${game.difficulty.name}${commandLabel(state.commands)}　括弧内はクリア後の自由プレイ分です。`
      : sub || `難易度: ${game.difficulty.name}${commandLabel(state.commands)}`;
    const stats = $("result-stats");
    stats.textContent = "";
    const minutes = Math.floor(seconds / 60);
    // After a clear the numbers are those of the clear, with what free play added (result_value).
    const cleared = game.clearResult;
    const value = (base, now, unit = "") => (!cleared ? `${now}${unit}`
      : state.freePlay ? `${base}${unit}（${now - base >= 0 ? "+" : ""}${now - base}）` : `${base}${unit}`);
    for (const [label, text] of [
      ["最終スコア（ドロー回数）", value(cleared?.score, game.score)],
      ["10を作った回数", value(cleared?.makes, game.makes)],
      ["獲得ポイント", value(cleared?.totalPoints, game.totalPoints, "P")],
      ["プレイ時間", minutes ? `${minutes}分${Math.floor(seconds % 60)}秒` : `${Math.floor(seconds)}秒`],
    ]) {
      const dt = document.createElement("dt");
      dt.textContent = label;
      const dd = document.createElement("dd");
      dd.textContent = text;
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
    const unlocked = tracker.thisGame;
    $("result-achievements").textContent = unlocked.length
      ? "解除した実績　" + unlocked.map((entry) => "★ " + entry.name).join("　") : "";
    setResultMode("result");
    showTrivia(game, game.clearResult ? "clear" : reason);
    show("result-screen");
  }

  // 「ちなみに…」 (result_trivia): very lucky or unlucky first draws, or else a 10 that was still
  // in the stack. The search takes up to five seconds, a little at a time, while the result shows.
  async function showTrivia(game, reason) {
    const box = $("result-trivia");
    box.hidden = reason === "clear";
    if (reason === "clear") return;
    const text = $("result-trivia-text");
    const odds = C.drawTrivia(game.firstTenDraws, game.difficulty);
    if (odds) {
      text.textContent = odds;
      return;
    }
    // Over the limit, the card that was one too many is left out of the search.
    const cards = game.stack.filter((card) => card.id !== game.gameOverDrawnId);
    const ids = new Set(cards.map((card) => card.id));
    const proven = tracker.hopelessIds;
    const run = (state.triviaRun = (state.triviaRun || 0) + 1);
    let hint = null;
    if (!(proven && proven.size === ids.size && [...proven].every((id) => ids.has(id))) && cards.length) {
      text.textContent = "残ったスタックで10を作れたか調べています…";
      hint = await C.findTenExpressionAsync(cards, { timeLimit: 5 });
    }
    if (state.triviaRun === run) text.textContent = C.hintTrivia(hint);
  }

  function commandLabel(commands) {
    return commands && commands.length ? `［${commands.join(",")}］` : "";
  }

  // The result card shows either the end of a game or, mid-game, the clear and its question.
  function setResultMode(mode) {
    const offer = mode === "clear-offer";
    $("result-buttons").hidden = offer;
    $("result-command").hidden = offer;
    $("clear-buttons").hidden = !offer;
    $("result-bests").hidden = offer;
    $("result-achievements").hidden = offer;
    if (offer) $("result-trivia").hidden = true;
    $("result-command-status").textContent = "";
    commandFields.result.clear();
  }

  // The clear: the numbers at that moment, and the choice to play on (offer_clear_reward).
  function showClearScreen(game) {
    const result = game.clearResult;
    $("result-headline").textContent = "GAME CLEAR！ 数字と演算子を解き放ちました！";
    $("result-sub").textContent = "クリア時の成績を確定しました。";
    const stats = $("result-stats");
    stats.textContent = "";
    for (const [label, text] of [
      ["最終スコア（ドロー回数）", `${result.score}`],
      ["10を作った回数", `${result.makes}`],
      ["最終ポイント", `${result.points}P`],
      ["累計ポイント（今回の総獲得）", `${result.totalPoints}P`],
    ]) {
      const dt = document.createElement("dt");
      dt.textContent = label;
      const dd = document.createElement("dd");
      dd.textContent = text;
      stats.append(dt, dd);
    }
    const awards = $("result-awards");
    awards.textContent = "";
    for (const [title, count] of Object.entries(result.artAwardCounts)) {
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
    const unlocked = tracker.thisGame;
    $("result-achievements").textContent = unlocked.length
      ? "解除した実績　" + unlocked.map((entry) => "★ " + entry.name).join("　") : "";
    $("result-card").classList.add("cleared");
    setResultMode("clear-offer");
    $("result-achievements").hidden = !unlocked.length;
    show("result-screen");
    $("free-play").focus();
    clearFanfare();
  }

  // A Congratulation!! stamp lands on the result with the jingle, and fireworks go off.
  async function clearFanfare() {
    const run = (state.fanfareRun = (state.fanfareRun || 0) + 1);
    const stamp = $("result-stamp");
    const card = $("result-card");
    stamp.classList.remove("on");
    state.resultParticles.clear();
    await sleep(350);
    if (state.fanfareRun !== run || !state.clearChoice) return;
    stamp.classList.add("on");
    await sleep(260); // the stamp hits the paper
    if (state.fanfareRun !== run || !state.clearChoice) return;
    card.classList.add("shake", "flash");
    setTimeout(() => card.classList.remove("shake", "flash"), 700);
    state.kick = 1.6;
    const box = stamp.getBoundingClientRect();
    resultBurst(box.left + box.width / 2, box.top + box.height / 2, 50, 1.4);
    const area = card.getBoundingClientRect();
    for (const [x, y] of [[0.15, 0.25], [0.85, 0.2], [0.5, 0.1], [0.25, 0.6], [0.75, 0.55]]) {
      await sleep(240);
      if (state.fanfareRun !== run || !state.clearChoice) return;
      resultBurst(area.left + area.width * x, area.top + area.height * y, 28, 1.05);
    }
  }

  function resultBurst(x, y, count, power) {
    const canvas = $("result-particles").getBoundingClientRect();
    state.resultParticles.burst(x - canvas.left, y - canvas.top, count, power);
  }

  // ---------- modes: the real game, the tutorial and 一問一答 share the play screen ----------
  // The practice modes have no clock, shop, items or points; the paper shows what to do.
  function setMode(mode) {
    state.mode = mode;
    state.next = null;
    const practice = mode !== "game";
    document.body.classList.toggle("practice", practice);
    $("mode-label").hidden = !practice;
    document.querySelector(".points-line").hidden = practice;
    $("combo").hidden = practice;
    $("items").hidden = practice;
    $("give-up").textContent = mode === "tutorial" ? "やめる" : "ギブアップ";
  }

  // A practice stack: fixed cards, no clock (run_tutorial_step / run_quiz).
  function startPractice(mode, symbols, limit) {
    const game = new C.Game({ difficulty: "hard", limit });
    game.stack = symbols.map((symbol, index) => ({ id: index + 1, symbol }));
    game.nextId = symbols.length + 1;
    game.unlimitedTime = true;
    state.game = game;
    setBusy(false);
    state.lastIds = new Set(game.stack.map((card) => card.id)); // a new stack just appears
    state.clock = new C.Clock(1, 1, performance.now());
    state.recall = null;
    state.errorHint = "";
    state.kick = 0;
    state.scene = "play";
    state.shop = null;
    state.scratch = null;
    state.ending = false;
    setMode(mode);
    showShopPanel(false);
    hideStage();
    setFormula("");
    $("log").textContent = "";
    $("draw-info").textContent = "";
    show("play-screen");
    renderStack();
    updatePreview();
    $("formula").focus();
    return game;
  }

  // ----- the tutorial (run_tutorial) -----
  const TUTORIAL = C.CONTENT.tutorial;

  function startTutorial() {
    welcomeDismissed = true;
    audio.music("createn.mp3");
    tutorialStep(0);
  }

  function tutorialStep(index) {
    const step = TUTORIAL.steps[index];
    state.practice = { index, step, drawn: false };
    startPractice("tutorial", step.symbols, 10);
    const total = TUTORIAL.steps.length;
    $("mode-label").textContent = `チュートリアル ${index + 1}/${total}：${step.title}`;
    $("draw-info").textContent = "チュートリアル";
    log(step.title, "heading");
    for (const line of step.lines) log(line);
    $("log").scrollTop = 0; // the instructions are read from the top
    updatePreview();
  }

  function practiceDraw() {
    const practice = state.practice;
    const game = state.game;
    if (state.mode === "tutorial" && practice.step.draw && !practice.drawn) {
      practice.drawn = true;
      const card = game.addStackItem(practice.step.draw);
      audio.effect("draw.mp3");
      $("draw-info").textContent = `ドロー：${card.symbol}`;
      const fresh = renderStack();
      flyIn(fresh, $("draw-button")); // the draw button is the deck
      log(`${card.symbol} を引きました！ これで10が作れるはずです。`, "good");
      updatePreview();
      return;
    }
    log("式を入力してください。" + (state.mode === "tutorial" && practice.step.draw
      ? "このステップでは、もうドローは必要ありません。" : ""));
  }

  async function practiceSubmit(formula) {
    const game = state.game;
    const practice = state.practice;
    const before = game.stack.slice();
    let result;
    try {
      result = game.submit(formula, new Set(state.picks.keys()), { requireAll: state.mode === "quiz" });
    } catch (error) {
      if (!(error instanceof C.ExpressionError)) throw error;
      game.over = null; // 0除算 included: practice never ends by mistake
      audio.effect("error.mp3");
      rememberFormula();
      setFormula("");
      log(`${state.mode === "quiz" ? "不正解" : "入力エラー"}: ${error.message}`, "bad");
      const missing = /「(.+?)」が足りません/.exec(error.message);
      if (state.mode === "tutorial" && missing && !/^\d$/.test(missing[1]) && practice.step.draw && !practice.drawn) {
        for (const line of practice.step.missing) log(line);
      }
      state.errorHint = `${error.message}（${touchScreen ? "↶" : "↑"}で復元）`;
      updatePreview();
      return;
    }
    setFormula("");
    state.recall = null;
    setBusy(true);
    const positions = result.used.map((card) => before.indexOf(card));
    await celebrate(result.source, positions, [], 0, 0, 1, { points: false });
    setBusy(false);
    renderStack();
    if (state.mode === "tutorial") {
      // What was learnt: under the formula on the paper (and in the messages, which a phone shows).
      $("log").textContent = "";
      log("正解！", "heading");
      log(`${result.source.replace(/r/g, "√")} = 10`, "formula-line");
      for (const line of practice.step.after) log(line);
      stageNote("正解！", "stage-heading");
      for (const line of practice.step.after) stageNote(line);
      const last = practice.index + 1 >= TUTORIAL.steps.length;
      awaitNext(last ? "完了 →" : "次へ →", () => (last ? finishTutorial() : tutorialStep(practice.index + 1)));
    } else {
      const problem = practice.problem;
      const first = !(problem.key in tracker.profile.quiz_solved);
      tracker.quizSolved(problem.key);
      log(`正解！ ${problem.title}クリア！`, "good");
      awaitNext("問題一覧へ", showQuizMenu);
      await quizFanfare(problem, first);
    }
  }

  // A line of plain text on the paper under the formula.
  function stageNote(text, className = "stage-note") {
    const line = document.createElement("div");
    line.className = className;
    line.textContent = text;
    $("stage-lines").append(line);
    return line;
  }

  // 一問一答 solved: a 正解 stamp lands on the paper with the jingle, the paper flashes gold and
  // fireworks go off; then the problem's name and how many are solved.
  async function quizFanfare(problem, first) {
    state.stagePhase = "result"; // stays up, also on a phone, until the next screen
    audio.stopMusic();
    audio.effect("quiz_clear.mp3");
    const solved = Object.keys(tracker.profile.quiz_solved).length;
    const stamp = stageNote("正解！", "stage-stamp");
    await sleep(260); // the stamp hits the paper
    $("stage").classList.add("shake");
    setTimeout(() => $("stage").classList.remove("shake"), 400);
    if (FX.particles) state.flash = 1;
    state.kick = 1.6;
    const box = stamp.getBoundingClientRect();
    burstAt(box.left + box.width / 2, box.top + box.height / 2, 44, 1.3);
    await sleep(380);
    stageNote(`${problem.title}　クリア！`, "award");
    await sleep(320);
    const stage = $("stage").getBoundingClientRect();
    for (const [x, y] of [[0.2, 0.3], [0.8, 0.25], [0.5, 0.15]]) {
      if (state.stagePhase !== "result") return;
      burstAt(stage.left + stage.width * x, stage.top + stage.height * y, 26, 1);
      await sleep(220);
    }
    const all = solved === QUIZ.length;
    stageNote(all && first ? `全${QUIZ.length}問 正解！ おめでとうございます！`
      : `${first ? "初クリア！　" : ""}${solved} / ${QUIZ.length} 問 正解`, all && first ? "award all-clear" : "stage-note");
  }

  // After a step or a problem: the big button (and Enter) moves on.
  function awaitNext(label, action) {
    state.next = () => {
      state.next = null;
      action();
    };
    const button = $("draw-button");
    button.textContent = label;
    button.disabled = false;
    button.classList.remove("danger-button");
    button.classList.add("confirm-button");
    $("formula").disabled = true;
    $("give-up").disabled = true;
    $("hint").textContent = "Enterで次へ";
    $("hint").className = "hint";
    $("hint").hidden = false;
  }

  function finishTutorial() {
    audio.music("clear.mp3", { loop: false });
    tracker.tutorialCleared();
    state.game = null;
    showInfo("チュートリアル完了！", TUTORIAL.summary.map((line) => ["p", line]),
             [["タイトルへ", "gold", () => { renderTitle(); show("title-screen"); }]]);
  }

  // ギブアップ / やめる.
  function giveUp() {
    if (state.mode === "game") return endGame("give_up");
    if (state.mode === "tutorial") {
      audio.stopMusic();
      state.game = null;
      renderTitle();
      show("title-screen");
      $("save-status").textContent = "チュートリアルを中断しました。難易度の一覧の「0 チュートリアル」からいつでも再開できます。";
      return;
    }
    audio.music("gameover.mp3", { loop: false });
    log(`${state.practice.problem.title}をギブアップしました。`, "bad");
    awaitNext("問題一覧へ", showQuizMenu);
  }

  // ----- 一問一答 (quiz_menu / run_quiz) -----
  const QUIZ = C.CONTENT.quiz;
  const quizOpen = (problem) => problem.unlock === null || tracker.isUnlocked(problem.unlock);

  function showQuizMenu() {
    hideStage();
    state.game = null;
    setMode("game");
    const solved = profile.quiz_solved;
    const list = $("quiz-list");
    list.textContent = "";
    const opened = QUIZ.filter(quizOpen).length;
    $("quiz-count").textContent = `${QUIZ.filter((p) => p.key in solved).length} / ${QUIZ.length} 問 正解（解禁 ${opened} 問）`;
    QUIZ.forEach((problem, index) => {
      const open = quizOpen(problem);
      const item = document.createElement("button");
      item.type = "button";
      item.className = `quiz-item${open ? (problem.key in solved ? " solved" : "") : " locked"}`;
      item.disabled = !open;
      const parts = [["number", `${index + 1}`], ["rarity", problem.rarity],
        ["title", open ? problem.title + (problem.key in solved ? "　✓" : "") : "？？？"],
        ["cards", open ? "[ " + problem.symbols.map(cardLabel).join(" | ") + " ]" : `実績「${problem.title}」を達成すると解禁`]];
      for (const [className, text] of parts) {
        const span = document.createElement("span");
        span.className = className;
        span.textContent = text;
        if (className === "rarity") span.style.color = RARITY_COLOR[problem.rarity];
        item.append(span);
      }
      item.addEventListener("click", () => startQuiz(problem));
      list.append(item);
    });
    show("quiz-screen");
  }

  // Enter on the list: the first open problem not solved yet (or the first open one).
  function startFirstQuiz() {
    const open = QUIZ.filter(quizOpen);
    const problem = open.find((p) => !(p.key in profile.quiz_solved)) || open[0];
    if (problem) startQuiz(problem);
  }

  function startQuiz(problem) {
    state.practice = { problem };
    audio.musicWithIntro("microbot_intro.mp3", "microbot_loop.mp3");
    startPractice("quiz", problem.symbols, problem.symbols.length);
    $("mode-label").textContent = `一問一答：${problem.title}`;
    $("draw-info").textContent = "一問一答";
    log(problem.title, "heading");
    log("すべてのカードを使って10を作ってください。");
    log("制限時間はありません。間違えても何度でもやり直せます。");
    updatePreview();
  }

  // ----- the 説明書 (run_manual) -----
  const MANUAL = C.CONTENT.manual;
  const manualPlace = { tab: 0, page: 0 };

  function showManual() {
    show("manual-screen");
    fitManualHeight();
    renderManual();
  }

  // Every page gets the height of the tallest one, so 前へ / 次へ stay put while turning pages.
  function fitManualHeight() {
    const box = document.querySelector(".manual-page");
    const keep = { ...manualPlace };
    box.style.minHeight = "";
    let tallest = 0;
    MANUAL.forEach((tab, tabIndex) => tab.pages.forEach((_, pageIndex) => {
      manualPlace.tab = tabIndex;
      manualPlace.page = pageIndex;
      renderManual();
      tallest = Math.max(tallest, box.offsetHeight);
    }));
    Object.assign(manualPlace, keep);
    box.style.minHeight = `${tallest}px`;
  }

  function turnManualPage(step) {
    const pages = MANUAL[manualPlace.tab].pages;
    manualPlace.page = Math.max(0, Math.min(pages.length - 1, manualPlace.page + step));
    renderManual();
  }

  function renderManual() {
    const tabs = $("manual-tabs");
    tabs.textContent = "";
    MANUAL.forEach((tab, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = tab.title;
      button.className = index === manualPlace.tab ? "on" : "";
      button.addEventListener("click", () => {
        manualPlace.tab = index;
        manualPlace.page = 0;
        renderManual();
      });
      tabs.append(button);
    });
    const pages = MANUAL[manualPlace.tab].pages;
    const page = pages[manualPlace.page];
    $("manual-number").textContent = `${manualPlace.page + 1}.`;
    $("manual-heading").textContent = page.title;
    $("manual-page-count").textContent = `${manualPlace.page + 1} / ${pages.length}`;
    $("manual-prev").disabled = manualPlace.page === 0;
    $("manual-next").disabled = manualPlace.page === pages.length - 1;
    drawFigure($("manual-figure"), page.figure);
    const text = $("manual-text");
    text.textContent = "";
    for (const line of page.lines) {
      const paragraph = document.createElement("p");
      // The page's link: words that unlock an achievement when clicked (a hidden one).
      if (page.link && line.includes(page.link[0])) {
        const [before, after] = line.split(page.link[0]);
        const link = document.createElement("span");
        link.className = "manual-link";
        link.textContent = page.link[0];
        link.addEventListener("click", () => tracker.unlockOutsideGame(page.link[1]));
        paragraph.append(before, link, after);
      } else {
        paragraph.textContent = line;
      }
      text.append(paragraph);
    }
  }

  // The 説明書's pictures, drawn from game parts (draw_figure).
  function drawFigure(box, figure) {
    box.textContent = "";
    for (const part of figure) {
      const [kind] = part;
      const element = document.createElement("div");
      if (kind === "cards") {
        const [, symbols, picked, slots] = part;
        element.className = "fig-cards";
        for (let i = 0; i < Math.max(symbols.length, slots); i++) {
          const card = document.createElement("span");
          const symbol = symbols[i];
          if (symbol === undefined) {
            card.className = "fig-card empty";
          } else {
            card.className = `fig-card${/^[0-9]$/.test(symbol) ? "" : isWild(symbol) ? " wild" : " operator"}`
              + `${picked.includes(i) ? " picked" : ""}`;
            card.textContent = cardLabel(symbol);
          }
          element.append(card);
        }
      } else if (kind === "formula") {
        element.className = "fig-formula";
        element.textContent = part[1].replace(/r(?=[\d(])/g, "√");
      } else if (kind === "arrow") {
        element.className = "fig-arrow";
        element.textContent = "▼";
      } else if (kind === "note") {
        element.className = `fig-note ${part[2] || ""}`;
        element.textContent = part[1];
      } else if (kind === "timer") {
        element.className = "fig-timer";
        const label = document.createElement("strong");
        label.textContent = part[2];
        const bar = document.createElement("div");
        bar.className = "bar";
        const fill = document.createElement("span");
        fill.style.width = `${part[1] * 100}%`;
        bar.append(fill);
        element.append(label, bar);
      } else if (kind === "items") {
        element.className = "fig-items";
        for (const label of part[1]) {
          const item = document.createElement("span");
          item.textContent = label;
          if (label.includes("◆")) item.className = "passive";
          element.append(item);
        }
      }
      box.append(element);
    }
  }

  // ----- アイテム一覧 (print_item_table + print_item_notes) -----
  function showItemList() {
    const table = document.createElement("table");
    table.className = "item-table";
    table.innerHTML = "<tr><th>No</th><th>アイテム名</th><th>価格</th><th>効果</th></tr>";
    // Cheapest first; the same price keeps the shop's order (sorted by price, as the Python version).
    const items = C.SHOP_CATALOG.map((entry, index) => [entry, index])
      .sort(([a, i], [b, j]) => a.price - b.price || i - j).map(([entry]) => entry);
    items.forEach((entry, index) => {
      const row = document.createElement("tr");
      for (const [className, text] of [["", `${index + 1}.`], ["name", entry.name], ["price", `${entry.price}P`],
                                       ["", entry.description]]) {
        const cell = document.createElement("td");
        if (className) cell.className = className;
        cell.textContent = text;
        row.append(cell);
      }
      table.append(row);
    });
    const body = [["table", table]];
    for (const line of C.CONTENT.itemNotes) {
      if (!line) continue;
      body.push(line.startsWith("【") ? ["h3", line.replace(/[【】]/g, "")] : ["p", line]);
    }
    showInfo("アイテム一覧", body, [["戻る", "mint", () => { renderTitle(); show("title-screen"); }]]);
  }

  // A page of text: body is [[tag, text or element]], buttons [[label, colour, action]].
  function showInfo(title, body, buttons) {
    $("info-title").textContent = title;
    const box = $("info-body");
    box.textContent = "";
    for (const [tag, content] of body) {
      if (tag === "table") {
        box.append(content);
        continue;
      }
      const element = document.createElement(tag);
      element.textContent = content;
      box.append(element);
    }
    const row = $("info-buttons");
    row.textContent = "";
    for (const [label, colour, action] of buttons) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `button ${colour} big`;
      button.textContent = label;
      button.addEventListener("click", action);
      row.append(button);
    }
    show("info-screen");
  }

  // ---------- the 実績 page (browse_achievements) ----------
  const achievementView = { tab: "normal", sort: "default", show: "all" };

  function showAchievements() {
    renderAchievements();
    show("achievements-screen");
  }

  function renderAchievements() {
    const inTab = C.achievementView(tracker.rows(), { tab: achievementView.tab });
    const done = inTab.filter(([, when]) => when).length;
    $("achievement-count").textContent = `${done} / ${inTab.length} 達成`;
    $("achievement-note").textContent = achievementView.tab === "hidden"
      ? "隠し実績：達成するまで条件は秘密。ヒントを頼りに探してください。" : "";
    for (const [id, key] of [["achievement-tab", "tab"], ["achievement-sort", "sort"], ["achievement-show", "show"]]) {
      $(id).querySelectorAll("button").forEach((button) => {
        button.classList.toggle("on", button.dataset.value === achievementView[key]);
      });
    }
    const rows = C.achievementView(inTab, { sort: achievementView.sort, show: achievementView.show });
    const list = $("achievement-list");
    list.textContent = "";
    if (!rows.length) {
      const empty = document.createElement("p");
      empty.className = "page-note";
      empty.textContent = "該当する実績はありません";
      list.append(empty);
    }
    for (const [entry, when] of rows) {
      const row = document.createElement("div");
      row.className = `achievement${when ? "" : " locked"}`;
      const rarity = document.createElement("span");
      rarity.className = "rarity";
      rarity.textContent = entry.rarity;
      rarity.style.color = RARITY_COLOR[entry.rarity];
      const name = document.createElement("span");
      name.className = "name";
      name.textContent = (when ? "★ " : "") + entry.name;
      const condition = document.createElement("span");
      condition.className = "condition";
      condition.textContent = entry.condition + (when ? `　（${when.slice(0, 10)}）` : "");
      row.append(rarity, name, condition);
      if (entry.reward) {
        const reward = document.createElement("span");
        reward.className = "reward";
        reward.textContent = "報酬：" + entry.reward;
        row.append(reward);
      }
      list.append(row);
    }
  }

  // ---------- the 記録 page (show_record_list) ----------
  function showRecords() {
    const page = $("record-page");
    page.textContent = "";
    const add = (tag, className, text) => {
      const element = document.createElement(tag);
      if (className) element.className = className;
      element.textContent = text;
      page.append(element);
    };
    const summary = { stats: profile.stats, plays: profile.plays, items_used: profile.items_used };
    for (const [kind, text] of C.statisticsLines(summary)) {
      if (kind === "section") add("h3", "", text);
      else add("p", kind === "formula" ? "formula" : kind === "note" ? "note-line" : "", text);
    }
    add("h3", "", "自己ベスト");
    for (const difficulty of C.DIFFICULTIES) {
      const best = profile.bests[difficulty.key];
      add("p", "", best
        ? `${difficulty.name}　ドロー${best.score || 0}回・10作成${best.makes || 0}回・累計${best.total || 0}P`
          + (best.cleared ? "　★クリア済み" : "")
        : `${difficulty.name}　まだ記録がありません`);
    }
    const history = profile.history;
    add("h3", "", `最近のプレイ（全${history.length}件のうち最新20件）`);
    if (!history.length) add("p", "note-line", "まだ記録がありません");
    for (const entry of history.slice(-20).reverse()) add("p", "history", C.formatRecord(entry));
    show("records-screen");
  }

  // ---------- time spent away (another window or tab in front): left out of the play time ----------
  // The game clock itself keeps running, as in the window version; only the play time of the record
  // counts what was spent with the game in front.
  const away = { total: 0, since: null };
  function markActive() {
    const active = !document.hidden && document.hasFocus();
    const now = performance.now();
    if (!active && away.since === null) away.since = now;
    else if (active && away.since !== null) {
      away.total += now - away.since;
      away.since = null;
    }
  }
  const awayTime = () => away.total + (away.since === null ? 0 : performance.now() - away.since);

  // ---------- wiring ----------
  function setUp() {
    buildKeypad();
    for (const type of ["blur", "focus"]) window.addEventListener(type, () => setTimeout(markActive, 0));
    document.addEventListener("visibilitychange", markActive);
    markActive();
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
    $("give-up").addEventListener("click", () => state.game && !state.busy && !state.shop && giveUp());
    $("clear-button").addEventListener("click", clearFormula);
    $("open-achievements").addEventListener("click", showAchievements);
    $("open-records").addEventListener("click", showRecords);
    for (const [id, key] of [["achievement-tab", "tab"], ["achievement-sort", "sort"], ["achievement-show", "show"]]) {
      $(id).addEventListener("click", (event) => {
        const button = event.target.closest("button");
        if (!button) return;
        achievementView[key] = button.dataset.value;
        renderAchievements();
      });
    }
    document.querySelectorAll(".back-button").forEach((button) => button.addEventListener("click", () => {
      renderTitle();
      show("title-screen");
    }));
    $("mode-confirm").addEventListener("click", finishScratch);
    $("mode-cancel").addEventListener("click", endScratch);
    $("shop-leave").addEventListener("click", leaveShop);
    $("shop-lock").addEventListener("click", toggleShopLock);
    $("shop-wait").checked = config.shop_purchase_wait !== false;
    $("show-shop-lock").checked = config.show_shop_lock === true;
    $("shop-wait").addEventListener("change", () => {
      config.shop_purchase_wait = $("shop-wait").checked;
      C.saveConfig(storage, config);
    });
    $("show-shop-lock").addEventListener("change", () => {
      config.show_shop_lock = $("show-shop-lock").checked;
      C.saveConfig(storage, config);
    });
    // Pages: Enter on the result starts the same difficulty again; ← → turn the manual's pages.
    commandFields.title = makeCommandField("title-command-input", "title-command", titleCommand);
    commandFields.result = makeCommandField("result-command-input", "result-command", resultCommand);
    $("free-play").addEventListener("click", () => state.clearChoice && state.clearChoice(true));
    $("finish-clear").addEventListener("click", () => state.clearChoice && state.clearChoice(false));
    window.addEventListener("keydown", (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
      const typing = document.activeElement && document.activeElement.matches("input:not([readonly]):not([type=range]):not([type=checkbox])");
      if (!$("result-screen").hidden && state.clearChoice) {
        // The clear: Enter (or y) plays on, n or q ends here.
        const choice = { Enter: true, y: true, n: false, q: false }[event.key];
        if (choice !== undefined) {
          event.preventDefault();
          state.clearChoice(choice);
        }
      } else if (!$("result-screen").hidden && !typing) {
        if (commandFields.result.key(event)) event.preventDefault();
        else if (event.key === "Enter") {
          event.preventDefault();
          $("again").click();
        }
      } else if (!$("title-screen").hidden && !typing) {
        const enter = event.key === "Enter";
        if (commandFields.title.key(event)) {
          event.preventDefault();
          if (!enter) renderTitleCommands(); // typing again clears an old message
        } else if (event.key === "Escape" && state.titleCommands && state.titleCommands.length) {
          state.titleCommands = [];
          renderTitleCommands();
        }
      } else if (!$("manual-screen").hidden && (event.key === "ArrowRight" || event.key === "ArrowLeft")) {
        event.preventDefault();
        turnManualPage(event.key === "ArrowRight" ? 1 : -1);
      } else if (!$("quiz-screen").hidden && event.key === "Enter") {
        event.preventDefault();
        startFirstQuiz();
      } else if (!$("info-screen").hidden && event.key === "Enter") {
        event.preventDefault();
        $("info-buttons").querySelector("button")?.click();
      }
    });
    $("welcome-start").addEventListener("click", () => startTutorial());
    $("welcome-skip").addEventListener("click", () => {
      welcomeDismissed = true;
      $("welcome").hidden = true;
    });
    $("open-quiz").addEventListener("click", showQuizMenu);
    $("open-manual").addEventListener("click", () => showManual());
    $("open-items").addEventListener("click", showItemList);
    $("manual-prev").addEventListener("click", () => turnManualPage(-1));
    $("manual-next").addEventListener("click", () => turnManualPage(1));
    let manualResize = null;
    window.addEventListener("resize", () => {
      clearTimeout(manualResize);
      manualResize = setTimeout(() => {
        if (!$("manual-screen").hidden) {
          fitManualHeight();
          renderManual();
        }
      }, 150);
    });
    // In the shop, 1-9 buy and Enter / Esc leave. Esc also stops choosing for スクラッチ.
    window.addEventListener("keydown", (event) => {
      if (state.next && event.key === "Enter" && !$("play-screen").hidden && !state.busy) {
        event.preventDefault();
        event.stopPropagation();
        state.next();
      } else if (state.shop) {
        if (/^[1-9]$/.test(event.key)) buyOffer(Number(event.key) - 1);
        else if (event.key === "Enter" || event.key === "Escape") leaveShop();
        else return;
        event.preventDefault();
      } else if (state.scratch && event.key === "Escape") {
        endScratch();
        event.preventDefault();
        event.stopPropagation();
      }
    }, { capture: true });
    // A tap anywhere else closes the wild card menu.
    document.addEventListener("pointerdown", (event) => {
      if (!$("wild-menu").hidden && !$("wild-menu").contains(event.target) && !event.target.closest(".card.wild")) {
        closeWildMenu();
      }
    });
    $("recall-button").addEventListener("click", recallFormula);
    const input = $("formula");
    // The field is read-only to the browser: the page types into it itself, from the keys pressed
    // (as typing games do). A read-only field never starts the Japanese input, so the keys give the
    // same half-width symbols whether that input is on or off, and phones show no keyboard over the game.
    input.readOnly = true;
    input.addEventListener("keydown", (event) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (formulaKey(event)) event.preventDefault();
    });
    for (const type of ["focus", "blur", "select", "keyup", "mouseup", "touchend"]) input.addEventListener(type, showCaret);
    document.addEventListener("selectionchange", showCaret);
    // Pasting still works (full-width symbols are turned into the game's own).
    window.addEventListener("paste", (event) => {
      if (document.activeElement !== input || input.disabled || state.busy) return;
      const text = toHalfWidth(event.clipboardData.getData("text")).replace(/[\r\n]/g, "");
      event.preventDefault();
      if (text) typeIntoFormula(text);
    });
    // Keys pressed while something else has the focus (after clicking a button, say) still reach the
    // formula. Enter never presses a button by accident.
    window.addEventListener("keydown", (event) => {
      if (!state.game || state.shop || $("play-screen").hidden || document.activeElement === input) return;
      if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
      if (event.key === "Enter" || event.key === " ") event.preventDefault();
      if (state.busy || input.disabled) return;
      input.focus();
      if (formulaKey(event)) event.preventDefault();
    });
    // Clicking or tapping a button never takes the focus away from the formula.
    $("play-screen").addEventListener("mousedown", (event) => {
      if (event.target.closest("button")) event.preventDefault();
    });
    $("again").addEventListener("click", () => startGame(state.lastDifficulty || profile.last_difficulty, state.lastCommands || []));
    $("to-title").addEventListener("click", () => {
      audio.stopMusic();
      renderTitle();
      show("title-screen");
    });
    // The badges get shorter or longer words with the space they have.
    window.addEventListener("resize", () => {
      if (state.game) renderCombo();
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
    state.resultParticles = new C.Particles($("result-particles"));
    requestAnimationFrame(tick);
    renderTitle();
    show("title-screen");
  }

  setUp();
  // For the automatic browser checks only (index.html#test opened from a folder or this computer):
  // lets them set up a game state. Never on the published site.
  const local = location.protocol === "file:" || ["localhost", "127.0.0.1"].includes(location.hostname);
  if (location.hash === "#test" && local) {
    window.CreaTEN.testState = state;
    window.CreaTEN.testRefresh = () => afterChange();
  }
})();
