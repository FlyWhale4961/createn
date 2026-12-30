// CreaTEN: the saved profile and settings, kept in the browser.
// The profile has the same shape as profile.json of the Python version (achievements.Profile),
// so a file exported here can be read there and the other way round. Fields this version does
// not use yet (achievements, quiz...) are kept as they are.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CreaTEN = Object.assign(root.CreaTEN || {}, api);
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const PROFILE_VERSION = 1;
  const HISTORY_LIMIT = 200;
  const PROFILE_KEY = "createn.profile";
  const CONFIG_KEY = "createn.config";
  const BEST_FIELDS = [["score", "ドロー回数"], ["makes", "10を作った回数"], ["total", "累計ポイント"]];
  // キー割り当て: every symbol (and 決定, ギブアップ, やり直し) has one current key. key_map keeps only the
  // ones the player changed (symbol -> key); the rest use DEFAULT_KEYS. Two symbols may not share a key.
  // A key that is no symbol's current key still types itself, so a moved symbol's own key keeps working.
  const DEFAULT_KEY_MAP = {};
  const KEY_MAP_VERSION = 3; // 2: extra keys beside the usual ones (read as changed keys); 1: dropped
  const KEY_MAP_SYMBOLS = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9",
    "+", "-", "*", "/", "(", ")", "^", "!", "r", "log", "'", "_", "a", "Enter", "q", "restart"];
  const DEFAULT_KEYS = Object.fromEntries(KEY_MAP_SYMBOLS.map((symbol) => [symbol, symbol]));
  Object.assign(DEFAULT_KEYS, { log: "l", restart: "c" }); // l types log; c starts again at once
  // shop_taps: how many presses of a shop's offer buy it (the first shows it whole; 2026-12-23).
  // item_taps: how many presses of an item use it (the first shows it whole, with 使う; 2026-12-25).
  const DEFAULT_CONFIG = { bgm_volume: 50, se_volume: 100, shop_purchase_wait: true, show_shop_lock: false, shop_taps: 2, item_taps: 2,
    make10_music: "default", key_map: { ...DEFAULT_KEY_MAP }, key_map_version: KEY_MAP_VERSION };

  // Letters are one key whatever the case: Shift+K is k.
  const normalizeKey = (key) => (typeof key === "string" && /^[A-Za-z]$/.test(key) ? key.toLowerCase() : key);

  // Why a key cannot be set, for the player to read; null when it can. Any one character
  // (a letter, a digit, a symbol, the space bar) and Enter can; keys that edit or move cannot.
  function keyMapRefusal(key) {
    if (typeof key !== "string" || !key) return "このキーは割り当てられません";
    if (["Process", "Unidentified", "Dead"].includes(key)) {
      return "日本語入力（IME）がオンになっています。オフにしてからキーを押してください。";
    }
    if (key === "Enter" || key.length === 1) return null;
    return `「${key}」キーは割り当てられません。文字を1つ打つキー（英字・数字・記号・スペース）と Enter だけが使えます。`;
  }
  const keyMapAllowed = (key) => keyMapRefusal(key) === null;

  // The key each symbol has now.
  function currentKeys(config) {
    return { ...DEFAULT_KEYS, ...((config && config.key_map) || {}) };
  }

  // The symbols whose key another symbol has too (shown in red; the page cannot be left so).
  function keyConflicts(keys) {
    const holders = {};
    for (const [symbol, key] of Object.entries(keys)) (holders[key] ??= []).push(symbol);
    return new Set(Object.values(holders).filter((symbols) => symbols.length > 1).flat());
  }


  function emptyStats() {
    return { games: 0, seconds: 0, draws: 0, makes: 0, points: 0, clears: 0,
      reasons: {}, awards: {}, best_formula: null, by_difficulty: {} };
  }

  function emptyProfile() {
    return { version: PROFILE_VERSION, plays: 0, last_difficulty: "hard", items_used: {}, unlocked: {},
      bests: {}, stats: emptyStats(), history: [], quiz_solved: {}, speed: {} };
  }

  const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  const toInt = (value) => (Number.isFinite(Number(value)) ? Math.trunc(Number(value)) : 0);

  // Add one finished game to the lifetime statistics (achievements.accumulate).
  function accumulate(stats, record) {
    stats.games += 1;
    stats.seconds += Number(record.seconds) || 0;
    stats.draws += toInt(record.score);
    stats.makes += toInt(record.makes);
    stats.points += toInt(record.total);
    stats.clears += record.cleared ? 1 : 0;
    const reason = record.cleared ? "clear" : record.reason || "";
    stats.reasons[reason] = (stats.reasons[reason] || 0) + 1;
    for (const [title, count] of Object.entries(record.awards || {})) {
      stats.awards[title] = (stats.awards[title] || 0) + toInt(count);
    }
    if (record.commands && record.commands.length) return;
    const key = record.difficulty || "hard";
    const per = (stats.by_difficulty[key] ??= { games: 0, draws: 0, makes: 0, clears: 0, max_draws: 0 });
    per.games += 1;
    per.draws += toInt(record.score);
    per.makes += toInt(record.makes);
    per.clears += record.cleared ? 1 : 0;
    per.max_draws = Math.max(per.max_draws, toInt(record.score));
    if (record.highlight) {
      const awards = [...(record.highlight_awards || [])];
      const candidate = { expression: record.highlight, awards, consumed: toInt(record.highlight_consumed),
        difficulty: key, time: record.time || "" };
      const best = stats.best_formula;
      if (!best || awards.length > best.awards.length ||
          (awards.length === best.awards.length && candidate.consumed > best.consumed)) {
        stats.best_formula = candidate;
      }
    }
  }

  // An art award's title as it is now: the old ○○愛好家！ (an operator) became ○○収集家！, and the old
  // ●，総出動！ (a digit) became ●愛好家！. A title already new is left as it is (achievements.renamed_award).
  function renamedAward(title) {
    title = String(title);
    if (title.endsWith("，総出動！")) return title.slice(0, -"，総出動！".length) + "愛好家！";
    const head = title.slice(0, -"愛好家！".length);
    if (title.endsWith("愛好家！") && !/^\d+$/.test(head)) return head + "収集家！";
    return title;
  }

  function renameAwards(profile) {
    for (const entry of profile.history) {
      if (isObject(entry.awards)) {
        entry.awards = Object.fromEntries(Object.entries(entry.awards).map(([t, c]) => [renamedAward(t), c]));
      }
      if (Array.isArray(entry.highlight_awards)) entry.highlight_awards = entry.highlight_awards.map(renamedAward);
    }
    const stats = profile.stats;
    if (isObject(stats.awards)) {
      const merged = {};
      for (const [title, count] of Object.entries(stats.awards)) {
        const now = renamedAward(title);
        merged[now] = (merged[now] || 0) + toInt(count);
      }
      stats.awards = merged;
    }
    if (isObject(stats.best_formula) && Array.isArray(stats.best_formula.awards)) {
      stats.best_formula.awards = stats.best_formula.awards.map(renamedAward);
    }
  }

  // Check and complete a profile read from storage or a file (achievements.Profile.load).
  // Throws an Error with a message for the player when it is not a profile at all.
  function normalizeProfile(data) {
    if (!isObject(data)) throw new Error("セーブデータの形式ではありません");
    const known = ["version", "plays", "unlocked", "bests", "history", "stats", "last_difficulty"];
    if (!known.some((key) => key in data)) throw new Error("CreaTENのセーブデータではないようです");
    const profile = { ...emptyProfile(), ...data };
    profile.plays = toInt(data.plays);
    for (const key of ["unlocked", "items_used", "bests", "quiz_solved", "speed"]) {
      if (!isObject(profile[key])) profile[key] = {};
    }
    profile.history = Array.isArray(data.history) ? data.history.filter(isObject) : [];
    profile.last_difficulty = String(data.last_difficulty || "hard");
    if (isObject(data.stats)) {
      profile.stats = { ...emptyStats(), ...data.stats };
    } else {
      profile.stats = emptyStats();
      for (const entry of profile.history) accumulate(profile.stats, entry);
    }
    renameAwards(profile);
    // Unexpected errors the page met (2026-12-28: kept so that one a player met can be read from their save file).
    if (Array.isArray(data.errors)) profile.errors = data.errors.filter(isObject).slice(-ERROR_LIMIT);
    else delete profile.errors; // (only once there has been one)
    settleUnfinished(profile);
    // Before difficulties existed every game was Hard: the old clear becomes Hard's.
    if ("game_clear" in profile.unlocked) {
      profile.unlocked.game_clear_hard ??= profile.unlocked.game_clear;
      delete profile.unlocked.game_clear;
    }
    profile.version = PROFILE_VERSION;
    return profile;
  }

  function localTime(date = new Date()) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T` +
      `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  }

  // One finished game, as kept in the history (make_record in createn.py).
  // achievements: the names of those unlocked in this game.
  function makeRecord(game, reason, seconds, date = new Date(), achievements = [], commands = []) {
    const awards = Object.fromEntries(Object.entries(game.artAwardCounts).filter(([, count]) => count));
    const highlight = game.highlight;
    return {
      time: localTime(date), difficulty: game.difficulty.key, commands: [...commands], reason, cleared: game.clearResult !== null,
      score: game.score, makes: game.makes, points: game.points, total: game.totalPoints,
      clear_score: game.clearResult ? game.clearResult.score : null,
      awards, highlight: highlight ? highlight.expression.replace(/r/g, "√") : null,
      highlight_awards: highlight ? highlight.awards : [], highlight_consumed: highlight ? highlight.consumed : 0,
      seconds: Math.round(seconds * 10) / 10, achievements: [...achievements],
    };
  }

  // A cleared game whose free play was cut off (the page closed, reloaded or froze): the page keeps, from the clear
  // on, the record it would make if the game ended then (profile.unfinished; 2026-12-27: a tester's iPhone froze in
  // free play and the reload took the clear with it, though the clear screen says the clear's results are fixed).
  // Read again, it is recorded as the game, as far as it went; the play counted too. Returns whether there was one.
  function settleUnfinished(profile) {
    const record = profile.unfinished;
    delete profile.unfinished;
    if (!isObject(record) || typeof record.difficulty !== "string") return false;
    recordResult(profile, record);
    profile.plays = toInt(profile.plays) + 1;
    return true;
  }

  // Keep a finished game; returns the personal bests it beat (AchievementTracker.record_result).
  // The play count goes up at the end of the game, with the achievements (Tracker.gameEnded).
  function recordResult(profile, record) {
    const beaten = [];
    profile.history.push(record);
    profile.history.splice(0, Math.max(0, profile.history.length - HISTORY_LIMIT));
    accumulate(profile.stats, record);
    if (!record.commands || !record.commands.length) {
      const best = (profile.bests[record.difficulty] ??= {});
      for (const [field, label] of BEST_FIELDS) {
        if ((record[field] || 0) > (best[field] || 0)) {
          if (field in best) beaten.push(label);
          best[field] = record[field];
        }
      }
      if (record.cleared) best.cleared = true;
    }
    return beaten;
  }

  // The browser's storage. Any of these can fail (private browsing, a full disk, a blocked page),
  // so failures are reported, never thrown.
  // onSettled: told when an unfinished game was recorded on the way (it is saved at once, so it is not again).
  function loadProfile(storage, onSettled = null) {
    try {
      const text = storage.getItem(PROFILE_KEY);
      if (!text) return emptyProfile();
      const data = JSON.parse(text);
      const unfinished = isObject(data) && isObject(data.unfinished);
      const profile = normalizeProfile(data);
      if (unfinished) {
        saveProfile(storage, profile);
        if (onSettled) onSettled();
      }
      return profile;
    } catch {
      return emptyProfile();
    }
  }

  // The page's record of unexpected errors: the newest this many (each a few hundred characters).
  const ERROR_LIMIT = 20;

  function saveProfile(storage, profile) {
    try {
      storage.setItem(PROFILE_KEY, JSON.stringify(profile));
      return true;
    } catch {
      return false;
    }
  }

  function loadConfig(storage) {
    try {
      const data = JSON.parse(storage.getItem(CONFIG_KEY) || "{}");
      const config = { ...DEFAULT_CONFIG, key_map: { ...DEFAULT_KEY_MAP } }; // its own map, changed in place
      for (const key of ["bgm_volume", "se_volume"]) {
        const value = data[key];
        if (Number.isInteger(value) && value >= 0 && value <= 100) config[key] = value;
      }
      // As GameAudio reads config.json: the wait is on unless turned off, the lock button off unless on.
      config.shop_purchase_wait = data.shop_purchase_wait !== false;
      config.show_shop_lock = data.show_shop_lock === true;
      if ([1, 2, 3].includes(data.shop_taps)) config.shop_taps = data.shop_taps;
      if ([1, 2, 3].includes(data.item_taps)) config.item_taps = data.item_taps;
      // Make10モードの曲: "default" (each difficulty's own) or a boss's key (only once that boss is beaten).
      if (typeof data.make10_music === "string" && /^(default|\d)$/.test(data.make10_music)) config.make10_music = data.make10_music;
      // Version 2 kept extra keys beside the usual ones; as changed keys they behave the same, since
      // the usual key still types itself. All the changes are read first, and only then is a shared key
      // looked for: a key taken from a symbol that itself moved later in the list (")" on c, with
      // やり直し moved off c) is no clash. Where one is left, the change latest in the list goes.
      if (isObject(data.key_map) && [2, KEY_MAP_VERSION].includes(data.key_map_version)) {
        config.key_map = {};
        for (const symbol of KEY_MAP_SYMBOLS) {
          const key = normalizeKey(data.key_map[symbol]);
          if (keyMapAllowed(key) && key !== DEFAULT_KEYS[symbol]) config.key_map[symbol] = key;
        }
        for (;;) {
          const conflicts = keyConflicts(currentKeys(config));
          const dropped = [...KEY_MAP_SYMBOLS].reverse().find((symbol) => conflicts.has(symbol) && symbol in config.key_map);
          if (!dropped) break;
          delete config.key_map[dropped];
        }
      }
      return config;
    } catch {
      return { ...DEFAULT_CONFIG, key_map: { ...DEFAULT_KEY_MAP } };
    }
  }

  function saveConfig(storage, config) {
    try {
      storage.setItem(CONFIG_KEY, JSON.stringify(config));
      return true;
    } catch {
      return false;
    }
  }

  // The text of an exported save file (the same layout as profile.json).
  function exportProfile(profile) {
    return JSON.stringify(profile, null, 2);
  }

  function importProfile(text) {
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error("ファイルを読めませんでした。CreaTENのセーブデータ（.json）を選んでください。");
    }
    return normalizeProfile(data);
  }

  // Ask the browser to keep this site's data even when space runs low. Call it from a click.
  async function requestPersistence(navigatorObject) {
    try {
      if (navigatorObject && navigatorObject.storage && navigatorObject.storage.persist) {
        return await navigatorObject.storage.persist();
      }
    } catch {
      // not available here (e.g. a page opened from a file)
    }
    return false;
  }

  return {
    PROFILE_KEY, CONFIG_KEY, BEST_FIELDS, HISTORY_LIMIT, emptyProfile, emptyStats, accumulate, normalizeProfile,
    DEFAULT_KEY_MAP, KEY_MAP_SYMBOLS, DEFAULT_KEYS, normalizeKey, keyMapAllowed, keyMapRefusal, currentKeys, keyConflicts,
    makeRecord, recordResult, settleUnfinished, localTime, ERROR_LIMIT, loadProfile, saveProfile, loadConfig, saveConfig, exportProfile, importProfile,
    requestPersistence,
  };
});
