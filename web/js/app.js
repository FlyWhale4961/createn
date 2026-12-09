// CreaTEN: the page. Connects the rules (game.js), the save (save.js) and the sound (audio.js) to the screen.
(function () {
  "use strict";
  const C = window.CreaTEN;
  const $ = (id) => document.getElementById(id);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const WEB_VERSION = "ブラウザ試作版 0.7.1";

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
  const HURRY_SOUND = "hurry.mp3"; // each of the last five seconds
  const EFFECT_FILES = ["draw.mp3", "error.mp3", "10kansei_open.mp3", "10kansei_equal.mp3", "10kansei_last.mp3",
    "10kansei_gei1.mp3", "10kansei_gei2.mp3", "10kansei_gei3.mp3", "10kansei_gei4.mp3", "10kansei_gei5.mp3",
    "Allclear.mp3", "gameover.mp3", "item.mp3", "createn.mp3", C.ACHIEVEMENT_SOUND, HURRY_SOUND];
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

  const HELD_COLOR = "#8fd0ff"; // the clock while 近未来の懐中時計 holds the time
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
    // 一問一答 is gold while an open problem waits to be solved, otherwise like the other buttons.
    const quizWaiting = QUIZ.some((problem) => quizOpen(problem) && !(problem.key in profile.quiz_solved));
    $("open-quiz").classList.toggle("gold", quizWaiting);
    $("open-quiz").classList.toggle("mint", !quizWaiting);
    // スピードモード opens with a clear of Make10モード, on any difficulty.
    const speedOpen = speedUnlocked();
    const speedButton = $("open-speed");
    speedButton.disabled = !speedOpen;
    speedButton.replaceChildren(speedOpen ? "スピードモード" : "🔒 スピードモード");
    if (!speedOpen) {
      const note = document.createElement("small");
      note.textContent = "Make10モードをクリアすると解禁";
      speedButton.append(note);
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
    const speedLine = document.createElement("p");
    speedLine.className = "note";
    speedLine.textContent = profile.speed && profile.speed.plays
      ? `スピードモード　自己ベスト ${profile.speed.best || 0}P（${profile.speed.plays}回プレイ）` : "スピードモード　まだ記録がありません";
    box.append(plays, caption, table, speedLine);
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
    const bound = event.ctrlKey || event.metaKey || event.altKey ? null : boundSymbol(key);
    if (bound === "Enter") return fieldKey("Enter"); // the key set to 決定
    if (!bound && fieldKey(key)) return true;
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
    if (bound === "restart") return true; // done by the やり直し listener
    if (bound === "q" && state.mode === "speed") { // スピードモード: ギブアップ the moment it is pressed
      if (!event.repeat) giveUp();
      return true;
    }
    if (bound) {
      typeIntoFormula(bound);
      state.logTail = bound === "log" ? "og" : null; // typing log in full after l still gives one log
      return true;
    }
    if (key.length === 1) {
      if (state.logTail && key.toLowerCase() === state.logTail[0]) {
        state.logTail = state.logTail.slice(1) || null;
        return true;
      }
      state.logTail = null;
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
    // Esc is ギブアップ at once, in every mode (Make10モード records the game, as the button does).
    // An open wild card menu is closed first; the shop and スクラッチ take their Esc before this.
    if (key === "Escape") {
      if (!$("wild-menu").hidden) closeWildMenu();
      else if (state.game && !state.busy && !state.ending && !state.next && !$("play-screen").hidden) giveUp();
      return true;
    }
    if (key === "ArrowUp" && !input.value) {
      recallFormula();
      return true;
    }
    return false;
  }

  // The symbol (or 決定 "Enter", ギブアップ "q", やり直し "restart") whose current key this is, or null
  // (キー割り当て). When two share a key (only while it is being changed), the first one has it.
  function boundSymbol(key) {
    const pressed = C.normalizeKey(key);
    for (const [symbol, assigned] of Object.entries(C.currentKeys(config))) if (assigned === pressed) return symbol;
    return null;
  }

  // How the current key of a symbol is written for the player: "Enter", "スペース", a letter, ...
  function keyLabel(symbol) {
    const key = C.currentKeys(config)[symbol];
    return key === " " ? "スペース" : key;
  }

  // The shared 説明書 names the usual keys of the formula field; here it says the player's own.
  // (Enter on the result or the 問題一覧 is Enter itself, so only these phrases change.)
  function withKeys(text) {
    const enter = keyLabel("Enter");
    return text.replace(/何も入力せずに( ?)Enter/g, `何も入力せずに$1${enter}`)
      .replace(/「決定」かEnter/g, `「決定」か${enter}`).replace(/「決定」ボタンかEnterキー/g, `「決定」ボタンか${enter}キー`)
      .replace(/（または q）/g, `（または ${keyLabel("q")}）`);
  }

  // ---------- キー割り当て: the key of each symbol, 決定, ギブアップ and やり直し ----------
  const KEY_LABELS = { r: "√", log: "log", "'": "'（プライム）", _: "_（logの区切り）", "*": "*（×）", "/": "/（÷）",
                       a: "アイテム（a1 など）", Enter: "決定", q: "ギブアップ", restart: "やり直し" };

  // Symbol | its current key | 変更. A key two symbols share is framed in red, and the page
  // cannot be left until one of them is changed.
  function showKeyMap() {
    const keys = C.currentKeys(config);
    const conflicts = C.keyConflicts(keys);
    const table = document.createElement("table");
    table.className = "item-table key-table";
    table.innerHTML = "<tr><th>記号</th><th>現在のキー</th><th></th></tr>";
    for (const symbol of C.KEY_MAP_SYMBOLS) {
      const row = document.createElement("tr");
      const name = document.createElement("td");
      name.className = "name";
      name.textContent = KEY_LABELS[symbol] || symbol;
      const key = document.createElement("td");
      key.className = "key-cell";
      key.dataset.symbol = symbol;
      const shown = document.createElement("span");
      shown.className = `key-current${conflicts.has(symbol) ? " clash" : ""}${symbol in config.key_map ? " changed" : ""}`;
      shown.textContent = keys[symbol] === " " ? "スペース" : keys[symbol];
      key.append(shown);
      if (state.keyCapture === symbol) key.append(waitingNote());
      const actions = document.createElement("td");
      const change = document.createElement("button");
      change.type = "button";
      change.className = "button mint small";
      change.textContent = "変更";
      change.addEventListener("click", () => {
        state.keyCapture = symbol;
        showKeyMap();
      });
      actions.append(change);
      row.append(name, key, actions);
      table.append(row);
    }
    const body = [
      ["p", "式の欄で使うキーを変えられます。「変更」を押してから、新しいキーを押してください（Escでやめる）。"],
      ["p", "たとえば日本語キーボードなら、+ を ; に、* を : に、( と ) を [ と ] にすると、Shiftなしで打てます。"
        + "キーを変えた記号も、元のキーがほかの記号に使われていなければ、元のキーでも打てます。"],
      ["p", "log は l だけで入ります。ギブアップは、式の欄に q が入り決定で決まります（スピードモードでは押した瞬間にやめます）。"
        + "Esc はどのモードでも、押した瞬間にギブアップです。"
        + "やり直しは、プレイ中に押すとすぐに最初からやり直します（Make10モード・スピードモード）。"],
    ];
    if (conflicts.size) {
      body.push(["p", "赤枠のキーが重なっています。どちらかを別のキーに変えるまで、この画面は閉じられません。"]);
    }
    body.push(["table", table]);
    showInfo("キー割り当て", body, [["初期設定に戻す", "mint", () => {
      config.key_map = { ...C.DEFAULT_KEY_MAP };
      state.keyCapture = null;
      C.saveConfig(storage, config);
      showKeyMap();
    }], ["戻る", "gold", () => {
      if (C.keyConflicts(C.currentKeys(config)).size) return audio.effect("error.mp3");
      state.keyCapture = null;
      renderTitle();
      show("title-screen");
    }]]);
    const warning = $("info-body").querySelectorAll("p")[3];
    if (warning) warning.className = "key-warning";
    const back = [...$("info-buttons").querySelectorAll("button")].find((button) => button.textContent === "戻る");
    if (back) back.disabled = conflicts.size > 0;
  }

  function waitingNote(why = "") {
    const note = document.createElement("span");
    note.className = "key-wait";
    note.textContent = "新しいキーを押してください…（Escでやめる）";
    if (why) {
      const reason = document.createElement("span");
      reason.className = "key-why";
      reason.textContent = why;
      note.append(reason);
    }
    return note;
  }

  const KEY_MODIFIERS = ["Shift", "Control", "Alt", "AltGraph", "Meta", "OS", "CapsLock", "NumLock", "Fn"];

  // The key pressed while a symbol waits for one. A key another symbol has is taken anyway and
  // shown in red: the player then moves the other one.
  function captureKey(event) {
    const symbol = state.keyCapture;
    event.preventDefault();
    event.stopImmediatePropagation(); // not Enter on the page's buttons, nor anything else
    if (event.key === "Escape") {
      state.keyCapture = null;
      showKeyMap();
      return;
    }
    if (KEY_MODIFIERS.includes(event.key)) return; // Shift and the like: wait for the key itself
    const key = C.normalizeKey(event.isComposing ? "Process" : event.key);
    const why = C.keyMapRefusal(key);
    if (why) {
      audio.effect("error.mp3");
      const cell = [...document.querySelectorAll(".key-cell")].find((each) => each.dataset.symbol === symbol);
      if (cell) cell.replaceChildren(cell.firstChild, waitingNote(why));
      return;
    }
    if (key === C.DEFAULT_KEYS[symbol]) delete config.key_map[symbol];
    else config.key_map[symbol] = key;
    state.keyCapture = null;
    C.saveConfig(storage, config);
    showKeyMap();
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
    if (typed && state.mode === "speed" && state.speed) state.speed.passArmed = false; // typing calls the pass off
    const canDraw = state.mode === "game" || state.mode === "speed"
      || (state.mode === "tutorial" && state.practice.step.draw && !state.practice.drawn);
    const hintLine = $("hint");
    const enter = keyLabel("Enter");
    if (typed && preview.missing.length && !/^a\d/i.test(text.trim())) {
      hintLine.textContent = `スタックに「${preview.missing[0]}」がありません`;
      hintLine.className = "hint bad";
    } else {
      const recallKey = touchScreen ? "↶" : "↑";
      const empty = state.mode === "speed"
        ? (state.speed && state.speed.passArmed ? `もう一度${enter}でパス（新しいスタック）` : `何も入力せずに${enter}を2回でパス`)
        : canDraw ? `何も入力せずに${enter}でドロー` : `式を入力して${enter}で決定`;
      hintLine.textContent = typed ? `${enter}で決定` : state.recall ? `${empty}　${recallKey}で復元` : empty;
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
    drawButton.textContent = typed || !canDraw ? "決定 ↵"
      : state.mode === "speed" ? (state.speed && state.speed.passArmed ? "もう一度でパス" : "パス（2回押す）") : "次をドロー";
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

  // The main clock goes on again after a pause (shop, search, clear), unless 近未来の懐中時計 holds it.
  function resumeClock() {
    if (state.game && state.game.timeFrozen) return;
    state.clock.resume(performance.now());
  }

  function showClock(now) {
    const remaining = state.clock.remaining(now);
    const seconds = $("clock-seconds");
    seconds.textContent = `${Math.ceil(remaining)} 秒`;
    seconds.style.color = state.game && state.game.timeFrozen ? HELD_COLOR
      : state.clockFlash ? COLORS.GOLD : remaining <= 10 ? COLORS.DANGER : COLORS.MINT;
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
    if (state.mode === "speed") return speedPass();
    if (state.mode !== "game") return practiceDraw();
    endScratch();
    closeWildMenu();
    // With the stack full this draw goes over the limit and gets its own last-chance shop below:
    // no shop before it as well, so two never come one after the other.
    if (state.roundStarted && !state.shopHeld && game.stack.length < game.limit && !game.shopLocked
        && game.rng.random() < game.shopChance) {
      await runShop();
      if (!(await settleClear()) || state.game !== game || game.gameOver) return;
    }
    const held = game.timeFrozen;
    const card = game.draw();
    if (held && !game.timeFrozen) resumeClock(); // the draw ends the watch's hold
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
          resumeClock();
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
    if (game.timeFrozen) state.clock.pause(performance.now()); // 近未来の懐中時計 holds the time
    for (const notice of game.takeNotices()) log(notice, "item-line"); // 打ち出の小槌 made an item
    for (const sound of game.takeNoticeSounds()) audio.effect(sound);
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
    if (state.mode === "speed") return speedSubmit(formula);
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
    resumeClock();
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
      resumeClock();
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
    resumeClock();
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
        const stackLeft = state.mode === "speed" ? 99 : game.limit - game.stack.length; // no stack to fill there
        target = C.dangerTarget({ stackLeft, remaining: state.busy ? null : remaining });
      }
      hurry(remaining);
      if (state.mode === "speed") tickSpeed(remaining);
      if (remaining <= 0 && !state.busy) {
        if (state.mode === "speed") endSpeed();
        else endGame("timeout");
      }
    } else {
      state.hurryAt = null;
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
  // restart (やり直し): recorded as usual, then the same game again at once, with no result in between.
  async function endGame(reason, { toTitle = false, restart = false } = {}) {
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
    if (toTitle || restart) audio.stopMusic();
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
    state.lastMode = "game";
    if (restart) {
      state.game = null;
      state.ending = false;
      setBusy(false);
      startGame(game.difficulty.key, state.commands);
      return;
    }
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
    $("again").textContent = "もう一度（同じ難易度）";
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
    const practice = mode === "tutorial" || mode === "quiz";
    document.body.classList.toggle("practice", practice);
    document.body.classList.toggle("speed-mode", mode === "speed");
    $("mode-label").hidden = !practice && mode !== "speed";
    document.querySelector(".points-line").hidden = practice;
    $("combo").hidden = mode !== "game";
    $("items").hidden = mode !== "game";
    $("give-up").textContent = mode === "tutorial" || mode === "speed" ? "やめる" : "ギブアップ";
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

  // ---------- the last five seconds: a warning each second (hurry.mp3) ----------
  function hurry(remaining) {
    const second = Math.ceil(remaining);
    if (second > 5 || second < 1 || state.busy) {
      if (second > 5) state.hurryAt = null;
      return;
    }
    if (state.hurryAt === null || state.hurryAt === undefined || second < state.hurryAt) {
      state.hurryAt = second;
      audio.effect(HURRY_SOUND);
    }
  }

  // ---------- スピードモード: as many points as possible in 120 seconds ----------
  // A fresh stack for every 10 (no draws). It starts at 10 cards and loses one every 20 seconds;
  // from 42 seconds left (with the music) every point counts double. Enter twice on an empty field passes.
  const SPEED_SECONDS = 120;
  const SPEED_DOUBLE_FROM = 42; // seconds left
  // seconds played -> cards. Fewer cards leave fewer ways to 10, so the stacks shrink as time goes on.
  const SPEED_SIZES = [[0, 10], [20, 9], [40, 8], [60, 7], [80, 6], [100, 5]]; // one fewer every 20 s: 5 for the last 20 s
  const SPEED_DIGIT_SHARE = 0.58;
  const SPEED_SPECIAL_SHARE = 0.08; // of the operators: ^ ! √ log '
  const SPEED_WILD_SHARE = 0.01; // of all cards
  const SPEED_COMBO_CAP = 3; // コンボ！ grows as usual (+1, +2, +3) but gives no more than +3
  // 芸術点 here: a plain 10 is worth less, a worked formula more. [title, points here, points in Make10モード
  // (ハード)]; every other award gives one more than in Make10モード, and コンボ！ is as it is (up to the cap).
  const SPEED_AWARDS = [["プリミティブ！", 0, 1], ["四則混合演算！！", 5, 3], ["算数ではなく数学！", 5, 1], [C.ALL_CLEAR, 5, 2]];
  const SPEED_AWARD_POINTS = Object.fromEntries(SPEED_AWARDS.map(([title, points]) => [title, points]));
  const SPEED_AWARD_BONUS = 1;
  function speedAward(title, points) {
    if (title === "コンボ！") return points;
    return title in SPEED_AWARD_POINTS ? SPEED_AWARD_POINTS[title] : points + SPEED_AWARD_BONUS;
  }

  function speedSize(played) {
    let size = SPEED_SIZES[0][1];
    for (const [from, cards] of SPEED_SIZES) if (played >= from) size = cards;
    return size;
  }

  function speedSymbols(size) {
    const symbols = [];
    for (let i = 0; i < size; i++) {
      const digit = Math.random() < SPEED_DIGIT_SHARE;
      if (Math.random() < SPEED_WILD_SHARE) symbols.push(digit ? C.WILD_NUMBER : C.WILD_OPERATOR);
      else if (digit) symbols.push(String(Math.floor(Math.random() * 10)));
      else if (Math.random() < SPEED_SPECIAL_SHARE) symbols.push(["^", "!", "√", "log", "'"][Math.floor(Math.random() * 5)]);
      else symbols.push(["+", "-", "*", "/"][Math.floor(Math.random() * 4)]);
    }
    return symbols;
  }

  // A stack that can make a 10 (the solver finds one quickly; otherwise another stack is tried),
  // with the 10 that was found: shown later for a stack that was passed or left at the end.
  function speedStack(size) {
    for (let attempt = 0; attempt < 40; attempt++) {
      const cards = speedSymbols(size).map((symbol) => ({ id: state.speed.nextId++, symbol }));
      const answer = C.findTenExpression(cards, { timeLimit: 0.05 });
      if (answer) return { cards, answer };
    }
    const cards = ["7", "+", "3", ...speedSymbols(size - 3)]; // a safe one, should luck run out
    return { cards: cards.map((symbol) => ({ id: state.speed.nextId++, symbol })), answer: "7+3" };
  }

  const speedStackText = (cards) => "[ " + cards.map((card) => cardLabel(card.symbol)).join(" | ") + " ]";

  // Any difficulty will do.
  const speedUnlocked = () => C.DIFFICULTIES.some((difficulty) => tracker.isUnlocked(`game_clear_${difficulty.key}`));

  function startSpeed() {
    if (!speedUnlocked()) return;
    welcomeDismissed = true;
    const game = new C.Game({ difficulty: "hard", limit: 10 }); // the rack shows the largest stack
    game.comboCap = SPEED_COMBO_CAP;
    game.awardRule = speedAward;
    state.game = game;
    tracker.thisGame = []; // the result lists the achievements of this play
    state.speed = { nextId: 1, makes: 0, passes: 0, passesInRow: 0, passArmed: false, allClears: 0, tenCards: false,
                    doubled: false, started: performance.now(), answer: null, passed: [] };
    setBusy(false);
    state.clock = new C.Clock(SPEED_SECONDS, SPEED_SECONDS, performance.now());
    state.started = performance.now();
    state.awayAtStart = awayTime();
    state.recall = null;
    state.errorHint = "";
    state.kick = 0;
    state.scene = "play";
    state.shop = null;
    state.scratch = null;
    state.ending = false;
    state.hurryAt = null;
    setMode("speed");
    showShopPanel(false);
    hideStage();
    setFormula("");
    $("log").textContent = "";
    $("mode-label").textContent = "スピードモード";
    setPoints(0);
    show("play-screen");
    audio.music("speed.mp3", { loop: false });
    log("スピードモード！ 120秒でできるだけ多くのポイントを稼ぎましょう。", "good");
    log(`10を作るたびにスタックが入れ替わります。何も入力せずに${keyLabel("Enter")}を2回押すとパスです。`);
    log(`残り40秒ぐらいからはポイント2倍！ ${keyLabel("restart")} で、すぐに最初からやり直せます。`);
    newSpeedStack();
    $("formula").focus();
  }

  function newSpeedStack() {
    const game = state.game;
    const played = (performance.now() - state.speed.started) / 1000;
    const { cards, answer } = speedStack(speedSize(played));
    game.stack = cards;
    state.speed.answer = answer;
    state.lastIds = new Set(); // every card is new: they all fly in
    setFormula("");
    state.speed.passArmed = false;
    $("draw-info").textContent = `スタック ${game.stack.length}枚`;
    const fresh = renderStack();
    flyIn(fresh, $("draw-button"));
    updatePreview();
  }

  // Enter (or the big button) on an empty field: the first press asks, the second passes.
  function speedPass() {
    const speed = state.speed;
    if (!state.game || state.busy) return;
    if (!speed.passArmed) {
      speed.passArmed = true;
      updatePreview();
      return;
    }
    speed.passes += 1;
    speed.passesInRow += 1;
    speed.passedSinceMake = true; // a pass ends the combo
    if (speed.passesInRow >= 3) tracker.unlockOutsideGame("speed_reroll"); // リセマラ
    audio.effect("draw.mp3");
    hideStage();
    // ちなみに: the passed stack and a 10 it held (again on the result).
    const passed = { stack: speedStackText(state.game.stack), answer: speed.answer.replace(/r/g, "√") };
    speed.passed.push(passed);
    log(`パスしました。ちなみに ${passed.stack} は ${passed.answer} = 10 でした。`, "note-line");
    newSpeedStack();
  }

  function speedSubmit(formula) {
    const game = state.game;
    const speed = state.speed;
    const before = game.stack.slice();
    // コンボ！ goes on while no pass comes between the 10s (+1, +2, +3, then +3 each time).
    game.drawsSinceMake = speed.passedSinceMake ? 99 : 0;
    let result;
    try {
      // Here a ( left open at the end is closed there (7-(1-4 is 7-(1-4)), to save a key.
      result = game.submit(formula, new Set(state.picks.keys()));
    } catch (error) {
      if (!(error instanceof C.ExpressionError)) throw error;
      game.over = null; // a 0除算 is a mistake like any other here
      audio.effect("error.mp3");
      rememberFormula();
      setFormula("");
      log(`入力エラー：${formula.trim().replace(/r/g, "√")}　${error.message}`, "bad");
      state.errorHint = `${error.message}（${touchScreen ? "↶" : "↑"}で復元）`;
      speed.passArmed = false;
      updatePreview();
      return;
    }
    const multiplier = speed.doubled ? 2 : 1;
    const earned = game.lastPointsEarned * multiplier;
    game.points += earned - game.lastPointsEarned;
    game.totalPoints += earned - game.lastPointsEarned;
    speed.makes += 1;
    speed.passesInRow = 0;
    speed.passedSinceMake = false;
    if (before.length >= 10 && result.used.length === before.length) speed.tenCards = true; // 今から本気出す
    tracker.speedMadeTen(result.source); // びっくりするほど10
    const allClear = game.lastAwards.some(([title]) => title === C.ALL_CLEAR);
    if (allClear) {
      speed.allClears += 1;
      tracker.unlockOutsideGame("speed_all_clear"); // 無駄に洗練された無駄のない動き
    }
    state.recall = null;
    // All at once: the formula with =10, the closing sound, and the next stack already there.
    audio.effect(allClear ? "Allclear.mp3" : "10kansei_last.mp3");
    state.kick = 1;
    setPoints(game.points, { pulse: true });
    log(`10を作りました: ${result.source.replace(/r/g, "√")} = 10（+${earned}P）`, "good");
    if (narrowScreen()) { // on a phone the paper would cover the new cards: a short label instead
      const rack = $("rack").getBoundingClientRect();
      C.floatLabel(`${result.source.replace(/r/g, "√")}=10　+${earned}P`, rack.left + 12, rack.top + 4,
                   allClear ? COLORS.GOLD : COLORS.MINT);
      newSpeedStack();
      return;
    }
    showStage();
    $("stage-formula").textContent = "";
    stageAddChar(result.source.replace(/r/g, "√"));
    const equal = stageAddChar("=10");
    for (const [title, points] of game.lastAwards) stageAddLine(`${title}+${points * multiplier}`);
    if (multiplier > 1) stageAddLine(`ポイント2倍！ 合計 +${earned}P`);
    const box = equal.span.getBoundingClientRect();
    burstAt(box.right - 30, box.top + box.height / 2, 22 + 4 * game.lastAwards.length, 1);
    if (allClear && FX.particles) state.flash = 1;
    state.stagePhase = "done";
    newSpeedStack();
  }

  // The 2x time comes with 42 seconds left.
  function tickSpeed(remaining) {
    const speed = state.speed;
    if (!speed || speed.doubled || remaining > SPEED_DOUBLE_FROM) return;
    speed.doubled = true;
    document.body.classList.add("speed-double");
    $("mode-label").textContent = "ポイント2倍タイム！";
    audio.effect("item.mp3"); // heard as well as seen
    log("ポイント2倍タイム！", "good");
    state.kick = 1.6;
    if (FX.particles) state.flash = 1;
  }

  // やり直し in play: start again at once, in the same mode (and the same difficulty and commands).
  // Make10モード counts it as a ギブアップ (recorded, as the button); スピードモード records nothing,
  // as when it is given up. A moment of animation (busy) is waited out first.
  async function restartPlay() {
    if (state.restarting) return;
    state.restarting = true;
    try {
      for (let waited = 0; state.busy && !state.ending && waited < 5000; waited += 20) await sleep(20);
      if (!state.game || state.ending) return;
      if (state.mode === "speed") {
        audio.stopMusic();
        document.body.classList.remove("speed-double");
        state.game = null;
        state.speed = null;
        startSpeed();
      } else if (state.mode === "game") {
        await endGame("give_up", { restart: true });
      }
    } finally {
      state.restarting = false;
    }
  }

  function quitSpeed() {
    audio.stopMusic();
    document.body.classList.remove("speed-double");
    state.game = null;
    state.speed = null;
    renderTitle();
    show("title-screen");
    $("save-status").textContent = "スピードモードをやめました（記録はしていません）。";
  }

  function endSpeed() {
    const game = state.game;
    const speed = state.speed;
    if (!game || state.ending) return;
    state.ending = true;
    setBusy(true);
    hideStage();
    document.body.classList.remove("speed-double");
    // The music (two minutes, started a moment late) is left to end by itself; the end sound plays
    // over it as an effect, at the music's volume.
    audio.effect("gameover.mp3", { level: audio.bgmLevel("gameover.mp3") });
    const record = profile.speed;
    const best = record.best || 0;
    record.plays = (record.plays || 0) + 1;
    record.makes = (record.makes || 0) + speed.makes;
    const beaten = game.points > best;
    if (beaten) {
      record.best = game.points;
      record.best_time = C.localTime(new Date());
    }
    const saved = C.saveProfile(storage, profile);
    // スピードの師・王・神, 今から本気出す and 天衣無縫: judged only now, not during the play.
    tracker.speedFinished(game.points, { tenCards: speed.tenCards, passes: speed.passes, awardCounts: game.artAwardCounts,
                                         makes: speed.makes });
    // The result card, for this mode.
    $("result-card").classList.remove("cleared");
    $("result-headline").textContent = `タイムアップ！ スコア ${game.points}P`;
    $("result-sub").textContent = "スピードモード（120秒）";
    const stats = $("result-stats");
    stats.textContent = "";
    for (const [label, text] of [["スコア", `${game.points}P`], ["10を作った回数", `${speed.makes}`],
                                 ["パス", `${speed.passes}回`], ["自己ベスト", `${Math.max(best, game.points)}P`]]) {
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
    setResultMode("result");
    $("result-command").hidden = true;
    // ちなみに…: a 10 for each stack passed, and for the one left when the time ran out.
    const lines = speed.passed.map(({ stack, answer }) => `パス：${stack} → ${answer} = 10`);
    if (game.stack.length) lines.push(`最後：${speedStackText(game.stack)} → ${speed.answer.replace(/r/g, "√")} = 10`);
    $("result-trivia").hidden = !lines.length;
    $("result-trivia-text").textContent = lines.join("\n");
    $("result-bests").textContent = [beaten && best ? `自己ベスト更新！（前回 ${best}P）` : beaten ? "初記録！" : "",
                                     saved ? "" : "このブラウザでは記録を保存できませんでした。"].filter(Boolean).join("　");
    const unlocked = tracker.thisGame;
    $("result-achievements").textContent = unlocked.length
      ? "解除した実績　" + unlocked.map((entry) => "★ " + entry.name).join("　") : "";
    $("result-achievements").hidden = !unlocked.length;
    state.lastMode = "speed";
    $("again").textContent = "もう一度";
    state.game = null;
    state.ending = false;
    setBusy(false);
    show("result-screen");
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
    if (state.mode === "speed") return quitSpeed();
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
  // The 説明書: the tabs shared with the Python version, then スピードモード (this version only for now),
  // written from the mode's own numbers.
  let MANUAL = [];

  function speedManual() {
    const [first, step] = [SPEED_SIZES[0][1], SPEED_SIZES[1][0]];
    const [lastFrom, last] = SPEED_SIZES[SPEED_SIZES.length - 1];
    const cards = (symbols, picked = []) => ["cards", symbols, picked, 0];
    return { key: "speed", title: "スピードモード", pages: [
      { title: "スピードモードとは", link: null, lines: [
        `${SPEED_SECONDS}秒で、できるだけ多くのポイントを稼ぐモードです。メインメニューの「スピードモード」から遊べます（Make10モードをどれかの難易度で一度クリアすると解禁されます）。`,
        "ドローはありません。10を作るたびに、スタックがまるごと新しいカードに入れ替わります。",
        "並ぶのは、必ず10を作れるスタックだけです。カードは全部使わなくても構いません。",
        "式の書き方は、Make10モードと同じです。",
      ], figure: [cards(["5", "*", "2", "8", "-", "3", "+", "4", "/", "1"], [0, 1, 2]), ["formula", "5*2 = 10"],
                  ["arrow"], ["note", "すぐに新しいスタックへ入れ替わる", "good"]] },
      { title: "スタックの枚数", link: null, lines: [
        `最初のスタックは${first}枚。${step}秒ごとに1枚ずつ減り、残り${SPEED_SECONDS - lastFrom}秒からは${last}枚になります。`,
        "枚数が少ないほど10の作り方が限られるので、後半ほど難しくなります。",
        "カードは数字が6割ほどで、残りは演算子です。まれに特殊演算子（^ ! √ log '）やワイルドも出ます。",
      ], figure: [["items", SPEED_SIZES.map(([from, size]) => `${from}秒〜　${size}枚`)],
                  ["note", "時間がたつほど、スタックは小さくなる", ""]] },
      { title: "ポイント", link: null, lines: [
        "10を作ると1Pもらえます。芸術点は、スピードモードでは次のように変わります。",
        ...SPEED_AWARDS.map(([title, points, normal]) =>
          `・${title}：${points ? `+${points}P` : "芸術点なし"}（Make10モードでは+${normal}P）`),
        `・そのほかの芸術点：Make10モードより+${SPEED_AWARD_BONUS}P（例：演算たくさん！ +2P、○○収集家！ +3P）`,
        "そのまま10と入力するより、工夫した式のほうがずっと稼げます。",
      ], figure: [cards(["2", "*", "3", "+", "8", "/", "2", "-", "0"], [0, 1, 2, 3, 4, 5, 6, 7, 8]),
                  ["formula", "2*3+8/2-0 = 10"],
                  ["note", "四則混合演算！！ +5P　演算たくさん！ +2P　在庫処理の鬼！ +2P　All Clear！ +5P", "good"],
                  ["note", "1P＋芸術点14P＝15P（2倍タイムなら30P）", ""]] },
      { title: "コンボと2倍タイム", link: null, lines: [
        `コンボ！は、パスをはさまずに10を作り続けると続きます。増え方はMake10モードと同じですが、加点は+${SPEED_COMBO_CAP}Pまでです。`,
        `残り${SPEED_DOUBLE_FROM}秒からは「ポイント2倍タイム！」。芸術点やコンボも含めて、もらえるポイントが2倍になります。`,
      ], figure: [["note", `残り${SPEED_DOUBLE_FROM}秒から`, ""], ["formula", "ポイント2倍タイム！"]] },
      { title: "パスと入力", link: null, lines: [
        `何も入力せずに${keyLabel("Enter")}を2回続けて押すと（「パス（2回押す）」ボタンでも）、パスして新しいスタックに替えられます。`,
        "パスにペナルティはありませんが、コンボは途切れます。",
        "パスしたスタックの10の作り方の例は、ログと結果画面の「ちなみに」で確認できます。時間切れで残ったスタックも結果画面に出ます。",
        "式を間違えても、式が消えるだけでペナルティはありません。↑（タッチ画面では ↶）で戻せます。",
        "設定の「キー割り当て」で、記号を打ちやすいキーにも割り当てられます。",
      ], figure: [["note", `何も入力せずに ${keyLabel("Enter")} を2回`, ""], ["arrow"],
                  ["note", "パス：新しいスタックへ（ペナルティなし）", "good"]] },
      { title: "記録と実績", link: null, lines: [
        `${SPEED_SECONDS}秒たつとタイムアップです。結果画面に、スコアと10を作った回数、パスの回数が出ます。`,
        "自己ベストとプレイ回数は、メインメニューの「記録」で確認できます。",
        `途中でギブアップしたプレイは記録されません。${keyLabel("q")} を押すと、その場でやめます（Enterは要りません）。`
          + `プレイ中に ${keyLabel("restart")} を押すと、記録せずにすぐ最初からやり直せます。`,
        "実績のうち［スピード］がついたものは、スピードモードで解除できます。スコアの実績は、タイムアップのときに判定されます。",
      ], figure: [] },
    ] };
  }
  const manualPlace = { tab: 0, page: 0 };

  function showManual() {
    MANUAL = [...C.CONTENT.manual, speedManual()]; // with the keys as they are set now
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
    for (const line of page.lines.map(withKeys)) {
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
    add("h3", "", "スピードモード");
    const speed = profile.speed || {};
    add("p", "", speed.plays
      ? `${speed.plays}回プレイ・自己ベスト ${speed.best || 0}P` + (speed.best_time ? `（${speed.best_time.slice(0, 10)}）` : "")
        + `・10を作った回数 合計${speed.makes || 0}回`
      : "まだ記録がありません");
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
      // A key already used in play is not used again here: the Enter that drew the last card (or left
      // the last shop) ends the game, and the result can be on screen before the key reaches this
      // listener. A key held down (auto-repeat) does not go on to the result, the clear or the title either.
      if (event.defaultPrevented || event.repeat) return;
      const typing = document.activeElement && document.activeElement.matches("input:not([readonly]):not([type=range]):not([type=checkbox])");
      if (!$("result-screen").hidden && state.clearChoice) {
        // The clear: Enter (or y) plays on, n or q ends here.
        const choice = { Enter: true, y: true, n: false, q: false }[event.key];
        if (choice !== undefined) {
          event.preventDefault();
          state.clearChoice(choice);
        }
      } else if (!$("result-screen").hidden && !typing) {
        if (!$("result-command").hidden && commandFields.result.key(event)) event.preventDefault();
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
    // やり直し (its key, c at first): start again at once in Make10モード and スピードモード, from play
    // or from their result (when nothing is typed in its command field).
    window.addEventListener("keydown", (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing || state.keyCapture) return;
      if (C.normalizeKey(event.key) !== C.currentKeys(config).restart) return;
      const playing = state.game && !$("play-screen").hidden && ["game", "speed"].includes(state.mode);
      const onResult = !$("result-screen").hidden && !state.game && ["game", "speed"].includes(state.lastMode)
        && !$("result-command-input").value;
      if (!playing && !onResult) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat) return;
      if (playing) restartPlay();
      else $("again").click();
    }, { capture: true });
    // In the shop, 1-9 buy and Enter / Esc leave. Esc also stops choosing for スクラッチ.
    window.addEventListener("keydown", (event) => {
      if (state.keyCapture && !$("info-screen").hidden) {
        captureKey(event);
      } else if (state.next && event.key === "Enter" && !$("play-screen").hidden && !state.busy) {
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
    $("again").addEventListener("click", () => (state.lastMode === "speed" ? startSpeed()
      : startGame(state.lastDifficulty || profile.last_difficulty, state.lastCommands || [])));
    $("open-speed").addEventListener("click", () => startSpeed());
    $("open-key-map").addEventListener("click", showKeyMap);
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
