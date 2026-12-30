// CreaTEN: the page. Connects the rules (game.js), the save (save.js) and the sound (audio.js) to the screen.
(function () {
  "use strict";
  const C = window.CreaTEN;
  const $ = (id) => document.getElementById(id);
  // How long input has been held off with no step of a show coming (watchStuck); every wait of a show that ends —
  // a pause (sleep), a sound played to its end, a cue of the temple's door — is a step: alive().
  let busyFor = 0;
  const alive = () => { busyFor = 0; };
  const sleep = (ms) => new Promise((resolve) => setTimeout(() => { alive(); resolve(); }, ms));
  const WEB_VERSION = "ブラウザ試作版 0.851";
  // Opened from a folder or this computer (not the published site): only then the 開発用 #boss and #test work.
  const LOCAL = location.protocol === "file:" || ["localhost", "127.0.0.1"].includes(location.hostname);
  const DEV_BOSS = LOCAL && /boss/.test(location.hash);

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

  let settledUnfinished = false; // a cleared game cut off in free play, recorded as this page was opened
  let profile = C.loadProfile(storage, () => { settledUnfinished = true; });
  C.ensurePilgrimage(profile); // 巡礼モード's progress (a profile from before gets its prime stacks from its past games)
  const config = C.loadConfig(storage);
  // Where the mp3 files are: next to the game files' folder when opened from this folder,
  // and audio/ on the published site (the publishing workflow rewrites the meta tag).
  const audioFolder = document.querySelector('meta[name="createn-audio-folder"]')?.content || "../audio/";
  const audio = C.createAudio({ folder: audioFolder, config, protocol: location.protocol,
                                hasWebAudio: Boolean(window.AudioContext || window.webkitAudioContext) });
  // Sounds of a made 10, read in advance so the first one is not late.
  const HURRY_SOUND = "hurry.mp3"; // each of the last five seconds
  // Read at the first touch, so none of them is late the first time it plays (2026-12-26: all the sound effects
  // and short jingles; till then only some, and the boss's and the temple's came late the first time).
  // The long music is read when it is near: a boss's when its temple is chosen (prepareBossMusic).
  const EFFECT_FILES = ["draw.mp3", "draw_w.mp3", "error.mp3", "10kansei_open.mp3", "10kansei_equal.mp3", "10kansei_last.mp3",
    "10kansei_gei1.mp3", "10kansei_gei2.mp3", "10kansei_gei3.mp3", "10kansei_gei4.mp3", "10kansei_gei5.mp3",
    "Allclear.mp3", "gameover.mp3", "item.mp3", "createn.mp3", C.ACHIEVEMENT_SOUND, HURRY_SOUND,
    "shop_enter.mp3", "shop_buy.mp3", "shop_no.mp3", "clear.mp3", "clear_mathmatics.mp3", "quiz_clear.mp3",
    "boss_attack_charge.mp3", "boss_attack_impact.mp3", "boss_guard.mp3", "boss_break.mp3", "boss_defeat.mp3",
    "temple_dotshake.mp3", "temple_dotmove.mp3", "temple_dotplot.mp3", "temple_flash.mp3", "temple_opening.mp3"];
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
    toast.className = achievement.hidden ? "toast secret" : "toast"; // a hidden one: its own, dusky banner
    toast.style.setProperty("--rarity", RARITY_COLOR[achievement.rarity] || COLORS_PAPER);
    const head = achievement.hidden ? `◆ 隠し実績解除　${achievement.rarity}` : `★ 実績解除　${achievement.rarity}`;
    const parts = [["toast-head", head], ["toast-name", achievement.name],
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
  const tracker = new C.Tracker({
    profile, catalog: C.PAGE_CATALOG, difficulties: C.DIFFICULTIES, // this version's own items too (半額シール)
    save: () => C.saveProfile(storage, tracker.profile),
    notify: (achievement) => announcer.announce(achievement),
  });

  // ---------- screens ----------
  function show(screen) {
    for (const id of ["title-screen", "play-screen", "result-screen", "achievements-screen", "records-screen",
                      "manual-screen", "quiz-screen", "info-screen", "pilgrimage-screen"]) {
      $(id).hidden = id !== screen;
    }
    if (screen !== "play-screen") tracker.scope = null; // out of the play: no mode to keep the achievements to
    if (musicPreview && screen !== "title-screen") { // the preview of Make10モードの曲 ends with the title
      musicPreview = false;
      audio.stopMusic();
    }
    window.scrollTo(0, 0);
    if (screen !== "result-screen") $("result-letter").hidden = true; // a boss's letter goes with its result
    updateBackdrop();
  }

  // What floats behind, among the numbers: only while it is being played, the boss's letter (about half)
  // in a boss fight, and the special operators (a part) in マスマティクス.
  function updateBackdrop() {
    if (!state.backdrop) return;
    const playing = !$("play-screen").hidden && state.mode === "game" && state.game;
    // a boss fight's result: its letter still drifting, under its night sky
    const bossResult = !$("result-screen").hidden && state.lastMode === "boss" && C.BOSSES[state.lastBoss];
    state.backdrop.alt = bossResult ? { symbols: [C.BOSSES[state.lastBoss].lower], share: 0.5 } : !playing ? null
      : state.boss ? { symbols: [state.boss.def.lower], share: 0.5 }
      : state.game.difficulty.key === "mathematics" ? { symbols: ["^", "!", "√", "log", "′"], share: 0.3 } : null;
  }

  // ---------- title ----------
  function renderTitle() {
    $("version").textContent = WEB_VERSION;
    const buttons = $("difficulty-buttons");
    buttons.textContent = "";
    // The tutorial sits above the difficulties, as 0, for whoever has never played (difficulty_menu).
    // ✓ once both tutorials are cleared (as はじめの一歩, 2026-12-30), as each difficulty once cleared.
    const done = tutorial1Done(), both = done && Boolean(profile.special_tutorial);
    const tutorialButton = document.createElement("button");
    tutorialButton.type = "button";
    tutorialButton.className = "button tutorial-button";
    const tutorialName = document.createElement("span");
    tutorialName.textContent = "0　チュートリアル" + (both ? "　✓" : "");
    const tutorialNote = document.createElement("small");
    tutorialNote.textContent = both ? "1・2 クリア済み" : done ? "1 クリア済み" : "はじめての方におすすめ";
    tutorialButton.append(tutorialName, tutorialNote);
    tutorialButton.addEventListener("click", () => chooseTutorial());
    buttons.append(tutorialButton);
    for (const difficulty of C.DIFFICULTIES) {
      const locked = difficulty.key === "mathematics" && !profile.unlocked.game_clear_hard;
      const button = document.createElement("button");
      button.type = "button";
      button.className = `button ${difficulty.key === profile.last_difficulty && !locked ? "gold" : "mint"}`;
      button.disabled = locked;
      const name = document.createElement("span");
      const cleared = !locked && tracker.isUnlocked(`game_clear_${difficulty.key}`);
      name.textContent = locked ? `🔒 ${difficulty.name}` : difficulty.name + (cleared ? " ✓" : "");
      name.classList.toggle("cleared", cleared); // (the ✓ kept beside the name)
      const detail = document.createElement("small");
      detail.textContent = locked
        ? "ハードをクリアすると解禁"
        : `スタック${difficulty.stackLimit}枚・開始${difficulty.thinkingTime}秒・ドローで+${difficulty.drawBonus}秒`;
      button.append(name, detail);
      button.addEventListener("click", () => offerTutorialFirst(difficulty.key,
                                                                  () => startGame(difficulty.key, state.titleCommands || [])));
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
    // Open but never played: it beckons, slowly (2026-12-30: some never noticed it had opened).
    speedButton.classList.toggle("beckon", speedOpen && !(profile.speed && profile.speed.plays));
    if (!speedOpen) {
      const note = document.createElement("small");
      note.textContent = "Make10モードをクリアすると解禁";
      speedButton.append(note);
    }
    renderWelcome();
    renderRecords();
    renderKeys();
    renderPilgrimageTile();
    const rows = tracker.rows();
    $("open-achievements").textContent = `実績（${rows.filter(([, when]) => when).length} / ${rows.length}）`;
    renderSettings();
    renderMusicChoice();
    renderTitleCommands();
  }

  // ---------- Make10モードの曲: the difficulty's own (デフォルト), or a beaten boss's music and clear jingle ----------
  const bossBeaten = (key) => {
    const place = profile.pilgrimage.temples[key];
    return Boolean(place && place.wins > 0);
  };
  function make10Music(difficulty) {
    const key = config.make10_music;
    const def = key !== "default" && C.BOSSES[key] && bossBeaten(key) ? C.BOSSES[key] : null;
    if (!def) return { intro: difficulty.intro || null, music: difficulty.music, clear: difficulty.clearMusic };
    return { intro: def.intro || null, music: def.music, clear: def.clear || difficulty.clearMusic };
  }
  function playMake10Music(difficulty) {
    const chosen = make10Music(difficulty);
    if (chosen.intro) audio.musicWithIntro(chosen.intro, chosen.music);
    else audio.music(chosen.music);
  }
  function renderMusicChoice() {
    const beaten = Object.keys(C.BOSSES).filter(bossBeaten);
    $("make10-music-row").hidden = beaten.length === 0;
    const select = $("make10-music");
    const choices = [["default", "デフォルト"], ...beaten.map((key) => [key, `${C.BOSSES[key].upper}戦`])];
    select.innerHTML = choices.map(([value, name]) => `<option value="${value}">${name}</option>`).join("");
    select.value = choices.some(([value]) => value === config.make10_music) ? config.make10_music : "default";
  }
  // Choosing one lets it be heard (on the title, until something else is opened).
  let musicPreview = false;
  function chooseMusic() {
    config.make10_music = $("make10-music").value;
    C.saveConfig(storage, config);
    playMake10Music(C.DIFFICULTY_BY_KEY[profile.last_difficulty] || C.DIFFICULTY_BY_KEY.hard);
    musicPreview = true;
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

  // A beaten boss's number as Make10モード (this version only): beta 20, gamma 30, epsilon 50. Each is
  // there once that boss is beaten (討伐 tells it); one at a time, with the other commands as wanted.
  const BOSS_COMMANDS = { beta: "2", gamma: "3", epsilon: "5", eta: "8" };
  const bossCommandOpen = (command) => tracker.isUnlocked(`pilgrim_beat_${BOSS_COMMANDS[command]}`);

  // The commands in typed text, in their usual order (a boss's last), or null.
  function readCommands(text) {
    const parts = toHalfWidth(text).split(",").map((part) => part.trim().toLowerCase()).filter(Boolean);
    if (!parts.length) return null;
    const bosses = parts.filter((part) => part in BOSS_COMMANDS);
    if (bosses.length > 1 || !bosses.every(bossCommandOpen)) return null;
    const shared = C.modeCommands(parts.filter((part) => !(part in BOSS_COMMANDS)).join(","));
    if (shared === null && parts.length > bosses.length) return null;
    return [...C.MODE_COMMANDS.filter((command) => (shared || []).includes(command)), ...bosses];
  }
  // The number a game's commands ask to make (10, or a beaten boss's).
  const commandTarget = (commands) => {
    const boss = (commands || []).find((command) => command in BOSS_COMMANDS);
    return boss ? C.BOSSES[BOSS_COMMANDS[boss]].target : 10;
  };

  function commandStatus(id, text, bad = false) {
    const line = $(id);
    line.textContent = text;
    line.classList.toggle("bad", bad);
  }

  // At the title: the command waits for a difficulty to be chosen (start_menu).
  function titleCommand(text) {
    if (!text.trim()) return;
    if (pilgrimageKey(text)) return; // one of 巡礼's keys
    const commands = readCommands(text);
    if (!commands) {
      audio.effect("error.mp3");
      commandStatus("title-command-status", "そのコマンドはありません", true);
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
      commandStatus("result-command-status", "そのコマンドはありません", true);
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
    // 巡礼's fourth key shows here, by スピードモード.
    const tetras = C.keyStates(profile).find((key) => key.word === "tetras");
    const key = document.createElement("span");
    key.id = "key-tetras";
    key.className = "pilgrim-key";
    key.hidden = !tetras.met || tetras.entered || profile.pilgrimage.open;
    key.textContent = `— ${tetras.word} —`;
    speedLine.append(key);
    box.append(plays, caption, table, speedLine);
  }

  // The volumes and the shop's wait: on the title and on the pause screen alike (the same settings).
  function renderSettings() {
    for (const prefix of ["", "pause-"]) {
      $(`${prefix}bgm-volume`).value = audio.bgmVolume;
      $(`${prefix}se-volume`).value = audio.seVolume;
      $(`${prefix}bgm-value`).textContent = `${audio.bgmVolume}%`;
      $(`${prefix}se-value`).textContent = `${audio.seVolume}%`;
      $(`${prefix}shop-wait`).checked = config.shop_purchase_wait !== false;
      $(`${prefix}shop-taps`).value = String(config.shop_taps || 2);
      $(`${prefix}item-taps`).value = String(config.item_taps || 2);
    }
  }

  // A volume slider: while it moves, the sound follows it at once (the music playing; the number beside it);
  // let go (done), it is kept and the effects' volume is heard once.
  function setVolume(channel, input, done = true) {
    const volume = Number(input.value);
    audio.setVolume(channel, volume);
    config[`${channel}_volume`] = volume;
    if (!done) {
      for (const prefix of ["", "pause-"]) $(`${prefix}${channel}-value`).textContent = `${volume}%`;
      return;
    }
    C.saveConfig(storage, config);
    renderSettings();
    if (channel === "se") audio.preview("item.mp3"); // at once, also during ポーズ (not when it is over)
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
    $("save-status").textContent = "セーブデータを書き出しました";
  }

  async function importSave(file) {
    try {
      const imported = C.importProfile(await file.text());
      const ok = window.confirm(
        `「${file.name}」を読み込みます（プレイ回数 ${imported.plays}回）。\n今このブラウザにある記録は置き換わります。よろしいですか？`
      );
      if (!ok) return;
      profile = imported;
      C.ensurePilgrimage(profile);
      tracker.profile = profile;
      C.saveProfile(storage, profile);
      $("save-status").textContent = "セーブデータを読み込みました";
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
  const NIGHT = { sky: "#0a0f1c", paper: "#161d2c", frenzy: "#1d0b15" }; // 約束の理's page (style.css body.temple-mode); the boss fights' sky
  const narrowScreen = () => window.matchMedia("(max-width: 900px)").matches;
  const touchScreen = window.matchMedia("(pointer: coarse)").matches;

  const KEYPAD = [
    ["(", ")", "_", "⌫", "^"],
    ["7", "8", "9", "÷", "!"],
    ["4", "5", "6", "×", "√"],
    ["1", "2", "3", "−", "log"],
    ["0", ".", "↵", "+", "'"], // (+ under −, with the other operators; . for decimal cards, half of 0's old room: 2026-12-25)
  ];
  const KEY_TOKENS = { "÷": "/", "×": "*", "−": "-", "√": "r" };
  const keyButtons = {}; // "(" ")" "_" fly from their key into the formula

  function buildKeypad() {
    // The formula field is focused after many things (an attack, a shop...): never scroll the page for it (on a
    // phone that pulled the view about at every attack: 2026-12-25).
    const field = $("formula");
    const focusField = field.focus.bind(field);
    field.focus = (options = {}) => focusField({ ...options, preventScroll: true });
    const pad = $("keypad");
    for (const row of KEYPAD) {
      for (const key of row) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = key;
        button.className = `button ${/^[0-9.]$/.test(key) ? "digit" : "mint"}`;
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
  // A moment when nothing may be pressed (as a shop opens): Ε's 縦の柱 has just frozen cards.
  const inputHeld = () => Boolean(state.arena) && performance.now() < state.arena.heldUntil;
  function holdInput(ms) {
    if (!state.arena) return;
    state.arena.heldUntil = performance.now() + ms;
    updatePreview();
    arenaLater(() => {
      if (!inputHeld()) updatePreview();
    }, ms + 20);
  }

  // What a card writes into the formula: √ is r, π is pi, Γ is g; Γ's cards Γ5 and 3/2 are g(5) and (3/2).
  function formulaOfCard(symbol) {
    const special = { "√": "r", "π": "pi", "Γ": "g" }[symbol];
    if (special) return special;
    if (/^Γ[0-9]$/.test(symbol)) return `g(${symbol[1]})`;
    return symbol;
  }

  function clickCard(card, element) {
    if (state.busy || !state.game || state.scene !== "play" || inputHeld()) return;
    if (state.scratch && state.scratch.pick) return useItemOn(card);
    if (state.scratch) return toggleScratchMark(card.id);
    closeWildMenu();
    if (state.picks.has(card.id)) unpick(card.id);
    else if (isWild(card.symbol)) return openWildMenu(card, element); // a wild card asks what it stands for
    else pick(card.id, formulaOfCard(card.symbol));
    updatePreview();
  }

  // ---------- wild cards ----------
  const WILD_TOKENS = {
    [C.WILD_NUMBER]: [..."0123456789"],
    [C.WILD_OPERATOR]: ["+", "-", "*", "/", "^", "!", "r", "log", "'"],
  };
  // What a wild card may be now: in Γ's fight a wild operator may be Γ too.
  const wildTokens = (symbol) => (symbol === C.WILD_OPERATOR && wildGamma() ? [...WILD_TOKENS[symbol], "g"] : WILD_TOKENS[symbol]);

  function openWildMenu(card, element) {
    const menu = $("wild-menu");
    menu.textContent = "";
    for (const token of wildTokens(card.symbol)) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `button ${/[0-9]/.test(token) ? "digit" : "mint"}`;
      button.textContent = symbolLabel(token);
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
      // p is π, written pi (like l for log): the i typed after it is taken as already there.
      if (key.toLowerCase() === "p" || key === "π") {
        typeIntoFormula("pi");
        state.logTail = "i";
        return true;
      }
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
    return C.worded(text).replace(/何も入力せずに( ?)Enter/g, `何も入力せずに$1${enter}`)
      .replace(/「決定」かEnter/g, `「決定」か${enter}`).replace(/「決定」ボタンかEnterキー/g, `「決定」ボタンか${enter}キー`)
      .replace(/（または q）/g, `（または ${keyLabel("q")}）`).replace(/キーボードでは r）/g, `キーボードでは ${keyLabel("r")}）`)
      .replace(/キーボードでは log は l）/g, `キーボードでは log は ${keyLabel("log")}）`);
  }

  // ---------- キー割り当て: the key of each symbol, 決定, ギブアップ and やり直し ----------
  const KEY_LABELS = { r: "√", log: "log", "'": "'（プライム）", _: "_（logの区切り）", "*": "*（×）", "/": "/（÷）",
                       a: "アイテム（a1 など）", Enter: "決定", q: "ギブアップ", restart: "やり直し" };

  // Symbol | its current key | 変更. A key two symbols share is framed in red, and the page
  // cannot be left until one of them is changed. Drawn again from within (変更, a key taken, Esc,
  // 初期設定に戻す) it stays where it was scrolled to (not back to the top: 2026-12-24).
  function showKeyMap({ stay = false } = {}) {
    const scrolled = window.scrollY;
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
        showKeyMap({ stay: true });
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
      showKeyMap({ stay: true });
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
    if (stay) window.scrollTo(0, scrolled);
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
      showKeyMap({ stay: true });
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
    showKeyMap({ stay: true });
  }

  // How a formula looks, character by character: r is √, and the page's p and g are π and Γ (not the g of log).
  function formulaLooks(source) {
    return [...source].map((char, index) => (char === "r" ? "√"
      : char === "p" && source[index + 1] === "i" ? "π" : char === "i" && source[index - 1] === "p" ? ""
        : char === "g" && source.slice(index - 2, index) !== "lo" ? "Γ" : char));
  }
  const pretty = (source) => formulaLooks(String(source)).join("");

  // Full-width letters and symbols (and ー, ×, ÷, −, ’) as the game's own symbols, one for one.
  function toHalfWidth(text) {
    const special = { "ー": "-", "−": "-", "‐": "-", "×": "*", "÷": "/", "’": "'", "′": "'", "　": " ", "√": "r", "π": "pi", "Γ": "g" };
    return text.replace(/[\uFF01-\uFF5Eー−‐×÷’′　√πΓ]/g, (char) =>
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

  // How a symbol looks on a card (and in the buttons and chips): × and ÷ for * and /, √ for r. The formula
  // keeps what is typed (* and /; × and ÷ typed are taken as them).
  const SYMBOL_LOOKS = { "*": "×", "/": "÷", r: "√", p: "π", g: "Γ" };
  function symbolLabel(symbol) {
    return SYMBOL_LOOKS[symbol] || symbol;
  }
  function cardLabel(symbol) {
    if (symbol === C.WILD_NUMBER) return "数 ✦";
    if (symbol === C.WILD_OPERATOR) return "式 ✦";
    return symbolLabel(symbol);
  }
  // A card's face: as cardLabel, but log shows logₙ — a small n below, where its base goes (持ち主, 2026-12-30: the
  // card alone tells that log takes a base, and is not taken for the common logarithm). Text elsewhere keeps "log".
  function setCardFace(element, symbol) {
    element.textContent = cardLabel(symbol);
    if (symbol === "log") {
      const face = document.createElement("span"); // (one piece: a card lays out its children apart)
      face.className = "log-face";
      const base = document.createElement("sub");
      base.className = "log-base";
      base.textContent = "n";
      face.append("log", base);
      element.replaceChildren(face);
      if (!element.hasAttribute("aria-label")) element.setAttribute("aria-label", "log");
    }
  }
  // A message naming a card in 「」 (「*」が足りません): the card as it looks.
  const withCardLooks = (text) => String(text).replace(/「([*/])」/g, (_, symbol) => `「${symbolLabel(symbol)}」`);
  // An award's name as shown: 「*収集家！」 is 「×収集家！」 on the screen (and / is ÷); kept as it was in the save data.
  function awardLabel(text) {
    return String(text).replace(/([*/])収集家！/g, (_, operator) => `${symbolLabel(operator)}収集家！`);
  }

  // + − × ÷ are drawn small in many fonts (on a phone ÷ reads as + from a little way off): their cards show them
  // bigger (style.css .big-symbol). Only these four, so log and the other symbols still fit.
  function bigSymbol(symbol) {
    return symbol.length === 1 && "+-*/".includes(symbol);
  }

  function cardElement(id) {
    return $("rack").querySelector(`.card[data-id="${id}"]`);
  }

  function renderStack() {
    const game = state.game;
    const rack = $("rack");
    rack.textContent = "";
    const slots = Math.max(game.limit, game.stack.length);
    // Ε's 縦の柱: the slots it took, at the end, locked; the cards frozen there are grey and cannot be used.
    const kind = state.boss ? state.boss.kind : null;
    const locked = kind && kind.limitCut ? kind.limitCut : 0;
    // Never more than three rows: a bigger bag widens the rack instead (rack_shape).
    const columns = Math.max(5, Math.ceil((slots + locked) / 3));
    rack.style.gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`;
    const narrow = window.matchMedia("(max-width: 600px)").matches;
    rack.style.setProperty("--card-font", `${((narrow ? 1.6 : 2) * Math.min(1, 5 / columns)).toFixed(3)}rem`);
    for (let i = 0; i < slots; i++) {
      const card = game.stack[i];
      const element = document.createElement("div");
      if (!card) {
        element.className = "card empty";
      } else {
        const operator = !/^[0-9]$/.test(card.symbol) && !/^(Γ[0-9]|[0-9]+\.[0-9]+)$/.test(card.symbol);
        element.className = `card${operator ? " operator" : ""}${isWild(card.symbol) ? " wild" : ""}` +
          `${card.symbol.length > 1 ? " wide" : ""}${/^Γ[0-9]$/.test(card.symbol) ? " gamma-number" : ""}` +
          `${/^[0-9]+\.[0-9]+$/.test(card.symbol) ? " half-number" : ""}${card.inserted ? " inserted" : ""}`
          + `${card.fuse !== undefined ? " fused" : ""}${bigSymbol(card.symbol) ? " big-symbol" : ""}${card.prime ? " prime" : ""}`;
        element.dataset.id = card.id;
        setCardFace(element, card.symbol);
        if (card.symbol.length === 1) {
          for (const place of ["top", "bottom"]) {
            const corner = document.createElement("span");
            corner.className = `corner ${place}`;
            // Upside down, a 6 would read as 9: both get a dot, as on playing cards.
            corner.textContent = "69".includes(card.symbol) ? `${card.symbol}.` : symbolLabel(card.symbol);
            corner.setAttribute("aria-hidden", "true");
            element.append(corner);
          }
        }
        element.title = "クリックで式に入れる／もう一度クリックで外す";
        if (card.fuse !== undefined) { // Η's frenzy: the seconds left, and a glow that grows hotter (etaFrame)
          const fuse = document.createElement("span");
          fuse.className = "fuse-time";
          element.append(fuse);
          element.title = "時限札：残りが尽きる前に使うか消さないと爆発して、HPが1減る";
        }
        // Choosing a card for 解毒薬 or 半額シール: each card it may go on shows what it would become.
        const becomes = pickPreview(card);
        if (becomes !== null) {
          element.classList.add("pick-target");
          const badge = document.createElement("span");
          badge.className = "pick-preview";
          badge.textContent = `→ ${cardLabel(becomes)}`;
          element.append(badge);
        }
        element.addEventListener("click", () => clickCard(card, element));
      }
      rack.append(element);
    }
    for (let i = 0; i < locked; i++) {
      const card = kind.frozen[i];
      const element = document.createElement("div");
      if (!card) element.className = "card empty locked";
      else {
        const operator = !/^[0-9]$/.test(card.symbol);
        element.className = `card sealed frozen${operator ? " operator" : ""}${isWild(card.symbol) ? " wild" : ""}`
          + `${bigSymbol(card.symbol) ? " big-symbol" : ""}`;
        setCardFace(element, card.symbol);
        if (card.symbol.length === 1) {
          for (const place of ["top", "bottom"]) {
            const corner = document.createElement("span");
            corner.className = `corner ${place}`;
            corner.textContent = "69".includes(card.symbol) ? `${card.symbol}.` : symbolLabel(card.symbol);
            corner.setAttribute("aria-hidden", "true");
            element.append(corner);
          }
        }
        element.title = "縦の柱の妨害で使えない。この番が終わると戻る（スクラッチやブレイカーでは消せる）";
        // Still the player's card: カンニングペーパー's glow stays on it, and スクラッチ may choose it (Game.aside).
        element.dataset.id = card.id;
        element.addEventListener("click", () => {
          if (state.scratch && !state.scratch.pick && !state.scratch.bag) clickCard(card, element);
        });
      }
      rack.append(element);
    }
    if (state.boss) sealCards();
    if ($("gamma-chart")) sortGammaChart();
    const fresh = game.stack.filter((card) => !state.lastIds.has(card.id));
    state.lastIds = new Set(game.stack.map((card) => card.id));
    const full = game.stack.length >= game.limit;
    const info = $("stack-info");
    const cut = state.boss && state.boss.kind.limitCut ? `　縦の柱の妨害で −${state.boss.kind.limitCut}` : "";
    info.textContent = state.boss ? `${game.stackName || ""}スタック ${game.stack.length}/${game.limit}${cut}`
        + `${game.stack.length > game.limit ? "　上限を超えました！" : full ? "　満杯！ 次のドローでHPが減る" : ""}`
      : state.mode !== "game" ? `カード ${game.stack.length}枚`
      : game.stack.length > game.limit ? `スタック ${game.stack.length}/${game.limit}　上限を超えました！`
      : full ? `スタック ${game.stack.length}/${game.limit}　満杯！ 次のドローでゲームオーバー`
      : `スタック ${game.stack.length}/${game.limit}`;
    info.classList.toggle("full", full && state.mode === "game");
    info.classList.toggle("hindered", Boolean(cut));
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
    $("rack").classList.toggle("bagging", Boolean(state.scratch && state.scratch.bag)); // marked to go into the bag
    $("rack").querySelectorAll(".card[data-id]").forEach((element) => {
      const id = Number(element.dataset.id);
      element.classList.toggle("picked", state.picks.has(id));
      element.classList.toggle("matched", used.has(id) && !state.picks.has(id));
      element.classList.toggle("hinted", hint.has(id));
      element.classList.toggle("marked", marks.has(id));
    });
    const typed = Boolean(text.trim());
    if (typed && state.mode === "speed" && state.speed) state.speed.passArmed = false; // typing calls the pass off
    const canDraw = state.mode === "game" || state.mode === "speed" || state.mode === "temple" // (約束の理: the prime stacks)
      || (state.mode === "tutorial" && state.practice.step.draw && !state.practice.drawn)
      || (state.mode === "tutorial" && state.practice.step.shop && !state.practice.shopDone); // its shop opens
    const hintLine = $("hint");
    const enter = keyLabel("Enter");
    if (typed && preview.missing.length && !/^a\d/i.test(text.trim())) {
      hintLine.textContent = `スタックに「${cardLabel(preview.missing[0])}」がありません`;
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
    // While choosing for スクラッチ (or 持ち込み袋) there is no drawing: a press meant to remove would draw.
    drawButton.disabled = state.busy || Boolean(state.scratch) || inputHeld() || (!typed && !canDraw);
    drawButton.classList.toggle("held-off", Boolean(state.scratch) || inputHeld());
    drawButton.classList.toggle("confirm-button", typed || !canDraw);
    drawButton.classList.toggle("danger-button", state.mode === "game" && !typed && game.stack.length >= game.limit);
  }

  // The paper on the right keeps only this draw's messages, as in the window version.
  // hold: a message that happens by itself (打ち出の小槌, a boss's damage and attacks, ちなみに…) stays
  // at least LOG_HOLD_MS after it appeared, even through draws, so drawing quickly does not wipe it unread.
  const LOG_HOLD_MS = 5000;
  function log(text, tone = "", { hold = false } = {}) {
    const line = document.createElement("p");
    line.textContent = text;
    if (tone) line.className = tone;
    if (hold) line.dataset.until = String(performance.now() + LOG_HOLD_MS);
    const box = $("log");
    box.append(line);
    box.scrollTop = box.scrollHeight;
  }

  // A draw clears the paper, but held messages still in their time stay (faded: they are from before).
  function clearLogForDraw() {
    const now = performance.now();
    for (const line of [...$("log").children]) {
      if (Number(line.dataset.until || 0) > now) line.classList.add("held-over");
      else line.remove();
    }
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

  // The time stands still: 近未来の懐中時計, or Ε's turn held by フェルマータ.
  const timeHeld = () => Boolean(state.game && (state.game.timeFrozen || (state.boss && state.boss.kind.held)));

  // ---------- unexpected errors (2026-12-28) ----------
  // A tester's iPhone stopped taking any input in free play, out of the blue, and stayed so. Two things now:
  // an unexpected error is written into the save (profile.errors, the newest 20: what it was, where, and the game
  // around it), so that it can be read from an exported save file; and the game is not left unable to be played —
  // an error (or input held off for two minutes on end) gives the controls and the clock back.
  // (A calculation that never ends stops the page itself: nothing can be written then.)
  function visibleScreen() {
    const screen = [...document.querySelectorAll(".screen")].find((element) => !element.hidden);
    return screen ? screen.id : "";
  }
  function gameAround() {
    const game = state.game;
    if (!game) return null;
    const trim = (list, most) => (list.length > most ? [...list.slice(0, most), `…(+${list.length - most})`] : list);
    return {
      mode: state.boss ? `boss ${state.lastBoss || ""}`.trim() : String(state.mode || ""),
      difficulty: game.difficulty && game.difficulty.key,
      free_play: Boolean(game.clearResult), score: game.score, makes: game.makes,
      stack: trim(game.stack.map((card) => card.symbol), 80).join(" "), limit: game.limit,
      items: trim(game.inventory.map((item) => item.key), 30).join(" "),
      formula: String($("formula").value || "").slice(0, 300),
      busy: state.busy, shop: Boolean(state.shop), paused: Boolean(state.paused), stage: state.stagePhase || null,
    };
  }
  let recordingError = false;
  function recordError(error, kind, notice = "予期しないエラーが起きました。内容はセーブデータに記録しています。") {
    if (recordingError) return; // (not again from within)
    recordingError = true;
    try {
      const message = String(error && error.message !== undefined ? error.message : error).slice(0, 500);
      if (/ResizeObserver loop/.test(message)) return; // (a harmless notice of the browser's)
      const stack = error && error.stack ? String(error.stack).split("\n").slice(0, 10).join("\n").slice(0, 2000) : "";
      let around = null;
      try { around = gameAround(); } catch (failure) { around = { unreadable: String(failure && failure.message) }; }
      const entry = { time: C.localTime(new Date()), version: WEB_VERSION, kind, message, stack,
                      screen: visibleScreen(), game: around, agent: String(navigator.userAgent || "").slice(0, 200) };
      profile.errors = [...(Array.isArray(profile.errors) ? profile.errors : []), entry].slice(-C.ERROR_LIMIT);
      C.saveProfile(storage, profile);
      if (state.game) log(notice, "bad");
    } catch {
      // (nothing more can be done)
    } finally {
      recordingError = false;
    }
  }
  // The controls and the clock given back after an error or a long hold (as a 10's end gives them back).
  function recoverControls() {
    try {
      if (!state.game || state.ending || !state.busy) return false;
      hideStage();
      setBusy(false);
      if (!state.shop && !state.paused) resumeClock();
      afterChange();
      return true;
    } catch {
      state.busy = false;
      return false;
    }
  }
  function onUnexpected(error, kind) {
    recordError(error, kind);
    recoverControls();
  }
  // Input held off with no step of the show coming for this long is taken as stuck (持ち主: a player would close the
  // page well before two minutes; a show's own time is not counted — each of its steps starts the count again, so
  // even a 60-card 10 (some 19 s in all, its steps 0.2–0.5 s apart) is far from it). Counted in steps of at most
  // 1.5 s, so the time a phone spent asleep or in another app is not counted. Not counted where the player is
  // waited for (the shop, the pause, a boss's continue prompt), nor at the end of a game, nor in the practices
  // with their own pace (tutorials, 一問一答).
  const STUCK_SECONDS = 20;
  const STUCK_MODES = new Set(["game", "speed", "temple"]);
  let busyCheckedAt = performance.now();
  function watchStuck() {
    const now = performance.now();
    const step = Math.min((now - busyCheckedAt) / 1000, 1.5);
    busyCheckedAt = now;
    const held = state.busy && state.game && STUCK_MODES.has(state.mode) && !state.ending && !state.shop && !state.paused
      && !state.bossContinue;
    busyFor = held ? busyFor + step : 0;
    if (busyFor < STUCK_SECONDS) return;
    busyFor = 0;
    recordError(new Error(`演出が進まないまま操作できない状態が${STUCK_SECONDS}秒続いたので解除しました`), "stuck",
                "操作できない状態が続いたので解除しました。内容はセーブデータに記録しています。");
    recoverControls();
  }
  { // a sound played to its end is a step of the show too
    const effect = audio.effect.bind(audio);
    audio.effect = (...args) => Promise.resolve(effect(...args)).then((value) => { alive(); return value; });
  }
  window.addEventListener("error", (event) => onUnexpected(event.error || event.message, "error"));
  window.addEventListener("unhandledrejection", (event) => onUnexpected(event.reason, "promise"));
  setInterval(watchStuck, 1000);

  // The main clock goes on again after a pause (shop, search, clear), unless the time is held.
  function resumeClock() {
    if (timeHeld()) return;
    state.clock.resume(performance.now());
  }

  function showClock(now) {
    const remaining = state.clock.remaining(now);
    const seconds = $("clock-seconds");
    seconds.textContent = `${Math.ceil(remaining)} 秒`;
    seconds.style.color = timeHeld() ? HELD_COLOR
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
    const power = state.boss ? state.boss.power : 0;
    if (power > 0) { // 力の札: how many more blows are doubled, as the amplifier shows it
      badges.push({ kind: "amplifier", last: false, steps: Math.max(3, Math.min(power, 6)), lit: Math.min(power, 6), big: false,
                    words: { full: ["ダメージ×2", `あと${power}回`], compact: ["攻撃2倍", `あと${power}回`], tiny: ["攻撃2倍", ""] } });
    }
    if (!badges.length) return;
    for (const plan of BADGE_PLANS) {
      box.textContent = "";
      badges.forEach((badge, index) => box.append(badgePill(badge, plan[Math.min(index, plan.length - 1)])));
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
    $("stage-lines").scrollTop = 0;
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
    if (/^=\d+$/.test(text)) span.className = "equal";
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
    stageAppend(line);
    return line;
  }
  // A line added under the formula: when the paper is full, the lines scroll up so the newest shows
  // (the oldest may be cut off; the formula stays where it is).
  function stageAppend(line) {
    const lines = $("stage-lines");
    lines.append(line);
    if (lines.scrollHeight > lines.clientHeight) lines.scrollTo({ top: lines.scrollHeight, behavior: "smooth" });
  }

  // A burst on the stage at the page point (x, y).
  function burstAt(x, y, count, power) {
    const canvas = $("stage-particles").getBoundingClientRect();
    state.particles.burst(x - canvas.left, y - canvas.top, count, power);
  }

  // The 10 is revealed one character at a time; each used card leaves its place and flies into the
  // formula; then "=10", then each award, each with its sound, points and burst (show_ten_completion).
  // Which card flies into which character of the formula: place in the formula -> place in the rack.
  const flightsOf = (result, before) => new Map(result.used.map((card, index) => [result.places[index], before.indexOf(card)]));

  // last: false leaves out the closing sound after the = (約束の理: the 10 goes on into the seal); splitTen: the
  // = and the number as two pieces, the number returned (its span), to be taken away (約束の理 flies it off).
  async function celebrate(source, positions, awards, pointsBefore, combo, multiplier = 1, { points = true, last = true, splitTen = false } = {}) {
    showStage();
    const cards = [...$("rack").children];
    const looks = formulaLooks(source);
    // positions: the characters that took a card (log: its g; pi: its p; a free √π: none), and its place in the
    // rack. The others ( ) _ and the rest of log come from their key.
    for (const [index, char] of [...source].entries()) {
      if (!looks[index]) continue; // the i of pi
      if (index) await sleep(200);
      const shown = looks[index];
      const target = stageAddChar(shown);
      const consumes = positions.has(index);
      if (consumes) {
        const element = cards[positions.get(index)];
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
    let equal, number = null;
    if (splitTen) {
      equal = stageAddChar("=");
      number = stageAddChar(String(state.game ? state.game.target : 10)).span;
      equal.span.className = number.className = "equal";
    } else {
      equal = stageAddChar(`=${state.game ? state.game.target : 10}`);
    }
    await audio.effect("10kansei_equal.mp3");
    if (last) audio.effect("10kansei_last.mp3");
    let shown = pointsBefore + multiplier;
    if (points) setPoints(shown, { pulse: true });
    const strength = Math.min(combo, 5);
    const box = equal.span.getBoundingClientRect();
    if (!splitTen) burstAt(box.right - 30, box.top + box.height / 2, 26 + 8 * strength, 1 + 0.12 * strength);
    state.kick = Math.min(1.6, 0.7 + 0.2 * combo);
    for (const [index, [title, points]] of awards.entries()) {
      await sleep(500);
      const line = stageAddLine(`${awardLabel(title)}+${points}`);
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
    if (number) return number;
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
  // boss: a boss fight (ボス戦), played on the rules of Hard; see the ボス戦 section.
  async function startGame(difficultyKey, commands = [], { boss = null } = {}) {
    if (!persistenceAsked) {
      persistenceAsked = true;
      C.requestPersistence(navigator); // ask once, from this click
    }
    const game = new C.Game({ difficulty: difficultyKey, pageItems: true });
    if (!boss) game.target = commandTarget(commands); // beta, gamma, epsilon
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
    state.pausedTotal = 0; // ポーズ (not counted in the play time)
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
    state.boss = boss ? new C.BossFight(boss, game) : null;
    if (state.boss) state.boss.deferFrenzy = true; // the frenzy begins with the third beat (frenzyBeats)
    // A boss's items from 打ち出の小槌 act through the page too (its effects and achievements).
    if (boss) game.applyExtraReward = (entry) => applyBossItem(entry);
    setMode("game");
    // A beaten boss's number (beta, gamma, epsilon): said above the board, as the other modes say theirs.
    if (!boss && game.target !== 10) {
      $("mode-label").hidden = false;
      $("mode-label").textContent = `${commandLabel(commands)} ${game.target}を作る`;
    }
    // A boss fight does not change the last difficulty played (and unlocks only 巡礼モード's achievements: setMode).
    const lastDifficulty = profile.last_difficulty;
    tracker.gameStarted(game);
    if (boss) profile.last_difficulty = lastDifficulty;
    game.listener = (event, data) => tracker.handle(game, event, data);
    game.showShopLock = config.show_shop_lock === true;
    showShopPanel(false);
    renderItems();
    renderShopLock();
    if (!boss) {
      profile.last_difficulty = difficultyKey;
      C.saveProfile(storage, profile);
    }
    hideStage();
    setFormula("");
    show("play-screen");
    setPoints(0);
    renderBoss();
    if (boss) return bossEntrance(game); // its music, the first draw and the clock come with its entrance
    playMake10Music(game.difficulty);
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
    if (!game || game.gameOver || state.busy || state.scene !== "play" || inputHeld()) return;
    if (state.mode === "speed") return speedPass();
    if (state.mode !== "game") return practiceDraw();
    if (state.scratch) return; // choosing what to remove: finish or cancel that first
    closeWildMenu();
    // With the stack full this draw goes over the limit and gets its own last-chance shop below:
    // no shop before it as well, so two never come one after the other.
    if (state.roundStarted && !state.shopHeld && game.stack.length < game.limit && !game.shopLocked
        && game.rng.random() < game.shopChance) {
      const limitBefore = game.limit;
      await runShop();
      if (!(await settleClear()) || state.game !== game || game.gameOver) return;
      // Ε's 縦の柱 came while the shop was open and the stack is full now: the draw that was to follow
      // would go over with no chance to act, so it is not made (the player draws again when ready).
      if (game.limit < limitBefore && game.stack.length >= game.limit) {
        log("縦の柱の妨害でスタックが満杯になったので、ショップのあとのドローは取りやめました", "bad", { hold: true });
        afterChange();
        return;
      }
    }
    const held = game.timeFrozen;
    const card = game.draw();
    if (held && !game.timeFrozen) resumeClock(); // the draw ends the watch's hold
    state.roundStarted = true;
    state.shopHeld = false;
    audio.effect(isWild(card.symbol) ? "draw_w.mp3" : "draw.mp3");
    hideStage();
    state.errorHint = "";
    clearLogForDraw();
    $("draw-info").textContent = `ドロー ${game.score}：${cardLabel(card.symbol)}`;
    afterChange($("draw-button"));
    if (state.boss && bossAfterDraw()) return; // after the log is cleared, so its messages stay; true: beaten
    const drawTime = state.boss && state.boss.kind.drawTime ? state.boss.kind.drawTime() : null; // Ε's 下の腕
    if (drawTime === null) addTime(game.difficulty.drawBonus);
    else if (drawTime > 0) addTime(drawTime);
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
    if (game && game.clearResult && !state.clearNoted && !state.shop && !state.holdClear && state.mode === "game") {
      state.clearNoted = true;
      state.clearOffer = offerClear(game);
    }
    return state.clearOffer || Promise.resolve(true);
  }

  // From the clear on, the record this game would make if it ended now is kept in the save (profile.unfinished),
  // so that a free play cut off (the page closed, reloaded or froze) still leaves the clear and what came after
  // (recorded when the page is next opened: C.settleUnfinished). Kept again after changes, at most every few
  // seconds (one save is well under a millisecond); endGame records the game itself and drops it. (2026-12-27)
  const UNFINISHED_EVERY_MS = 3000;
  let unfinishedTimer = null;
  function keepUnfinished(now = false) {
    const game = state.game;
    if (!game || !game.clearResult || state.mode !== "game" || state.boss || state.ending) return;
    if (!now) {
      unfinishedTimer ??= setTimeout(() => { unfinishedTimer = null; keepUnfinished(true); }, UNFINISHED_EVERY_MS);
      return;
    }
    clearTimeout(unfinishedTimer);
    unfinishedTimer = null;
    profile.unfinished = C.makeRecord(game, "clear", playSeconds(), new Date(), tracker.thisGame.map((entry) => entry.name),
                                      state.commands);
    C.saveProfile(storage, profile);
  }
  function dropUnfinished() {
    clearTimeout(unfinishedTimer);
    unfinishedTimer = null;
    delete profile.unfinished;
  }

  // The clear comes first with its result and jingle; then 自由プレイ or back to the title.
  function offerClear(game) {
    state.clock.pause(performance.now());
    tracker.cleared(game);
    clearPrime(game);
    keepUnfinished(true); // the clear's results are kept from now on, whatever becomes of the free play
    endScratch();
    closeWildMenu();
    hideStage();
    jingle(make10Music(game.difficulty).clear);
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
          show("play-screen");
          playMake10Music(game.difficulty);
          resumeClock();
          log("自由プレイを続けます", "good");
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
    keepUnfinished(); // (in free play after a clear)
    if (game.safetyNetFired) {
      game.safetyNetFired = false;
      log("セーフティーネットが発動！ スタックをすべて消去しました。", "good", { hold: true });
      audio.effect("item.mp3"); // the item's own sound, as when one is used
      state.kick = 1.6; // the backdrop surges, like a narrow escape
      const cards = [...(game.safetyNetCards || []), ...game.searchedAside()]; // with Ε's frozen ones, as after a lost heart
      game.safetyNetCards = null;
      if (cards.length && (state.mode === "game" || state.mode === "speed")) overflowTrivia(game, cards); // ちなみに…
    }
    state.clock.cap = game.mainTimeCap;
    if (timeHeld()) state.clock.pause(performance.now()); // 近未来の懐中時計 (or フェルマータ) holds the time
    for (const notice of game.takeNotices()) log(notice, "item-line", { hold: true }); // 打ち出の小槌 made an item
    for (const sound of game.takeNoticeSounds()) audio.effect(sound);
    renderBoss();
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
    if (!game || state.busy || game.gameOver || inputHeld()) return;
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
    const typedCommands = readCommands(formula);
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
      newYearCheck(error);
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
      log(`入力エラー：${pretty(formula.trim())}`, "bad formula-line");
      log(withCardLooks(error.message), "bad");
      state.errorHint = `${withCardLooks(error.message)}（${touchScreen ? "↶" : "↑"}で復元）`;
      updatePreview();
      return;
    }
    setFormula("");
    state.recall = null; // the formula worked; its cards are gone
    gatherPrimes(game, result.used);
    countCardUses(game, result.used);
    setBusy(true);
    $("hint").textContent = "";
    state.clock.pause(performance.now());
    const positions = flightsOf(result, before);
    const at = state.boss && state.boss.kind.snapshot ? state.boss.kind.snapshot() : null; // Ε: the turn written in
    // (No 「10を作りました: …（+nP）」 line here any more: it told the points before the celebration did.)
    if (state.boss) await bossStrike(result.source, positions, game.lastAwards, pointsBefore, result.multiplier, result.target, at);
    else await celebrate(result.source, positions, game.lastAwards, pointsBefore, game.comboCount, result.multiplier);
    setPoints(game.points);
    keepUnfinished(); // (in free play after a clear)
    if (state.boss && bossAfterMake(result, at)) return; // beaten
    if (state.frenzyShowing) await state.frenzyShowing; // 発狂 shows with the board and the clock still held
    if (state.game !== game || state.ending) return;
    resumeClock();
    if (at && at.makeTime !== null) { // Ε's 下の腕
      if (at.makeTime > 0) addTime(at.makeTime, { pulse: true });
      log(at.makeTime > 0 ? `下の腕の妨害：時間は +${at.makeTime}秒だけ` : "下の腕の妨害：時間が増えなかった", "bad", { hold: true });
    } else addTime(C.MAKE_TIME_BONUS, { pulse: true });
    setBusy(false);
    renderStack();
    updatePreview();
    updateCounters();
    renderItems();
    input.focus();
    // Γ strikes back after every number made (on the cards left in the stack).
    if (state.boss && state.boss.def.counter && state.game === game && !game.gameOver) {
      await sleep(250);
      if (state.boss && !state.boss.done && state.game === game && !state.ending) await bossAttack();
    }
  }

  // ---------- items ----------
  // The rules give the Python version's messages (so the two can be compared). A few are worded
  // for the terminal; the page shows them without the parts the screen already shows.
  function forScreen(text) {
    return text.replace(/^(現在と今後のスタックを解き放ちました): .*$/m, "$1");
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
      const bag = Boolean(held) && held.key === "boss_bag"; // passive, but pressed to put cards in or take them out
      const bossHeld = Boolean(held) && Boolean(held.boss);
      const passive = Boolean(held) && (bag || held.key === "boss_heal" || C.PASSIVE_ITEM_KEYS.has(held.key));
      button.className = `button item-slot${held ? "" : " empty"}${passive && !bossHeld ? " passive" : ""}${bossHeld ? " boss-item" : ""}`
        + `${bag ? " bag-slot" : ""}${exchanging ? " exchange" : ""}`
        + `${state.scratch && state.scratch.position === i + 1 ? " scratching" : ""}`;
      const label = document.createElement("span"); // the bag puts its name and its cards side by side
      label.className = "item-label";
      const name = document.createElement("span");
      name.className = "item-name";
      const searching = held && state.cheatSearch && state.cheatSearch.held === held ? "　探しています…" : "";
      name.textContent = `a${i + 1}: ${held ? game.itemLabel(i) : "空"}${passive ? "　◆常時" : ""}${searching}`;
      label.append(name);
      button.append(label);
      if (held) {
        const description = document.createElement("span");
        description.className = "item-desc";
        description.textContent = bag ? "押してから、入れるカード・出すカードを選ぶ" : held.key === "boss_heal" ? mendText() : describe(held);
        label.append(description);
        if (bag) bagContents(button, game.inventory.slice(0, i).filter((each) => each.key === "boss_bag").length);
        button.title = `${held.name}\n${describe(held)}`;
      }
      // Passive items cannot be used, but they can still be given up in the shop (and, pressed more than once
      // to use, shown whole).
      const playing = state.scene === "play" && !state.busy && !game.gameOver;
      const usable = Boolean(held) && (exchanging || (playing && (bag || !passive || itemTaps() > 1)));
      button.disabled = !usable;
      if (state.itemAim && state.itemAim.position === i + 1 && !exchanging) button.classList.add("aimed");
      button.addEventListener("click", () => (exchanging ? chooseExchange(i + 1) : tapItem(i + 1, button)));
      box.append(button);
    }
    renderItemDetail();
  }

  // Using an item by pressing it: as many presses as the setting (1–3; 2 at first). The first (with more than
  // one) shows it whole under the slots, with 使う; the last presses it. The keyboard (a1...) uses it at once,
  // and so does a press that finishes what an item began (スクラッチ's second press...). (2026-12-25)
  const itemTaps = () => ([1, 2, 3].includes(config.item_taps) ? config.item_taps : 2);
  function tapItem(position, button) {
    const game = state.game;
    const held = game && game.inventory[position - 1];
    if (!held) return;
    const finishing = state.scratch && (state.scratch.position === position || state.scratch.pick === held
      || (state.scratch.bag && held.key === "boss_bag"));
    if (itemTaps() === 1 || finishing) {
      state.itemAim = null;
      return pressItem(position, button);
    }
    const aim = state.itemAim;
    if (aim && aim.position === position && aim.held === held) aim.count += 1;
    else state.itemAim = { position, held, count: 1 };
    if (state.itemAim.count >= itemTaps() && itemUsable(held)) {
      state.itemAim = null;
      renderItems();
      return pressItem(position, button);
    }
    renderItems();
  }
  const itemUsable = (held) => held.key === "boss_bag" || !(held.key === "boss_heal" || C.PASSIVE_ITEM_KEYS.has(held.key));
  // The item pressed (more than one press to use): its name, what it does, and 使う (none for a passive one).
  function renderItemDetail() {
    const box = $("item-detail");
    const game = state.game;
    const aim = state.itemAim;
    if (aim && (!game || game.inventory[aim.position - 1] !== aim.held || state.shop)) state.itemAim = null;
    const held = state.itemAim && state.itemAim.held;
    box.hidden = !held;
    box.textContent = "";
    if (!held) return;
    const position = state.itemAim.position;
    const text = box.appendChild(Object.assign(document.createElement("div"), { className: "item-detail-text" }));
    text.append(Object.assign(document.createElement("strong"), { textContent: `a${position}: ${game.itemLabel(position - 1)}` }));
    text.append(Object.assign(document.createElement("span"), {
      textContent: held.key === "boss_bag" ? "押してから、入れるカード・出すカードを選ぶ" : held.key === "boss_heal" ? mendText() : describe(held),
    }));
    if (itemUsable(held)) {
      const use = box.appendChild(Object.assign(document.createElement("button"), { type: "button", className: "button gold small", textContent: "使う" }));
      use.disabled = state.busy || state.scene !== "play" || game.gameOver;
      use.addEventListener("click", () => {
        const slot = $("item-slots").children[position - 1];
        state.itemAim = null;
        renderItems();
        pressItem(position, slot);
      });
    } else {
      box.appendChild(Object.assign(document.createElement("small"), { className: "item-detail-note", textContent: "◆常時：持っているだけで効く" }));
    }
    // ×: closes it without using the item (2026-12-25: there was no way back).
    const close = box.appendChild(Object.assign(document.createElement("button"), {
      type: "button", className: "item-detail-close", textContent: "×", title: "閉じる" }));
    close.setAttribute("aria-label", "閉じる");
    close.addEventListener("click", () => {
      state.itemAim = null;
      renderItems();
    });
  }

  // An item button. スクラッチ takes the picked cards with it; with none picked it starts choosing.
  function pressItem(position, button) {
    const game = state.game;
    if (!game || state.busy || state.scene !== "play") return;
    const held = game.inventory[position - 1];
    if (!held) return;
    if (held.key === "boss_bag") return state.scratch && state.scratch.bag ? finishScratch() : startBag(position);
    if (held.select) return state.scratch && state.scratch.pick === held ? endScratch() : startItemPick(position, held);
    if (held.key === "scratch") {
      if (state.scratch && !state.scratch.bag) return finishScratch(); // second press: remove what was chosen
      if (state.picks.size) {
        if (state.picks.size > 3) {
          audio.effect("error.mp3");
          return log("スクラッチで消せるのは3枚までです", "bad");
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
    if (!game || state.busy || state.scene !== "play" || game.gameOver || inputHeld()) return;
    closeWildMenu();
    const held = game.inventory[position - 1];
    if (held && held.key === "boss_bag") return startBag(position);
    if (held && held.key === "boss_power") return usePower(position, source);
    if (held && held.boss && ["boss_accent", "boss_unison", "boss_fermata", "boss_guard"].includes(held.key)) return useBossItem(position, held);
    if (held && held.key === "cheat_sheet") return useCheatSheet(held, source);
    return applyItem(position, targets, {}, held, source);
  }

  // カンニングペーパー: the search runs beside the game (nothing stops, the clock goes on). When it ends, the
  // sheet is used: found, with the item sound; none found, with the error sound (and the sheet is kept).
  // If the stack changed meanwhile so that the formula no longer fits, it searches again.
  async function useCheatSheet(held, source) {
    const game = state.game;
    if (state.cheatSearch && state.cheatSearch.game === game) {
      log("カンニングペーパーで探しているところです", "note-line");
      return;
    }
    const search = (state.cheatSearch = { game, held });
    renderItems();
    const live = () => state.cheatSearch === search && state.game === game && !game.gameOver;
    const say = (deeper) => {
      if (live()) $("hint").textContent = `カンニングペーパー：${targetsText(game)}を作れるカードを${deeper ? "さらに" : ""}探しています…`;
    };
    log("カンニングペーパー：探し始めました", "item-line");
    let expression = null;
    try {
      for (;;) {
        say(false);
        // In a boss fight: its number, with only the cards that may be used now (and Ε's frozen ones, which come back).
        const usable = game.searchStack();
        expression = (await findAnyTarget(usable, [game.target, ...game.weakSpots], 5, () => say(true))).answer ?? null;
        if (!live()) return;
        // Wait while something else holds the screen (a shop, the 10 being shown, an attack).
        while (live() && (state.busy || state.scene !== "play" || inputHeld())) await sleep(150);
        if (!live()) return;
        if (expression === null) break;
        try {
          C.findItems(game.searchStack(), expression);
          break;
        } catch (error) {
          if (!(error instanceof C.ExpressionError)) throw error;
          log("カンニングペーパー：スタックが変わったので探し直しています…", "note-line");
        }
      }
    } finally {
      if (state.cheatSearch === search) state.cheatSearch = null;
      if (state.game === game) renderItems();
    }
    const position = game.inventory.indexOf(held) + 1;
    if (!position) return updatePreview(); // the sheet is gone (sold, broken…)
    // None found is null: undefined would let the game search again, with every card.
    await applyItem(position, [], { cheatExpression: expression }, held, source, { missed: expression === null });
    updatePreview();
  }

  async function applyItem(position, targets, options, held, source, { missed = false } = {}) {
    const game = state.game;
    // As in the window version, using an item empties the field; ↶ 復元 brings the formula back.
    // (Not when カンニングペーパー finishes its search later: the player may be writing.)
    if (options.cheatExpression === undefined) {
      rememberFormula();
      setFormula("");
    }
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
    audio.effect(missed ? "error.mp3" : "item.mp3");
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
      result = `光っているカードで${String(C.evaluate(options.cheatExpression))}が作れます`; // the cards themselves show which ones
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
  // The cards スクラッチ may remove: the stack, then the cards held aside (Ε's frozen ones; Game.aside).
  const scratchCards = () => [...state.game.stack, ...state.game.aside.cards()];

  function scratchLimit() {
    return Math.min(3, scratchCards().length);
  }

  function startScratch(position) {
    if (!scratchCards().length) {
      audio.effect("error.mp3");
      return log("消せるカードがありません", "bad");
    }
    state.scratch = { position, marks: new Set() };
    $("mode-bar").hidden = false;
    refreshScratch();
    renderItems();
  }

  function toggleScratchMark(id) {
    const marks = state.scratch.marks;
    if (marks.has(id)) marks.delete(id);
    else if (state.scratch.bag ? bagFree() > 0 : marks.size < scratchLimit()) marks.add(id);
    else if (state.scratch.bag) {
      audio.effect("error.mp3");
      log(`持ち込み袋に入るのは${bagRoom()}枚までです。出すカードも選ぶと、その分入れられます。`, "bad");
    }
    refreshScratch();
  }

  function refreshScratch() {
    if (!state.scratch) return;
    if (state.scratch.bag) return refreshBag();
    if (state.scratch.pick) {
      const held = state.scratch.pick;
      $("mode-text").textContent = `${held.name}：${held.select === "number" ? "半分にする数字のカード" : "元に戻すΓのカード"}`
        + "をクリック。もう一度アイテムを押すかEscでやめる";
      $("mode-confirm").hidden = true;
      return updatePreview();
    }
    const count = state.scratch.marks.size;
    $("mode-text").textContent = `スクラッチ：消すカードをクリック（${count}/${scratchLimit()}枚）`
      + "もう一度スクラッチを押すか「選んだカードを消す」で確定、Escでやめる";
    $("mode-confirm").disabled = !count;
    updatePreview();
  }

  function finishScratch() {
    const scratch = state.scratch;
    if (scratch && scratch.bag) return finishBag();
    if (!scratch || !scratch.marks.size) return; // nothing chosen yet: keep choosing
    const targets = scratchCards().map((card, index) => (scratch.marks.has(card.id) ? index + 1 : 0)).filter(Boolean);
    endScratch();
    useItem(scratch.position, targets, { source: $("items") });
  }

  // Stop choosing (after removing, on やめる / Esc, or when something else happens).
  function endScratch() {
    if (!state.scratch) return;
    const picking = Boolean(state.scratch.pick);
    state.scratch = null;
    if (picking && state.game) renderStack(); // the cards' previews go
    $("mode-bar").hidden = true;
    $("mode-confirm").textContent = "選んだカードを消す";
    $("mode-confirm").hidden = false;
    renderItems();
    updatePreview();
  }

  // Happy New Year！ (hidden): a formula that came to this year's number (in play: Make10, a boss, スピード).
  function newYearCheck(error) {
    if (error.value && error.value.equals(new Date().getFullYear())) tracker.unlock("happy_new_year");
  }

  // An item's description as the page words it (wording.js WEB_ITEM_TEXT), with a tag for what it is:
  // ［即時発動］ (it acts the moment it is bought: the shared ones' 「購入時に…」) and ［パッシブ］ (as the boss items).
  const IMMEDIATE_TAG = "［即時発動］";
  function describe(entry, tagged = true) {
    let text = C.WEB_ITEM_TEXT[entry.key] ?? entry.description;
    const immediate = C.IMMEDIATE_ITEM_KEYS.has(entry.key) || (entry.boss === true && !entry.held);
    if (immediate) text = text.replace(/^購入時[にの、]/, "");
    text = text.replace(/^パッシブ：/, "［パッシブ］");
    if (!tagged) return text.replace(/^［パッシブ］/, "");
    return immediate ? IMMEDIATE_TAG + text : text;
  }

  // ---------- items used on a card (半額シール; Γ's 解毒薬): press it, then click the card it is for ----------
  // 半額シール is the game's (every mode); 解毒薬 is Γ's fight's.
  const pickable = (held, card) => (held.key === "half_sticker" ? state.game.halvable(card)
    : state.boss ? state.boss.kind.choosable(held, card)
    : held.key === "boss_recur" && C.curable(card)); // Γ's guide
  // What a card would become with the item being used on it (null: not a card for it, or no item chosen).
  function pickPreview(card) {
    const held = state.scratch && state.scratch.pick;
    if (!held || !pickable(held, card)) return null;
    if (held.key === "half_sticker") return state.game.halvedSymbol(card.symbol);
    return card.symbol === "Γ" ? card.from : card.symbol.slice(1); // 解毒薬: what it was
  }

  function startItemPick(position, held) {
    if (!state.game.stack.some((card) => pickable(held, card))) {
      audio.effect("error.mp3");
      return log(held.select === "number" ? "半分にできる数字のカード（1〜9か、半分にした数）がありません" : "元に戻せるΓのカードがありません", "bad");
    }
    endScratch();
    state.scratch = { position, marks: new Set(), pick: held };
    $("mode-bar").hidden = false;
    refreshScratch();
    renderItems();
    renderStack(); // each card it may go on shows what it would become
  }

  function useItemOn(card) {
    const game = state.game;
    const held = state.scratch.pick;
    let change;
    try {
      change = held.key === "half_sticker" ? game.halveCard(card)
        : state.boss ? state.boss.kind.useOn(held, card) : C.cureCard(card); // (no fight: Γ's guide)
    } catch (error) {
      if (!(error instanceof C.ExpressionError)) throw error;
      audio.effect("error.mp3");
      return log(error.message, "bad");
    }
    // 解毒薬 is used three times in all (any of them at once, or one by one): kept until the last.
    if (held.uses !== undefined) held.uses -= 1;
    const spent = held.uses === undefined || held.uses <= 0;
    if (spent) endScratch();
    const index = game.inventory.indexOf(held);
    if (spent && index >= 0) game.inventory.splice(index, 1);
    state.picks.delete(card.id);
    if (held.key === "half_sticker" && !game.halvable(card)) tracker.unlock("bargain_goods"); // おつとめ品
    audio.effect("item.mp3");
    log(`アイテム発動: ${held.name}　${cardLabel(change.before)} が ${cardLabel(change.after)} になった`
      + (held.uses > 0 ? `（残り${held.uses}回）` : ""), "item-line", { hold: true });
    // Still some uses left: keep choosing, if there is another Γ card (else stop; it stays for later).
    if (!spent && !game.stack.some((each) => pickable(held, each))) endScratch();
    else if (!spent) refreshScratch();
    afterChange($("items"));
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

  // fixedOffers: the tutorial's own shelf (its shop steps). The tutorial's shop counts for no achievement.
  function runShop(fixedOffers = null) {
    const game = state.game;
    if (!game || game.shopLocked) return Promise.resolve();
    const tutorialShop = state.mode === "tutorial";
    return new Promise((resolve) => {
      endScratch();
      closeWildMenu();
      audio.effect("shop_enter.mp3");
      // Ε's 中の腕: a shop opened in its turn is dearer for the whole visit.
      game.priceExtra = state.boss && state.boss.kind.shopPriceUp ? state.boss.kind.shopPriceUp() : 0;
      const offers = fixedOffers || (state.boss ? bossOffers(game) : game.shopOffers());
      if (!tutorialShop) tracker.shopOpened(game, offers);
      // Items seen for the first time: NEW, and the shop's time is twice as long (to read them).
      const fresh = tutorialShop ? new Set() : seeItems(offers);
      const seconds = C.SHOP_TIME_LIMIT * (fresh.size ? 2 : 1);
      state.clock.pause(performance.now()); // the main clock waits while shopping
      state.shop = { offers, fresh, phase: "buy", item: null, selected: null, taps: 0, preview: null, resolve, readyAt: performance.now() + SHOP_GUARD,
                     markedUp: game.priceExtra > 0 && !state.boss.frenzy, // 中の腕's turn, not the frenzy (欲しい時が買い時)
                     deadline: game.unlimitedTime ? null : performance.now() + seconds * 1000 };
      state.scene = "shop";
      rememberFormula();
      setFormula("");
      hideStage();
      // The messages still held (打ち出の小槌, ちなみに…) come back after the shop, with the time they had left.
      const now = performance.now();
      state.shopKept = [...$("log").children].filter((line) => Number(line.dataset.until || 0) > now)
        .map((line) => ({ line, left: Number(line.dataset.until) - now }));
      $("log").textContent = "";
      log(tutorialShop || game.unlimitedTime ? "ショップ" : `ショップ（${seconds}秒）`, "heading");
      log("買えるのは1回に1つです。赤字はポイント不足です。");
      if (fresh.size && !game.unlimitedTime) log("初めて見るアイテムがあるので、時間が2倍です", "good");
      if (game.priceExtra) log(`中の腕の妨害：このショップの値段はすべて +${game.priceExtra}P`, "bad");
      $("shop-title").textContent = game.priceExtra ? `ショップ　中の腕の妨害で値段 +${game.priceExtra}P` : "ショップ";
      showShopPanel(true);
      renderShop();
      renderItems();
      setTimeout(() => state.shop && renderShop(), SHOP_GUARD + 20);
    });
  }

  // The items this player has seen in a shop (profile.seen_items: keys; this version's own field, kept as it
  // is by the other). A profile from before starts with those it has used. Returns the offers not seen till
  // now (as keys), and remembers them.
  function seeItems(offers) {
    const profile = tracker.profile;
    if (!Array.isArray(profile.seen_items)) profile.seen_items = Object.keys(profile.items_used || {});
    const seen = new Set(profile.seen_items);
    const fresh = new Set(offers.map((entry) => entry.key).filter((key) => !seen.has(key)));
    if (fresh.size) {
      profile.seen_items = [...seen, ...fresh];
      C.saveProfile(storage, profile);
    }
    return fresh;
  }

  function showShopPanel(open) {
    // The shop takes the place of the hint line and the keys, at exactly their height,
    // so the page below it does not move while shopping.
    if (open && !$("controls").hidden) {
      const top = $("formula-row-end").getBoundingClientRect().bottom;
      const bottom = $("controls").getBoundingClientRect().bottom;
      // At least that: it grows below it when its offers need more (the band of the chosen one, many offers).
      $("shop").style.height = "";
      $("shop").style.minHeight = `${Math.round(bottom - top)}px`;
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
    const box = $("shop-offers");
    box.textContent = "";
    box.classList.toggle("many", shop.offers.length > 6);
    const span = (className, text) => {
      const element = document.createElement("span");
      element.className = className;
      element.textContent = text;
      return element;
    };
    // The offers, two lines each: number, name and price; then (in green) what it changes in this game, if it
    // does, and its description, as far as they go (the whole is told in the band above). Every offer can be
    // chosen, even one there are not the points for: to read it. Where there is a mouse, pointing at one
    // tells it whole too.
    const need = shopTaps();
    shop.offers.forEach((entry, index) => {
      const { price, listed } = offerPrice(entry);
      const button = document.createElement("button");
      button.type = "button";
      button.className = `button offer${entry.boss ? " boss-offer" : ""}${isUnleashed(entry) ? " unleashed-offer" : ""}`
        + `${shop.selected === index ? " chosen" : ""}${price <= game.points ? "" : " short"}`;
      const top = span("offer-top", "");
      top.append(span("offer-name", `${index + 1}. ${entry.name}`),
                 span(`offer-price${price <= game.points ? "" : " short"}`, price !== listed ? `${listed}→${price}P` : `${price}P`));
      const second = span("offer-line", "");
      const change = offerChange(entry);
      if (change) second.append(span("offer-change", change));
      second.append(describe(entry).replace(/^［[^］]*］/, ""));
      button.append(top, second);
      if (shop.fresh && shop.fresh.has(entry.key)) button.append(span("offer-new", "NEW"));
      if (isUnleashed(entry)) button.append(span("offer-star", "★"));
      if (shop.selected === index && shop.phase === "buy" && need > 1 && shop.taps > 0) {
        button.append(span("offer-taps", `あと${need - shop.taps}回で購入`));
      }
      button.disabled = shop.phase === "wait";
      button.addEventListener("click", () => selectOffer(index));
      if (HOVER) {
        button.addEventListener("mouseenter", () => { shop.preview = index; renderShopDetail(); });
        button.addEventListener("mouseleave", () => { if (shop.preview === index) shop.preview = null; renderShopDetail(); });
      }
      box.append(button);
    });
    renderShopDetail();
    const leave = $("shop-leave");
    leave.hidden = shop.phase === "wait";
    leave.disabled = performance.now() < shop.readyAt;
    leave.textContent = shop.phase === "exchange" ? "購入を諦める" : "購入を見送る";
    document.querySelector(".shop-head").classList.toggle("exchange", shop.phase === "exchange");
    $("shop-caption").textContent = shop.phase === "exchange" ? "入れ替える所持品を選ぶ（別の品を押すと選び直し）"
      : shop.phase === "wait" ? ""
      : need === 1 ? "品を押すと購入（1〜9のキーでも）"
      : `品を押すと説明、${need === 2 ? "もう一度" : "あと2回"}押すと購入（1〜9のキーでも。Enterで選んだ品を購入）`;
    if (shop.phase === "buy" && !shop.scrolled) {
      shop.scrolled = true;
      box.scrollTop = 0; // a new shop starts at the top of its list
    }
  }

  const isUnleashed = (entry) => entry.key === "unleashed_number" || entry.key === "unleashed_operator";
  const HOVER = typeof window.matchMedia === "function" && window.matchMedia("(hover: hover)").matches; // a mouse
  // Presses of an offer that buy it (the setting: 1, 2 or 3; the first of more shows it whole).
  const shopTaps = () => ([1, 2, 3].includes(config.shop_taps) ? config.shop_taps : 2);

  // What an offer changes in this game, as "now → after" ("陳列数 3 → 5": 3→5), or "".
  function offerStatus(entry) {
    if (entry.key === "boss_lucky_convert" && state.boss && state.boss.kind.convertPercent !== undefined) {
      const now = state.boss.kind.convertPercent;
      return `挿入のワイルド化率 ${now}% → ${Math.min(100, now + C.ETA.convertStep)}%`;
    }
    return entry.key === "boss_rack" && state.boss ? `（ボス戦専用アイテムの陳列数） ${state.boss.bossSlots} → ${state.boss.bossSlots + 1}`
      : state.game.itemStatus(entry);
  }
  const offerChange = (entry) => offerStatus(entry).split(" ").slice(1).join("").trim();

  // An offer's price now (Ε's 中の腕 and VIP会員証 in it) and as listed.
  function offerPrice(entry) {
    const game = state.game;
    const own = entry.boss && !entry.held;
    return { price: own ? entry.price + game.priceExtra : game.priceOf(entry), listed: own ? entry.price : game.listPrice(entry) };
  }

  // The band above the offers (always the same height: nothing moves when one is chosen): the one pointed at
  // or chosen, whole, with 買う; while choosing what to give up for one (a full bag), the items held, to
  // choose from there.
  function renderShopDetail() {
    const game = state.game;
    const shop = state.shop;
    if (!shop) return; // the pointer left an offer after the shop closed (its buttons are still on the page)
    const box = $("shop-detail");
    box.textContent = "";
    const line = (className, text) => box.appendChild(Object.assign(document.createElement("p"), { className, textContent: text }));
    box.classList.toggle("swap", shop.phase === "exchange");
    if (shop.phase === "exchange" && shop.item) {
      box.classList.remove("unleashed");
      const head = line("shop-detail-name", `「${shop.item.name}」と入れ替える所持品は？`);
      const stop = Object.assign(document.createElement("button"), { type: "button", className: "button ghost small shop-swap-stop",
        textContent: "選ぶのをやめる" });
      stop.addEventListener("click", () => selectOffer(shop.selected));
      head.append(stop);
      const row = box.appendChild(Object.assign(document.createElement("div"), { className: "shop-swap" }));
      game.inventory.forEach((held, i) => {
        const button = Object.assign(document.createElement("button"), { type: "button", className: "button small shop-swap-item",
          textContent: `a${i + 1}: ${held.name}` });
        button.addEventListener("click", () => chooseExchange(i + 1));
        row.append(button);
      });
      return;
    }
    const shown = shop.preview ?? shop.selected;
    const entry = shown === null ? null : shop.offers[shown];
    box.classList.toggle("unleashed", Boolean(entry && isUnleashed(entry)));
    if (!entry) {
      if (shop.phase !== "wait") line("shop-detail-hint", HOVER ? "品にカーソルを乗せるか押すと、ここに説明が出ます" : "品を押すと、ここに説明が出ます");
      return;
    }
    const { price, listed } = offerPrice(entry);
    const head = line("shop-detail-name", entry.name);
    head.append(Object.assign(document.createElement("span"), { className: `offer-price${price <= game.points ? "" : " short"}`,
      textContent: price !== listed ? `${listed}→${price}P` : `${price}P` }));
    line("shop-detail-desc", describe(entry));
    const status = offerStatus(entry);
    if (status) line("offer-status", `▶ 今 ${status.split(" ").slice(1).join(" ")}`);
    // 解き放たれた○○: the way to the clear, said on it.
    if (isUnleashed(entry)) {
      const left = 2 - Number(game.numbersUnleashed) - Number(game.operatorsUnleashed);
      line("offer-goal", left === 1 ? "★ クリア条件：これであと1つ！" : "★ クリア条件：2つそろえるとクリア");
    }
    if (shop.phase === "wait") return;
    const buy = document.createElement("button");
    buy.type = "button";
    buy.className = "button gold shop-buy";
    buy.textContent = price <= game.points ? `買う（${price}P）` : `ポイント不足（${price}P）`;
    buy.disabled = price > game.points || performance.now() < shop.readyAt;
    buy.addEventListener("click", () => buyOffer(shown));
    box.append(buy);
  }

  // Pressing an offer chooses it (it is told whole above); pressing it as many times as the setting says
  // (1, 2 or 3) buys it. While choosing what to give up for one (a full bag), the same offer again lets it
  // go, another one is chosen instead.
  function selectOffer(index) {
    const shop = state.shop;
    if (!shop || shop.phase === "wait" || !shop.offers[index]) return;
    if (shop.phase === "exchange") {
      if (shop.offers[index] === shop.item) log(`「${shop.item.name}」を選ぶのをやめました`); // (no sound)
      shop.phase = "buy";
      shop.item = null;
      shop.selected = index;
      shop.taps = 1;
    } else {
      shop.taps = shop.selected === index ? shop.taps + 1 : 1;
      shop.selected = index;
      if (shop.taps >= shopTaps()) {
        shop.taps = 0;
        buyOffer(index);
        return;
      }
    }
    renderShop();
    renderItems();
  }

  function buyOffer(index, replace = null) {
    const game = state.game;
    const shop = state.shop;
    if (!game || !shop || performance.now() < shop.readyAt || shop.phase === "wait") return;
    if (index !== null) {
      const chosen = shop.offers[index];
      if (!chosen) return;
      shop.selected = index;
      shop.taps = 0;
      if (offerPrice(chosen).price > game.points) { // (said by the 買う button too)
        audio.effect("error.mp3");
        log(`「${chosen.name}」はポイントが足りません`, "bad");
        renderShop();
        return;
      }
      shop.phase = "buy";
      shop.item = chosen;
    }
    if (!shop.item) return;
    if (shop.item.boss && !shop.item.held) return buyBossItem(shop.item);
    let result;
    try {
      result = game.buy(shop.item, replace);
    } catch (error) {
      if (error instanceof C.InventoryFullError) {
        if (!shop.told) { // said once a visit (choosing another offer goes on without it)
          shop.told = true;
          const held = game.inventory.map((_, i) => `a${i + 1}:${game.itemLabel(i)}`).join(" / ") || "（空）";
          log(`インベントリは最大${game.inventoryLimit}個です: ${held}`);
        }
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
    if (state.mode !== "tutorial") tracker.shopPurchase(game, shop.item.key);
    purchased(shop.item, result);
  }

  function chooseExchange(position) {
    if (state.shop?.phase === "exchange") buyOffer(null, position);
  }

  function purchased(entry, result) {
    const game = state.game;
    const shop = state.shop;
    audio.effect("shop_buy.mp3");
    if (shop) shop.bought = true; // (しつこい！！ counts the shops left with nothing)
    if (shop && shop.markedUp) tracker.unlock("buy_when_needed"); // 欲しい時が買い時
    if (game.lastDiscount) {
      const [listed, paid] = game.lastDiscount;
      const left = game.vipUsesLeft();
      log(`VIP会員証を使いました: ${listed}P → ${paid}P` + (left.length ? `（残り${left[0]}回）` : "（使い切りました）"));
    }
    if (result === null) {
      log(`「${entry.name}」を入手しました！（${describe(entry)}）`, "good");
    } else {
      log(`「${entry.name}」を購入し、即時発動しました！（${describe(entry, false)}）`, "good");
      for (const line of forScreen(result).split("\n")) log(line);
    }
    shop.phase = "wait";
    afterChange();
    renderShop();
    if (config.shop_purchase_wait === false || state.mode === "tutorial") return closeShop(); // (the tutorial goes on at once)
    shop.waitUntil = performance.now() + C.PURCHASE_MESSAGE_SECONDS * 1000;
  }

  function leaveShop() {
    const shop = state.shop;
    if (!shop || shop.phase === "wait" || performance.now() < shop.readyAt) return;
    audio.effect("shop_no.mp3");
    log(shop.phase === "exchange" ? "購入を諦めました。ポイントは消費されません。" : "ショップを退出しました");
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
    if (state.mode !== "tutorial") tracker.shopClosed(state.game, Boolean(shop.bought));
    state.shop = null;
    state.game.priceExtra = 0;
    state.scene = "play";
    showShopPanel(false);
    const kept = state.shopKept || [];
    state.shopKept = null;
    const now = performance.now();
    for (const { line, left } of kept) {
      line.dataset.until = String(now + left);
      line.classList.add("held-over");
      $("log").append(line);
    }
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
      // The last five seconds of the shop: hurry.mp3 each second, as the game's clock does.
      const second = Math.ceil(remaining);
      if (second <= 5 && (shop.hurryAt === undefined || second < shop.hurryAt)) {
        shop.hurryAt = second;
        audio.effect(HURRY_SOUND);
      }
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
    const night = state.mode === "temple" && !$("play-screen").hidden; // 約束の理: the page at night
    // A boss fight: a night sky too (stars, the boss's letter drifting), the paper as bright as ever (2026-12-26);
    // in the frenzy the sky reddens and the stars twinkle fast. Danger still breathes towards wine red, from it.
    // (its result, won or given up, under the same sky)
    const bossNight = (Boolean(state.boss) && state.mode === "game" && !$("play-screen").hidden)
      || (state.lastMode === "boss" && !$("result-screen").hidden);
    const frenzied = Boolean(state.boss && state.boss.frenzy && !$("play-screen").hidden);
    const sky = night ? NIGHT.sky : bossNight ? (frenzied ? NIGHT.frenzy : NIGHT.sky) : COLORS.INK;
    const background = !night && state.danger > 0.01 ? C.mix(sky, COLORS.WINE, state.danger * (0.4 + 0.6 * breath)) : sky;
    document.body.style.backgroundColor = background;
    // Drifting symbols; a made 10 gives them a push and a golden glint.
    if (FX.backdrop) state.backdrop.step(dt, background, state.kick, Math.random, bossNight ? { frenzy: frenzied } : null);
    state.kick = Math.max(0, state.kick - dt * 1.4);
    if (state.flash > 0) state.flash = Math.max(0, state.flash - dt * 2.2);
    const paper = C.mix(night ? NIGHT.paper : COLORS.PAPER, COLORS.GOLD, state.flash * 0.7);
    $("stage").style.backgroundColor = paper;
    if (state.particles.active) state.particles.step(dt, paper);
    if (state.resultParticles && state.resultParticles.active) state.resultParticles.step(dt, COLORS.PAPER);
    if (state.bossParticles && state.bossParticles.active) state.bossParticles.step(dt, COLORS.PAPER);
    mirrorClock();
    requestAnimationFrame(tick);
  }

  // A phone: the clock again, between the cards and the formula (the one at the top is easily missed). It
  // copies the top clock (seconds, colour, bar) each frame; shown by the style sheet on a narrow screen only.
  function mirrorClock() {
    if (!narrowScreen() || $("play-screen").hidden) return;
    const seconds = $("clock-seconds");
    const mini = $("clock-mini-seconds");
    if (mini.textContent !== seconds.textContent) mini.textContent = seconds.textContent;
    const color = seconds.style.color || getComputedStyle(seconds).color;
    mini.style.color = color;
    const bar = $("clock-mini-bar");
    bar.style.width = $("clock-bar").style.width;
    bar.style.backgroundColor = color;
    // In a boss fight, the boss's hit points too, small on the left (red in its frenzy).
    const boss = state.boss;
    const hp = $("clock-mini-boss");
    const text = boss ? `${boss.def.upper} ${Math.ceil(Math.max(0, boss.hp))}` : "";
    if (hp.textContent !== text) hp.textContent = text;
    hp.hidden = !boss;
    hp.classList.toggle("frenzy", Boolean(boss && boss.frenzy));
  }

  const HEADLINES = {
    stack: (game) => [`ゲームオーバー！ スタックが上限の${game.limit}個を超えました。`, ""],
    timeout: () => ["ゲームオーバー！ 残り時間が0秒になりました。", ""],
    zero: () => ["ゲームオーバー！ 0除算を行おうとしました。", "Guiltyyyyyy!!!!!!!"],
    give_up: () => ["ゲームオーバー！ ギブアップしました。", ""],
    clear: () => ["GAME CLEAR！ クリア時のリザルト", state.freePlay ? "括弧内はクリア後の自由プレイ分です" : ""],
  };

  // reason: how the game stopped. A cleared game is kept as a clear, however its free play ended.
  // restart (やり直し): recorded as usual, then the same game again at once, with no result in between.
  async function endGame(reason, { toTitle = false, restart = false } = {}) {
    const game = state.game;
    if (!game || state.ending) return;
    if (state.boss) return bossGameOver(reason, { restart });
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
    else jingle("gameover.mp3"); // the clear had its jingle at the moment of clearing
    const seconds = playSeconds();
    dropUnfinished(); // (recorded here instead)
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
      $("save-status").textContent = saved ? "クリアの記録を保存しました" : "このブラウザでは記録を保存できませんでした";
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
      ? `クリア済み（自由プレイ）・難易度: ${game.difficulty.name}${commandLabel(state.commands)}　括弧内はクリア後の自由プレイ分です`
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
      [`${game.target}を作った回数`, value(cleared?.makes, game.makes)],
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
      chip.textContent = `${awardLabel(title)} ×${count}`;
      awards.append(chip);
    }
    const highlight = $("result-highlight");
    highlight.textContent = "";
    if (game.highlight) {
      highlight.append(`${pretty(game.highlight.expression)} = ${game.target}`);
      const note = document.createElement("small");
      note.textContent = `このゲームのハイライト（${awardLabel(game.highlight.awards.join(" / ")) || "芸術点なし"}）`;
      highlight.append(note);
    }
    $("result-bests").textContent = [
      beaten.length ? `自己ベスト更新！ ${beaten.join(" / ")}` : "",
      saved ? "" : "このブラウザでは記録を保存できませんでした",
    ].filter(Boolean).join("　");
    const unlocked = tracker.thisGame;
    $("result-achievements").textContent = unlocked.length
      ? "解除した実績　" + unlocked.map((entry) => "★ " + entry.name).join("　") : "";
    setResultMode("result");
    show("result-screen");
    showTrivia(game, game.clearResult ? "clear" : reason); // (after the screen: its search stops once the play screen shows)
  }

  // 「ちなみに…」 (result_trivia): very lucky or unlucky first draws, or else a 10 that was still
  // in the stack. The search takes up to five seconds, a little at a time, while the result shows.
  // 「どうしようもないよね」 is proven here too (tracker.hopelessCards: the game ended with the stack full, the achievement
  // still to get): the same search, given longer (it no longer runs while playing), whatever the trivia shows.
  const HOPELESS_SECONDS = 20;
  const HOPELESS_LIMITS = { values: 300000, perSet: 150000, bits: 65536 }; // (less memory than DEEP_LIMITS: a phone too)
  async function showTrivia(game, reason) {
    const box = $("result-trivia");
    box.hidden = reason === "clear";
    const hopeless = tracker.hopelessCards;
    tracker.hopelessCards = null;
    if (reason === "clear") return;
    const text = $("result-trivia-text");
    const odds = C.drawTrivia(game.firstTenDraws, game.difficulty);
    const run = (state.triviaRun = (state.triviaRun || 0) + 1);
    // (Stops when another game starts: it must not make that one heavy. The menus may still be looked at meanwhile.)
    const current = () => state.triviaRun === run && $("play-screen").hidden;
    if (odds) text.textContent = odds;
    if (odds && !hopeless) return;
    // Over the limit, the card that was one too many is left out of the search.
    const cards = hopeless || game.stack.filter((card) => card.id !== game.gameOverDrawnId);
    let found = { expression: null, proven: true }; // no cards
    if (cards.length) {
      if (!odds) text.textContent = `残ったスタックで${game.target}を作れたか調べています…`;
      const options = hopeless ? { timeLimit: 5, deepLimit: HOPELESS_SECONDS, limits: HOPELESS_LIMITS, target: game.target, cancelled: () => !current() }
        : { timeLimit: 5, target: game.target, cancelled: () => !current() };
      found = await searchTen(cards, options, () => {
        if (current() && !odds) text.textContent = `残ったスタックで${game.target}を作れたか、さらに調べています…`;
      });
    }
    if (!current()) return;
    if (hopeless && !found.expression && found.proven) tracker.hopelessProven(); // やっぱりどうしようもなかった
    if (odds) return;
    text.textContent = found.expression
      ? (game.target === 10 ? C.hintTrivia(pretty(found.expression)) : `スタックには${game.target}を作れる式が残っていました: ${pretty(found.expression)}`)
      : noTenText(found.proven, String(game.target));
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
    $("result-sub").textContent = "クリア時の成績を確定しました";
    const stats = $("result-stats");
    stats.textContent = "";
    for (const [label, text] of [
      ["最終スコア（ドロー回数）", `${result.score}`],
      [`${game.target}を作った回数`, `${result.makes}`],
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
      chip.textContent = `${awardLabel(title)} ×${count}`;
      awards.append(chip);
    }
    const highlight = $("result-highlight");
    highlight.textContent = "";
    if (game.highlight) {
      highlight.append(`${pretty(game.highlight.expression)} = ${game.target}`);
      const note = document.createElement("small");
      note.textContent = `このゲームのハイライト（${awardLabel(game.highlight.awards.join(" / ")) || "芸術点なし"}）`;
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

  // A Congratulation!! stamp lands on the result with the jingle, and fireworks go off. A boss beaten
  // gets the same with Victory!! (alive: whether that result is still the one shown).
  async function clearFanfare(text = "Congratulation!!", alive = () => Boolean(state.clearChoice)) {
    const run = (state.fanfareRun = (state.fanfareRun || 0) + 1);
    const stamp = $("result-stamp");
    const card = $("result-card");
    stamp.classList.remove("on");
    stamp.textContent = text;
    state.resultParticles.clear();
    await sleep(350);
    if (state.fanfareRun !== run || !alive()) return;
    stamp.classList.add("on");
    await sleep(260); // the stamp hits the paper
    if (state.fanfareRun !== run || !alive()) return;
    card.classList.add("shake", "flash");
    setTimeout(() => card.classList.remove("shake", "flash"), 700);
    state.kick = 1.6;
    const box = stamp.getBoundingClientRect();
    resultBurst(box.left + box.width / 2, box.top + box.height / 2, 50, 1.4);
    const area = card.getBoundingClientRect();
    for (const [x, y] of [[0.15, 0.25], [0.85, 0.2], [0.5, 0.1], [0.25, 0.6], [0.75, 0.55]]) {
      await sleep(240);
      if (state.fanfareRun !== run || !alive()) return;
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
    // Achievements stay in their mode (Tracker.scope): a boss fight unlocks only 巡礼モード's, スピードモード only its own.
    tracker.scope = mode === "speed" ? "speed" : mode === "game" && state.game ? (state.boss ? "pilgrimage" : "make10") : null;
    state.next = null;
    const practice = mode === "tutorial" || mode === "quiz" || mode === "temple";
    document.body.classList.toggle("practice", practice);
    if (mode !== "temple" && $("temple-draws")) $("temple-draws").remove(); // the temple's cards to draw
    document.body.classList.toggle("temple-mode", mode === "temple"); // 約束の理: dark, as at night
    if (mode !== "temple") dropTempleDoor();
    document.body.classList.toggle("speed-mode", mode === "speed");
    document.body.classList.toggle("boss-fight", Boolean(state.boss) && mode === "game");
    if (!state.boss && state.arena) closeArena(); // left a fight some other way: nothing of it stays
    $("boss-stage").hidden = !(state.boss && mode === "game");
    $("boss-bottom").hidden = !(state.boss && mode === "game");
    updateBackdrop();
    $("mode-label").hidden = !practice && mode !== "speed";
    document.querySelector(".points-line").hidden = practice;
    $("combo").hidden = mode !== "game";
    $("items").hidden = mode !== "game";
    // Make10 and the boss fights: ポーズ (ギブアップ is in it). The tutorial, 一問一答 and スピード: as before.
    $("give-up").textContent = ["tutorial", "speed", "temple"].includes(mode) ? "やめる" : mode === "game" ? "ポーズ" : "ギブアップ";
  }

  // A practice stack: fixed cards, no clock (run_tutorial_step / run_quiz).
  function startPractice(mode, symbols, limit) {
    const game = new C.Game({ difficulty: "hard", limit, pageItems: true });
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

  // ---------- ボス戦（巡礼モード。ブラウザ版だけ） ----------
  // The rules are in boss.js (C.BossFight: the ground every boss shares, and the boss's own kind); this
  // part draws the fight and plays its effects. state.boss is the BossFight; its kind (Β: parity) has
  // a view here too (VIEWS) for what only that boss shows.
  const RULES = C.BOSS_RULES;
  const SWORD = `<svg class="sword" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 .8 14.3 3.8V15H9.7V3.8Z"/>`
    + `<rect x="5.8" y="15" width="12.4" height="2.1" rx="1"/><rect x="11" y="17" width="2" height="4.4"/><circle cx="12" cy="22.4" r="1.4"/></svg>`;
  const RING = 2 * Math.PI * 90; // the length of the boss's ring of life (r = 90)
  const HEART = "M12 21C6 16.6 1.5 12.6 1.5 7.6 1.5 4.3 4 2 7 2c2.1 0 3.9 1.1 5 2.8C13.1 3.1 14.9 2 17 2c3 0 5.5 2.3 5.5 5.6 0 5-4.5 9-10.5 13.4Z";

  // What the boss's kind says may not be used now (Β: the other mode's digits), card by card.
  const sealed = (symbol) => Boolean(state.boss && state.boss.kind.sealed && state.boss.kind.sealed(symbol));
  const sealedCard = (card) => Boolean(state.boss && state.boss.kind.sealedCard && state.boss.kind.sealedCard(card));

  function startBoss(key = "2") {
    openArena(C.BOSSES[key]);
    return startGame("hard", [], { boss: C.BOSSES[key] });
  }

  // ---------- the arena: what a boss fight puts on the page, made new for each fight, taken away after ----------
  // The boss's own parts of the page are copied clean from the page as it loads; each fight gets fresh copies
  // (so nothing one boss drew can show in the next), and they are put back clean when the fight ends. What
  // belongs to one fight alone (its conductor, its timers, a held moment) lives in state.arena and goes with it;
  // what it adds elsewhere on the page is marked data-arena and is removed with it.
  const ARENA_PARTS = ["boss-stage", "boss-bottom", "boss-flash", "boss-callout"];
  let arenaClean = null;
  function keepArenaClean() {
    arenaClean = new Map(ARENA_PARTS.map((id) => [id, $(id).cloneNode(true)]));
  }
  function freshArenaParts() {
    for (const [id, clean] of arenaClean) $(id).replaceWith(clean.cloneNode(true));
  }
  function openArena(def = null) {
    closeArena();
    C.configureMath({ freeRootPi: Boolean(def && def.freeRootPi), wildGamma: Boolean(def && def.wildGamma) });
    state.arena = { conductor: null, heldUntil: 0, hpShown: null, hpRun: 0, timers: new Set() };
  }
  function closeArena() {
    const arena = state.arena;
    state.arena = null;
    if (arena) for (const timer of arena.timers) clearTimeout(timer);
    C.configureMath({ freeRootPi: false, wildGamma: false });
    freshArenaParts();
    for (const element of document.querySelectorAll("[data-arena]")) element.remove();
    // What the fight marked on the shared board.
    for (const digit of "0123456789") keyButtons[digit]?.classList.remove("sealed");
    $("stack-info").classList.remove("hindered");
    $("rack").classList.remove("charge-lit");
    $("draw-button").classList.remove("eta-warn");
    if (state.bossParticles) state.bossParticles.clear();
    $("boss-particles").hidden = true;
    document.body.classList.remove("boss-fight");
  }
  // A timer of this fight's: it never runs once the fight is over (or another has begun).
  function arenaLater(action, ms) {
    const arena = state.arena;
    if (!arena) return null;
    const timer = setTimeout(() => {
      arena.timers.delete(timer);
      if (state.arena === arena) action();
    }, ms);
    arena.timers.add(timer);
    return timer;
  }

  function sealCards() {
    if (!state.boss.kind.sealedCard) return;
    for (const element of $("rack").children) {
      const card = state.game.stack.find((each) => String(each.id) === element.dataset.id);
      element.classList.toggle("sealed", Boolean(card && sealedCard(card)));
    }
  }

  function renderBoss() {
    const boss = state.boss;
    if (!boss) return;
    const def = boss.def;
    const emblem = $("boss-emblem");
    if (emblem.dataset.key !== def.key) {
      emblem.innerHTML = def.key === "5" ? EPSILON_EMBLEM : C.BOSS_GLYPHS[def.key].upper;
      emblem.dataset.key = def.key;
    }
    renderParts(boss);
    const left = Math.max(0, boss.hp) / def.hp;
    const ring = $("boss-ring");
    ring.style.strokeDasharray = `${RING}`;
    ring.style.strokeDashoffset = `${-RING * (1 - left)}`; // what is lost opens clockwise from the top
    ring.classList.toggle("half", left < 0.5 && !boss.frenzy);
    ring.classList.toggle("low", boss.frenzy);
    $("boss-name").textContent = `${def.title} ${def.upper}（${def.name}）`;
    $("boss-target").textContent = `${def.target}を作れ！`;
    renderBossHp(boss, left);
    renderAttackGauge(boss);
    const buffs = [boss.guards ? `プロテクト ×${boss.guards}` : "", ...(boss.kind.buffs ? boss.kind.buffs() : [])]
      .filter(Boolean); // 力の札 shows as a badge by the points
    $("boss-buffs").textContent = buffs.join("　");
    // The player's HP: hearts in a frame below the board (as the ポイント増幅器 is); lost ones dotted.
    const life = $("boss-life");
    life.classList.toggle("last", boss.lives <= 1);
    // The heart 癒しのアミュレット is mending fills up from the bottom.
    const hearts = Array.from({ length: boss.maxLives }, (_, step) => {
      const mending = step === boss.lives && boss.mend > 0
        ? `<clipPath id="mend-clip"><rect x="0" y="${22 * (1 - boss.mend)}" width="24" height="22"/></clipPath>`
          + `<path class="mend" clip-path="url(#mend-clip)" d="${HEART}"/>` : "";
      return `<svg viewBox="0 0 24 22" class="${step < boss.lives ? "heart" : "heart lost"}">`
        + `${mending}<path d="${HEART}"/></svg>`;
    }).join("");
    // With 癒しのアミュレット mending, the HP counts the heart on its way too: 3.20 / 5.
    const mending = boss.lives < boss.maxLives && state.game.inventory.some((held) => held.key === "boss_heal");
    const lives = mending ? (Math.max(0, boss.lives) + boss.mend).toFixed(2) : Math.max(0, boss.lives);
    life.innerHTML = `<span class="badge-head">HP</span><span class="hearts">${hearts}</span>`
      + `<span class="badge-note">${lives} / ${boss.maxLives}</span>`;
    renderReserve();
    // (The keypad's digits are all usable: no digit is sealed by the mode any more.)
  }

  // A blow's number by the emblem, and the ring and the tag counting down.
  function showDamage(amount, source) {
    const ring = $("boss-emblem").getBoundingClientRect();
    C.floatLabel(`−${Math.round(amount * 10) / 10}`, ring.right + 8, ring.top + ring.height / 3, source === "make" ? COLORS.GOLD : COLORS.MINT);
    renderBoss();
    if (source === "make") hpPop(state.boss, amount);
  }

  // A phone (the boss's ring is often out of sight): when a number strikes, the boss's hit points pop up at the
  // top of the screen — its emblem (shaken), a bar falling from before to after, the damage and what is left
  // (2026-12-25). A strike while it shows updates it.
  function hpPop(boss, amount) {
    if (!narrowScreen() || !boss) return;
    const max = boss.def.hp;
    const after = Math.max(0, boss.hp);
    const before = Math.min(max, after + amount);
    let pop = $("hp-pop");
    if (!pop) {
      pop = document.createElement("div");
      pop.id = "hp-pop";
      pop.className = "hp-pop";
      pop.dataset.arena = "";
      pop.innerHTML = `<div class="hp-pop-emblem"></div><div class="hp-pop-body"><div class="hp-pop-head"><span class="hp-pop-name"></span>`
        + `<span class="hp-pop-damage"></span></div><div class="hp-pop-track"><i class="hp-pop-ghost"></i><i class="hp-pop-fill"></i></div>`
        + `<div class="hp-pop-left"></div></div>`;
      document.body.append(pop);
    }
    const emblem = pop.querySelector(".hp-pop-emblem");
    emblem.innerHTML = boss.def.key === "5" ? EPSILON_EMBLEM : C.BOSS_GLYPHS[boss.def.key].upper;
    pop.querySelector(".hp-pop-name").textContent = `${boss.def.title} ${boss.def.upper}`;
    pop.querySelector(".hp-pop-damage").textContent = `−${Math.round(amount * 10) / 10}`;
    pop.querySelector(".hp-pop-left").textContent = `${Math.ceil(after)} / ${max}`;
    pop.classList.toggle("frenzy", Boolean(boss.frenzy));
    const ghost = pop.querySelector(".hp-pop-ghost");
    const fill = pop.querySelector(".hp-pop-fill");
    // Shown at before, then the bar falls at once and its ghost follows slowly.
    for (const bar of [ghost, fill]) {
      bar.style.transition = "none";
      bar.style.width = `${(before / max) * 100}%`;
    }
    void pop.offsetWidth;
    fill.style.transition = "width 0.25s ease-out";
    ghost.style.transition = "width 0.9s ease-in 0.35s";
    fill.style.width = ghost.style.width = `${(after / max) * 100}%`;
    pop.classList.remove("on", "hit");
    void pop.offsetWidth;
    pop.classList.add("on", "hit");
    clearTimeout(pop.hideTimer);
    pop.hideTimer = setTimeout(() => pop.classList.remove("on"), 2200);
  }

  // The boss comes: boss_attack_charge while it rises out of the dark, then boss_attack_impact as it lands
  // in the middle of the paper, with a burst and the number to make written large over the cards.
  // Then its music, the clock and the first draw.
  async function bossEntrance(game) {
    const boss = state.boss;
    const def = boss.def;
    setBusy(true);
    state.clock.pause(performance.now());
    afterChange(); // the empty stacks show from the start, so nothing moves when the first card comes
    const stage = $("boss-stage");
    stage.classList.remove("landed", "frenzy");
    resetDefeat();
    stage.classList.add("rising");
    $("boss-particles").hidden = false;
    log(`${def.title} ${def.upper}（${def.name}）が現れた……`, "heading");
    await Promise.all([audio.effect("boss_attack_charge.mp3"), sleep(1100)]);
    if (state.boss !== boss) return;
    audio.effect("boss_attack_impact.mp3");
    stage.classList.remove("rising");
    stage.classList.add("landed");
    state.kick = 1.8;
    const emblem = $("boss-emblem").getBoundingClientRect();
    const canvas = $("boss-particles").getBoundingClientRect();
    state.bossParticles.burst(emblem.left + emblem.width / 2 - canvas.left, emblem.top + emblem.height / 2 - canvas.top, 60, 1.4);
    const callout = $("boss-callout");
    $("boss-callout-target").textContent = `${def.target}を作れ！`;
    $("boss-callout-text").textContent = `計算結果が ${def.target} になる式が、${def.upper} への攻撃になる`;
    callout.hidden = false;
    callout.classList.remove("on");
    void callout.offsetWidth;
    callout.classList.add("on");
    if (def.intro) audio.musicWithIntro(def.intro, def.music);
    else audio.music(def.music);
    if (boss.kind.name === "chorus") startConductor(boss);
    if (boss.kind.name === "insert") startEtaConductor(boss);
    if (DEV_BOSS) musicPanel(boss);
    await sleep(2200);
    if (state.boss !== boss) return;
    callout.hidden = true;
    boss.entering = false;
    setBusy(false);
    resumeClock();
    drawCard();
    log(`${def.title} ${def.upper}（${def.name}）との戦い！`);
    log(def.lore, "note-line");
    $("formula").focus();
  }

  // After the player's draw: 癒しのアミュレット, its blow, and the boss's attack when its count runs out.
  // True when the boss is beaten (the fight is over).
  function bossAfterDraw() {
    const boss = state.boss;
    const step = boss.afterDraw();
    if (step.mended) showMended(boss, step.mended === "broke");
    else if (state.game.inventory.some((held) => held.key === "boss_heal")) renderItems(); // the slot shows how far
    if (step.body) showDamage(step.body, "draw");
    if (step.parts) showPartHits(boss, step.parts, step.amount, step.beaten);
    if (step.frenzy && !step.beaten) frenzyShow(boss);
    if (step.beaten) {
      bossDefeated();
      return true;
    }
    if (step.attack) bossAttack(); // not waited for: it locks the board itself until the new stack is in
    renderBoss();
    return false;
  }

  // HP as a number: a half heart left by a hindrance shows as 2.5.
  const livesText = (lives) => String(Math.round(lives * 100) / 100);

  // 発狂: under a quarter of its strength (the rules: BossFight.damage and nextAttack).
  // It gathers itself (charge: it shrinks), then beats like a heart: two quick beats, a short wait, and the
  // third, the loudest and widest, with which it goes red (the callout). Meanwhile the clock waits and nothing can be pressed (what is waiting for it,
  // the next attack or the end of a make, waits for state.frenzyShowing).
  function frenzyShow(boss) {
    const showing = frenzyBeats(boss);
    state.frenzyShowing = showing;
    showing.finally(() => {
      if (state.frenzyShowing === showing) state.frenzyShowing = null;
    });
    return showing;
  }
  // The frenzy's timing and strength: charge: ms from charge to the first impact; gaps: ms from the 1st impact
  // to the 2nd and from the 2nd to the 3rd; levels: % of the SE volume; scales: how far each beat swells
  // (2026-12-21, the owner's values, found with a dev panel; the panel was taken away 2026-12-24).
  const FRENZY_DEFAULT = Object.freeze({ charge: 1500, gaps: [400, 600], levels: [70, 80, 100], scales: [1.08, 1.18, 1.32] });
  const frenzyTune = () => FRENZY_DEFAULT;

  // The charge and the three beats themselves (also the dev panel's preview). stillOn: false stops it;
  // onLast: called with the third beat (the fight goes red then).
  // The boss's letter itself moves (no sparks): it draws in and darkens, then beats like a heart, wider each
  // time. Done with the Web Animations API on the `scale` property, so it goes on top of whatever CSS
  // animation the emblem or its ring already has (their entrance keeps a transform; a class would lose).
  // It swells about its heart: `scale` comes before the emblem's own translate(-50%, -50%), so the pivot is
  // given from the centre (where the box's own centre ends up), not from the box's corner.
  async function frenzyPulse(stillOn = () => true, onLast = () => {}) {
    const tune = frenzyTune();
    const emblem = $("boss-emblem");
    const def = state.boss ? state.boss.def : null;
    const [hx, hy] = (def && C.BOSS_GLYPHS[def.key] && C.BOSS_GLYPHS[def.key].hearts[0]) || [50, 65];
    const [w, h] = [emblem.offsetWidth, emblem.offsetHeight];
    emblem.style.transformOrigin = `${((hx / 100) * w - w / 2).toFixed(1)}px ${((hy / 130) * h - h / 2).toFixed(1)}px`;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const move = (frames, options) => (still || !emblem.animate ? null : emblem.animate(frames, { fill: "forwards", ...options }));
    let last = move([{ scale: 1, filter: "brightness(1)" }, { scale: 0.78, filter: "brightness(0.55)" }],
                    { duration: Math.max(200, tune.charge - 60), easing: "ease-in" });
    audio.effect("boss_attack_charge.mp3");
    await sleep(tune.charge);
    for (let i = 0; i < 3; i++) {
      if (!stillOn()) break;
      audio.effect("boss_attack_impact.mp3", { level: Math.min(1, (audio.seVolume / 100) * (tune.levels[i] / 100)) });
      if (i === 2) onLast();
      state.kick = 1.2 + 0.35 * i;
      const glow = `drop-shadow(0 0 ${8 + 6 * i}px rgba(211, 58, 47, 0.95)) brightness(1.3)`;
      const from = i === 0 ? 0.78 : 0.9;
      if (last) last.cancel();
      last = move([{ scale: from, filter: "brightness(0.8)" }, { scale: tune.scales[i], filter: glow, offset: 0.28 },
                   { scale: i === 2 ? 1 : 0.9, filter: "none" }],
                  { duration: i === 2 ? 520 : Math.min(tune.gaps[i], 420), easing: "cubic-bezier(.2, .9, .3, 1)" });
      if (i < 2) await sleep(tune.gaps[i]);
    }
    await sleep(160);
    const going = stillOn();
    setTimeout(() => { // back to its own look (the frenzy's glow comes from CSS) and its own pivot
      if (last) last.cancel();
      emblem.style.transformOrigin = "";
    }, 600);
    return going;
  }

  async function frenzyBeats(boss) {
    const own = !state.busy; // a make already holds the board and the clock (and lets them go itself)
    if (own) {
      setBusy(true);
      state.clock.pause(performance.now());
    }
    // With the third beat the frenzy begins (BossFight.enterFrenzy: Ε's parts come back, every hindrance) and
    // the board shows it: nothing of it is seen before.
    await frenzyPulse(() => state.boss === boss, () => {
      boss.enterFrenzy();
      frenzyRed(boss);
      renderStack();
      updatePreview();
    });
    if (state.boss === boss) boss.enterFrenzy(); // (stopped before the third beat: it has begun all the same)
    await sleep(500);
    if (own && state.boss === boss && !boss.done && !state.ending) {
      setBusy(false);
      resumeClock();
      updatePreview();
      $("formula").focus();
    }
    // (the callout stays its while; it closes by itself)
  }

  async function frenzyRed(boss) {
    const stage = $("boss-stage");
    stage.classList.add("frenzy"); // (no sparks: the beats have shown it)
    const view = VIEWS[boss.kind.name];
    const callout = $("boss-callout");
    $("boss-callout-target").textContent = `${boss.def.upper} が怒り狂った！`;
    $("boss-callout-text").textContent = view.frenzyText;
    callout.hidden = false;
    callout.classList.remove("on");
    void callout.offsetWidth;
    callout.classList.add("on", "frenzy");
    log(`${boss.def.upper} が怒り狂った！ ${view.frenzyLog}`, "bad", { hold: true });
    if (boss.kind.name === "chorus") {
      if (boss.kind.mercy) tracker.unlock("samurai_mercy"); // 武士の情け: a part was still standing
      holdInput(1000); // every part back: 縦の柱 may have frozen cards
      releaseFrozen();
      renderStack();
      updatePreview();
    }
    renderBoss();
    await sleep(2600);
    if (state.boss !== boss) return;
    callout.hidden = true;
    callout.classList.remove("frenzy");
  }

  // The numbers that count now, for the player to read: 「20」, or 「20・30・70」.
  const targetsText = (game) => [game.target, ...game.weakSpots].join("・");

  // A formula for any of the numbers (the main one first), within seconds in all: { answer, target } or {}.
  // (seconds for each of the two searches; onDeeper: called when the deeper one starts)
  // { answer, target } or { proven }: proven when none of the numbers can be made at all.
  // extra: more search options (cancelled, deepLimit as a share of seconds: deepShare).
  async function findAnyTarget(cards, targets, seconds, onDeeper = null, extra = {}) {
    const each = seconds / targets.length;
    let proven = true;
    for (const target of targets) {
      const { deepShare, ...rest } = extra;
      const timing = deepShare ? { timeLimit: Math.max(0.3, each * (1 - deepShare)), deepLimit: Math.max(0.3, each * deepShare) }
        : { timeLimit: Math.max(0.5, each) };
      const found = await searchTen(cards, { ...timing, target, ...rest }, onDeeper);
      if (found.cancelled) return { cancelled: true };
      if (found.expression) return { answer: found.expression, target };
      proven = proven && found.proven;
    }
    return { proven };
  }

  // The search for ちなみに… and カンニングペーパー, in two steps of timeLimit seconds each: first the quick
  // one (the desktop version's), then — when it finds none — the deep one, which computes as the game
  // does and goes through every formula it can (onDeeper is told, to say 「さらに調べています…」).
  // { expression, proven }: proven when no formula makes it at all; false when it could not go through all.
  // options.deepLimit: the deep one's own seconds (ちなみに… gives each step less); options.cancelled: stop.
  async function searchTen(cards, options, onDeeper = null) {
    // Only digits: one number or nothing (プリミティブ！), known at once without searching.
    const digitsOnly = C.digitsOnlyAnswer(cards, options.target ?? 10);
    if (digitsOnly) return digitsOnly;
    // Digits and one + or * card: two numbers at most, also known at once (C.singleOperatorAnswer).
    // (Not in Γ's fight, where ÷√π takes no card: more can be written there.)
    const single = freeRootPi() ? null : C.singleOperatorAnswer(cards, options.target ?? 10);
    if (single) return single;
    const first = await C.findTenExpressionAsync(cards, options);
    if (first) return { expression: first, proven: false };
    if (options.cancelled && options.cancelled()) return { expression: null, proven: false, cancelled: true };
    if (onDeeper) onDeeper();
    const deep = options.deepLimit ? { ...options, timeLimit: options.deepLimit } : options;
    return C.deepSearchAsync(cards, { ...deep, freeRootPi: freeRootPi(), wildGamma: wildGamma() });
  }
  // A boss fight where ÷√π (/rpi) takes no card (Γ's).
  const freeRootPi = () => Boolean(state.boss && state.boss.def.freeRootPi);
  const wildGamma = () => Boolean(state.boss && state.boss.def.wildGamma); // a wild operator may be Γ (Γ's)
  // ちなみに… when no 10 was found: proven none, or not found (the search could not go through everything).
  const noTenText = (proven, what = "10") => (proven ? `このスタックからは、どうやっても${what}を作れませんでした`
    : `このスタックから作れる${what}は見つかりませんでした。すべての式は調べきれませんでした。`);

  // 癒しのアミュレット filled a heart (BossFight.mendStep).
  function showMended(boss, broke = false) {
    renderItems();
    const box = $("boss-life").getBoundingClientRect();
    C.floatLabel("+1", box.left + box.width / 2, box.top - 4, "#d33a2f");
    log(`癒しのアミュレットでHPが1回復しました（${boss.lives}/${boss.maxLives}）`, "good", { hold: true }); // after the draw cleared the log
    if (broke) log("癒しのアミュレットが砕けた", "bad", { hold: true });
  }

  // The attack: boss_attack_charge warns (the cards blink like a bulb, faster and faster), then
  // boss_attack_impact lands with the familiar's mark and the change of mode: the other stack comes in.
  // From the charge until the incoming stack has landed nothing can be pressed, and the clock waits.
  const BOSS_CHARGE_MS = 550; // at least this long, even with the sound off
  async function bossAttack() {
    if (state.frenzyShowing) await state.frenzyShowing; // the frenzy shows first
    const boss = state.boss;
    if (!boss || boss.charging) return;
    boss.charging = true;
    // A boss that aims at cards (Γ): only they blink. Otherwise (Β) the whole rack blinks.
    const aimed = boss.kind.aim ? boss.kind.aim() : null;
    setBusy(true);
    state.clock.pause(performance.now());
    renderBoss();
    let charged = false;
    Promise.all([audio.effect("boss_attack_charge.mp3"), sleep(BOSS_CHARGE_MS)]).then(() => { charged = true; });
    const rack = $("rack");
    // Never faster than every 50 ms; with less motion asked for (the system setting), a steady glow instead.
    const steady = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // Two aims (Γ's frenzy: two blows): they blink by turns, so the two blows are seen coming.
    const lit = (on, last = false) => {
      if (!aimed) return rack.classList.toggle("charge-lit", on);
      aimed.forEach((card, index) => {
        const element = rack.querySelector(`.card[data-id="${card.id}"]`);
        const turn = !last && !steady && index % 2 ? !on : on;
        if (element) element.classList.toggle("charge-lit", turn);
      });
      return on;
    };
    let on = false;
    for (let gap = 140; !charged; gap = Math.max(50, gap * 0.72)) {
      on = steady ? true : !on;
      lit(on);
      await sleep(gap);
    }
    lit(false, true);
    boss.charging = false;
    if (state.boss !== boss || boss.done || !state.game || state.ending) return; // the fight ended meanwhile
    const view = VIEWS[boss.kind.name];
    const outcome = boss.attack();
    // Guarded (プロテクトプロンプト): boss_guard instead of the impact.
    audio.effect(outcome.guarded ? "boss_guard.mp3" : "boss_attack_impact.mp3");
    if (outcome.guarded) log(`プロテクトプロンプトが ${boss.def.upper} の攻撃を防ぎました`, "good", { hold: true });
    else {
      view.attacked(boss, outcome);
      bossFlash();
    }
    updatePreview();
    renderBoss();
    if (FX.cardMotion) await sleep(340); // the cards fly in from the reserve
    if (state.boss !== boss || boss.done || !state.game || state.ending) return;
    if (boss.frenzy && !outcome.guarded && view.frenzyBlow && (!view.hasBlow || view.hasBlow(boss))) {
      await sleep(view.blowDelay ?? 500); // a beat later, so it is felt as a blow
      if (state.boss !== boss || boss.done || !state.game || state.ending) return;
      view.frenzyBlow(boss);
      updatePreview();
      renderBoss();
      if (FX.cardMotion) await sleep(340);
      if (state.boss !== boss || boss.done || !state.game || state.ending) return;
    }
    setBusy(false);
    resumeClock();
    $("formula").focus();
    if (state.game.stackOver) {
      state.game.catchOverflow(); // セーフティーネット saves it, as on a draw
      afterChange();
    }
    if (state.game.stackOver) endGame("stack"); // a thrown card was one too many
  }

  // ---------- Β's own view (parity): the mode, the two stacks, the bag ----------
  const VIEWS = {
    parity: {
      frenzyText: "いつスタックが切り替わるか分からない。切り替わるたびに、次の切り替えまで使えない数字が送り込まれる",
      frenzyLog: "切り替えの時期が読めなくなり、切り替わるたびに、次の切り替えまで使えない数字を送り込んでくる",
      // The present stack shrinks away into the reserve (below the board, left); the waiting one comes
      // out of it into the rack. (The DOM still shows the old stack when this is called.)
      attacked(boss, outcome) {
        const reserve = $("boss-reserve").getBoundingClientRect();
        const to = { x: reserve.left + 24, y: reserve.top + reserve.height / 2 };
        if (FX.cardMotion) for (const element of $("rack").querySelectorAll(".card:not(.empty)")) retreat(element, to);
        state.picks.clear();
        state.lastIds = new Set(); // every card of the incoming stack arrives
        const fresh = renderStack();
        renderReserve();
        if (FX.cardMotion) flyIn(fresh, $("boss-reserve"));
        const now = outcome.mode;
        log(`${boss.def.upper} の攻撃：${now.name}モードになりました。${now.name}のスタックで戦います（引ける数字は ${now.digits}）。`, "bad", { hold: true });
      },
      // 発狂: a beat after the switch, the familiar throws in a digit the new mode cannot use.
      frenzyBlow(boss) {
        const junk = boss.kind.throwDigit();
        audio.effect("boss_attack_impact.mp3");
        bossFlash();
        state.kick = 1.4;
        renderStack();
        renderReserve();
        if (FX.cardMotion) flyIn([junk], $("boss-flash"));
        log(`${boss.def.upper} が、次の切り替えまで使えない数字 ${junk.symbol} を送り込んできた！`, "bad", { hold: true });
      },
      // The gauge's chip: the present mode and its digits.
      chip(boss, chip) {
        const now = boss.kind.now();
        chip.className = `mode-chip ${boss.kind.parity}`;
        chip.innerHTML = `${now.name}<small>${now.digits}</small>`;
      },
      caption(boss, hidden) {
        const next = boss.kind.next();
        return hidden ? `いつ${next.name}モードになるか分からない！ 切り替わると使えない数字が1枚入る`
          : `あと ${boss.untilAttack} ドローで${next.name}モードへ`;
      },
    },
  };

  // ---------- Γ's own view (gamma): a card of the stack turned into Γ (and, in the frenzy, a digit into Γn) ----------
  VIEWS.gamma = {
    frenzyText: "反撃のたびに、カードを Γ に変えるだけでなく、数字を1枚 Γn に変えてくる",
    frenzyLog: "反撃のたびに、カードを Γ に変えるだけでなく、数字を1枚 Γn に変えてくるようになった",
    attacked(boss, outcome) {
      const name = boss.def.upper;
      if (outcome.empty) {
        log(`${name} の反撃：空を切った`, "note-line", { hold: true }); // (as when every card is already Γ)
        tracker.unlock("empty_fort"); // 空城の計
        return;
      }
      if (!outcome.changed.length) {
        log(`${name} の反撃：空を切った`, "note-line", { hold: true });
        return;
      }
      this.hit(outcome.changed);
      log(`${name} の反撃：${this.what(outcome.changed)}変わった`, "bad", { hold: true });
      this.cruel(outcome.changed);
    },
    // The frenzy's second blow (a moment after the first, without a second charge, as Β's).
    blowDelay: 320,
    hasBlow: (boss) => boss.kind.pending.length > 0,
    frenzyBlow(boss) {
      const { changed } = boss.kind.followUp();
      if (!changed.length) return;
      audio.effect("boss_attack_impact.mp3");
      bossFlash();
      state.kick = 1.4;
      this.hit(changed);
      log(`${boss.def.upper} の追撃：${this.what(changed)}変わった`, "bad", { hold: true });
      this.cruel(changed);
    },
    // 非道: a wild card turned into Γ.
    cruel(changed) {
      if (changed.some(({ from }) => from === C.WILD_NUMBER || from === C.WILD_OPERATOR)) tracker.unlock("cruelty");
    },
    hit(changed) {
      for (const { card } of changed) state.picks.delete(card.id);
      renderStack();
      for (const { card } of changed) {
        const element = $("rack").querySelector(`.card[data-id="${card.id}"]`);
        if (!element) continue;
        element.classList.remove("gamma-hit");
        void element.offsetWidth;
        element.classList.add("gamma-hit");
      }
    },
    what: (changed) => changed.map(({ card, from }) => `${cardLabel(from)} が ${cardLabel(card.symbol)} に`).join("、"),
    // No count: it strikes back after every number made.
    gauge(boss, box) {
      if (box.dataset.kind !== "gamma") {
        box.dataset.kind = "gamma";
        box.innerHTML = `<div class="attack-row"><span class="mode-chip gamma-chip">Γ<small>Γ(n) = (n−1)!</small></span>`
          + `<span class="attack-mark"></span></div><div class="attack-caption"></div>`;
        box.querySelector(".attack-mark").innerHTML = C.BOSS_GLYPHS[boss.def.key].lower;
      }
      box.classList.toggle("charging", boss.charging);
      box.querySelector(".attack-caption").textContent = boss.charging ? `${boss.def.upper} の反撃が来る！`
        : `${boss.def.target}を作るたびに反撃：残ったカードが Γ に${boss.frenzy ? "、数字が Γn にも" : ""}`;
    },
  };

  // ---------- Ε's own view (chorus): its five parts, the music's turns, the break of a part ----------
  // Ε's emblem in its five parts (the same drawing as C.BOSS_GLYPHS["5"], grouped), so each can shine and break.
  const EPSILON_EMBLEM = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 130" aria-hidden="true">'
    + '<g class="part" data-part="pillar"><path d="M28,20 L28,100" fill="none" stroke="currentColor" stroke-width="11"/>'
    + '<path d="M28,20 L28,100" fill="none" stroke="var(--boss-bg, #171c31)" stroke-width="1.8"/>'
    + '<path d="M16,21 L28,21" fill="none" stroke="currentColor" stroke-width="4"/><path d="M16,99 L28,99" fill="none" stroke="currentColor" stroke-width="4"/></g>'
    + '<g class="part" data-part="upper"><path d="M33.5,24 L80,24" fill="none" stroke="currentColor" stroke-width="7"/><path d="M76,20 L84,20 L84,38 Z" fill="currentColor"/></g>'
    + '<g class="part" data-part="middle"><path d="M33.5,60 L66,60" fill="none" stroke="currentColor" stroke-width="6"/></g>'
    + '<g class="part" data-part="lower"><path d="M33.5,96 L84,96" fill="none" stroke="currentColor" stroke-width="8"/><path d="M78,100 L86,100 L86,80 Z" fill="currentColor"/></g>'
    + '<g class="part heart" data-part="heart"><path d="M28,44 L37.92,60 L28,76 L18.08,60 Z" fill="currentColor" stroke="var(--boss-bg, #171c31)" stroke-width="2.2" stroke-linejoin="miter"/>'
    + '<path d="M28,52.0 L32.96,60 L28,68.0 L23.04,60 Z" fill="none" stroke="var(--boss-bg, #171c31)" stroke-width="1" opacity="0.55"/></g>'
    + "</svg>";
  // Each part: a point on the emblem (its 100×130 units) for its line, and its box (for the cracks and shards).
  const PART_SHAPES = {
    pillar: { anchor: [28, 24], box: [22.5, 19, 11, 82], axis: "v" },
    upper: { anchor: [82, 24], box: [33.5, 20, 50.5, 18], axis: "h" },
    middle: { anchor: [66, 60], box: [33.5, 57, 32.5, 6], axis: "h" },
    lower: { anchor: [40, 96], box: [33.5, 80, 52.5, 20], axis: "h" },
    heart: { anchor: [20, 60], box: [18, 44, 20, 32], axis: "d" },
  };
  // The parts' rings round the boss's ring (in its 200 units; the emblem takes 112×146 of them in the
  // middle), clockwise from the top: Ⅰ at the top, then Ⅱ…Ⅴ, each joined to its part by a thin line.
  // On a slightly wide oval, so the lower two clear the boss's strength tag at the foot of its ring.
  const PART_RING = [148, 118];
  const NODE_R = 16; // a part's ring (its strength, as the boss's own ring)
  const NODE_LENGTH = 2 * Math.PI * NODE_R;
  const partNode = (index) => {
    const angle = ((-90 + 72 * index) * Math.PI) / 180;
    return [100 + PART_RING[0] * Math.cos(angle), 100 + PART_RING[1] * Math.sin(angle)];
  };
  const emblemToRing = ([x, y]) => [44 + x * 1.12, 27 + y * (146 / 130)];

  function renderParts(boss) {
    let svg = $("boss-parts");
    let row = $("boss-parts-row");
    const on = boss.kind.name === "chorus";
    $("boss-stage").classList.toggle("parts-on", on);
    if (!on) {
      if (svg) svg.remove();
      if (row) row.remove();
      return;
    }
    // On a narrow screen (the boss laid out sideways) the rings would be too small to read: a row instead.
    if (!row) {
      row = document.createElement("div");
      row.id = "boss-parts-row";
      row.className = "boss-parts-row";
      row.innerHTML = C.EPSILON_PARTS.map((part) => `<span class="part-pill" data-part="${part.key}"><b>${part.numeral}</b><span></span></span>`).join("");
      $("boss-attack").after(row);
    }
    if (!svg) {
      svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.id = "boss-parts";
      svg.setAttribute("class", "boss-parts");
      svg.setAttribute("viewBox", "-65 -40 330 280");
      svg.setAttribute("aria-hidden", "true");
      let lines = "";
      let nodes = "";
      C.EPSILON_PARTS.forEach((part, index) => {
        const [ax, ay] = emblemToRing(PART_SHAPES[part.key].anchor);
        const [nx, ny] = partNode(index);
        lines += `<line class="part-link" data-part="${part.key}" x1="${ax.toFixed(1)}" y1="${ay.toFixed(1)}" x2="${nx.toFixed(1)}" y2="${ny.toFixed(1)}"/>`;
        nodes += `<g class="part-node" data-part="${part.key}" transform="translate(${nx.toFixed(1)} ${ny.toFixed(1)})">`
          + `<text class="part-accent" x="${NODE_R + 3}" y="${-NODE_R + 4}">&gt;</text>`
          + `<circle class="node-now" r="${NODE_R + 8}"/><circle class="node-alert" r="${NODE_R + 4}"/><circle class="node-back" r="${NODE_R}"/>`
          + `<circle class="node-track" r="${NODE_R}"/><circle class="node-ring" r="${NODE_R}" transform="rotate(-90)"`
          + ` stroke-dasharray="${NODE_LENGTH.toFixed(2)}"/>`
          + `<text class="part-numeral" y="-5.5">${part.numeral}</text><text class="part-hp" y="8"></text></g>`;
      });
      svg.innerHTML = `${lines}${nodes}`;
      document.querySelector(".boss-ring-wrap").prepend(svg);
    }
    const kind = boss.kind;
    const hindrances = kind.hindrances();
    const reach = (key) => !boss.frenzy && kind.standing(key) && (kind.turn === C.EPSILON_PARTS.length || (kind.part() || {}).key === key);
    for (const part of C.EPSILON_PARTS) {
      const node = svg.querySelector(`.part-node[data-part="${part.key}"]`);
      const broken = !kind.standing(part.key);
      node.classList.toggle("reach", reach(part.key));
      const now = kind.turn === C.EPSILON_PARTS.length || (kind.part() || {}).key === part.key;
      node.classList.toggle("now", now);
      node.classList.toggle("hindering", hindrances.has(part.key));
      node.classList.toggle("broken", broken);
      node.classList.toggle("accented", kind.accents.has(part.key)); // アクセント: its turns are doubled
      node.querySelector(".part-hp").textContent = broken ? "×" : kind.hp[part.key];
      const left = kind.hp[part.key] / C.CHORUS.partHp;
      const ring = node.querySelector(".node-ring");
      ring.style.strokeDashoffset = `${(-NODE_LENGTH * (1 - left)).toFixed(2)}`; // lost opens clockwise from the top
      ring.classList.toggle("half", left < 0.5 && left >= 0.25);
      ring.classList.toggle("low", left < 0.25);
      const pill = row.querySelector(`.part-pill[data-part="${part.key}"]`);
      pill.classList.toggle("reach", reach(part.key));
      pill.classList.toggle("hindering", hindrances.has(part.key));
      pill.classList.toggle("now", now);
      pill.classList.toggle("broken", broken);
      pill.classList.toggle("accented", kind.accents.has(part.key));
      pill.querySelector("span").textContent = broken ? "×" : kind.hp[part.key];
      pill.style.setProperty("--left", `${Math.round(left * 100)}%`);
      pill.classList.toggle("half", left < 0.5 && left >= 0.25);
      pill.classList.toggle("low", left < 0.25);
      svg.querySelector(`.part-link[data-part="${part.key}"]`).classList.toggle("on", now);
      const group = $("boss-emblem").querySelector(`.part[data-part="${part.key}"]`);
      if (group) {
        group.classList.toggle("reach", reach(part.key) && !boss.defeating);
        group.classList.toggle("now", now && !reach(part.key) && !boss.defeating); // its turn, though blows do not land there
        if (!group.classList.contains("breaking")) group.classList.toggle("broken", broken);
      }
    }
  }

  // Where a part's ring is on the screen (for the numbers that rise from it).
  function partNodeOnScreen(key) {
    for (const selector of [`#boss-parts .part-node[data-part="${key}"] circle`, `#boss-parts-row .part-pill[data-part="${key}"]`]) {
      const element = document.querySelector(selector);
      const box = element && element.getBoundingClientRect();
      if (box && box.width) return box;
    }
    return null;
  }

  // A blow that reached parts: the numbers rise from their rings; a part brought to 0 breaks.
  function showPartHits(boss, parts, amount, beaten) {
    for (const part of amount ? parts.targets : []) {
      const box = partNodeOnScreen(part.key);
      if (box) C.floatLabel(`−${amount}`, box.right + 2, box.top, "#e0a020");
    }
    for (const part of parts.broken) {
      log(`${part.numeral} ${part.name}を破壊！ 妨害「${part.hindrance}」が消えた。この部位の番は本体を叩け！`, "good", { hold: true });
      if (!beaten) partBreakShow(part);
    }
    renderBoss();
    if (parts.broken.length) {
      renderStack(); // 縦の柱: the limit is back
      updatePreview();
    }
  }

  // A part breaks (the defeat's cracks and shards, small): boss_break.mp3 glows for half a second and then
  // bursts. The part flashes white and cracks while it glows, and flies apart as it bursts; a shadow stays.
  const PART_BREAK = { sound: "boss_break.mp3", cracks: [0.12, 0.3], burst: 0.5 };
  function partBreakShow(part) {
    const emblem = $("boss-emblem");
    const group = emblem.querySelector(`.part[data-part="${part.key}"]`);
    if (!group) return;
    const shape = PART_SHAPES[part.key];
    const started = performance.now();
    let elapsed = () => (performance.now() - started) / 1000; // until the sound is heard (or if it never is)
    audio.effect(PART_BREAK.sound, { onStart: (played) => { elapsed = played; } });
    group.classList.add("breaking", "flash");
    const cracks = document.createElementNS("http://www.w3.org/2000/svg", "g");
    emblem.querySelector("svg").append(cracks);
    const [bx, by, bw, bh] = shape.box;
    const crack = () => {
      let d = "";
      for (let i = 0; i <= 6; i++) {
        const t = i / 6;
        const [x, y] = shape.axis === "v" ? [bx + bw / 2 + (Math.random() - 0.5) * bw * 0.9, by + 3 + t * (bh - 6)]
          : shape.axis === "h" ? [bx + 2 + t * (bw - 4), by + bh / 2 + (Math.random() - 0.5) * Math.min(bh, 8) * 0.8]
          : [bx + 4 + t * (bw - 8), by + bh / 2 + (Math.random() - 0.5) * 12];
        d += `${i ? " L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`;
      }
      cracks.append(crackLine(d, "#f6f3e8", 1.4));
    };
    const shards = new Shards();
    const toScreen = (x, y) => {
      const box = emblem.getBoundingClientRect();
      return [box.left + (x / 100) * box.width, box.top + (y / 130) * box.height];
    };
    let cracked = 0;
    let burst = false;
    const finish = () => {
      shards.remove();
      cracks.remove();
      group.classList.remove("breaking", "flash");
      group.classList.add("broken");
    };
    const frame = () => {
      if (!document.body.contains(group)) return finish();
      const t = elapsed();
      while (cracked < PART_BREAK.cracks.length && t >= PART_BREAK.cracks[cracked]) {
        crack();
        cracked += 1;
      }
      if (!burst && t >= PART_BREAK.burst) {
        burst = true;
        group.classList.remove("flash");
        group.classList.add("broken");
        cracks.remove();
        const [cx, cy] = toScreen(bx + bw / 2, by + bh / 2);
        const canvas = $("boss-particles").getBoundingClientRect();
        state.bossParticles.burst(cx - canvas.left, cy - canvas.top, 24, 0.9);
        for (let i = 0; i < 18; i++) {
          const [x, y] = toScreen(bx + Math.random() * bw, by + Math.random() * bh);
          const angle = Math.atan2(y - cy, x - cx) + (Math.random() - 0.5) * 1.4;
          const speed = 1.5 + Math.random() * 3.5;
          shards.add(x, y, Math.cos(angle) * speed, Math.sin(angle) * speed - 1.5, 1.5 + Math.random() * 3);
        }
        state.kick = Math.max(state.kick || 0, 1.2);
      }
      shards.step();
      if ((burst && !shards.items.length) || performance.now() - started > 4000) return finish();
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  // The conductor: Ε's turns keep time with its music. It reads where the music is (or, while none is
  // heard, the time since it began). A beat before the music changes voice it sounds the charge; on the new
  // bar (CHORUS.impactAt after the change), the impact — and with it the turn changes (turnChange).
  // If the music has moved on with no charge (the page was hidden, or it was still coming in), the turn
  // changes at once.
  function startConductor(boss) {
    const music = boss.def.music;
    const began = performance.now();
    const arena = state.arena;
    const conductor = (arena.conductor = { boss, bar: 0, charged: -1, charging: false, pending: false, target: -1 });
    const position = () => {
      const heard = audio.musicPosition ? audio.musicPosition(music) : null;
      return heard ?? (performance.now() - began) / 1000;
    };
    const turns = C.EPSILON_PARTS.length + 1;
    const live = () => state.arena === arena && arena.conductor === conductor && state.boss === boss && !boss.done && !boss.defeating;
    const panel = DEV_BOSS ? tuningPanel(boss, position) : null;
    const tick = () => {
      if (!live()) {
        if (panel) panel.remove();
        return;
      }
      const t = (((position() % C.CHORUS.loop) + C.CHORUS.loop) % C.CHORUS.loop);
      if (panel) panel.update(t);
      const turn = C.turnAt(t);
      const left = (turn + 1) * C.CHORUS.turn - t;
      const next = (turn + 1) % turns;
      // (Not while the frenzy shows itself: the turn changes after it, with its impact.)
      if (left <= C.CHORUS.chargeBefore && conductor.charged !== next && !conductor.pending && !state.ending && !boss.entering
          && !state.frenzyShowing) {
        conductor.charged = next;
        conductor.target = next;
        conductor.charging = true;
        conductor.pending = true;
        renderAttackGauge(boss);
        audio.effect("boss_attack_charge.mp3");
      }
      // The impact: CHORUS.impactAt from the music's change (how far it is: before it, the time left, as
      // a negative; in the new turn, the time since it began). A frenzy showing itself goes first; music
      // that has moved further on (the page was hidden) has the impact at once.
      if (conductor.pending && !state.frenzyShowing) {
        const target = conductor.target;
        const since = turn === target ? t - turn * C.CHORUS.turn : (turn + 1) % turns === target ? -left : Infinity;
        if (since >= C.CHORUS.impactAt) {
          conductor.pending = false;
          conductor.charging = false;
          if (boss.kind.musicTurn !== target) turnChange(boss, target);
        }
      }
      // The impact may land a little before the music's own change: the turn is then already the next one,
      // which is not a reason to change it back (that gave the impact twice).
      const ahead = boss.kind.musicTurn === next && left <= C.CHORUS.chargeBefore + 1;
      if (!conductor.pending && turn !== boss.kind.musicTurn && !ahead && !state.frenzyShowing) {
        conductor.charging = false;
        turnChange(boss, turn);
      }
      if (turn !== conductor.turnSeen) { // a new voice: the bars count again from the first
        conductor.turnSeen = turn;
        conductor.charged = conductor.charged === turn ? -1 : conductor.charged;
      }
      const bar = Math.max(0, Math.floor((t - turn * C.CHORUS.turn) / C.CHORUS.bar + 1e-9));
      if (bar !== conductor.bar) {
        conductor.bar = bar;
        renderAttackGauge(boss);
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  // 開発用 (with #boss, opened locally): the charge and impact times tried in the fight itself. The numbers
  // change CHORUS at once (and are kept in this browser), to be handed over and written into boss.js.
  const TUNING_KEY = "createn-dev-chorus-timing-2"; // (-2: impactAt from 2026-12-24; the old values are not taken)
  const DEFAULTS_IN_CODE = { chargeBefore: C.CHORUS.chargeBefore, impactAt: C.CHORUS.impactAt };
  try {
    const kept = JSON.parse(localStorage.getItem(TUNING_KEY) || "null");
    if (DEV_BOSS && kept) Object.assign(C.CHORUS, { chargeBefore: kept.chargeBefore, impactAt: kept.impactAt });
  } catch (error) {
    // nothing kept
  }
  // ---------- 開発用：BGM の音量を比べる (#test-boss only) ----------
  // The boss's music at another volume, to be compared by ear with createn (played at its own 60%). The slider is
  // the volume against the composer's file (boss_3.mp3 is kept at 90% of it: so 90 is how it is now). Kept in this
  // browser only; the value is to be baked into the file afterwards. The loudness shown is measured (LUFS) and
  // only a guide: the ear decides.
  const DEV_MUSIC_KEY = "createn-dev-music-gain";
  const MUSIC_BASE = { "boss_3.mp3": 75 }; // the file's own level against the original, in %
  const MUSIC_LUFS = { "createn.mp3": -9.5, "boss_3.mp3": -14.6, "boss_2_loop.mp3": -13.5, "boss_5.mp3": -15.8 }; // the files as they are
  function devMusicKept() {
    try {
      return JSON.parse(localStorage.getItem(DEV_MUSIC_KEY) || "{}");
    } catch (error) {
      return {};
    }
  }
  function applyDevMusic() {
    for (const [file, percent] of Object.entries(devMusicKept())) C.MUSIC_GAIN[file] = percent / (MUSIC_BASE[file] ?? 100);
    audio.setVolume("bgm", audio.bgmVolume); // the music playing now takes it at once
  }
  function musicPanel(boss) {
    const old = $("music-panel");
    if (old) old.remove();
    const file = boss.def.music;
    const base = MUSIC_BASE[file] ?? 100;
    const panel = document.createElement("div");
    panel.id = "music-panel";
    panel.className = "tuning-panel music-panel";
    panel.dataset.arena = ""; // goes with the fight
    panel.innerHTML = `<b>BGMの音量（開発用）：${file}</b>`
      + `<label>元の曲に対して <input type="range" id="music-gain" min="30" max="130" step="1"> <input type="number" id="music-gain-number" min="30" max="130" step="1"> %</label>`
      + `<div class="tuning-buttons"><button type="button" id="music-this">この曲を流す</button>`
      + `<button type="button" id="music-createn">createn を流す（比較）</button><button type="button" id="music-reset">今の値（${base}）に戻す</button></div>`
      + `<div id="music-lufs"></div><code id="music-values"></code>`;
    document.body.append(panel);
    const slider = panel.querySelector("#music-gain");
    const number = panel.querySelector("#music-gain-number");
    const show = (percent) => {
      slider.value = percent;
      number.value = percent;
      const kept = devMusicKept();
      kept[file] = percent;
      try {
        localStorage.setItem(DEV_MUSIC_KEY, JSON.stringify(kept));
      } catch (error) {
        // not kept
      }
      applyDevMusic();
      const lufs = MUSIC_LUFS[file];
      const createn = MUSIC_LUFS["createn.mp3"] + 20 * Math.log10(C.MUSIC_GAIN["createn.mp3"]);
      panel.querySelector("#music-lufs").textContent = lufs === undefined ? ""
        : `目安：この曲 約${(lufs + 20 * Math.log10(percent / base)).toFixed(1)} LUFS／createn（ゲーム内60%） 約${createn.toFixed(1)} LUFS`;
      panel.querySelector("#music-values").textContent = `${file}: ${percent}%`;
    };
    const set = (value) => {
      const percent = Math.round(Number(value));
      if (Number.isFinite(percent) && percent >= 30 && percent <= 130) show(percent);
    };
    slider.addEventListener("input", () => set(slider.value));
    number.addEventListener("change", () => set(number.value));
    for (const input of [slider, number]) input.addEventListener("keydown", (event) => event.stopPropagation()); // not the game's keys
    panel.querySelector("#music-this").addEventListener("click", () => audio.music(file));
    panel.querySelector("#music-createn").addEventListener("click", () => audio.music("createn.mp3"));
    panel.querySelector("#music-reset").addEventListener("click", () => {
      const kept = devMusicKept();
      delete kept[file];
      try {
        localStorage.setItem(DEV_MUSIC_KEY, JSON.stringify(kept));
      } catch (error) {
        // not kept
      }
      delete C.MUSIC_GAIN[file];
      show(base);
    });
    show(devMusicKept()[file] ?? base);
    return panel;
  }

  function tuningPanel(boss, position) {
    const old = $("tuning-panel");
    if (old) old.remove();
    const panel = document.createElement("div");
    panel.id = "tuning-panel";
    panel.className = "tuning-panel";
    panel.dataset.arena = ""; // goes with the fight
    panel.innerHTML = `<b>タイミング調整（開発用）</b>`
      + `<label>charge：切り替わりの <input type="number" id="tune-charge" step="0.05" min="0" max="5"> 秒前 <span id="tune-charge-beats"></span></label>`
      + `<label>impact：切り替わりの <input type="number" id="tune-gap" step="0.05" min="-1" max="2"> 秒後（0＝新しい小節の頭、負なら前）</label>`
      + `<div class="tuning-buttons"><button type="button" id="tune-jump">次の切り替わりの4秒前へ</button>`
      + `<button type="button" id="tune-time">時間無制限：OFF</button><button type="button" id="tune-reset">既定に戻す</button></div>`
      + `<div id="tune-where"></div><code id="tune-values"></code>`;
    document.body.append(panel);
    const charge = panel.querySelector("#tune-charge");
    const gap = panel.querySelector("#tune-gap");
    const show = () => {
      charge.value = C.CHORUS.chargeBefore.toFixed(2);
      gap.value = C.CHORUS.impactAt.toFixed(2);
      panel.querySelector("#tune-charge-beats").textContent = `＝${(C.CHORUS.chargeBefore / C.CHORUS.beat).toFixed(2)}拍`;
      panel.querySelector("#tune-values").textContent = `chargeBefore: ${C.CHORUS.chargeBefore.toFixed(2)}, impactAt: ${C.CHORUS.impactAt.toFixed(2)}`;
      try {
        localStorage.setItem(TUNING_KEY, JSON.stringify({ chargeBefore: C.CHORUS.chargeBefore, impactAt: C.CHORUS.impactAt }));
      } catch (error) {
        // not kept
      }
    };
    for (const [input, key] of [[charge, "chargeBefore"], [gap, "impactAt"]]) {
      input.addEventListener("change", () => {
        const value = Number(input.value);
        if (Number.isFinite(value) && (value >= 0 || key === "impactAt")) C.CHORUS[key] = Math.round(value * 100) / 100;
        show();
      });
      input.addEventListener("keydown", (event) => event.stopPropagation()); // not the game's keys
    }
    panel.querySelector("#tune-jump").addEventListener("click", () => {
      const t = ((position() % C.CHORUS.loop) + C.CHORUS.loop) % C.CHORUS.loop;
      const next = (C.turnAt(t) + 1) * C.CHORUS.turn;
      if (audio.seekMusic) audio.seekMusic(boss.def.music, (next - 4) % C.CHORUS.loop);
    });
    panel.querySelector("#tune-time").addEventListener("click", (event) => {
      state.game.unlimitedTime = !state.game.unlimitedTime;
      event.target.textContent = `時間無制限：${state.game.unlimitedTime ? "ON" : "OFF"}`;
    });
    panel.querySelector("#tune-reset").addEventListener("click", () => {
      Object.assign(C.CHORUS, DEFAULTS_IN_CODE);
      show();
    });
    show();
    let last = "";
    panel.update = (t) => {
      const bar = Math.floor(t / C.CHORUS.bar + 1e-9);
      const beat = Math.floor((t - bar * C.CHORUS.bar) / C.CHORUS.beat + 1e-9) + 1;
      const text = `曲 ${t.toFixed(1)}秒　${bar + 1}小節目 ${beat}拍目　番：${boss.kind.turn < C.EPSILON_PARTS.length ? C.EPSILON_PARTS[boss.kind.turn].numeral : "チャンス"}`;
      if (text !== last) panel.querySelector("#tune-where").textContent = last = text;
    };
    return panel;
  }
  // The music moved to another turn (Ε's attack): the impact and the familiar's mark, and a callout of
  // what it brings — the part to break and its hindrance, the body to strike, or the chance.
  function turnChange(boss, musicTurn) {
    const outcome = boss.kind.switchTo(musicTurn);
    // フェルマータ's turn: the time stands still in it; after it, the clock goes on (unless something else holds
    // it now: the shop, the pause, a show — they set it going again themselves).
    if (outcome.by === "fermata") state.clock.pause(performance.now());
    else if (!state.shop && !state.busy && !state.paused) resumeClock();
    if (boss.def.key === "5" && outcome.chanceRun >= 3) tracker.unlock("my_turn"); // ずっと俺のターン
    // 縦の柱: a moment with no input as it comes, so a draw pressed in a hurry does not overflow the lowered limit.
    // Not in the frenzy: the limit is lowered all along there, so turn Ⅰ lowers nothing new.
    if (outcome.part && outcome.part.key === "pillar" && outcome.hinders && !outcome.guarded && !boss.frenzy) holdInput(1000);
    releaseFrozen();
    renderBoss();
    renderStack(); // 縦の柱: the limit and the frozen cards
    updatePreview();
    if (state.ending || boss.entering) return;
    const part = outcome.part;
    audio.effect(outcome.guarded ? "boss_guard.mp3" : "boss_attack_impact.mp3");
    bossFlash();
    state.kick = Math.max(state.kick || 0, 1.2);
    const by = outcome.by === "fermata" ? "フェルマータ（時間が止まる）：" : outcome.by === "unison" ? "ユニゾン：" : "";
    let title;
    let text;
    let tone;
    if (boss.frenzy) {
      [title, text, tone] = [part ? `${part.numeral} ${part.name}` : "怒り狂っている", "すべての妨害が降りかかる：本体を叩け！", "hinder"];
      log(`${boss.def.upper} の攻撃：${part ? `${part.numeral} ${part.name}の番` : "怒り狂っている"}`, "bad", { hold: true }); // the hindrances are on the screen
    } else if (!part) {
      [title, text, tone] = [`${by}チャンス！`, "残る部位をまとめて破壊せよ！", "chance"];
      log(`${by}すべての部位に攻撃できるチャンス！`, "good", { hold: true });
    } else if (outcome.guarded) {
      [title, text, tone] = [`${by}${part.numeral} ${part.name}`, "妨害をプロテクトプロンプトで防いだ", "guarded"];
      log(`${by}プロテクトプロンプトが ${part.numeral} ${part.name}の妨害を防ぎました`, "good", { hold: true });
    } else if (outcome.hinders) {
      [title, text, tone] = [`${by}${part.numeral} ${part.name}`, `妨害：${boss.kind.hindranceText(part)}`, "hinder"];
      log(`${by}${boss.def.upper} の攻撃：${part.numeral} ${part.name}の番`, "bad", { hold: true }); // its hindrance is on the screen
    } else {
      [title, text, tone] = [`${by}${part.numeral} ${part.name}`, "本体を叩け！", "open"];
      log(`${by}${part.numeral} ${part.name}の番。この部位は壊れている：本体を叩け！`, "good", { hold: true });
    }
    const callout = $("boss-callout");
    $("boss-callout-target").textContent = title;
    $("boss-callout-text").textContent = text;
    callout.hidden = false;
    callout.className = "boss-callout turn-callout";
    void callout.offsetWidth;
    callout.classList.add("on", tone);
    const arena = state.arena;
    clearTimeout(arena.calloutTimer);
    arena.calloutTimer = arenaLater(() => {
      if (callout.classList.contains("turn-callout")) {
        callout.hidden = true;
        callout.className = "boss-callout";
      }
    }, 1900);
  }

  // 縦の柱 froze cards (or let them go): picks of cards no longer in the stack are dropped, even mid-way.
  function releaseFrozen() {
    const ids = new Set(state.game.stack.map((card) => card.id));
    for (const id of [...state.picks.keys()]) if (!ids.has(id)) state.picks.delete(id);
    // Marks for スクラッチ stay on the frozen cards (it may remove them); the bag's marks only on the stack.
    const marked = new Set((state.scratch && !state.scratch.bag ? scratchCards() : state.game.stack).map((card) => card.id));
    if (state.scratch) for (const id of [...state.scratch.marks]) if (!marked.has(id)) state.scratch.marks.delete(id);
  }

  // Ε's items, used from their slots (and プロテクトプロンプト, kept in a slot in this fight).
  function useBossItem(position, held) {
    const game = state.game;
    let text;
    try {
      text = state.boss.useItem(held);
    } catch (error) {
      if (!(error instanceof C.ExpressionError)) throw error;
      audio.effect("error.mp3");
      return log(error.message, "bad");
    }
    game.inventory.splice(position - 1, 1);
    audio.effect("item.mp3");
    log(`アイテム発動: ${held.name}　${text}`, "item-line", { hold: true });
    if (held.key === "boss_accent" && state.boss.kind.accents.size === C.EPSILON_PARTS.length) tracker.unlock("accent_siege"); // ABCDΕ包囲網
    afterChange($("items"));
  }

  VIEWS.chorus = {
    frenzyText: "すべての部位がよみがえり、妨害がすべて降りかかる。もう本体を叩くしかない",
    frenzyLog: "すべての部位がよみがえった。妨害がすべて、番に関係なく降りかかる。部位にはもう攻撃が届かず、本体だけに届く。",
    // The gauge: the turn's part (or the chance), its 8 bars filling with the music, and the hindrances now.
    gauge(boss, box) {
      const kind = boss.kind;
      const conductor = state.arena && state.arena.conductor && state.arena.conductor.boss === boss ? state.arena.conductor
        : { bar: 0, charging: false };
      if (box.dataset.kind !== "chorus") {
        box.dataset.kind = "chorus";
        box.innerHTML = `<div class="attack-row chorus-row"><span class="mode-chip chorus-chip"></span><span class="attack-cells"></span>`
          + `<span class="attack-mark"></span></div><div class="attack-caption"></div><div class="hindrance-list"></div>`;
        box.querySelector(".attack-mark").innerHTML = C.BOSS_GLYPHS[boss.def.key].lower;
        box.querySelector(".attack-cells").innerHTML = "<i></i>".repeat(8);
      }
      const part = kind.part();
      const chip = box.querySelector(".mode-chip");
      chip.className = `mode-chip chorus-chip${part ? "" : " chance"}`;
      chip.innerHTML = part ? `${part.numeral}<small>${part.name}${kind.standing(part.key) ? "" : " 破壊済み"}</small>` : "チャンス！<small>全部位</small>";
      [...box.querySelectorAll(".attack-cells i")].forEach((cell, index) => {
        cell.className = index <= conductor.bar ? (index >= 6 ? "on hot" : "on") : "";
      });
      box.classList.toggle("charging", conductor.charging);
      box.classList.remove("unknown");
      box.classList.toggle("near", !conductor.charging && conductor.bar >= 7);
      box.querySelector(".attack-caption").textContent = conductor.charging ? `${boss.def.upper} の攻撃が来る！`
        : boss.frenzy ? "本体を叩け！"
        : !part ? "残る部位をまとめて破壊せよ！"
        : !kind.standing(part.key) ? "本体を叩け！"
        : `${part.name}を破壊せよ！`;
      // The hindrances now, loud: one red line each.
      const list = box.querySelector(".hindrance-list");
      const hindrances = [...kind.hindrances()].map((key) => C.EPSILON_PARTS.find((each) => each.key === key));
      list.innerHTML = hindrances.map((each) => `<span class="hindrance"><b>妨害</b>${each.numeral} ${kind.hindranceText(each)}</span>`).join("");
    },
  };

  function retreat(element, to) {
    const box = element.getBoundingClientRect();
    const ghost = element.cloneNode(true);
    ghost.classList.remove("picked", "matched", "arriving", "sealed");
    const cardFont = getComputedStyle(element).getPropertyValue("--card-font");
    if (cardFont) ghost.style.setProperty("--card-font", cardFont);
    Object.assign(ghost.style, { position: "fixed", left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`,
                                 height: `${box.height}px`, margin: "0", zIndex: "50", pointerEvents: "none" });
    ghost.dataset.arena = "";
    document.body.append(ghost);
    const dx = to.x - (box.left + box.width / 2);
    const dy = to.y - (box.top + box.height / 2);
    ghost.animate([{ transform: "none", opacity: 1 }, { transform: `translate(${dx}px, ${dy}px) scale(0.12)`, opacity: 0.5 }],
                  { duration: 380, easing: "cubic-bezier(0.5, 0, 0.75, 0)", fill: "forwards" })
      .finished.catch(() => {}).then(() => ghost.remove());
  }

  // (The ring and the tag are red in the frenzy: from its third beat, when it begins, as all of it shows.)

  // The boss's strength left, on a tag at the foot of its ring, in the ring's colour. A blow counts it down.
  function renderBossHp(boss, left) {
    const box = $("boss-hp");
    const now = Math.max(0, Math.ceil(boss.hp - 1e-9)); // whole numbers (a draw may take 0.1)
    box.classList.toggle("half", left < 0.5 && !boss.frenzy);
    box.classList.toggle("low", boss.frenzy);
    box.querySelector(".hp-max").textContent = `/ ${boss.def.hp}`;
    const number = box.querySelector(".hp-now");
    const arena = state.arena;
    const from = arena.hpShown;
    arena.hpShown = now;
    if (from === undefined || from === null || from <= now || !FX.cardMotion) {
      number.textContent = now;
      return;
    }
    const started = performance.now();
    const run = (arena.hpRun += 1);
    const step = (time) => {
      if (state.arena !== arena || arena.hpRun !== run) return;
      const t = Math.min(1, (time - started) / 450);
      number.textContent = Math.round(from + (now - from) * (1 - (1 - t) ** 3));
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    box.classList.remove("struck");
    void box.offsetWidth;
    box.classList.add("struck");
  }

  // The attack to come, as a gauge: one cell per draw, filling towards the familiar's mark at its end;
  // the cells redden as it nears, and the whole gauge throbs while the attack charges.
  // ---------- Η's own view (insert): the choices, the inserts in time with the music, the fuses ----------
  VIEWS.insert = {
    frenzyText: "挿入するカードに時限が付く。残りが尽きる前に使うか消さないと爆発して、HPが1減る",
    frenzyLog: "挿入するカードに時限が付くようになった。残りが尽きる前に使うか消さないと爆発して、HPが1減る。",
    // The gauge: the four bars to the next insert, beat by beat (16).
    gauge(boss, box) {
      const conductor = state.arena && state.arena.conductor && state.arena.conductor.boss === boss ? state.arena.conductor : null;
      if (box.dataset.kind !== "insert") {
        box.dataset.kind = "insert";
        box.innerHTML = `<div class="attack-row"><span class="mode-chip insert-chip">挿入<small>4小節ごと</small></span>`
          + `<span class="attack-cells"></span><span class="attack-mark"></span></div><div class="attack-caption"></div>`;
        box.querySelector(".attack-mark").innerHTML = C.BOSS_GLYPHS[boss.def.key].lower;
        box.querySelector(".attack-cells").innerHTML = "<i></i>".repeat(16);
      }
      const beat = conductor ? conductor.beat : -1;
      [...box.querySelectorAll(".attack-cells i")].forEach((cell, index) => {
        cell.className = index <= beat ? (index >= 14 ? "on hot" : "on") : "";
      });
      box.classList.toggle("charging", Boolean(conductor && conductor.warning));
      box.querySelector(".attack-caption").textContent = conductor && conductor.started === false ? "まもなく挿入が始まる"
        : boss.frenzy ? "4小節ごとに、時限付きのカードを挿入してくる" : "4小節ごとに、選ばれている候補のカードを挿入してくる";
    },
  };

  // The choices Tab and a click move between: the fight's (Η's kind), or its guide's.
  function etaChoices() {
    if (state.boss && state.boss.kind.name === "insert") return state.boss.kind;
    if (state.etaGuide && state.mode === "tutorial") return state.etaGuide.kind;
    return null;
  }

  // A choice's fuse in seconds, from its insert (the next) to the one it goes off at (the inserts' places).
  function fuseSeconds(fuse) {
    const conductor = state.arena && state.arena.conductor;
    if (!conductor || conductor.done === undefined) return fuse * C.ETA.every;
    return C.insertTime(conductor.done + fuse) - C.insertTime(conductor.done);
  }

  // The choices of the next insert: on a computer between the boss and the log (where Γ's chart is), on a phone
  // above the stack. Each one as a small card; the one chosen raised; a fuse's seconds.
  function renderEtaOptions() {
    const kind = etaChoices();
    if (!kind) return;
    let panel = $("eta-options");
    if (!panel) {
      panel = document.createElement("div");
      panel.id = "eta-options";
      panel.className = "eta-options";
      panel.dataset.arena = "";
      panel.innerHTML = `<div class="eta-head"><span>次に挿入されるカード</span><small>${touchScreen ? "押して選ぶ" : "Tab キーかクリックで選ぶ"}</small></div>`
        + `<div class="eta-bar"><i></i></div><div class="eta-cards"></div>`;
      // (A phone: above the stack, under the points — the eyes go less far from the draw button: 2026-12-25.)
      if (narrowScreen()) document.querySelector(".board .stack-info").before(panel);
      else $("log").before(panel);
    }
    const row = panel.querySelector(".eta-cards");
    row.textContent = "";
    kind.choices.forEach((choice, index) => {
      const button = document.createElement("button");
      button.type = "button";
      const operator = !/^[0-9]$/.test(choice.symbol) && !choice.shop;
      button.className = `eta-card${operator ? " operator" : ""}${isWild(choice.symbol) ? " wild" : ""}${choice.shop ? " shop-call" : ""}`
        + `${index === kind.selected ? " chosen" : ""}${choice.fuse !== undefined ? " fused" : ""}`
        + `${index === kind.turned ? " turned" : ""}${bigSymbol(choice.symbol) ? " big-symbol" : ""}`;
      button.innerHTML = `<span class="eta-symbol"></span>`
        + (choice.fuse !== undefined ? `<span class="eta-fuse">${fuseSeconds(choice.fuse).toFixed(1)}秒</span>` : "");
      setCardFace(button.querySelector(".eta-symbol"), choice.symbol);
      button.title = choice.shop ? "S：挿入させると、カードの代わりにショップが開く"
        : choice.fuse !== undefined ? `時限札：挿入されてから ${fuseSeconds(choice.fuse).toFixed(1)} 秒で爆発する` : "これを挿入させる";
      button.addEventListener("pointerdown", (event) => event.preventDefault()); // the field keeps its focus
      button.addEventListener("click", () => {
        kind.choose(index);
        renderEtaOptions();
      });
      row.append(button);
    });
  }

  // The insert lands (Η's attack): the card chosen comes in from the choices (a fuse of n inserts as the seconds
  // to the n-th insert from this one) — or プロテクトプロンプト stops it. Nothing waits: the player goes on typing.
  function etaInsert(boss, index) {
    const game = state.game;
    const kind = boss.kind;
    const outcome = boss.attack((inserts) => C.insertTime(index + inserts) - C.insertTime(index));
    bossFlash(); // η over the cards, at every insert
    if (outcome.guarded) {
      audio.effect("boss_guard.mp3");
      log(`プロテクトプロンプトが ${boss.def.upper} の挿入を防ぎました`, "good", { hold: true });
    } else {
      audio.effect("boss_attack_impact.mp3");
      if (kind.steady >= 5) tracker.unlock("no_complaints"); // 強者は環境に不平を言わない
    }
    renderStack();
    renderEtaOptions();
    updatePreview();
    renderBoss();
    kind.turned = null;
    if (outcome.shop) { // S: the shop opens (an ordinary one); no card came
      if (!game.shopLocked) runShop().then(() => {
        if (state.game === game && game.stackOver) endGame("stack");
      });
      return;
    }
    if (!outcome.guarded && $("eta-options")) flyIn([outcome.card], $("eta-options").querySelector(".eta-cards"));
    if (game.stackOver) {
      game.catchOverflow(); // セーフティーネット saves it, as on a draw
      afterChange();
      if (game.stackOver) endGame("stack");
    }
  }

  // Fuses that went off (one, and every other with it): a heart (the last may bring the continue).
  async function etaExplode(boss, gone) {
    if (state.boss !== boss || boss.done) return;
    audio.effect("boss_attack_impact.mp3");
    bossFlash();
    state.kick = 1.6;
    renderStack();
    await bossGameOver(gone.length > 1 ? "bombs" : "bomb");
  }

  // Η's conductor: where the music is (the intro, then the loop: seconds since the intro began; or, with no
  // music heard, the time played), the inserts due by then (C.insertsBy), the charge and the draw button
  // blinking two beats before each, the impact with it. An insert that comes while the board waits — the shop
  // open, a number being made, the frenzy showing itself, the continue — is let go (2026-12-24: until then one
  // was kept, to land after the shop).
  function startEtaConductor(boss) {
    const def = boss.def;
    const arena = state.arena;
    const conductor = (arena.conductor = { boss, done: 0, charged: -1, loops: 0, lastLoop: 0, played: 0,
                                          last: performance.now(), beat: -1, warning: false, started: false });
    const live = () => state.arena === arena && arena.conductor === conductor && state.boss === boss && !boss.done && !boss.defeating;
    const songTime = (now) => {
      const intro = audio.musicPosition ? audio.musicPosition(def.intro) : null;
      const loop = audio.musicPosition ? audio.musicPosition(def.music) : null;
      if (intro !== null && intro < C.ETA.intro - 0.02 && !(loop > 0)) return intro;
      if (loop !== null) {
        if (loop + 1 < conductor.lastLoop) conductor.loops += 1; // the loop came round again
        conductor.lastLoop = loop;
        return C.ETA.intro + conductor.loops * C.ETA.loop + loop;
      }
      if (intro !== null) return intro;
      // No music (it could not play): the time played, without ポーズ.
      if (!state.paused) conductor.played += (now - conductor.last) / 1000;
      return conductor.played;
    };
    const blocked = () => Boolean(state.shop || state.busy || state.frenzyShowing || state.paused || state.ending
      || boss.entering || state.bossContinue || state.scene !== "play");
    // The fuses stop too while an item waits for its card (スクラッチ, 解毒薬...) or the wild menu is open.
    const held = () => blocked() || Boolean(state.scratch) || !$("wild-menu").hidden;
    const button = $("draw-button");
    const tick = () => {
      if (!live()) {
        button.classList.remove("eta-warn");
        return;
      }
      const now = performance.now();
      const t = songTime(now);
      const passed = Math.min(0.25, (now - conductor.last) / 1000); // (a hidden page's time is not burnt)
      conductor.last = now;
      if (!conductor.exploding && !held()) {
        const gone = boss.kind.burn(passed);
        if (gone.length) {
          conductor.exploding = true;
          etaExplode(boss, gone).then(() => { conductor.exploding = false; });
        }
      }
      const due = C.insertsBy(t);
      let insert = false;
      if (due > conductor.done) { // (two or more at once, after the page was hidden: one)
        conductor.done = due;
        conductor.started = true;
        insert = !blocked();
      }
      const next = C.insertTime(conductor.done);
      const left = next - t;
      const warning = left <= C.ETA.warn && left > 0 && !blocked();
      if (warning !== conductor.warning) {
        conductor.warning = warning;
        if (warning && conductor.charged !== conductor.done) { // once for each insert
          conductor.charged = conductor.done;
          audio.effect("boss_attack_charge.mp3");
          // 幸運の変換: the choice chosen may turn wild now, seen before it comes in.
          const turned = boss.kind.convert();
          if (turned !== null) {
            boss.kind.turned = turned;
            audio.effect("draw_w.mp3");
            renderEtaOptions();
          }
        }
      }
      button.classList.toggle("eta-warn", warning && etaBlink(C.ETA.warn - left));
      // The beats of the four bars to the next insert (0–15), for the gauge: counted back from it (two bars to
      // the chorus begin half full).
      const beat = left > C.ETA.every ? -1 : Math.min(15, 15 - Math.floor(left / C.ETA.beat - 1e-6));
      if (beat !== conductor.beat || insert) {
        conductor.beat = beat;
        renderAttackGauge(boss);
      }
      etaFrame(left);
      if (insert) etaInsert(boss, conductor.done - 1);
      requestAnimationFrame(tick);
    };
    renderEtaOptions();
    requestAnimationFrame(tick);
  }

  // The draw button before an insert blinks as Β's cards do before its attack: faster and faster (140 ms, then
  // each gap 0.72 of the one before, never under 50 ms); with less motion asked for, a steady glow. Lit or not,
  // so many seconds into the charge.
  function etaBlink(seconds) {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return true;
    let at = 0;
    let lit = true;
    for (let gap = 140; at + gap <= seconds * 1000; gap = Math.max(50, gap * 0.72)) {
      at += gap;
      lit = !lit;
    }
    return lit;
  }

  // Every frame: how far the next insert is (the bar over the choices), and each fuse's seconds and heat.
  function etaFrame(left) {
    const bar = document.querySelector("#eta-options .eta-bar i");
    if (bar) bar.style.width = `${Math.max(0, Math.min(1, 1 - left / C.ETA.every)) * 100}%`;
    const game = state.game;
    if (!game) return;
    for (const card of game.stack) {
      if (card.fuse === undefined) continue;
      const element = cardElement(card.id);
      if (!element) continue;
      const seconds = Math.max(0, card.fuse);
      const shown = element.querySelector(".fuse-time");
      if (shown) shown.textContent = `${seconds.toFixed(1)}秒`;
      element.style.setProperty("--heat", String(Math.max(0, Math.min(1, 1 - seconds / (C.ETA.fuse[1] * C.ETA.every)))));
      // About to go off: it shakes (the last 10 s), then shakes hard and flashes (the last 4 s).
      element.classList.toggle("fuse-soon", seconds <= 10 && seconds > 4);
      element.classList.toggle("fuse-now", seconds <= 4);
    }
  }

  function renderAttackGauge(boss) {
    const view = VIEWS[boss.kind.name];
    const box = $("boss-attack");
    if (view.gauge) return view.gauge(boss, box);
    const every = boss.every;
    const hidden = boss.unpredictable; // in Β's frenzy the gauge gives nothing away
    const filled = boss.charging ? every : hidden ? 0 : every - boss.untilAttack;
    box.classList.toggle("charging", boss.charging);
    box.classList.toggle("unknown", hidden && !boss.charging);
    box.classList.toggle("near", !hidden && !boss.charging && boss.untilAttack <= 2);
    if (box.dataset.kind !== boss.kind.name) { // built for this boss (nothing left from another fight)
      box.dataset.kind = boss.kind.name;
      box.innerHTML = `<div class="attack-row"><span class="mode-chip"></span><span class="attack-cells"></span>`
        + `<span class="attack-mark"></span></div><div class="attack-caption"></div>`;
      box.querySelector(".attack-mark").innerHTML = C.BOSS_GLYPHS[boss.def.key].lower;
    }
    view.chip(boss, box.querySelector(".mode-chip"));
    const cells = box.querySelector(".attack-cells");
    if (cells.children.length !== every) cells.innerHTML = "<i></i>".repeat(every);
    [...cells.children].forEach((cell, index) => {
      cell.className = index < filled ? (index >= every - 2 ? "on hot" : "on") : "";
    });
    box.querySelector(".attack-caption").textContent = boss.charging ? `${boss.def.upper} の攻撃が来る！` : view.caption(boss, hidden);
  }

  function mendText() {
    const boss = state.boss;
    if (!boss) return "";
    const text = "ドローのたびにHPが少しずつ回復する。回復するたびに1/3の確率で砕ける";
    return boss.lives >= boss.maxLives ? `${text}。今はHPが満タン` : text;
  }

  // 持ち込み袋, chosen as スクラッチ is: press it, then click the stack's cards to put in and the cards in the
  // bag (shown in its slot) to take out, then press it again. Up to 2 cards a bag. A card that comes out of
  // the bag is 持ち込み (carried): it may be used in either mode, so a digit can be taken to the other stack.
  const bagRoom = () => state.boss.kind.bagRoom();
  const bagFree = () => {
    const scratch = state.scratch;
    return bagRoom() - state.boss.kind.bag.length + scratch.outs.size - scratch.marks.size;
  };

  function startBag(position) {
    const boss = state.boss;
    if (!boss) return;
    if (!state.game.stack.length && !boss.kind.bag.length) {
      audio.effect("error.mp3");
      return log("入れるカードも、出すカードもありません", "bad");
    }
    endScratch();
    rememberFormula(); // ↶ 復元 brings it back
    setFormula("");
    state.scratch = { position, marks: new Set(), outs: new Set(), bag: true };
    $("mode-bar").hidden = false;
    $("mode-confirm").textContent = "入れる・出す";
    refreshScratch();
    renderItems();
  }

  function toggleBagOut(id) {
    const outs = state.scratch.outs;
    if (outs.has(id)) outs.delete(id);
    else outs.add(id);
    refreshScratch();
    renderItems();
  }

  function refreshBag() {
    const scratch = state.scratch;
    $("mode-text").textContent = "持ち込み袋：入れるカードはスタックから、出すカードは袋の中からクリック"
      + `（入れる ${scratch.marks.size}枚／出す ${scratch.outs.size}枚）。もう一度持ち込み袋を押すか「入れる・出す」で確定、Escでやめる`;
    $("mode-confirm").disabled = !scratch.marks.size && !scratch.outs.size;
    updatePreview();
  }

  function finishBag() {
    const game = state.game;
    const boss = state.boss;
    const scratch = state.scratch;
    if (!scratch.marks.size && !scratch.outs.size) return; // nothing chosen yet: keep choosing
    let moved;
    try {
      moved = boss.kind.moveBag(scratch.marks, scratch.outs);
    } catch (error) {
      audio.effect("error.mp3");
      return log(error.message, "bad");
    }
    const { putIn, takeOut } = moved;
    endScratch();
    state.picks.clear();
    audio.effect("item.mp3");
    if (putIn.length) log(`持ち込み袋に入れました: ${speedStackText(putIn)}`, "item-line");
    if (takeOut.length) log(`持ち込み袋から出しました: ${speedStackText(takeOut)}`, "item-line");
    afterChange($("items"));
  }

  // The bag's slot: its name on the left, what is in it on the right (clickable while choosing).
  function bagContents(slot, nth) {
    const boss = state.boss;
    const box = document.createElement("span");
    box.className = "bag-cards";
    const choosing = state.scratch && state.scratch.bag;
    const size = RULES.BAG_SIZE;
    for (let i = nth * size; i < (nth + 1) * size; i++) { // two bags: the first ones, then the next
      const card = boss ? boss.kind.bag[i] : null;
      const chip = document.createElement("span");
      if (!card) {
        chip.className = "bag-card empty";
      } else {
        chip.className = `bag-card${/^[0-9]$/.test(card.symbol) ? "" : isWild(card.symbol) ? " wild" : " operator"}`
          + `${choosing && state.scratch.outs.has(card.id) ? " out" : ""}`;
        setCardFace(chip, card.symbol);
        // Dim if it would still be unusable when taken out now (it went in in this very mode).
        if (boss.kind.stillSealedOut(card)) chip.classList.add("sealed");
        if (choosing) {
          chip.classList.add("choosable");
          chip.addEventListener("click", (event) => {
            event.stopPropagation();
            toggleBagOut(card.id);
          });
        }
      }
      box.append(chip);
    }
    slot.append(box);
  }

  // 力の札 (held until used): the next three numbers made deal double damage.
  function usePower(position, source) {
    const game = state.game;
    const boss = state.boss;
    if (!boss) return;
    rememberFormula();
    setFormula("");
    game.inventory.splice(position - 1, 1);
    boss.usePower();
    audio.effect("item.mp3");
    log(`アイテム発動: 力の札　次の${boss.power}回、作ったときのダメージが2倍です`, "item-line");
    afterChange(source || $("items"));
  }

  // The waiting stack, small: still there to see.
  function renderReserve() {
    const boss = state.boss;
    if (boss && boss.kind.name === "gamma") return renderGammaKeys();
    if (!boss || !boss.kind.waiting) return;
    const { cards: waiting, limit, mode } = boss.kind.waiting();
    const box = $("boss-reserve");
    box.textContent = "";
    const label = document.createElement("span");
    label.className = "reserve-label";
    const full = boss.frenzy && waiting.length >= limit;
    label.textContent = `${mode.name} 待機 ${waiting.length}/${limit}`
      + (full ? "　満杯！ 切り替わると送り込まれた数字であふれる" : "");
    label.classList.toggle("danger", full);
    const chips = document.createElement("span");
    chips.className = "reserve-chips";
    for (const card of waiting) {
      const chip = document.createElement("i");
      chip.className = isWild(card.symbol) ? "wild" : /^[0-9]$/.test(card.symbol) ? "" : "operator";
      setCardFace(chip, card.symbol);
      chips.append(chip);
    }
    box.append(label, chips);
  }

  // Γ's fight: the keys for Γ and for ÷√π (free in this fight), beside the HP (where Β's waiting stack is).
  function renderGammaKeys() {
    const box = $("boss-reserve");
    if (box.dataset.keys === "gamma") return;
    box.dataset.keys = "gamma";
    box.textContent = "";
    for (const [text, insert, title] of [["Γ", "g", "Γ（キーボードの g）。Γのカードを使う"],
                                          ["÷√π", "/rpi", "÷√π（/ のあと r、p）。この戦いではカードを使わずに書ける。半整数のΓや!が生んだ√πを消すときに"]]) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "key gamma-key";
      button.textContent = text;
      button.title = title;
      button.addEventListener("pointerdown", (event) => event.preventDefault()); // the field keeps its focus
      button.addEventListener("click", () => {
        if (state.busy || !state.game || state.scene !== "play") return;
        typeIntoFormula(insert);
        $("formula").focus();
      });
      box.append(button);
    }
    const chart = document.createElement("button");
    chart.type = "button";
    chart.id = "gamma-chart-key";
    chart.className = "key gamma-key chart-key";
    chart.textContent = "早見表";
    chart.title = "半整数の Γ と ! の値の早見表を出す／しまう";
    chart.addEventListener("pointerdown", (event) => event.preventDefault());
    chart.addEventListener("click", () => showGammaChart($("gamma-chart") ? !$("gamma-chart").classList.contains("open") : true));
    box.append(chart);
    showGammaChart(storage.getItem(GAMMA_CHART_KEY) !== "0"); // open unless it was put away
  }

  // Γ's fight: a chart of the half-integers' Γ and ! (√π kept), just above the log.
  const GAMMA_CHART_KEY = "createn.gamma-chart";
  // Γ of the integers 0–9 on the left, of the half-integers −9/2 to 9/2 on the right (no ! column: two
  // numbers in a row were confusing). The Γ the stack can write now go on top, the rest pale below
  // (sortGammaChart): a Γn card; with a Γ card, a digit, a d.5 card, and −d.5 with a − card too.
  const CHART_INTEGERS = [..."123456789"]; // (Γ(0) has no value: not in the chart)
  const CHART_HALVES = [-9, -7, -5, -3, -1, 1, 3, 5, 7, 9].map((n) => (n / 2).toFixed(1)); // as 半額シール's cards: 2.5
  function gammaChartReach() {
    const reach = new Set();
    const stack = state.game ? state.game.stack : [];
    const minus = stack.some((card) => card.symbol === "-");
    const gamma = stack.some((card) => card.symbol === "Γ"); // without a Γ card only Γn cards are Γ of something
    for (const { symbol } of stack) {
      if (/^Γ[0-9]$/.test(symbol)) reach.add(symbol.slice(-1));
      if (!gamma) continue;
      if (/^[1-9]$/.test(symbol)) reach.add(symbol);
      if (/^[0-9]\.5$/.test(symbol)) {
        reach.add(symbol);
        if (minus) reach.add("-" + symbol);
      }
    }
    return reach;
  }
  function sortGammaChart() {
    const reach = gammaChartReach();
    for (const body of document.querySelectorAll("#gamma-chart tbody")) {
      const rows = [...body.rows].sort((a, b) => a.dataset.order - b.dataset.order);
      const near = rows.filter((row) => reach.has(row.dataset.x));
      for (const row of rows) row.classList.toggle("far", !reach.has(row.dataset.x));
      body.append(...near, ...rows.filter((row) => !reach.has(row.dataset.x)));
    }
  }
  function showGammaChart(open) {
    let chart = $("gamma-chart");
    if (!chart) {
      chart = document.createElement("div");
      chart.id = "gamma-chart";
      chart.className = "gamma-chart";
      chart.dataset.arena = "";
      const value = (formula) => {
        try {
          const result = C.evaluate(formula);
          return (result.exact ? result.exact() : String(result)).replace(/^-/, "−");
        } catch {
          return "—";
        }
      };
      const table = (xs, head) => `<table><thead><tr><th>${head}</th><th>Γ(${head})</th></tr></thead><tbody>`
        + xs.map((x, order) => `<tr data-x="${x}" data-order="${order}"><th>${x.replace("-", "−")}</th><td>${value(`g(${x})`)}</td></tr>`).join("")
        + `</tbody></table>`;
      chart.innerHTML = `<div class="gamma-chart-head"><span>Γ(x+1) = x·Γ(x) = x!　色の濃い行は、今のスタックのカードでそのまま書けるΓ</span>`
        + `<button type="button" class="gamma-chart-close" title="しまう（早見表のボタンでまた出せる）">×</button></div>`
        + `<div class="gamma-chart-tables">${table(CHART_INTEGERS, "n")}${table(CHART_HALVES, "x")}</div>`;
      chart.querySelector(".gamma-chart-close").addEventListener("click", () => showGammaChart(false));
      // Between the boss and the log, so the log stays in sight; on a phone (the paper above the cards) under
      // Γ's keys instead, so it does not push the cards down.
      if (narrowScreen()) $("boss-bottom").after(chart);
      else $("log").before(chart);
      sortGammaChart();
    }
    chart.classList.toggle("open", open);
    $("gamma-chart-key")?.classList.toggle("on", open);
    storage.setItem(GAMMA_CHART_KEY, open ? "1" : "0");
  }

  // A number made in a boss fight: its cards gather in the middle of the screen into the formula,
  // its 芸術点 are counted under it, and then it flies at the boss's heart, which flushes red and shakes.
  async function bossStrike(source, positions, awards, pointsBefore, multiplier, made = state.game.target, at = null) {
    const game = state.game;
    const def = state.boss.def;
    const strike = document.createElement("div");
    strike.className = "boss-strike";
    strike.dataset.arena = "";
    const line = document.createElement("div");
    line.className = "strike-formula";
    // Laid out whole first (hidden), so nothing moves as the characters appear one by one.
    const looks = formulaLooks(source);
    const chars = [...source].map((char, index) => {
      const span = document.createElement("span");
      span.textContent = looks[index];
      span.className = "hidden";
      return span;
    });
    const equal = document.createElement("span");
    equal.className = "equal hidden";
    equal.textContent = `=${made}`;
    line.append(...chars, equal);
    const power = document.createElement("div");
    power.className = "strike-power";
    power.hidden = true;
    // The damage stands out most, over a faint sword; the sum that makes it is written small beside it.
    power.innerHTML = `<span class="label">攻撃力</span><span class="base"></span><span class="times"></span><span class="eq">=</span>`
      + `<span class="damage">${SWORD}<span class="total"></span></span>`;
    const list = document.createElement("div");
    list.className = "strike-awards";
    strike.append(line, power, list);
    document.body.append(strike);
    // A long formula shrinks to fit the screen.
    let size = parseFloat(getComputedStyle(line).fontSize);
    while (size > 22 && line.scrollWidth > window.innerWidth * 0.9) {
      size -= 3;
      line.style.fontSize = `${size}px`;
    }
    strike.classList.add("on");
    // As on the paper: one character at a time with its sound, each used card flying into its place.
    const cards = [...$("rack").children];
    for (const [index, char] of [...source].entries()) {
      if (index) await sleep(200);
      const span = chars[index];
      span.classList.remove("hidden");
      const box = span.getBoundingClientRect();
      const target = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
      if (positions.has(index)) {
        const element = cards[positions.get(index)];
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
    equal.classList.remove("hidden");
    renderStack(); // the used cards have gone into the formula
    await audio.effect("10kansei_open.mp3"); // =20 comes as the characters did
    // Under it, the attack: the base 4 (with 10kansei_last, as the 10 is completed on the paper), then
    // its multiplier, which grows with each 芸術点 as the points do (the sounds as in Make10モード).
    // 力の札 comes last, as one more award that doubles it.
    power.hidden = false;
    // The attack's multiplier is the points before ポイント増幅器 (it doubles the points shown, not the attack:
    // that is 力の札's). multiplier: the amplifier's ×2 or ×1, for the points.
    let times = 1;
    // The = and the attack's value are there from the start, and change with each award.
    const showTimes = () => {
      power.querySelector(".times").textContent = `×${times}`;
      power.querySelector(".total").textContent = `${RULES.MAKE_DAMAGE * times}`;
      C.pulse(power.querySelector(".times"), { peak: 1.35, duration: 220 });
      C.pulse(power.querySelector(".total"), { peak: 1.25, duration: 220 });
    };
    power.querySelector(".base").textContent = RULES.MAKE_DAMAGE;
    showTimes();
    audio.effect("10kansei_last.mp3");
    let shown = pointsBefore + multiplier;
    setPoints(shown, { pulse: true });
    const doubled = state.boss.power > 0;
    // Ε's 心臓: after every award (and 力の札) has counted, a grey one takes the multiplier back to ×1
    // (in the frenzy, halves it). The points stay.
    const heartCut = at ? at.heart : null;
    const flat = heartCut !== null;
    // 力の札, then Ε's アクセント; 妨害Ⅴ always last, so it takes them back too.
    const accent = Boolean(at && at.accent);
    const chips = [...awards.map(([title, points]) => ({ title, points })), ...(doubled ? [{ title: "力の札", double: true }] : []),
                   ...(accent ? [{ title: "アクセント", double: true, accent: true }] : []), ...(flat ? [{ title: "妨害Ⅴ", flat: true }] : [])];
    for (const [index, chip] of chips.entries()) {
      await sleep(chip.flat ? 700 : 500);
      const element = document.createElement("span");
      const after = heartCut === 0 ? 1 : times * heartCut;
      // In its turn it sets the multiplier (×3 → ×1); in the frenzy it is a factor of its own (×0.5).
      const cut = heartCut === 0 ? `×${times} → ×1` : `×${heartCut}`;
      element.textContent = chip.accent ? "アクセント ×2" : chip.double ? "力の札 ×2" : chip.flat ? `妨害Ⅴ ${cut}` : `${awardLabel(chip.title)}+${chip.points}`;
      if (chip.double) element.className = "double";
      if (chip.flat) element.className = "hindered";
      list.append(element);
      if (chip.flat) {
        audio.effect("boss_attack_impact.mp3");
        times = after;
        showTimes();
        continue;
      }
      audio.effect(chip.title === "All Clear！" ? "Allclear.mp3" : `10kansei_gei${Math.min(index + 1, 5)}.mp3`);
      if (chip.double) {
        times *= 2;
      } else {
        times += chip.points;
        shown += chip.points * multiplier;
        setPoints(shown, { pulse: true });
      }
      showTimes();
    }
    await sleep(450);
    await sleep(320);
    // At the heart (the first one; the emblem's centre when it has none) — or, for Ε, at the part it
    // reaches (several in the chance: the middle of the emblem), which alone shakes unless the body is struck.
    const emblem = $("boss-emblem");
    const box = emblem.getBoundingClientRect();
    const way = at && state.boss.kind.targetsFor ? state.boss.kind.targetsFor(at.turn) : null;
    let [hx, hy] = C.BOSS_GLYPHS[def.key].hearts[0] || [50, 65];
    if (way && way.parts.length === 1) {
      const [bx, by, bw, bh] = PART_SHAPES[way.parts[0].key].box;
      [hx, hy] = [bx + bw / 2, by + bh / 2];
    } else if (way && way.parts.length) [hx, hy] = [50, 65];
    const heart = { x: box.left + (hx / 100) * box.width, y: box.top + (hy / 130) * box.height };
    const now = strike.getBoundingClientRect();
    strike.classList.add("flying");
    await strike.animate(
      [{ transform: "translate(-50%, -50%)", opacity: 1 },
       { transform: `translate(calc(-50% + ${heart.x - (now.left + now.width / 2)}px), calc(-50% + ${heart.y - (now.top + now.height / 2)}px)) scale(0.08)`,
         opacity: 0.7 }],
      { duration: 420, easing: "cubic-bezier(0.55, 0, 0.9, 0.4)", fill: "forwards" }).finished.catch(() => {});
    strike.remove();
    audio.effect("10kansei_equal.mp3");
    if (!way || way.body) {
      emblem.classList.remove("hit");
      void emblem.offsetWidth;
      emblem.classList.add("hit");
      setTimeout(() => emblem.classList.remove("hit"), 650);
    }
    for (const part of way ? way.parts : []) {
      const group = emblem.querySelector(`.part[data-part="${part.key}"]`);
      if (!group) continue;
      group.classList.remove("part-hit");
      void group.getBoundingClientRect();
      group.classList.add("part-hit");
      setTimeout(() => group.classList.remove("part-hit"), 650);
    }
    const canvas = $("boss-particles").getBoundingClientRect();
    state.bossParticles.burst(heart.x - canvas.left, heart.y - canvas.top, 26, 0.9);
    state.kick = 1.2;
    announcer.release();
  }

  function bossAfterMake(result, at = null) {
    const boss = state.boss;
    const blow = boss.afterMake(result, at);
    const notes = [blow.heart === 0 ? "心臓の妨害で倍率が×1" : blow.heart ? "心臓の妨害で倍率が半分" : "",
                   blow.doubled && blow.heart !== 0 ? "力の札で2倍" : ""].filter(Boolean);
    const note = notes.length ? `　${notes.join("・")}` : "";
    if (!blow.parts) log(`${boss.def.upper} に ${blow.amount} のダメージ！${note}`, "good", { hold: true });
    else {
      // Ε: the parts in the turn it was written, and the body only where a part is broken.
      const where = [...blow.parts.targets.map((part) => part.name), ...(blow.body ? ["本体"] : [])];
      log(where.length ? `${boss.def.upper} の${where.join("・")}に ${blow.amount} のダメージ！${note}`
        : `${boss.def.upper} にダメージが届かない……${note}`, where.length ? "good" : "bad", { hold: true });
    }
    if (blow.body) showDamage(blow.body, "make");
    else renderBoss();
    if (blow.parts) showPartHits(boss, blow.parts, blow.amount, blow.beaten);
    if (boss.def.key === "5" && blow.chanceTotal >= 25) tracker.unlock("seize_the_chance"); // 機を見るに敏
    if (boss.def.key === "3") {
      if (/g/.test(result.source.replace(/log/g, "")) && result.source.includes("!")) tracker.unlock("discrete_or_continuous");
      if (result.halfFactorial) tracker.unlock("you_get_it"); // よく分かってるね: a half-integer inside !
      // オイラーの申し子: Γ three times or more (g, not the g of log; a Γn card is written g(n), so it counts).
      if ((result.source.replace(/log/g, "").match(/g/g) || []).length >= 3) tracker.unlock("euler_child");
    }
    if (blow.frenzy && !blow.beaten) frenzyShow(boss); // (beaten at once: the defeat shows instead)
    bossMadeEvent(boss);
    if (blow.beaten) {
      bossDefeated();
      return true;
    }
    return false;
  }

  // The familiar's mark over the cards when the boss attacks (key: whose, when no fight is on — Η's guide).
  function bossFlash(key = state.boss.def.key) {
    const flash = $("boss-flash");
    if (!flash.dataset.cleared) {
      flash.dataset.cleared = "1";
      flash.addEventListener("animationend", () => {
        flash.classList.remove("on");
        flash.textContent = "";
      });
    }
    flash.innerHTML = C.BOSS_GLYPHS[key].lower;
    flash.classList.remove("on");
    void flash.offsetWidth; // start the animation again
    flash.classList.add("on");
  }

  function bossOffers(game) {
    return state.boss.offers(game.shopOffers(), game.rng);
  }

  function buyBossItem(entry) {
    const game = state.game;
    const price = entry.price + game.priceExtra; // Ε's 中の腕
    if (game.points < price) {
      audio.effect("error.mp3");
      return log("ポイントが足りません", "bad");
    }
    game.points -= price;
    game.lastDiscount = null;
    const effect = applyBossItem(entry);
    setPoints(game.points);
    renderBoss();
    purchased(entry, effect);
  }

  // What a boss item that acts at once does (bought, or from 打ち出の小槌): the line that says so.
  function applyBossItem(entry) {
    const effect = state.boss.applyItem(entry);
    bossItemEvent(state.boss, entry);
    renderBoss();
    return effect;
  }

  // A game over in a boss fight: one heart, and the stack that was lost starts again. Giving up ends the fight.
  async function bossGameOver(reason, { restart = false } = {}) {
    const boss = state.boss;
    if (restart) { // やり直し: the same boss from the start, nothing kept
      const key = boss.def.key;
      audio.stopMusic();
      boss.done = true;
      state.boss = null;
      state.game = null;
      return startBoss(key);
    }
    if (reason === "give_up") return bossFinish(false, "give_up");
    const game = state.game;
    // For ちなみに…: the stack before the card that sent it over, or the stack the time ran out on.
    // Ε's frozen cards too, outside the frenzy: they would have come back (Game.searchedAside).
    const lost = reason === "stack" ? [...game.stack.slice(0, game.limit), ...game.searchedAside()]
      : reason === "timeout" ? [...game.stack, ...game.searchedAside()] : null;
    const lives = boss.loseLife();
    if (lives === 1) lastLife();
    audio.effect("gameover.mp3", { level: audio.bgmLevel("gameover.mp3") });
    state.kick = 1.6;
    const why = reason === "timeout" ? "時間切れ" : reason === "zero" ? "ルール違反" : reason === "bomb" ? "時限札が爆発した"
      : reason === "bombs" ? "時限札が爆発し、ほかの時限札も誘爆した" : "スタックがあふれた";
    if (lives <= 0) {
      // ちなみに… for the last heart too: on the continue prompt, and on the result if it ends there.
      const trivia = lost && lost.length ? bossTriviaText(lost) : Promise.resolve("");
      renderBoss(); // the last heart goes out under the prompt
      const digit = boss.def.key;
      if (boss.continues < RULES.CONTINUES && (await askContinue(boss, trivia))) {
        C.spendPrime(profile, digit); // one prime stack of the temple's digit
        C.saveProfile(storage, profile);
        boss.continueFight();
        resetBoard(boss, { all: true });
        // 残り: the continues this fight still allows (not the prime stacks in the temple)
        log(`コンティニュー！ ${digit}のプライムスタックを1つ使い、HPが全回復しました（残り${RULES.CONTINUES - boss.continues}回）。`,
            "good", { hold: true });
        return;
      }
      if (state.boss !== boss) return;
      bossFinish(false, "lives");
      // The result does not wait for the search: ちなみに… joins it when found.
      const text = await trivia;
      if (text && state.game === null && !$("result-screen").hidden && state.lastMode === "boss") {
        $("result-trivia-text").textContent = text.replace(/^ちなみに /, "");
        $("result-trivia").hidden = false;
      }
      return;
    }
    if (reason === "bomb" || reason === "bombs") { // Η's fuses: only those cards are gone (the stack and the clock go on)
      renderBoss();
      afterChange();
      log(`Boom!!!  HPが1減りました（残り${lives}）。`, "bad", { hold: true }); // (the owner's words, 2026-12-24)
      return;
    }
    resetBoard(boss);
    if (!lost) log(`${why}！ HPが1減りました（残り${lives}）。`, "bad", { hold: true });
    else if (lost.length) bossTrivia(lost);
  }

  // After a heart is lost: the stack that was lost (after a continue, every stack: BossFight did that)
  // starts again; items, points and the combo stay. The first draw clears the log, so news comes after.
  function resetBoard(boss, { all = false } = {}) {
    const game = state.game;
    endScratch();
    closeWildMenu();
    if (state.shop) {
      state.shop = null;
      state.scene = "play";
      showShopPanel(false);
    }
    hideStage();
    if (!all) boss.resetLost();
    renderReserve();
    game.over = null;
    state.clock = new C.Clock(game.difficulty.thinkingTime, game.mainTimeCap, performance.now());
    state.roundStarted = false;
    state.shopHeld = false;
    state.holdClear = false;
    state.recall = null;
    setFormula("");
    setBusy(false);
    afterChange();
    drawCard(); // its first steps clear the log: the news comes after
  }

  // The continue, paid with a prime stack of the temple's digit: Enter / the button to go on, Esc / the
  // other button to give up. Without a prime stack, only giving up is left.
  function askContinue(boss, trivia) {
    state.clock.pause(performance.now());
    setBusy(true);
    endScratch();
    closeWildMenu();
    if (state.shop) {
      state.shop = null;
      state.scene = "play";
      showShopPanel(false);
    }
    const panel = $("boss-continue");
    $("boss-continue-trivia").textContent = "";
    trivia.then((text) => {
      if (state.bossContinue) $("boss-continue-trivia").textContent = text;
    });
    const digit = boss.def.key;
    const primes = C.primeCount(profile, digit);
    const can = boss.canContinue(primes);
    // 「[2のプライムスタック]を1つ使って、コンティニューしますか？」: the stack drawn as a card, with how many there are
    const text = $("boss-continue-text");
    text.textContent = "";
    if (can) text.append(primeCard(digit, primes), "を1つ使って、コンティニューしますか？");
    else if (boss.continues >= RULES.CONTINUES) text.append("この戦いでは、もうコンティニューできない");
    else text.append(primeCard(digit, 0), "が足りない");
    $("boss-continue-label").textContent = `コンティニュー（${RULES.CONTINUES - boss.continues}/${RULES.CONTINUES}）`;
    $("boss-continue-yes").hidden = !can;
    panel.querySelector(".boss-continue-note").hidden = !can;
    panel.hidden = false;
    // コンティニュー asks once more (「本当にコンティニューしますか？」), and for its first second nothing is taken
    // (2026-12-24: an Enter meant for a formula went on to continue). Esc there goes back.
    const yesButton = $("boss-continue-yes");
    const noButton = $("boss-continue-no");
    const asked = [...text.childNodes];
    const label = $("boss-continue-label").textContent;
    let confirming = false;
    let heldUntil = 0;
    const first = () => {
      confirming = false;
      text.replaceChildren(...asked);
      $("boss-continue-label").textContent = label;
      noButton.querySelector("span").textContent = "あきらめる";
      yesButton.disabled = noButton.disabled = false;
    };
    return new Promise((resolve) => {
      state.bossContinue = (yes) => {
        if (performance.now() < heldUntil) return;
        if (!confirming && yes && can) {
          confirming = true;
          heldUntil = performance.now() + 1000;
          text.textContent = "本当にコンティニューしますか？";
          $("boss-continue-label").textContent = "コンティニューする";
          noButton.querySelector("span").textContent = "戻る";
          yesButton.disabled = noButton.disabled = true;
          setTimeout(() => {
            if (!confirming) return;
            yesButton.disabled = noButton.disabled = false;
            yesButton.focus();
          }, 1000);
          return;
        }
        if (confirming && !yes) return first();
        first();
        state.bossContinue = null;
        panel.hidden = true;
        resolve(yes && can && state.boss === boss);
      };
      (can ? yesButton : noButton).focus();
    });
  }

  // One life left: the HP frame turns red, and hurry sounds three times (once; it does not keep blinking).
  async function lastLife() {
    for (let i = 0; i < 3; i++) {
      await sleep(i ? 1000 : 650); // after the game-over sound has begun, then once a second
      audio.effect(HURRY_SOUND);
    }
  }

  // ---------- The boss beaten: boss_defeat.mp3 charges for 4 seconds (each charge shorter and higher),
  // holds a trembling high note for half a second, then bursts. The pictures keep the sound's time:
  // the emblem swells and brightens with each charge, shakes in a white glare, and blows apart. ----------
  const DEFEAT = {
    sound: "boss_defeat.mp3",
    beats: [0.36, 1.23, 1.91, 2.36, 2.73, 3.04, 3.3, 3.52, 3.68, 3.8, 3.88], // the charges (read from the sound)
    tremble: 3.93,
    blast: 4.49,
    end: 6.4, // the burst has died away: the result comes
  };

  async function bossDefeated() {
    const boss = state.boss;
    if (!boss || boss.done || boss.defeating) return;
    boss.defeating = true;
    state.ending = true; // no attack, no draw, no clock from here
    setBusy(true);
    state.clock.pause(performance.now());
    endScratch();
    closeWildMenu();
    if (state.shop) {
      state.shop = null;
      state.scene = "play";
      showShopPanel(false);
    }
    $("boss-callout").hidden = true;
    audio.stopMusic();
    await defeatShow();
    if (state.boss !== boss) return;
    state.ending = false;
    bossFinish(true);
  }

  function defeatShow() {
    const stage = $("boss-stage");
    const emblem = $("boss-emblem");
    const glyph = C.BOSS_GLYPHS[state.boss.def.key];
    const started = performance.now();
    let elapsed = () => (performance.now() - started) / 1000; // until the sound is heard (or if it never is)
    audio.effect(DEFEAT.sound, { onStart: (played) => { elapsed = played; } });
    stage.classList.add("defeating");
    // Two layers of cracks over the emblem (its own 100×130 units): gaps in the letter (kept to its strokes
    // by a mask of the letter itself), and seams of light running out from the heart.
    const svgNS = "http://www.w3.org/2000/svg";
    const layer = (masked) => {
      const svg = document.createElementNS(svgNS, "svg");
      svg.setAttribute("viewBox", "0 0 100 130");
      svg.setAttribute("class", "defeat-cracks");
      if (masked) {
        const mask = `url("data:image/svg+xml;utf8,${encodeURIComponent(glyph.upper)}")`;
        Object.assign(svg.style, { maskImage: mask, webkitMaskImage: mask, maskSize: "100% 100%", webkitMaskSize: "100% 100%" });
      }
      emblem.append(svg);
      return svg;
    };
    const gaps = layer(true);
    const seams = layer(false);
    const shards = new Shards();
    const random = Math.random;
    const heart = glyph.hearts[0] || [50, 65];
    const strokes = [[28, 30], [28, 60], [28, 90], [60, 26], [72, 40], [56, 58], [74, 80], [64, 98], [40, 100], [30, 46], [50, 74]];
    const toScreen = ([px, py]) => {
      const box = emblem.getBoundingClientRect();
      return [box.left + (px / 100) * box.width, box.top + (py / 130) * box.height];
    };
    const crack = (svg, from, length, light) => {
      const { d, end } = crackPath(random, from, random() * Math.PI * 2, length);
      if (light) svg.append(crackLine(d, "#ffd66e", 3.2, "blur(1.2px)", 0.85));
      svg.append(crackLine(d, light ? "#fffbe8" : "#f6f3e8", light ? 1.1 : 1.7));
      if (random() < 0.5) { // now and then a branch
        const branch = crackPath(random, end.mid, random() * Math.PI * 2, length * 0.45, 3);
        svg.append(crackLine(branch.d, light ? "#fffbe8" : "#f6f3e8", light ? 0.8 : 1.1, "", 1, 80));
      }
      return end.tip;
    };
    const centre = () => {
      const box = emblem.getBoundingClientRect();
      const canvas = $("boss-particles").getBoundingClientRect();
      return { x: box.left + box.width / 2 - canvas.left, y: box.top + box.height / 2 - canvas.top,
               screenX: box.left + box.width / 2, screenY: box.top + box.height / 2 };
    };
    let beat = 0;
    let blasted = false;
    let flinch = 0;
    return new Promise((resolve) => {
      const frame = () => {
        const t = elapsed();
        const charge = Math.min(1, t / DEFEAT.tremble);
        // Each charge is a blow: the emblem recoils and reddens, the heart flushes red, a crack runs out of
        // the heart and another splits the letter, and dark shards fall from it. Harder as they come faster.
        while (beat < DEFEAT.beats.length && t >= DEFEAT.beats[beat]) {
          const k = (beat + 1) / DEFEAT.beats.length;
          flinch = 1;
          emblem.style.setProperty("--boss-gold", "#ff3b2f");
          setTimeout(() => emblem.style.removeProperty("--boss-gold"), 170);
          crack(seams, heart, 16 + 30 * k, true);
          for (let i = 0; i < (k > 0.6 ? 2 : 1); i++) {
            const tip = crack(gaps, strokes[Math.floor(random() * strokes.length)], 14 + 22 * k, false);
            shards.spill(...toScreen(tip), 2 + Math.round(3 * k));
          }
          state.kick = Math.max(state.kick || 0, 0.3 + 0.9 * k);
          beat += 1;
        }
        flinch *= 0.82;
        if (!blasted) {
          const hot = t >= DEFEAT.tremble;
          if (hot) {
            // White-hot: it trembles, and every crack burns white.
            emblem.style.filter = "brightness(1.8) drop-shadow(0 0 22px rgba(255, 236, 170, 0.95))";
            emblem.style.transform = "";
            if (!stage.classList.contains("trembling")) {
              for (const line of emblem.querySelectorAll(".defeat-cracks path")) line.setAttribute("stroke", "#ffffff");
            }
            stage.classList.add("trembling");
            if (FX.cardMotion) {
              const shake = 3 + 5 * Math.min(1, (t - DEFEAT.tremble) / (DEFEAT.blast - DEFEAT.tremble));
              emblem.style.translate = `${((random() - 0.5) * 2 * shake).toFixed(1)}px ${((random() - 0.5) * 2 * shake).toFixed(1)}px`;
            }
          } else {
            const red = flinch > 0.05 ? `sepia(${(flinch * 0.6).toFixed(2)}) saturate(${(1 + flinch * 4).toFixed(2)}) hue-rotate(-30deg) ` : "";
            emblem.style.filter = `${red}drop-shadow(0 0 ${(2 + 10 * charge).toFixed(1)}px rgba(255, 214, 110, ${(0.3 + 0.5 * charge).toFixed(2)}))`;
            if (FX.cardMotion) {
              emblem.style.transform = `translate(-50%, -50%) scale(${(1 + 0.06 * flinch).toFixed(3)}) rotate(${(-3 * flinch).toFixed(2)}deg)`;
            }
          }
        }
        if (!blasted && t >= DEFEAT.blast) {
          blasted = true;
          emblem.style.translate = "";
          emblem.style.transform = "";
          emblem.style.filter = "";
          stage.classList.remove("trembling");
          stage.classList.add("blasted");
          const at = centre();
          state.bossParticles.burst(at.x, at.y, 90, 2.2);
          shards.burst(at.screenX, at.screenY, 40);
          state.kick = 3;
          const flash = document.createElement("div");
          flash.className = "defeat-flash";
          flash.dataset.arena = "";
          flash.style.setProperty("--x", `${at.screenX}px`);
          flash.style.setProperty("--y", `${at.screenY}px`);
          document.body.append(flash);
          flash.addEventListener("animationend", () => flash.remove());
        }
        shards.step();
        if (t >= DEFEAT.end || performance.now() - started > (DEFEAT.end + 3) * 1000) {
          shards.remove();
          return resolve();
        }
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
  }

  // A jagged crack from a point at an angle: its path, where it ends, and a point partway for a branch.
  function crackPath(random, [x, y], angle, length, steps = 5) {
    let d = `M${x.toFixed(1)},${y.toFixed(1)}`;
    let mid = [x, y];
    for (let i = 0; i < steps; i++) {
      angle += (random() - 0.5) * 1.1;
      const step = (length / steps) * (0.7 + random() * 0.6);
      x += Math.cos(angle) * step;
      y += Math.sin(angle) * step;
      d += ` L${x.toFixed(1)},${y.toFixed(1)}`;
      if (i === 2) mid = [x, y];
    }
    return { d, end: { tip: [x, y], mid } };
  }

  // One line of a crack, drawn out along its length.
  function crackLine(d, color, width, blur = "", opacity = 1, delay = 0) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", d);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", color);
    path.setAttribute("stroke-width", width);
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    if (blur) path.style.filter = blur;
    path.style.opacity = opacity;
    path.style.strokeDasharray = 200;
    path.style.strokeDashoffset = 200;
    path.animate([{ strokeDashoffset: 200 }, { strokeDashoffset: 0 }], { duration: 150, delay, easing: "ease-out", fill: "forwards" });
    return path;
  }

  // Dark shards of the emblem: they fall from the cracks, and fly when it bursts.
  class Shards {
    constructor() {
      this.canvas = document.createElement("canvas");
      this.canvas.className = "defeat-shards";
      this.canvas.dataset.arena = "";
      this.canvas.width = innerWidth * devicePixelRatio;
      this.canvas.height = innerHeight * devicePixelRatio;
      document.body.append(this.canvas);
      this.context = this.canvas.getContext("2d");
      this.context.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
      this.items = [];
    }

    add(x, y, vx, vy, size) {
      if (FX.particles === false) return;
      this.items.push({ x, y, vx, vy, size, turn: Math.random() * 6.28, spin: (Math.random() - 0.5) * 0.35, life: 1 });
    }

    spill(x, y, count) {
      for (let i = 0; i < count; i++) this.add(x, y, (Math.random() - 0.5) * 2.4, -1 - Math.random() * 2, 2 + Math.random() * 4);
    }

    burst(x, y, count) {
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * 6.28;
        const speed = 2 + Math.random() * 6;
        this.add(x, y, Math.cos(angle) * speed, Math.sin(angle) * speed - 1, 3 + Math.random() * 6);
      }
    }

    step() {
      const context = this.context;
      context.clearRect(0, 0, innerWidth, innerHeight);
      context.fillStyle = "#1d2a4c";
      for (const shard of this.items) {
        shard.vy += 0.18;
        shard.x += shard.vx;
        shard.y += shard.vy;
        shard.turn += shard.spin;
        shard.life -= 0.012;
        if (shard.life <= 0) continue;
        const s = shard.size;
        context.save();
        context.translate(shard.x, shard.y);
        context.rotate(shard.turn);
        context.globalAlpha = shard.life;
        context.beginPath();
        context.moveTo(-s, -s * 0.4);
        context.lineTo(s * 0.8, -s * 0.6);
        context.lineTo(s * 0.2, s);
        context.closePath();
        context.fill();
        context.restore();
      }
      this.items = this.items.filter((shard) => shard.life > 0);
    }

    remove() {
      this.canvas.remove();
    }
  }

  // Put the emblem back as it was, for the next fight.
  function resetDefeat() {
    const emblem = $("boss-emblem");
    $("boss-stage").classList.remove("defeating", "trembling", "blasted");
    emblem.classList.remove("beat");
    emblem.style.filter = "";
    emblem.style.translate = "";
    emblem.style.transform = "";
    emblem.style.removeProperty("--boss-gold");
    for (const layer of emblem.querySelectorAll(".defeat-cracks")) layer.remove();
    for (const canvas of document.querySelectorAll(".defeat-shards")) canvas.remove();
  }

  // ちなみに… when セーフティーネット saved the game (any mode with items): what the stack held, as after a lost heart.
  async function overflowTrivia(game, cards) {
    const text = await bossTriviaText(cards);
    if (!text || state.game !== game || state.ending) return;
    log(text, "note-line", { hold: true });
  }

  // ちなみに…: right after a stack overflowed, a way it held to make the number (found in the background).
  async function bossTrivia(cards) {
    const boss = state.boss;
    const text = await bossTriviaText(cards);
    if (!text || state.boss !== boss || boss.done) return;
    log(text, "note-line", { hold: true });
  }

  // None found is worth saying too: it was not the player's fault.
  // ちなみに… during play: 5 seconds in all (2 quick, 3 deep: a way is found within that, if at all, as played),
  // and only the newest one (one asked for meanwhile stops this one: null, and nothing is said).
  async function bossTriviaText(cards) {
    const game = state.game;
    const usable = cards.filter((card) => !sealedCard(card));
    const run = (state.playTriviaRun = (state.playTriviaRun || 0) + 1);
    const cancelled = () => state.playTriviaRun !== run || state.game !== game;
    // (Numbers of more than 5 digit cards are left out of the deep step here: their permutations make the
    // page stall, and a way to make the number seldom needs them.)
    const { answer, target, proven } = await findAnyTarget(usable, [game.target, ...game.weakSpots], 5, null,
                                                           { deepShare: 0.6, cancelled, maxConcat: 5 });
    if (cancelled()) return null;
    return answer ? `ちなみに ${speedStackText(cards)} は ${pretty(answer)} = ${target} でした`
      : proven ? `ちなみに ${speedStackText(cards)} から${targetsText(game)}を作る式は、どうやってもありませんでした`
        : `ちなみに ${speedStackText(cards)} から${targetsText(game)}を作る式は見つかりませんでした`;
  }

  function bossFinish(won, why = "") {
    const game = state.game;
    const boss = state.boss;
    if (!game || !boss || boss.done) return;
    boss.done = true;
    state.ending = true;
    setBusy(true);
    hideStage();
    endScratch();
    closeWildMenu();
    if (state.shop) {
      state.shop = null;
      state.scene = "play";
      showShopPanel(false);
    }
    jingle(won ? boss.def.clear || "clear.mp3" : "gameover.mp3");
    $("boss-callout").hidden = true;
    $("boss-flash").classList.remove("on");
    $("boss-flash").textContent = "";
    const def = boss.def;
    const seconds = playSeconds();
    const minutes = Math.floor(seconds / 60);
    $("again").textContent = "もう一度（同じ主）";
    $("result-card").classList.toggle("cleared", won);
    $("result-headline").textContent = won ? `撃破！ ${def.title} ${def.upper}（${def.name}）`
      : why === "give_up" ? "撤退しました" : `敗北… ${def.upper} の体力は残り ${Math.ceil(boss.hp - 1e-9)}`;
    $("result-sub").textContent = `巡礼・${C.TEMPLE_NAMES[Number(def.key)]}の神殿・${def.target}を作れ！`;
    const news = bossRecord(boss, won, seconds);
    const stats = $("result-stats");
    stats.textContent = "";
    for (const [label, text] of [
      ["残りHP", `${livesText(Math.max(0, boss.lives))} / ${boss.maxLives}`],
      ["コンティニュー", `${boss.continues}回`],
      [`${def.upper} の残り体力`, `${Math.max(0, Math.ceil(boss.hp - 1e-9))} / ${def.hp}`],
      ["与えたダメージ", `${Math.round(boss.dealt)}`],
      ["ドロー回数", `${game.score}`],
      [game.weakSpots.length ? "数を作って攻撃した回数" : `${def.target}を作った回数`, `${game.makes}`],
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
      chip.textContent = `${awardLabel(title)} ×${count}`;
      awards.append(chip);
    }
    const highlight = $("result-highlight");
    highlight.textContent = "";
    if (game.highlight) {
      highlight.append(`${pretty(game.highlight.expression)} = ${String(C.evaluate(game.highlight.expression))}`);
      const note = document.createElement("small");
      note.textContent = `この戦いのハイライト（${awardLabel(game.highlight.awards.join(" / ")) || "芸術点なし"}）`;
      highlight.append(note);
    }
    setResultMode("result");
    $("result-command").hidden = true;
    $("result-trivia").hidden = true;
    $("result-bests").textContent = news.firstWin ? "初撃破！" : news.best ? "最速撃破を更新！" : "";
    const unlocked = tracker.thisGame;
    $("result-achievements").textContent = unlocked.length
      ? "解除した実績　" + unlocked.map((entry) => "★ " + entry.name).join("　") : "";
    $("result-achievements").hidden = !unlocked.length;
    $("result-letter").hidden = true;
    if (won) showLetter(def.key, news);
    state.lastMode = "boss";
    state.lastBoss = def.key;
    state.game = null;
    state.boss = null;
    closeArena(); // the boss's parts of the page, clean again for the next fight
    state.ending = false;
    setBusy(false);
    tracker.suppressed = false;
    show("result-screen");
    $("result-stamp").classList.remove("on");
    // Beaten: a Victory!! stamp and fireworks, as a Make10モード clear has its Congratulation!!.
    if (won) clearFanfare("Victory!!", () => !$("result-screen").hidden && state.lastMode === "boss");
  }

  // ---------- 巡礼モード: the keys, the tile in the menu, the temples (pilgrimage.js keeps the progress) ----------
  const TETRACTYS_ROWS = [[0], [1, 2], [3, 4, 5], [6, 7, 8, 9]]; // the temples, laid out as the tetractys
  const pilgrimageIsOpen = () => Boolean(profile.pilgrimage && profile.pilgrimage.open);

  // A key appears faintly where its condition is shown, once it is met, until it is typed.
  function renderKeys() {
    for (const key of C.keyStates(profile)) {
      const line = $(`key-${key.word}`);
      if (!line) continue;
      line.hidden = !key.met || key.entered || pilgrimageIsOpen();
      line.textContent = `— ${key.word} —`;
    }
  }

  // The tetractys of ten dots: a row lights with each key typed (monas: the top one ... tetras: the fourth).
  function tetractysSvg(litRows) {
    let dots = "";
    TETRACTYS_ROWS.forEach((row, r) => row.forEach((_, i) => {
      const x = 50 + (i - (row.length - 1) / 2) * 20;
      const y = 14 + r * 18;
      dots += `<circle cx="${x}" cy="${y}" r="5.5" class="${litRows.includes(r + 1) ? "lit" : ""}"/>`;
    }));
    return `<svg class="tetractys" viewBox="0 0 100 80" aria-hidden="true">${dots}</svg>`;
  }

  function renderPilgrimageTile() {
    const tile = $("open-pilgrimage");
    const open = pilgrimageIsOpen();
    const lit = C.keyStates(profile).filter((key) => key.entered).map((key) => key.row);
    tile.classList.toggle("sealed-tile", !open);
    tile.disabled = !open;
    tile.innerHTML = `${tetractysSvg(open ? [1, 2, 3, 4] : lit)}<span>${open ? "巡礼" : "？？？"}</span>`;
    tile.style.setProperty("--keys", String(open ? 4 : lit.length));
  }

  // A key typed at the title. null: not a key (the usual commands go on).
  function pilgrimageKey(text) {
    const answer = C.enterKey(profile, toHalfWidth(text));
    if (!answer) return null;
    if (answer.result === "unmet") return null; // its time has not come: a wrong command like any other
    if (answer.result === "used") {
      audio.effect("error.mp3");
      commandStatus("title-command-status", "その鍵は、もう差し込まれている", true);
      return true;
    }
    C.saveProfile(storage, profile);
    renderPilgrimageTile();
    renderKeys();
    const tile = $("open-pilgrimage");
    tile.classList.remove("awaken", "key-in");
    void tile.offsetWidth;
    if (answer.result === "opened") {
      audio.effect("Allclear.mp3");
      tile.classList.add("awaken");
      renderTitle();
      commandStatus("title-command-status", "四つの鍵が巡礼の道へとあなたを誘う...");
    } else {
      audio.effect("achieve.mp3");
      tile.classList.add("key-in");
      const count = profile.pilgrimage.keys.length;
      commandStatus("title-command-status", `鍵が合った……（${count} / 4）`);
    }
    return true;
  }

  // A prime stack as a card: a number card with its colours turned round (dark, light figures); an
  // operator's is dark red. count: how many there are, on a tag.
  function primeCard(symbol, count = null) {
    const card = document.createElement("span");
    const digit = /^[0-9]$/.test(symbol);
    card.className = `prime-card${digit ? "" : " operator"}${count === 0 ? " none" : ""}${symbol.length > 1 ? " wide" : ""}`;
    const name = `${cardLabel(symbol)}のプライムスタック`;
    card.title = count === null ? name : `${name}：${count}個`;
    card.setAttribute("aria-label", card.title);
    setCardFace(card, symbol);
    if (symbol.length === 1) {
      for (const place of ["top", "bottom"]) {
        const corner = document.createElement("span");
        corner.className = `corner ${place}`;
        corner.textContent = "69".includes(symbol) ? `${symbol}.` : cardLabel(symbol);
        corner.setAttribute("aria-hidden", "true");
        card.append(corner);
      }
    }
    if (count !== null) {
      const tag = document.createElement("span");
      tag.className = "prime-count";
      tag.textContent = `×${count}`;
      card.append(tag);
    }
    return card;
  }

  const pilgrimageView = { temple: null };

  function showPilgrimage(digit = pilgrimageView.temple) {
    if (!pilgrimageIsOpen()) return;
    pilgrimageView.temple = digit;
    renderPilgrimage();
    show("pilgrimage-screen");
  }

  function renderPilgrimage() {
    const letters = C.letters(profile);
    // (The letters are shown in the sanctuary's name below; no longer beside the heading, 2026-12-26.)
    const primes = $("pilgrimage-primes");
    primes.textContent = "";
    for (const digit of "0123456789") primes.append(primeCard(digit, C.primeCount(profile, digit)));
    for (const operator of C.PRIME_OPERATORS) primes.append(primeCard(operator, C.primeCount(profile, operator)));
    const grid = $("temple-grid");
    grid.textContent = "";
    for (const row of TETRACTYS_ROWS) {
      const line = document.createElement("div");
      line.className = "temple-row";
      for (const index of row) line.append(templeTile(String(index)));
      grid.append(line);
    }
    // The sanctuary: opens when every temple's boss has been beaten. Its name is learnt a letter at a time, one
    // for each boss beaten (the letters above): ・・TR・C・・Y・の神域 (2026-12-26; till then its whole name showed).
    const all = letters.every(Boolean);
    const sanctuary = document.createElement("button");
    sanctuary.type = "button";
    sanctuary.className = `button sanctuary-tile${all ? "" : " sealed-tile"}`;
    sanctuary.disabled = true; // its boss is still to come
    const name = letters.map((letter) => letter || "・").join("");
    sanctuary.innerHTML = `<span class="sanctuary-name">${name}の神域</span><small>${all ? "扉は開いている……" : "全ての主を退けよ"}</small>`;
    grid.append(sanctuary);
    renderTempleRoom();
  }

  function templeTile(digit) {
    const place = profile.pilgrimage.temples[digit];
    const def = C.BOSSES[digit];
    const tile = document.createElement("button");
    tile.type = "button";
    const beaten = place && place.wins > 0;
    const status = !def ? "静寂" : beaten ? `撃破 ✓ ${C.TEMPLE_LETTERS[Number(digit)]}` : place && place.opened ? "主が待つ" : "約束の理を示せ";
    tile.className = `button temple-tile${pilgrimageView.temple === digit ? " on" : ""}${!def ? " quiet" : ""}${beaten ? " beaten" : ""}`;
    tile.innerHTML = `<span class="temple-numeral">${C.TEMPLE_NAMES[Number(digit)]}</span>`
      + `<span class="temple-label">${C.TEMPLE_NAMES[Number(digit)]}の神殿</span><small>${status}</small>`;
    tile.addEventListener("click", () => {
      pilgrimageView.temple = pilgrimageView.temple === digit ? null : digit;
      renderPilgrimage();
      if (pilgrimageView.temple !== null) $("temple-room").scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
    return tile;
  }

  // The temple chosen: its words, the prime stacks to make 10 with, and once 10 is made, its boss.
  function renderTempleRoom() {
    const digit = pilgrimageView.temple;
    const room = $("temple-room");
    room.hidden = digit === null;
    if (digit === null) return;
    const def = C.BOSSES[digit];
    const place = C.temple(profile, digit);
    $("temple-name").textContent = `${C.TEMPLE_NAMES[Number(digit)]}の神殿`;
    const proving = Boolean(def) && !place.opened;
    $("temple-words").innerHTML = !def ? "この神殿は、まだ静まり返っている"
      : proving ? "愛した数字と<br>集めた演算子を以て<br>約束の理を示せ" : "約束の理は示された";
    // One button: 理を示す (to the play screen, startTempleProof) until a 10 has been made there, then 主に挑む.
    const boss = $("temple-boss");
    boss.hidden = !def;
    $("temple-fight").textContent = proving ? "理を示す" : "主に挑む";
    for (const id of ["temple-boss-name", "temple-boss-record", "temple-boss-primes"]) $(id).hidden = proving;
    $("temple-guide").hidden = true;
    if (def && place.opened) {
      prepareBossMusic(digit);
      $("temple-boss-name").textContent = `${def.title} ${def.upper}（${def.name}）`;
      const best = place.bestSeconds;
      $("temple-boss-record").textContent = place.fights
        ? `挑戦 ${place.fights}回・撃破 ${place.wins}回（ノーコンティニュー ${place.winsNoContinue}回）`
          + (best ? `・最速 ${Math.floor(best / 60)}分${Math.floor(best % 60)}秒` : "")
        : "まだ挑んでいない";
      const primes = $("temple-boss-primes");
      primes.textContent = "";
      primes.append("コンティニューに使う ", primeCard(digit, C.primeCount(profile, digit)));
      $("temple-guide").hidden = !(digit in GUIDES); // a boss with a guide (Γ's, Η's)
    }
  }

  // ----- 約束の理: shown on the play screen (2026-12-26; till then typed in the temple room) -----
  // The stack starts empty. The temple's digit and the operators are there as prime stacks (as many as are held):
  // one chosen is drawn onto the stack. A 10 made from them spends the prime stacks it used and wakes the boss;
  // the ones drawn and not used cost nothing. No clock; やめる goes back to the temple, with nothing spent.
  // trial (開発用): prime stacks of its own (the digit 4, each operator 2), nothing spent or opened.
  function startTempleProof(digit, { trial = false } = {}) {
    const left = {};
    for (const symbol of [digit, ...C.PRIME_OPERATORS]) left[symbol] = trial ? (symbol === digit ? 4 : 2) : C.primeCount(profile, symbol);
    state.practice = { temple: digit, left, selected: null, trial };
    startPractice("temple", [], 10);
    $("mode-label").textContent = `${C.TEMPLE_NAMES[Number(digit)]}の神殿`;
    $("draw-info").textContent = "";
    log("愛した数字と集めた演算子を以て、約束の理を示せ", "heading"); // (how is never told: 2026-12-26)
    renderTempleDraws();
    state.templeDoor = makeTempleDoor(digit); // the door behind it all from the start, as the page's background
    prepareBossMusic(digit); // (its boss may be touched as soon as the door stands open)
  }

  // A boss's music read before its fight (its temple chosen, or its door), so the boss comes in on time the
  // first time too. Only one boss's music is kept ready: another's chosen lets the one before go (they are long).
  let bossMusicReady = [];
  function prepareBossMusic(digit) {
    const def = C.BOSSES[digit];
    if (!def || !audio.preload) return;
    const files = [def.intro, def.music, def.clear].filter(Boolean);
    if (digit in GUIDES && !C.temple(profile, digit).tutorial) files.push("microbot_intro.mp3", "microbot_loop.mp3");
    if (audio.release) audio.release(bossMusicReady.filter((file) => !files.includes(file)));
    bossMusicReady = files;
    audio.preload(files);
  }

  function makeTempleDoor(digit) {
    return C.templeDoor({ digit, glyph: C.BOSS_GLYPHS[digit], onSound: templeDoorSound, backdrop: true,
                          onBoss: () => challengeFromDoor(digit) });
  }

  // The door and its place go (leaving the temple's proof, whichever way).
  function dropTempleDoor() {
    if (state.templeDoor) state.templeDoor.remove();
    state.templeDoor = null;
    document.body.classList.remove("temple-scene");
    for (const ghost of document.querySelectorAll(".temple-ten")) ghost.remove();
  }

  // The boss inside the open door, touched: the fight at once (Γ's and Η's guide first, the first time).
  function challengeFromDoor(digit) {
    if (state.busy) return;
    state.next = null;
    state.game = null;
    state.practice = null;
    dropTempleDoor();
    hideStage();
    challengeTemple(digit);
  }

  function challengeTemple(digit) {
    if (digit in GUIDES && !C.temple(profile, digit).tutorial) startGuide(digit);
    else startBoss(digit);
  }

  // The prime stacks to draw from: above the stack on a phone, above the messages otherwise (as Η's choices).
  function renderTempleDraws() {
    const practice = state.practice;
    let panel = $("temple-draws");
    if (!panel) {
      panel = document.createElement("div");
      panel.id = "temple-draws";
      panel.className = "temple-draws";
      panel.innerHTML = `<div class="eta-head"><span>ドローするプライムスタック</span><small>${itemTaps() === 1 ? "押すとドロー" : `押して選ぶ（${itemTaps()}回押すとすぐドロー）`}</small></div><div class="temple-draw-cards"></div>`;
      if (narrowScreen()) document.querySelector(".board .stack-info").before(panel);
      else $("log").before(panel);
    }
    const row = panel.querySelector(".temple-draw-cards");
    row.textContent = "";
    for (const [symbol, count] of Object.entries(practice.left)) {
      const card = primeCard(symbol, count);
      if (count) {
        card.classList.add("choosable");
        if (symbol === practice.selected) card.classList.add("aimed");
        card.addEventListener("pointerdown", (event) => event.preventDefault()); // the field keeps its focus
        // As many presses as an item takes (設定「アイテムを使うのに押す回数」) draw it at once; fewer choose it,
        // for 次をドロー (marked in place, not drawn anew, so the presses land on the same card).
        card.addEventListener("click", () => {
          practice.taps = practice.selected === symbol ? (practice.taps || 0) + 1 : 1;
          practice.selected = symbol;
          for (const each of row.children) each.classList.toggle("aimed", each === card);
          if (practice.taps >= itemTaps()) {
            practice.taps = 0;
            templeDraw();
          }
        });
      }
      row.append(card);
    }
  }

  function templeDraw() {
    const practice = state.practice;
    const game = state.game;
    const symbol = practice.selected;
    if (!symbol || !practice.left[symbol]) {
      audio.effect("error.mp3");
      return log("ドローするプライムスタックを選んでください", "bad");
    }
    if (game.stack.length >= game.limit) {
      audio.effect("error.mp3");
      return log("スタックがいっぱいです", "bad");
    }
    practice.left[symbol] -= 1;
    if (!practice.left[symbol]) practice.selected = null;
    const card = game.addStackItem(symbol === "r" ? "√" : symbol);
    card.prime = true; // (a prime stack: drawn in its own colours, style.css .card.prime)
    audio.effect("draw.mp3");
    $("draw-info").textContent = `ドロー：${cardLabel(card.symbol)}`;
    flyIn(renderStack(), $("draw-button"));
    renderTempleDraws();
    updatePreview();
  }

  async function templeSubmit(formula) {
    const game = state.game;
    const digit = state.practice.temple;
    const before = game.stack.slice();
    let result;
    try {
      result = game.submit(formula, new Set(state.picks.keys()));
    } catch (error) {
      if (!(error instanceof C.ExpressionError)) throw error;
      game.over = null; // 0除算 included: nothing ends here
      audio.effect("error.mp3");
      rememberFormula();
      setFormula("");
      // A number that is not 10: the temple stays still (other errors, a card short and such, are told).
      log(error.value !== undefined ? "何の反応もないようだ..." : `入力エラー：${withCardLooks(error.message)}`, "bad");
      updatePreview();
      return;
    }
    setFormula("");
    state.recall = null;
    if (!state.practice.trial) {
      for (const card of result.used) C.spendPrime(profile, card.symbol === "√" ? "r" : card.symbol);
      C.temple(profile, digit).opened = true;
      C.saveProfile(storage, profile);
    }
    if ($("temple-draws")) $("temple-draws").remove();
    setBusy(true);
    // The formula as with any 10 (its cards one by one, =10, no sparks), over the temple's great door (temple_door.js:
    // there from the start); then that 10 leaves the formula (5+5= stays) and flies into the seal. A phone: the door
    // comes over the whole screen after the =10 (a door on its small screen would crowd it).
    const ten = await celebrate(result.source, flightsOf(result, before), [], 0, 0, 1, { points: false, last: false, splitTen: true });
    state.stagePhase = "temple"; // (a phone's stage stays up: it steps aside only when "done")
    renderStack();
    // Everything of the page fades away but the 10; the door behind it all is the scene now.
    const door = state.templeDoor || (state.templeDoor = makeTempleDoor(digit));
    const ghost = detachTen(ten);
    document.body.classList.add("temple-scene");
    await sleep(900);
    if (state.templeDoor !== door) return;
    const finished = door.run();
    flyIntoSeal(ghost, door);
    await finished;
    if (state.templeDoor !== door) return; // (left meanwhile)
    setBusy(false);
    const def = C.BOSSES[digit];
    $("log").textContent = "";
    log("約束の理が示された", "heading");
    log(`${def.title}が目を覚ます……`, "good");
    // The door stays as it ends: the boss inside to touch, and a way back under it.
    const trial = state.practice.trial;
    const bar = document.createElement("div");
    bar.className = "temple-door-bar";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "button mint";
    button.textContent = trial ? "タイトルへ" : "神殿へ戻る";
    button.addEventListener("click", () => leaveTemple(digit, trial));
    bar.append(button);
    door.element.append(bar);
  }

  // The formula's 10 flies off into the seal's point (the door draws nothing for it), shrinking as it goes.
  // The formula's 10, taken out of the page (which fades away) to stay on the screen by itself.
  function detachTen(span) {
    if (!span) return null;
    const from = span.getBoundingClientRect();
    const ghost = span.cloneNode(true);
    const look = getComputedStyle(span);
    ghost.className = "temple-ten";
    Object.assign(ghost.style, { position: "fixed", left: `${from.left}px`, top: `${from.top}px`, margin: "0", zIndex: 90,
      font: look.font, color: look.color, pointerEvents: "none", transformOrigin: "50% 50%", whiteSpace: "nowrap",
      textShadow: "0 0 12px rgba(230,195,106,0.8)" });
    document.body.append(ghost);
    span.remove();
    return ghost;
  }

  function flyIntoSeal(ghost, door) {
    if (!ghost) return;
    const from = ghost.getBoundingClientRect();
    const to = door.homePoint();
    const dx = to.x - (from.left + from.width / 2), dy = to.y - (from.top + from.height / 2);
    const end = Math.max(0.06, (14 * to.scale) / from.height);
    ghost.animate([
      { transform: "translate(0, 0) scale(1)", opacity: 1 },
      { transform: `translate(${dx * 0.2}px, ${dy * 0.1 - 18}px) scale(1.08)`, opacity: 1, offset: 0.25 },
      { transform: `translate(${dx}px, ${dy}px) scale(${end})`, opacity: 0.9 },
    ], { duration: door.flightSeconds * 1000, easing: "cubic-bezier(0.55, 0, 0.85, 0.35)", fill: "forwards" })
      .finished.then(() => ghost.remove(), () => ghost.remove());
  }

  // The door's sounds (the owner's choice, 2026-12-26; temple_*.mp3 made for it).
  function templeDoorSound(name) {
    alive(); // (each cue of the door is a step of its show: its longest gap is some 10 s)
    const file = {
      absorb: "10kansei_last.mp3", // the 10 goes into the point
      scatter: "draw.mp3", // nine, quickly one after another
      wobble: "temple_dotshake.mp3",
      move: "temple_dotmove.mp3",
      plot: "temple_dotplot.mp3",
      link: "boss_guard.mp3", // each step's lines
      flash: "temple_flash.mp3",
      rumble: "temple_opening.mp3", // the door opening, to its stop
      words: C.ACHIEVEMENT_SOUND,
    }[name];
    return file ? audio.effect(file) : null;
  }

  function leaveTemple(digit, trial = false) {
    dropTempleDoor();
    state.game = null;
    state.practice = null;
    setMode("game"); // (no game: as on the menus)
    hideStage();
    if (trial) { // (開発用)
      renderTitle();
      show("title-screen");
    } else {
      showPilgrimage(digit);
    }
  }

  // Prime stacks from this formula's awards (in every mode that plays for real; not with 裏コマンド), counting
  // only the cards that are not wild (C.gainPrimes).
  function gatherPrimes(game, used) {
    if (state.mode !== "game" && state.mode !== "speed") return; // not in the tutorial or 一問一答
    if (state.mode === "game" && !state.boss && (state.commands || []).length) return;
    const gained = C.gainPrimes(profile, game.lastAwards, used);
    if (!gained.length) return;
    C.saveProfile(storage, profile); // said nowhere on the screen (no line in the log for now)
  }

  // The cards used in 10s this play, by kind (Make10モード for real: not with 裏コマンド), for clearPrime.
  function countCardUses(game, used) {
    if (state.mode !== "game" || state.boss || (state.commands || []).length) return;
    game.cardUses ??= {};
    for (const card of used) {
      const symbol = card.symbol === "√" ? "r" : card.symbol; // as the prime stacks write it
      if (/^[0-9]$/.test(symbol) || C.PRIME_OPERATORS.includes(symbol)) game.cardUses[symbol] = (game.cardUses[symbol] || 0) + 1;
    }
  }

  // A Make10モード clear gives one prime stack more: of the card used most that play (one of them at random when
  // several are tied; an operator too). Said nowhere, as the prime stacks from awards (2026-12-26). Only at a
  // clear: after every play they would come too easily.
  function clearPrime(game) {
    const uses = Object.entries(game.cardUses || {});
    if (!uses.length) return;
    const most = Math.max(...uses.map(([, count]) => count));
    const tied = uses.filter(([, count]) => count === most).map(([symbol]) => symbol);
    const symbol = tied[Math.floor(Math.random() * tied.length)];
    const pool = /^[0-9]$/.test(symbol) ? profile.pilgrimage.digits : profile.pilgrimage.operators;
    pool[symbol] = (pool[symbol] || 0) + 1;
    C.saveProfile(storage, profile);
  }

  // ----- what the boss fight leaves: the record, the letter and the achievements -----
  function bossRecord(boss, won, seconds) {
    const key = boss.def.key;
    const news = C.recordFight(profile, key, { won, continues: boss.continues, seconds });
    if (won) {
      tracker.unlockOutsideGame(`pilgrim_beat_${key}`);
      if (boss.continues === 0) tracker.unlockOutsideGame(`pilgrim_conquer_${key}`);
      // HP 5 or more at the end (it may have dropped and been mended): 二刀流 (Β), ロバストネス (Ε).
      const unhurt = { 2: "two_swords", 3: "invitation_to_analysis", 5: "robustness", 8: "eight_arms" }[key];
      if (unhurt && boss.lives >= 5) tracker.unlockOutsideGame(unhurt);
      if (key === "8" && boss.kind.exploded === 0) tracker.unlockOutsideGame("bomb_maker"); // そいつの開発者 俺だもん。
    }
    C.saveProfile(storage, profile);
    return news;
  }

  // 3本の矢 (Β): three numbers made while one mode lasts.
  function bossMadeEvent(boss) {
    if (boss.def.key === "2" && boss.kind.modeMakes >= 3) tracker.unlock("three_arrows");
  }

  // 点滅注意！ (Β): the attack every draw.
  function bossItemEvent(boss) {
    if (boss.def.key === "2" && boss.every === 1) tracker.unlock("blink_warning");
  }

  // The letter a beaten boss gives, under the result: the letter turns over, and TETRACHTYS so far.
  function showLetter(digit, news) {
    const box = $("result-letter");
    const letter = C.TEMPLE_LETTERS[Number(digit)];
    const row = C.letters(profile).map((each, index) =>
      `<b class="${each ? "got" : ""}${index === Number(digit) ? " this" : ""}">${each || "·"}</b>`).join("");
    box.innerHTML = `<div class="letter-tile">${letter}</div><div class="letter-text">`
      + `<p>${news.letter ? `鍵の文字「${letter}」を手に入れた` : `鍵の文字「${letter}」（獲得済み）`}</p>`
      + `<p class="letter-row">${row}</p></div>`;
    box.hidden = false;
    box.classList.remove("on");
    setTimeout(() => {
      if (box.hidden) return;
      box.classList.add("on");
      if (news.letter) audio.effect("achieve.mp3");
    }, 1500);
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
    state.pausedTotal = 0; // ポーズ (not counted in the play time)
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
    const passed = { stack: speedStackText(state.game.stack), answer: pretty(speed.answer) };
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
      newYearCheck(error);
      game.over = null; // a 0除算 is a mistake like any other here
      audio.effect("error.mp3");
      rememberFormula();
      setFormula("");
      log(`入力エラー：${pretty(formula.trim())}　${withCardLooks(error.message)}`, "bad");
      state.errorHint = `${withCardLooks(error.message)}（${touchScreen ? "↶" : "↑"}で復元）`;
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
    tracker.speedMadeTen(result.source, result); // びっくりするほど5・そうさせてもらってます
    gatherPrimes(game, result.used);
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
    log(`10を作りました: ${pretty(result.source)} = 10（+${earned}P）`, "good");
    if (narrowScreen()) { // on a phone the paper would cover the new cards: a short label instead
      const rack = $("rack").getBoundingClientRect();
      C.floatLabel(`${pretty(result.source)}=10　+${earned}P`, rack.left + 12, rack.top + 4,
                   allClear ? COLORS.GOLD : COLORS.MINT);
      newSpeedStack();
      return;
    }
    showStage();
    $("stage-formula").textContent = "";
    stageAddChar(pretty(result.source));
    const equal = stageAddChar("=10");
    for (const [title, points] of game.lastAwards) stageAddLine(`${awardLabel(title)}+${points * multiplier}`);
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
    $("save-status").textContent = "スピードモードをやめました（記録はしていません）";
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
      chip.textContent = `${awardLabel(title)} ×${count}`;
      awards.append(chip);
    }
    const highlight = $("result-highlight");
    highlight.textContent = "";
    if (game.highlight) {
      highlight.append(`${pretty(game.highlight.expression)} = ${game.target}`);
      const note = document.createElement("small");
      note.textContent = `このゲームのハイライト（${awardLabel(game.highlight.awards.join(" / ")) || "芸術点なし"}）`;
      highlight.append(note);
    }
    setResultMode("result");
    $("result-command").hidden = true;
    // ちなみに…: a 10 for each stack passed, and for the one left when the time ran out.
    const lines = speed.passed.map(({ stack, answer }) => `パス：${stack} → ${answer} = 10`);
    if (game.stack.length) lines.push(`最後：${speedStackText(game.stack)} → ${pretty(speed.answer)} = 10`);
    $("result-trivia").hidden = !lines.length;
    $("result-trivia-text").textContent = lines.join("\n");
    $("result-bests").textContent = [beaten && best ? `自己ベスト更新！（前回 ${best}P）` : beaten ? "初記録！" : "",
                                     saved ? "" : "このブラウザでは記録を保存できませんでした"].filter(Boolean).join("　");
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

  // ----- the tutorial (run_tutorial), and a boss's guide (Γ's), played the same way -----
  const TUTORIAL = C.CONTENT.tutorial;
  // The page's own: the first step split in two (clicking the cards / the keys; wording.js).
  const MAKE10_TUTORIAL = { name: "チュートリアル1", steps: C.webTutorialSteps(TUTORIAL.steps), target: 10 };
  // 三の神殿's guide: Γ's cards, its chart and ÷√π, with Γ's keys under the board; 一問一答's music.
  const GAMMA_TUTORIAL = {
    name: "Γ 戦の手引き", steps: C.GAMMA_GUIDE.steps, target: 30,
    setUp() {
      openArena({ freeRootPi: true }); // ÷√π is free, as in the fight (closed again on leaving)
      $("boss-bottom").hidden = false;
      $("boss-life").hidden = true;
      renderGammaKeys();
    },
    finish() {
      leaveGuide();
      jingle("quiz_clear.mp3");
      showInfo("Γ 戦の手引き 完了！", C.GAMMA_GUIDE.summary.map((line) => ["p", line]),
               [["主に挑む", "gold", () => startBoss("3")], ["神殿へ戻る", "mint", () => showPilgrimage("3")]]);
    },
    // A step that shows one of Γ's blows on a card, and gives the item for it (解毒薬).
    async demo({ strike, item }) {
      const game = state.game;
      game.inventory = [{ ...C.bossItem(item) }];
      $("items").hidden = false;
      renderItems();
      const card = game.stack.find((each) => each.symbol === strike);
      setBusy(true);
      await sleep(900);
      if (state.game !== game) return;
      const element = () => $("rack").querySelector(`.card[data-id="${card.id}"]`);
      audio.effect("boss_attack_charge.mp3");
      const until = performance.now() + BOSS_CHARGE_MS;
      let on = false;
      for (let gap = 140; performance.now() < until; gap = Math.max(50, gap * 0.72)) {
        on = !on;
        element()?.classList.toggle("charge-lit", on);
        await sleep(gap);
      }
      element()?.classList.remove("charge-lit");
      if (state.game !== game) return;
      card.from = card.symbol;
      card.symbol = "Γ";
      audio.effect("boss_attack_impact.mp3");
      state.kick = 1.4;
      VIEWS.gamma.hit([{ card, from: card.from }]);
      log(`Γ の攻撃：${cardLabel(card.from)} が Γ に変わった`, "bad");
      setBusy(false);
      updatePreview();
      $("formula").focus();
    },
    quit() {
      leaveGuide();
      audio.stopMusic();
      showPilgrimage("3");
      $("temple-status").textContent = "手引きを中断しました。「手引きを見る」からいつでも見直せます。";
    },
  };
  // チュートリアル2 (wording.js): the special operators, straight after チュートリアル1 or on its own.
  const SPECIAL_TUTORIAL = {
    name: "チュートリアル2", steps: C.SPECIAL_TUTORIAL.steps, target: 10,
    finish() {
      jingle("quiz_clear.mp3");
      profile.special_tutorial = C.localTime(new Date()); // (the title's 「1・2 クリア済み」)
      C.saveProfile(storage, profile);
      if (tutorial1Done()) tracker.tutorialCleared(); // はじめの一歩: both tutorials
      state.game = null;
      tutorial = MAKE10_TUTORIAL;
      // Not sent back to the title: on into the game (持ち主).
      showInfo("チュートリアル2 完了！", C.SPECIAL_TUTORIAL.summary.map((line) => ["p", withKeys(line)]),
               [["ゲームスタート！", "gold", startAfterTutorial], ["タイトルへ", "mint", toTitleScreen]]);
    },
  };
  // チュートリアル1 cleared: its own mark (はじめの一歩 now asks for both; whoever got it before, with the one
  // tutorial there was, has cleared チュートリアル1).
  const tutorial1Done = () => Boolean(profile.tutorial1 || profile.unlocked.tutorial);
  // After a tutorial, the game: on the difficulty chosen when the first play asked for the tutorial, else Easy.
  let tutorialThen = "easy";
  function startAfterTutorial() {
    const key = tutorialThen;
    tutorialThen = "easy";
    startGame(key, []);
  }
  let tutorial = MAKE10_TUTORIAL; // the one being played
  function toTitleScreen() {
    renderTitle();
    show("title-screen");
  }

  // 「0 チュートリアル」: which one (チュートリアル1 goes on to 2 at its end, and may be left there).
  function chooseTutorial() {
    const done = tutorial1Done(), special = Boolean(profile.special_tutorial);
    showInfo("チュートリアル", [
      ["p", "チュートリアル1では基本の遊び方を、チュートリアル2では特殊演算子（^ ! √ log '）の使い方を、実際に10を作りながら覚えられます。"],
      ["p", "チュートリアル1を終えると、そのまま続けてチュートリアル2に進めます。"],
    ], [[`1　基本の遊び方${tutorial1Done() ? "　✓" : ""}`, "gold", () => startTutorial()],
        [`2　特殊演算子${special ? "　✓" : ""}`, done ? "gold" : "mint", () => startSpecialTutorial("easy")],
        ["戻る", "mint", toTitleScreen]]);
  }

  // The first play (no game played, the tutorial not done, not asked before): before the game starts, a popup
  // asks whether to play the tutorial first or skip it (持ち主, 2026-12-30: asked here, not in the middle of a game,
  // which would spoil its pace). Asked once.
  let afterWelcome = null;
  function offerTutorialFirst(key, start) {
    if (profile.plays > 0 || tutorial1Done() || profile.tutorial_offered) return start();
    afterWelcome = start;
    tutorialThen = key;
    $("first-play").hidden = false;
    $("first-play-start").focus();
  }
  function closeFirstPlay() {
    const start = afterWelcome;
    afterWelcome = null;
    welcomeDismissed = true;
    $("first-play").hidden = true;
    profile.tutorial_offered = true;
    C.saveProfile(storage, profile);
    return start;
  }

  // The title's 「CreaTENへようこそ！」: for whoever has neither played nor done the tutorial, as before; and for
  // whoever played with the one tutorial there was, once, the news of チュートリアル2 (持ち主, 2026-12-30).
  const WELCOME_NEW = {
    lines: ["はじめてのプレイですね。実際に10を作りながら、最低限の遊び方を覚えられるチュートリアルがあります。"],
    note: "チュートリアルは、あとから難易度の一覧の「0 チュートリアル」でもいつでも遊べます",
    start: "チュートリアルをはじめる", skip: "スキップ",
  };
  const WELCOME_SPECIAL = {
    lines: ["特殊演算子に関するチュートリアルを作りました。もう分かってるよという人もぜひ、復習と思って見てみてください。新たな使い方が見つかるかもしれません。"],
    note: "", start: "チュートリアル2をはじめる", skip: "閉じる",
  };
  // The news is for whoever played before チュートリアル2 came (decided once, the first time this version reads
  // the save: "due", then "seen" once closed; "none" for a newcomer, who meets both tutorials in their turn).
  function welcomeKind() {
    if (profile.special_tutorial_notice === undefined) {
      profile.special_tutorial_notice = profile.plays > 0 || profile.unlocked.tutorial ? "due" : "none";
      C.saveProfile(storage, profile);
    }
    if (profile.plays === 0 && !tutorial1Done() && !profile.tutorial_offered && !welcomeDismissed) return WELCOME_NEW;
    if (profile.special_tutorial_notice === "due" && !profile.special_tutorial) return WELCOME_SPECIAL;
    return null;
  }
  function renderWelcome() {
    const kind = welcomeKind();
    $("welcome").hidden = !kind;
    if (!kind) return;
    $("welcome-text").replaceChildren(...kind.lines.map((line) => Object.assign(document.createElement("p"), { textContent: line })));
    $("welcome-note").textContent = kind.note;
    $("welcome-note").hidden = !kind.note;
    $("welcome-start").textContent = kind.start;
    $("welcome-skip").textContent = kind.skip;
  }
  function closeWelcome() {
    const kind = welcomeKind();
    if (kind === WELCOME_SPECIAL) profile.special_tutorial_notice = "seen"; // (not shown again)
    else profile.tutorial_offered = true; // (the first play does not ask again)
    welcomeDismissed = true;
    C.saveProfile(storage, profile);
    $("welcome").hidden = true;
    return kind;
  }

  function startTutorial(then = "easy") {
    welcomeDismissed = true;
    tutorialThen = then;
    tutorial = MAKE10_TUTORIAL;
    audio.musicWithIntro("microbot_intro.mp3", "microbot_loop.mp3"); // 一問一答's music (Γ's guide's too)
    tutorialStep(0);
  }
  function startSpecialTutorial(then = null) { // then: the difficulty to play after (null: as chosen before)
    welcomeDismissed = true;
    if (then) tutorialThen = then;
    tutorial = SPECIAL_TUTORIAL;
    audio.musicWithIntro("microbot_intro.mp3", "microbot_loop.mp3");
    tutorialStep(0);
  }

  // Γ's guide: shown before the first fight at 三の神殿, and whenever 「手引きを見る」 is pressed.
  function startGammaGuide() {
    tutorial = GAMMA_TUTORIAL;
    C.temple(profile, "3").tutorial = true; // seen (finished or not): the next 主に挑む goes straight to the fight
    C.saveProfile(storage, profile);
    audio.musicWithIntro("microbot_intro.mp3", "microbot_loop.mp3");
    tutorialStep(0);
  }
  function leaveGuide() {
    state.game = null;
    state.etaGuide = null;
    closeArena();
    tutorial = MAKE10_TUTORIAL;
  }

  // 八の神殿's guide: choosing the card Η inserts (Tab, a click), with inserts every four bars (no music to keep
  // time with: 一問一答's, as Γ's guide). Only a ×, or a card while there is room, is inserted.
  const ETA_TUTORIAL = {
    name: "Η 戦の手引き", steps: C.ETA_GUIDE.steps, target: 80,
    setUp() {
      openArena({});
      $("boss-bottom").hidden = false;
      $("boss-life").hidden = true;
      const game = state.game;
      const kind = C.insertKind({ game, random: Math.random, frenzy: false, def: C.BOSSES["8"] });
      kind.choices = state.practice.step.choices.map((symbol) => (symbol === "S" ? { symbol, shop: true } : { symbol }));
      kind.selected = 0;
      const shop = state.practice.step.sShop;
      if (shop) { // S's step: the points given, and the item slots
        game.points = shop.points;
        document.querySelector(".points-line").hidden = false;
        $("items").hidden = false;
        setPoints(game.points);
        renderItems();
      }
      state.etaGuide = { kind, practice: state.practice, over: false };
      renderEtaOptions();
      etaGuideBeat(state.etaGuide);
    },
    finish() {
      leaveGuide();
      jingle("quiz_clear.mp3");
      showInfo("Η 戦の手引き 完了！", C.ETA_GUIDE.summary.map((line) => ["p", line]),
               [["主に挑む", "gold", () => startBoss("8")], ["神殿へ戻る", "mint", () => showPilgrimage("8")]]);
    },
    quit() {
      leaveGuide();
      audio.stopMusic();
      showPilgrimage("8");
      $("temple-status").textContent = "手引きを中断しました。「手引きを見る」からいつでも見直せます。";
    },
  };
  function etaGuideBeat(guide) {
    const started = performance.now();
    let done = 0;
    const button = $("draw-button");
    const want = guide.practice.step.want;
    const tick = () => {
      if (state.etaGuide !== guide || state.practice !== guide.practice || !state.game) {
        button.classList.remove("eta-warn");
        return;
      }
      if (guide.practice.solved) guide.over = true;
      const t = (performance.now() - started) / 1000;
      const left = (done + 1) * C.ETA.every - t;
      const warning = left <= C.ETA.warn && left > 0 && !guide.over;
      button.classList.toggle("eta-warn", warning && etaBlink(C.ETA.warn - left));
      if (warning && guide.charged !== done) {
        guide.charged = done;
        audio.effect("boss_attack_charge.mp3");
      }
      etaFrame(guide.over ? C.ETA.every : left);
      if (t >= (done + 1) * C.ETA.every) {
        done += 1;
        const game = state.game;
        const kind = guide.kind;
        const symbol = kind.choices[kind.selected].symbol;
        const shopping = state.scene === "shop" || state.shop;
        if (!guide.over && !state.busy && !shopping && symbol === "S" && !guide.free) { // S: the step's shop
          audio.effect("boss_attack_impact.mp3");
          bossFlash("8");
          guide.over = true;
          kind.selected = 0;
          renderEtaOptions();
          log("S が挿入されました。カードの代わりに、ショップが開きます");
          const practice = guide.practice;
          tutorialShop(practice.step.sShop).then(() => {
            if (state.etaGuide !== guide) return;
            guide.over = false; // no item bought: S again. Bought: the inserts go on (as in the fight, to make
            if (practice.shopDone) { // 80 in a hurry), from the same choices (an S now opens nothing)
              guide.free = true;
              etaGuideDeal(guide);
              renderEtaOptions();
            }
          });
        } else if (!guide.over && !state.busy && !shopping && symbol === "S") { // S once its shop has been: nothing comes
          audio.effect("boss_attack_impact.mp3");
          bossFlash("8");
          etaGuideDeal(guide);
          renderEtaOptions();
        } else if (!guide.over && !state.busy && !shopping && symbol !== "S"
                   && (guide.free ? game.stack.length < game.limit : symbol === want || game.stack.length < game.limit - 1)) {
          const card = { id: game.nextId++, symbol, inserted: true };
          game.stack.push(card);
          audio.effect("boss_attack_impact.mp3");
          bossFlash("8");
          etaGuideDeal(guide);
          renderStack();
          renderEtaOptions();
          updatePreview();
          flyIn([card], $("eta-options").querySelector(".eta-cards"));
          if (guide.free) {
            // (no word: as in the fight)
          } else if (symbol === want) { // the inserts go on, as in the fight (practice in making 80 in a hurry)
            guide.free = true;
            log(`${cardLabel(want)} が挿入されました。${guide.practice.step.then}`, "good");
          } else log(`${cardLabel(symbol)} が挿入されました。候補を ${cardLabel(want)} に変えて、次の挿入を待ちましょう`);
        }
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
  // The guide's choices after an insert: always the step's own (−, ×, 5; 7, S, +: 2026-12-25), one chosen at random.
  function etaGuideDeal(guide) {
    const kind = guide.kind;
    kind.choices = guide.practice.step.choices.map((symbol) => (symbol === "S" ? { symbol, shop: true } : { symbol }));
    kind.selected = Math.floor(Math.random() * kind.choices.length);
  }
  function startEtaGuide() {
    tutorial = ETA_TUTORIAL;
    C.temple(profile, "8").tutorial = true; // seen (finished or not): the next 主に挑む goes straight to the fight
    C.saveProfile(storage, profile);
    audio.musicWithIntro("microbot_intro.mp3", "microbot_loop.mp3");
    tutorialStep(0);
  }
  // The bosses with a guide (shown before the first fight at their temple, and by 「手引きを見る」).
  const GUIDES = { 3: () => startGammaGuide(), 8: () => startEtaGuide() };
  const startGuide = (digit) => GUIDES[digit]();

  function tutorialStep(index) {
    const step = tutorial.steps[index];
    state.practice = { index, step, drawn: false };
    const game = startPractice("tutorial", step.symbols, 10);
    game.target = tutorial.target;
    if (tutorial.setUp) tutorial.setUp();
    const total = tutorial.steps.length;
    $("mode-label").textContent = `${tutorial.name} ${index + 1}/${total}：${step.title}`;
    $("draw-info").textContent = tutorial.name;
    log(step.title, "heading");
    for (const line of step.lines) log(withKeys(line));
    $("log").scrollTop = 0; // the instructions are read from the top
    if (step.shop) { // the points given for the step, and the item slots (a game's own)
      game.points = step.shop.points;
      document.querySelector(".points-line").hidden = false;
      $("items").hidden = false;
      setPoints(game.points);
      renderItems();
    }
    updatePreview();
    if (step.demo && tutorial.demo) tutorial.demo(step.demo);
  }

  // A shop step of the tutorial: 「次をドロー」 opens its shop (the items not bought yet), then tells what next.
  // (shop: the step's; Η's guide gives its own, opened by S.)
  async function tutorialShop(shop = state.practice.step.shop) {
    const practice = state.practice;
    const game = state.game;
    const onStack = { wild_number: C.WILD_NUMBER, root_operator: "√" };
    const bought = (key) => (key === "unleashed_number" ? game.numbersUnleashed : key === "unleashed_operator" ? game.operatorsUnleashed
      : game.inventory.some((held) => held.key === key) || game.stack.some((card) => card.symbol === onStack[key]));
    const offers = shop.offers.filter((key) => !(shop.clear && bought(key))).map((key) => C.ITEM_BY_KEY[key]);
    const wanted = () => (shop.want || []).some(bought); // the items the step is made for (any one of them)
    await runShop(offers);
    if (state.game !== game || state.practice !== practice) return;
    if (shop.clear && game.clearResult) {
      practice.shopDone = true;
      return tutorialClear(practice.step);
    }
    const [done, not] = practice.step.afterShop;
    const lines = shop.clear ? (game.numbersUnleashed || game.operatorsUnleashed ? done : not) : wanted() ? done : not;
    if (!shop.clear && wanted()) practice.shopDone = true;
    for (const line of lines) log(withKeys(line), "good");
    if (lines === done && practice.step.explain) { // what was bought, and that only
      for (const key of shop.want.filter(bought)) log(withKeys(practice.step.explain[key]), "good");
    }
    updatePreview();
  }

  // Both 解き放たれた○○ bought in the tutorial: what a clear looks like, then a 10 with the wild cards.
  async function tutorialClear(step) {
    const game = state.game;
    audio.effect("Allclear.mp3");
    showStage();
    state.stagePhase = "result";
    const stamp = stageNote("GAME CLEAR！", "stage-stamp wide");
    await sleep(260);
    if (state.game !== game) return;
    $("stage").classList.add("shake");
    setTimeout(() => $("stage").classList.remove("shake"), 400);
    if (FX.particles) state.flash = 1;
    state.kick = 1.6;
    const box = stamp.getBoundingClientRect();
    burstAt(box.left + box.width / 2, box.top + box.height / 2, 44, 1.3);
    stageNote("数字と演算子を解き放ちました！", "award");
    for (const line of step.cleared) {
      log(withKeys(line), "good");
      stageNote(line);
    }
    updatePreview();
  }

  function practiceDraw() {
    const practice = state.practice;
    const game = state.game;
    if (state.mode === "temple") return templeDraw();
    if (state.mode === "tutorial" && practice.step.shop && !practice.shopDone) {
      tutorialShop();
      return;
    }
    if (state.mode === "tutorial" && practice.step.draw && !practice.drawn) {
      practice.drawn = true;
      const card = game.addStackItem(practice.step.draw);
      audio.effect("draw.mp3");
      $("draw-info").textContent = `ドロー：${cardLabel(card.symbol)}`;
      const fresh = renderStack();
      flyIn(fresh, $("draw-button")); // the draw button is the deck
      log(`${cardLabel(card.symbol)} を引きました！ これで10が作れるはずです。`, "good");
      updatePreview();
      return;
    }
    log(state.mode === "tutorial" && practice.step.draw
      ? "式を入力してください。このステップでは、もうドローは必要ありません。" : "式を入力してください");
  }

  async function practiceSubmit(formula) {
    const game = state.game;
    const practice = state.practice;
    if (state.mode === "temple") return templeSubmit(formula);
    const before = game.stack.slice();
    // A step learnt by one way of writing (the cards, or the keys): the other way is turned back kindly.
    const via = state.mode === "tutorial" ? practice.step.via : null;
    if (via) {
      const needed = C.consumedSymbols(formula).length;
      const clicked = state.picks.size;
      if (via === "cards" ? clicked < needed : clicked > 0) {
        audio.effect("error.mp3");
        setFormula("");
        log(practice.step.viaHint, "bad");
        updatePreview();
        return;
      }
    }
    // The clear step: its 10 comes after both 解き放たれた○○ (with only the numbers, two wild digits are 10).
    if (state.mode === "tutorial" && practice.step.shop && practice.step.shop.clear && !game.clearResult) {
      audio.effect("error.mp3");
      setFormula("");
      log(practice.step.beforeClear, "bad");
      updatePreview();
      return;
    }
    let result;
    try {
      result = game.submit(formula, new Set(state.picks.keys()),
                           { requireAll: state.mode === "quiz" || (state.mode === "tutorial" && Boolean(practice.step.requireAll)) });
    } catch (error) {
      if (!(error instanceof C.ExpressionError)) throw error;
      game.over = null; // 0除算 included: practice never ends by mistake
      audio.effect("error.mp3");
      rememberFormula();
      setFormula("");
      log(`${state.mode === "quiz" ? "不正解" : "入力エラー"}: ${withCardLooks(error.message)}`, "bad");
      const missing = /「(.+?)」が足りません/.exec(error.message);
      if (state.mode === "tutorial" && missing && !/^\d$/.test(missing[1]) && practice.step.draw && !practice.drawn) {
        for (const line of practice.step.missing) log(withKeys(line));
      }
      state.errorHint = `${withCardLooks(error.message)}（${touchScreen ? "↶" : "↑"}で復元）`;
      updatePreview();
      return;
    }
    setFormula("");
    state.recall = null;
    setBusy(true);
    const positions = flightsOf(result, before);
    await celebrate(result.source, positions, [], 0, 0, 1, { points: false });
    setBusy(false);
    renderStack();
    if (state.mode === "tutorial") {
      practice.solved = true; // (Η's guide stops its inserts)
      // トリセツ読まない派 (hidden): Η's guide, its first step, 80 made with none of the cards it began with.
      if (tutorial === ETA_TUTORIAL && practice.index === 0) {
        const left = new Set(game.stack.map((card) => card.id));
        const used = before.filter((card) => !left.has(card.id));
        if (used.length && used.every((card) => card.inserted)) tracker.unlockOutsideGame("manual_unread");
      }
      // What was learnt: under the formula on the paper (and in the messages, which a phone shows).
      $("log").textContent = "";
      log("正解！", "heading");
      log(`${pretty(result.source)} = ${result.target}`, "formula-line");
      for (const line of practice.step.after) log(line);
      stageNote("正解！", "stage-heading");
      for (const line of practice.step.after) stageNote(line);
      const last = practice.index + 1 >= tutorial.steps.length;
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
    stageAppend(line);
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

  // A jingle at the end (clear, game over): the music stops and it plays as a sound at the music's
  // volume, so leaving the result at once (タイトルへ, もう一度) does not cut it off (as 一問一答's).
  function jingle(file) {
    audio.stopMusic();
    return audio.effect(file, { level: audio.bgmLevel(file) });
  }

  function finishTutorial() {
    if (tutorial.finish) return tutorial.finish();
    jingle("quiz_clear.mp3"); // 一問一答's jingle
    profile.tutorial1 = C.localTime(new Date());
    C.saveProfile(storage, profile);
    if (profile.special_tutorial) tracker.tutorialCleared(); // はじめの一歩: both tutorials
    state.game = null;
    // Straight on to チュートリアル2 (the special operators), or into the game, or the title.
    showInfo("チュートリアル1 完了！", [...C.webTutorialSummary(TUTORIAL.summary).map((line) => ["p", withKeys(line)]),
      ["p", "続けてチュートリアル2で、特殊演算子の使い方も覚えられます。"]],
    [["チュートリアル2へ", "gold", () => startSpecialTutorial()], ["ゲームスタート！", "mint", startAfterTutorial],
     ["タイトルへ", "mint", toTitleScreen]]);
  }

  // ---------- ポーズ: the board hidden (no thinking over the stack), the clock and the music stopped ----------
  function openPause() {
    const game = state.game;
    if (!game || state.mode !== "game" || state.busy || state.shop || state.paused || state.ending) return;
    const now = performance.now();
    state.paused = { at: now, away: awayTime() };
    state.clock.pause(now);
    audio.pauseMusic(); // (Ε keeps time with its music: it waits too)
    endScratch();
    closeWildMenu();
    renderPauseStats(game);
    renderSettings();
    $("pause-screen").hidden = false;
    $("pause-resume").focus();
  }

  function closePause() {
    const paused = state.paused;
    if (!paused) return;
    const now = performance.now();
    const length = now - paused.at;
    state.pausedTotal = (state.pausedTotal || 0) + length - (awayTime() - paused.away);
    state.paused = null;
    $("pause-screen").hidden = true;
    // The messages held for a while (打ち出の小槌, ちなみに…) keep the time they had left.
    for (const line of $("log").children) if (line.dataset.until) line.dataset.until = String(Number(line.dataset.until) + length);
    audio.resumeMusic();
    if (state.game) {
      resumeClock();
      $("formula").focus();
    }
  }

  // What the pause screen tells: this game so far.
  function renderPauseStats(game) {
    const boss = state.boss;
    $("pause-mode").textContent = boss ? `${boss.def.title} ${boss.def.upper}（${boss.def.name}）` : `Make10モード・難易度: ${game.difficulty.name}`;
    const seconds = playSeconds();
    const minutes = Math.floor(seconds / 60);
    const rows = [
      ["プレイ時間", minutes ? `${minutes}分${Math.floor(seconds % 60)}秒` : `${Math.floor(seconds)}秒`],
      ["ドロー回数", `${game.score}回`],
      [`${game.target}を作った回数`, `${game.makes}回`],
      ["獲得ポイント", `${game.totalPoints}P`],
      ["使ったアイテム", `${game.itemsUsed || 0}個`],
    ];
    if (boss) rows.push([`${boss.def.upper} の残り体力`, `${Math.max(0, Math.ceil(boss.hp - 1e-9))} / ${boss.def.hp}`]);
    const list = $("pause-stats");
    list.textContent = "";
    for (const [label, value] of rows) {
      const dt = document.createElement("dt");
      dt.textContent = label;
      const dd = document.createElement("dd");
      dd.textContent = value;
      list.append(dt, dd);
    }
  }

  // ギブアップ / やめる.
  function giveUp() {
    if (state.mode === "game") return endGame("give_up");
    if (state.mode === "temple") return leaveTemple(state.practice.temple, state.practice.trial);
    if (state.mode === "speed") return quitSpeed();
    if (state.mode === "tutorial") {
      if (tutorial.quit) return tutorial.quit();
      audio.stopMusic();
      state.game = null;
      renderTitle();
      show("title-screen");
      tutorial = MAKE10_TUTORIAL;
      $("save-status").textContent = "チュートリアルを中断しました。難易度の一覧の「0 チュートリアル」からいつでも再開できます。";
      return;
    }
    jingle("gameover.mp3");
    log(`${state.practice.problem.title}をギブアップしました`, "bad");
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
    renderKeys();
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
    log("すべてのカードを使って10を作ってください");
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
  // 巡礼モード: told as little as possible. Its tab is there from the start, as 「？？？」 until the mode
  // opens, with one page: the four keys (hinted vaguely, not where they are). What the mode is (the first
  // page) is told only once the door has opened.
  function pilgrimageManual() {
    const open = pilgrimageOpen();
    const pages = [
      { title: "巡礼", link: null, figure: [], lines: [
        "十の神殿には、それぞれ主が棲む。",
        "約束の理を示した者だけが、主の前に立つことができる。",
        "主は、自らの数を求める。その数を作れば、刃は主に届く。",
        "主の業は、その名が語る。",
        "力尽きても、愛した数字が残っていれば、再び立ち上がれる。",
        "すべての主を退けたとき、神域への扉が開く。",
      ] },
      { title: "四つの鍵", link: null, figure: [], lines: [
        "扉を開くには、四柱の神に認められ、四つの神託を受けよ。",
        "",
        "一つは幾度も栄光を掴みし誉れある者に。",
        "二つは数多の難問を解き明かせし知恵ある者に。",
        "三つは万斛の功績を積みし偉大なる者に。",
        "四つは一瀉千里に事を成し遂げし機敏なる者に。",
        "",
        "神託を紡ぎ、命を下すべき場にて詠唱せよ。",
        "その場は、初めより汝の眼前にある。",
      ] },
      // How prime stacks come and go, told vaguely (a draft of 2026-12-26, to be rewritten by the owner): won by
      // ●愛好家！ / ○○収集家！ with no wild card among them, one more at a Make10 clear (the card used most), spent
      // on a temple's 約束の理 and on a continue (the temple's digit).
      { title: "プライムスタック", link: null, figure: [], lines: [
        "ひとつの数字を愛し、ひとつの演算子を集めたとき、その証が刻まれる。",
        "ただし、姿を変える札に頼った愛は、証とならない。",
        "長き旅を終えたとき、最も多く手にした札もまた、証となる。",
        "",
        "証は、神殿にて約束の理を示すために捧げられる。捧げた証は戻らない。",
        "力尽きたときは、その神殿の数字の証をひとつ捧げれば、再び立ち上がれる。",
      ] },
    ];
    return { key: "pilgrimage", title: open ? "巡礼" : "？？？", pages: open ? pages : [pages[1]] }; // (closed: the keys only)
  }
  const pilgrimageOpen = () => Boolean(profile.pilgrimage && profile.pilgrimage.open) || DEV_BOSS;

  const manualPlace = { tab: 0, page: 0 };

  function showManual() {
    // with the keys as they are set now
    MANUAL = [...C.CONTENT.manual, speedManual(), pilgrimageManual()];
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
            setCardFace(card, symbol);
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
    const items = C.PAGE_CATALOG.map((entry, index) => [entry, index])
      .sort(([a, i], [b, j]) => a.price - b.price || i - j).map(([entry]) => entry);
    items.forEach((entry, index) => {
      const row = document.createElement("tr");
      for (const [className, text] of [["", `${index + 1}.`], ["name", entry.name], ["price", `${entry.price}P`],
                                       ["", describe(entry)]]) {
        const cell = document.createElement("td");
        if (className) cell.className = className;
        cell.textContent = text;
        row.append(cell);
      }
      table.append(row);
    });
    const body = [["table", table]];
    for (const line of [...C.CONTENT.itemNotes, "", ...C.WEB_ITEM_NOTES]) {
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
  const achievementView = { tab: "normal", mode: "all", sort: "default", show: "all" };
  const ACHIEVEMENT_FILTERS = [["achievement-tab", "tab"], ["achievement-mode", "mode"], ["achievement-sort", "sort"],
                               ["achievement-show", "show"]];

  function showAchievements() {
    renderKeys();
    renderAchievements();
    show("achievements-screen");
  }

  function renderAchievements() {
    // The 巡礼 filter is 「？？？」 until the mode is open.
    $("achievement-mode").querySelector('[data-value="pilgrimage"]').textContent = pilgrimageOpen() ? "巡礼" : "？？？";
    const inTab = C.achievementView(tracker.rows(), { tab: achievementView.tab, mode: achievementView.mode });
    const done = inTab.filter(([, when]) => when).length;
    $("achievement-count").textContent = `${done} / ${inTab.length} 達成`;
    $("achievement-note").textContent = achievementView.tab === "hidden"
      ? "隠し実績：達成するまで条件は秘密。ヒントを頼りに探してください。" : "";
    for (const [id, key] of ACHIEVEMENT_FILTERS) {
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
      rarity.textContent = entry.masked ? "？" : entry.rarity;
      rarity.style.color = entry.masked ? "#c9c4b0" : RARITY_COLOR[entry.rarity];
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
      else add("p", kind === "formula" ? "formula" : kind === "note" ? "note-line" : "", kind === "formula" ? text : awardLabel(text));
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
  // The time played: not while the page was away, nor while paused (ポーズ; its away time is not counted twice).
  const playSeconds = () => (performance.now() - state.started - (awayTime() - state.awayAtStart) - (state.pausedTotal || 0)) / 1000;

  // ---------- wiring ----------
  function setUp() {
    C.configureMath({ lazy: true }); // too big is fine when it disappears (1^1000, (200!)'); the window version stays strict
    keepArenaClean(); // before anything is drawn into the boss's parts of the page
    buildKeypad();
    for (const type of ["blur", "focus"]) window.addEventListener(type, () => setTimeout(markActive, 0));
    document.addEventListener("visibilitychange", markActive);
    markActive();
    for (const prefix of ["", "pause-"]) {
      for (const channel of ["bgm", "se"]) {
        $(`${prefix}${channel}-volume`).addEventListener("input", (event) => setVolume(channel, event.target, false));
        $(`${prefix}${channel}-volume`).addEventListener("change", (event) => setVolume(channel, event.target));
      }
      $(`${prefix}shop-taps`).addEventListener("change", (event) => {
        config.shop_taps = Number(event.target.value);
        C.saveConfig(storage, config);
        renderSettings();
        if (state.shop) renderShop();
      });
      $(`${prefix}item-taps`).addEventListener("change", (event) => {
        config.item_taps = Number(event.target.value);
        C.saveConfig(storage, config);
        state.itemAim = null;
        renderSettings();
        if (state.game) renderItems();
      });
      $(`${prefix}shop-wait`).addEventListener("change", (event) => {
        config.shop_purchase_wait = event.target.checked;
        C.saveConfig(storage, config);
        renderSettings();
      });
    }
    $("make10-music").addEventListener("change", chooseMusic);
    $("export-save").addEventListener("click", exportSave);
    $("import-save").addEventListener("click", () => $("import-file").click());
    $("import-file").addEventListener("change", (event) => {
      const [file] = event.target.files;
      if (file) importSave(file);
      event.target.value = "";
    });
    $("draw-button").addEventListener("click", () => ($("formula").value.trim() ? submitFormula() : drawCard()));
    $("give-up").addEventListener("click", () => state.game && !state.busy && !state.shop
      && (state.mode === "game" ? openPause() : giveUp()));
    $("pause-resume").addEventListener("click", () => closePause());
    $("pause-give-up").addEventListener("click", () => {
      closePause();
      giveUp();
    });
    // While paused, the keys are the pause screen's only (nothing reaches the game): Enter or Esc goes on.
    // On its settings the keys do their usual work there (← → on a volume, Space on the check).
    window.addEventListener("keydown", (event) => {
      if (!state.paused) return;
      const setting = event.target.closest && event.target.closest(".pause-settings");
      if (!setting || event.key === "Enter" || event.key === "Escape") event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat && (event.key === "Enter" || event.key === "Escape")) closePause();
    }, { capture: true });
    $("clear-button").addEventListener("click", clearFormula);
    $("open-achievements").addEventListener("click", showAchievements);
    $("open-records").addEventListener("click", showRecords);
    for (const [id, key] of ACHIEVEMENT_FILTERS) {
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
    $("show-shop-lock").checked = config.show_shop_lock === true;
    $("show-shop-lock").addEventListener("change", () => {
      config.show_shop_lock = $("show-shop-lock").checked;
      C.saveConfig(storage, config);
    });
    // Pages: Enter on the result starts the same difficulty again; ← → turn the manual's pages.
    commandFields.title = makeCommandField("title-command-input", "title-command", titleCommand);
    commandFields.result = makeCommandField("result-command-input", "result-command", resultCommand);
    $("free-play").addEventListener("click", () => state.clearChoice && state.clearChoice(true));
    $("boss-continue-yes").addEventListener("click", () => state.bossContinue && state.bossContinue(true));
    $("boss-continue-no").addEventListener("click", () => state.bossContinue && state.bossContinue(false));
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
    $("first-play-start").addEventListener("click", () => {
      const then = tutorialThen;
      closeFirstPlay();
      startTutorial(then);
    });
    $("first-play-skip").addEventListener("click", () => {
      const start = closeFirstPlay();
      if (start) start();
    });
    $("welcome-start").addEventListener("click", () => {
      const kind = closeWelcome();
      if (kind === WELCOME_SPECIAL) startSpecialTutorial("easy");
      else startTutorial();
    });
    $("welcome-skip").addEventListener("click", () => closeWelcome());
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
      const onResult = !$("result-screen").hidden && !state.game && ["game", "speed", "boss"].includes(state.lastMode)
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
      if (state.bossContinue && ["Enter", "Escape", "y", "n"].includes(event.key)) { // the continue prompt
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!event.repeat) state.bossContinue(event.key === "Enter" || event.key === "y");
        return;
      }
      if (state.keyCapture && !$("info-screen").hidden) {
        captureKey(event);
      } else if (state.next && event.key === "Enter" && !$("play-screen").hidden && !state.busy) {
        event.preventDefault();
        event.stopPropagation();
        state.next();
      } else if (state.shop) {
        // 1〜9 choose (the same again buys); Enter buys the one chosen (none: leaves); Esc leaves, or lets go
        // of the one being given a place for.
        const shop = state.shop;
        if (/^[1-9]$/.test(event.key)) selectOffer(Number(event.key) - 1);
        else if (event.key === "Enter" && shop.selected !== null && shop.phase === "buy") buyOffer(shop.selected);
        else if (event.key === "Escape" && shop.phase === "exchange") selectOffer(shop.selected);
        else if (event.key === "Enter" || event.key === "Escape") leaveShop();
        else return;
        event.preventDefault();
      } else if (state.scratch && event.key === "Escape") {
        endScratch();
        event.preventDefault();
        event.stopPropagation();
      }
    }, { capture: true });
    // Η: Tab / Shift+Tab move the choice of the next insert (in its fight and in its guide).
    window.addEventListener("keydown", (event) => {
      if (event.key !== "Tab" || event.ctrlKey || event.metaKey || event.altKey) return;
      const kind = etaChoices();
      if (!kind || $("play-screen").hidden || state.shop || state.paused || state.bossContinue) return;
      event.preventDefault();
      event.stopPropagation();
      kind.cycle(event.shiftKey ? -1 : 1);
      renderEtaOptions();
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
      : state.lastMode === "boss" ? startBoss(state.lastBoss)
      : startGame(state.lastDifficulty || profile.last_difficulty, state.lastCommands || [])));
    $("open-speed").addEventListener("click", () => startSpeed());
    $("open-pilgrimage").addEventListener("click", () => showPilgrimage());
    // 三の神殿: the first 主に挑む plays Γ's guide first (its own button replays it).
    // 三・八の神殿: the first 主に挑む plays the boss's guide first (its own button replays it).
    $("temple-fight").addEventListener("click", () => {
      const digit = pilgrimageView.temple;
      if (!C.temple(profile, digit).opened) startTempleProof(digit); // 理を示す
      else challengeTemple(digit);
    });
    $("temple-guide").addEventListener("click", () => startGuide(pilgrimageView.temple));
    // 開発用: with #boss in the address (opened locally only), a button to fight Β at once (the keys and
    // the temple skipped).
    if (DEV_BOSS) {
      $("open-boss").hidden = false;
      $("open-boss").addEventListener("click", () => startBoss("2"));
      $("open-boss-3").hidden = false;
      $("open-boss-3").addEventListener("click", () => startBoss("3"));
      $("open-boss-5").hidden = false;
      $("open-boss-5").addEventListener("click", () => startBoss("5"));
      $("open-boss-8").hidden = false;
      $("open-boss-8").addEventListener("click", () => startBoss("8"));
      // 約束の理 as a trial (五の神殿): prime stacks of its own, nothing spent or opened, back to the title.
      $("open-temple-trial").hidden = false;
      $("open-temple-trial").addEventListener("click", () => startTempleProof("5", { trial: true }));
    }
    $("open-key-map").addEventListener("click", () => showKeyMap());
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
    // Sound may start only after the player has done something: get it ready at the first touch, and
    // wake it again at any later one (iPhone and iPad let it start only on a tap that ends — touchend or
    // click, not pointerdown — and stop it after a call or when the app was left).
    let preloaded = false;
    const unlock = () => {
      audio.unlock();
      if (!preloaded) {
        preloaded = true;
        audio.preload(EFFECT_FILES);
      }
    };
    for (const type of ["pointerdown", "pointerup", "touchend", "click", "keydown"]) {
      window.addEventListener(type, unlock, { capture: true, passive: true });
    }
    state.backdrop = new C.Backdrop($("backdrop"));
    state.particles = new C.Particles($("stage-particles"));
    state.bossParticles = new C.Particles($("boss-particles"));
    state.resultParticles = new C.Particles($("result-particles"));
    requestAnimationFrame(tick);
    renderTitle();
    show("title-screen");
    if (settledUnfinished) $("save-status").textContent = "前回のクリア後の自由プレイが途中で終わっていたので、そこまでの記録を保存しました";
  }

  setUp();
  // For the automatic browser checks only (index.html#test opened from a folder or this computer):
  // lets them set up a game state. Never on the published site.
  if (location.hash.startsWith("#test") && LOCAL) {
    window.CreaTEN.testState = state;
    window.CreaTEN.testRefresh = () => afterChange();
    window.CreaTEN.testAudio = audio;
    window.CreaTEN.testGammaGuide = () => startGammaGuide();
    window.CreaTEN.testEtaGuide = () => startEtaGuide();
    window.CreaTEN.testTutorial = (which, step, then = "easy") => { // a tutorial from a step (1: Make10, 2: special)
      tutorial = which === 2 ? SPECIAL_TUTORIAL : MAKE10_TUTORIAL;
      tutorialThen = then;
      tutorialStep(step);
    };
    window.CreaTEN.testShop = (offers = null) => runShop(offers);
    window.CreaTEN.testRenderShop = () => renderShop();
    window.CreaTEN.testProfile = () => profile;
    window.CreaTEN.testPilgrimage = (digit = null) => showPilgrimage(digit);
  }
})();
