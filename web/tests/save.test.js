"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const save = require("../js/save.js");
const { Game } = require("../js/game.js");

class MemoryStorage {
  constructor() {
    this.data = {};
  }
  getItem(key) {
    return key in this.data ? this.data[key] : null;
  }
  setItem(key, value) {
    this.data[key] = String(value);
  }
}

const BROKEN_STORAGE = {
  getItem() {
    throw new Error("blocked");
  },
  setItem() {
    throw new Error("full");
  },
};

function finishedGame(formulaCards, formula, difficulty = "hard") {
  const game = new Game({ difficulty });
  game.stack = [...formulaCards].map((symbol) => ({ id: game.nextId++, symbol }));
  game.score = 12;
  game.submit(formula);
  return game;
}

test("a new player starts with an empty profile, also when storage is unusable", () => {
  assert.equal(save.loadProfile(new MemoryStorage()).plays, 0);
  assert.equal(save.loadProfile(BROKEN_STORAGE).plays, 0);
  assert.equal(save.saveProfile(BROKEN_STORAGE, save.emptyProfile()), false);
  assert.deepEqual(save.loadConfig(BROKEN_STORAGE), { bgm_volume: 50, se_volume: 100, shop_purchase_wait: true, show_shop_lock: false, shop_taps: 2, item_taps: 2, make10_music: "default",
    key_map: {}, key_map_version: 3 });
});

test("a finished game is recorded, and beating a best is reported", () => {
  const storage = new MemoryStorage();
  const profile = save.loadProfile(storage);
  const first = save.makeRecord(finishedGame("7+3", "7+3"), "stack", 61.23, new Date(2026, 11, 7, 1, 2, 3));
  assert.equal(first.time, "2026-12-07T01:02:03");
  assert.equal(first.seconds, 61.2);
  assert.deepEqual(save.recordResult(profile, first), []); // the first game has nothing to beat
  const better = save.makeRecord(finishedGame("123-113", "123-113"), "timeout", 30);
  better.score = 20;
  assert.deepEqual(save.recordResult(profile, better), ["ドロー回数", "累計ポイント"]);
  assert.equal(profile.history.length, 2); // the play count is the tracker's (gameEnded)
  assert.equal(profile.bests.hard.score, 20);
  assert.ok(save.saveProfile(storage, profile));
  assert.deepEqual(save.loadProfile(storage), profile);
});

test("the history keeps the latest 200 games", () => {
  const profile = save.emptyProfile();
  for (let i = 0; i < 205; i++) save.recordResult(profile, { ...save.makeRecord(new Game(), "stack", 1), score: i });
  assert.equal(profile.history.length, 200);
  assert.equal(profile.history[0].score, 5);
  assert.equal(profile.stats.games, 205);
});

test("a save file goes out and comes back unchanged, unknown fields included", () => {
  const profile = save.emptyProfile();
  profile.unlocked = { tutorial: "2026-12-07T00:00:00" };
  profile.future_field = { kept: true };
  const back = save.importProfile(save.exportProfile(profile));
  assert.deepEqual(back, profile);
});

test("files that are not a save are refused with a message", () => {
  assert.throws(() => save.importProfile("not json"), /読めませんでした/);
  assert.throws(() => save.importProfile("[1, 2]"), /形式ではありません/);
  assert.throws(() => save.importProfile('{"name": "something else"}'), /セーブデータではない/);
});

test("an old profile is brought up to date like the Python version does", () => {
  const old = { version: 1, plays: 3, unlocked: { game_clear: "2026-11-01T12:00:00" },
    history: [{ difficulty: "hard", score: 9, makes: 2, total: 4, reason: "stack" }] };
  const profile = save.importProfile(JSON.stringify(old));
  assert.deepEqual(profile.unlocked, { game_clear_hard: "2026-11-01T12:00:00" });
  assert.equal(profile.stats.games, 1); // rebuilt from the history
  assert.equal(profile.stats.by_difficulty.hard.max_draws, 9);
});

function findPython() {
  for (const command of ["python3", "python"]) {
    const probe = spawnSync(command, ["-c", "import sys; print(sys.version_info[0])"], { encoding: "utf8" });
    if (probe.status === 0 && probe.stdout.trim() === "3") return command;
  }
  return null;
}
const python = findPython();
// The publishing check sets this, so a missing Python fails instead of quietly skipping.
const REQUIRE_PYTHON = process.env.CREATEN_REQUIRE_PYTHON === "1";

test("statistics add up exactly like achievements.accumulate", { skip: python || REQUIRE_PYTHON ? false : "Python 3 is not installed" }, () => {
  assert.ok(python, "Python 3 is required here (CREATEN_REQUIRE_PYTHON=1)");
  const records = [
    save.makeRecord(finishedGame("7+3", "7+3"), "stack", 12.5),
    save.makeRecord(finishedGame("2*3+8/2-0", "2*3+8/2-0", "easy"), "timeout", 40),
    { ...save.makeRecord(finishedGame("10", "10"), "zero", 3), commands: ["time"] },
  ];
  const stats = save.emptyStats();
  for (const record of records) save.accumulate(stats, record);
  const root = path.join(__dirname, "..", "..");
  const script = [
    "import json, sys",
    `sys.path.insert(0, ${JSON.stringify(root)})`,
    "import achievements",
    "stats = achievements.empty_stats()",
    "for record in json.load(sys.stdin): achievements.accumulate(stats, record)",
    "print(json.dumps(stats, ensure_ascii=False))",
  ].join("\n");
  const run = spawnSync(python, ["-c", script], { input: JSON.stringify(records), encoding: "utf8",
    env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(stats, JSON.parse(run.stdout));
});

test("the key map: one current key for each symbol, never two on one key", () => {
  // Usual keys at first: each symbol its own key, log on l, 決定 on Enter, ギブアップ on q, やり直し on c.
  const keys = save.currentKeys(save.loadConfig({ getItem: () => "{}" }));
  assert.equal(keys["+"], "+");
  assert.equal(keys.log, "l");
  assert.equal(keys.r, "r");
  assert.equal(keys.Enter, "Enter");
  assert.equal(keys.q, "q");
  assert.equal(keys.restart, "c");
  assert.equal(save.keyConflicts(keys).size, 0);
  // Version 2 kept extra keys; they are read as changed keys, letters in lower case. One that would
  // share a key with another symbol (or is the usual key itself) is left out.
  const stored = { key_map_version: 2,
    key_map: { "+": ";", "*": ";", "(": "a", ")": "]", "-": "7", log: "@", "/": "/", 7: ",", Enter: "@", q: "\\",
               1: "z", 2: "G", 3: "K" } };
  assert.deepEqual(save.loadConfig({ getItem: () => JSON.stringify(stored) }).key_map,
    { 1: "z", 2: "g", 3: "k", 7: ",", "+": ";", "-": "7", ")": "]", log: "@", q: "\\" });
  // A key moved off is free for a symbol earlier in the list: ")" on c stays when やり直し went to x.
  const moved = { key_map_version: 3, key_map: { ")": "c", restart: "x", "/": "w", "(": "z" } };
  assert.deepEqual(save.loadConfig({ getItem: () => JSON.stringify(moved) }).key_map,
    { ")": "c", restart: "x", "/": "w", "(": "z" });
  // Still sharing one: the change latest in the list is left out (here ")" against やり直し's c).
  const sharing = { key_map_version: 3, key_map: { ")": "c" } };
  assert.deepEqual(save.loadConfig({ getItem: () => JSON.stringify(sharing) }).key_map, {});
  // A key two symbols share is found.
  const clash = save.currentKeys({ key_map: { "+": "r" } });
  assert.deepEqual([...save.keyConflicts(clash)].sort(), ["+", "r"]);
  assert.equal(save.keyConflicts(save.currentKeys({ key_map: { "+": "r", r: "v" } })).size, 0); // √ moved off r
  // Any one character and Enter can be a key; keys that edit or move cannot.
  for (const key of ["a", "7", "+", " ", "Enter", ";"]) assert.equal(save.keyMapRefusal(key), null, key);
  assert.match(save.keyMapRefusal("Process"), /IME/);
  assert.match(save.keyMapRefusal("ArrowUp"), /「ArrowUp」キー/);
  assert.match(save.keyMapRefusal("Tab"), /「Tab」キー/);
  assert.equal(save.normalizeKey("K"), "k");
  // The first version set Shift-free keys for + * ( ): they are not kept.
  const old = { getItem: () => JSON.stringify({ key_map: { "+": ";", "*": ":", "(": "[", ")": "]" } }) };
  assert.deepEqual(save.loadConfig(old).key_map, {});
});

test("old art award titles are renamed: ○○愛好家！ to ○○収集家！, ●，総出動！ to ●愛好家！", () => {
  const old = { version: 1, history: [{ awards: { "+愛好家！": 2, "7，総出動！": 1, "コンボ！": 3 },
                                         highlight: "x", highlight_awards: ["+愛好家！", "7，総出動！"] }],
                stats: { ...save.emptyProfile().stats, awards: { "+愛好家！": 2, "+収集家！": 1, "7，総出動！": 1 },
                         best_formula: { expression: "x", awards: ["√愛好家！", "3，総出動！"], consumed: 1 } } };
  const profile = save.normalizeProfile(JSON.parse(JSON.stringify(old)));
  assert.deepEqual(profile.history[0].awards, { "+収集家！": 2, "7愛好家！": 1, "コンボ！": 3 });
  assert.deepEqual(profile.history[0].highlight_awards, ["+収集家！", "7愛好家！"]);
  assert.deepEqual(profile.stats.awards, { "+収集家！": 3, "7愛好家！": 1 });
  assert.deepEqual(profile.stats.best_formula.awards, ["√収集家！", "3愛好家！"]);
  assert.deepEqual(save.normalizeProfile(JSON.parse(JSON.stringify(profile))), profile); // twice: no change
});

test("presses to use an item: 1–3 kept, anything else back to 2", () => {
  const load = (value) => save.loadConfig({ getItem: () => JSON.stringify({ item_taps: value }) }).item_taps;
  assert.equal(load(1), 1);
  assert.equal(load(3), 3);
  assert.equal(load(4), 2);
  assert.equal(load("1"), 2);
});

// 2026-12-27: a cleared game whose free play is cut off (the page froze or was reloaded) is not lost. The page keeps
// the record it would make (profile.unfinished); read again, it is recorded as the game, once, with the play counted.
test("a cleared game cut off in free play is recorded when the save is read again", () => {
  const storage = new MemoryStorage();
  const profile = save.loadProfile(storage);
  profile.plays = 3;
  const game = finishedGame("7+3", "7+3");
  game.numbersUnleashed = game.operatorsUnleashed = true;
  game.checkClear();
  game.score = 40; // free play went on after the clear
  profile.unfinished = save.makeRecord(game, "clear", 300, new Date(2026, 11, 27, 22, 0, 0));
  assert.ok(save.saveProfile(storage, profile));
  let told = 0;
  const read = save.loadProfile(storage, () => { told += 1; });
  assert.equal(told, 1);
  assert.equal(read.unfinished, undefined);
  assert.equal(read.plays, 4);
  assert.equal(read.history.length, 1);
  assert.equal(read.history[0].cleared, true);
  assert.equal(read.history[0].clear_score, 12);
  assert.equal(read.history[0].score, 40);
  assert.equal(read.bests.hard.score, 40);
  assert.equal(read.bests.hard.cleared, true);
  assert.equal(read.stats.games, 1);
  // Saved again at once: read a second time, it is not recorded twice.
  const again = save.loadProfile(storage, () => { told += 1; });
  assert.equal(told, 1);
  assert.equal(again.history.length, 1);
  assert.equal(again.plays, 4);
  // A save file with one (exported while playing) is settled the same way when it is imported.
  const imported = save.normalizeProfile({ ...save.emptyProfile(), unfinished: profile.unfinished });
  assert.equal(imported.history.length, 1);
  assert.equal(imported.unfinished, undefined);
});

// 2026-12-28: unexpected errors the page met are kept in the save (the newest 20), so that a player's save file
// tells what happened; a save without any has no such field.
test("the record of unexpected errors is kept, the newest 20", () => {
  assert.equal("errors" in save.normalizeProfile(save.emptyProfile()), false);
  const errors = Array.from({ length: 25 }, (_, i) => ({ time: `2026-12-28T10:00:${String(i).padStart(2, "0")}`, message: `e${i}` }));
  const profile = save.normalizeProfile({ ...save.emptyProfile(), errors: [...errors, "not one", null] });
  assert.equal(profile.errors.length, save.ERROR_LIMIT);
  assert.equal(profile.errors[0].message, "e5");
  assert.equal(profile.errors.at(-1).message, "e24");
  const back = save.importProfile(save.exportProfile(profile));
  assert.deepEqual((back.profile || back).errors, profile.errors);
});
