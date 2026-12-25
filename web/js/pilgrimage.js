// CreaTEN: 巡礼モード's saved progress — the four keys, the prime stacks, the temples and what their bosses
// gave — kept in profile.pilgrimage. No page here: app.js shows it, tests check it.
//
// - Prime stacks are gathered quietly from the start (also before the mode is open): each 「●愛好家！」
//   gives one of that digit, each 「○○収集家！」 one of that operator, in Make10モード, スピードモード and boss
//   fights alike. A profile from before (no pilgrimage yet) starts with no progress, but with the prime
//   stacks its past games earned (from stats.awards).
// - The keys (monas, dyas, trias, tetras) are typed as commands once their conditions are met; the four
//   open the mode.
// - A temple opens its boss when 10 is made there from the prime stacks (they are spent). Each continue
//   in that boss's fight spends one prime stack of the temple's digit. Beating the boss gives its letter
//   of TETRACHTYS.
(function (root, factory) {
  const deps = typeof require === "function" ? { ...require("./expression.js") } : root.CreaTEN;
  const api = factory(deps);
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CreaTEN = Object.assign(root.CreaTEN || {}, api);
})(typeof self !== "undefined" ? self : this, function (deps) {
  "use strict";
  const { checkFormula } = deps;

  const PILGRIMAGE_VERSION = 1;
  const DIGITS = [..."0123456789"];
  const OPERATORS = ["+", "-", "*", "/", "^", "!", "r", "log", "'"]; // as on the cards (√ is r)
  const TEMPLE_NAMES = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
  const LETTERS = "TETRACHTYS";
  // The keys, in the rows of the tetractys they light (1 to 4 dots). need: how much of what (keyContext).
  const KEYS = [
    { word: "monas", row: 1, need: 5, of: "clears" }, // Make10モードのクリア（裏コマンドなし。2026-12-22 に10から5へ）
    { word: "dyas", row: 2, need: 10, of: "quiz" }, // 一問一答
    { word: "trias", row: 3, need: 50, of: "achievements" },
    { word: "tetras", row: 4, need: 100, of: "speedMakes" }, // スピードモードで作った10の累計
  ];
  const CARD_CAP = 40; // a temple shows at most this many cards of one kind (the rest still count)

  const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  const toCount = (value) => Math.max(0, Number.isFinite(Number(value)) ? Math.trunc(Number(value)) : 0);
  const zeros = (keys) => Object.fromEntries(keys.map((key) => [key, 0]));

  // An award's title -> the prime stack it gives ("2" or "+"), or null.
  function primeOf(title) {
    const digit = /^([0-9])愛好家！$/.exec(title);
    if (digit) return digit[1];
    const operator = /^(.+)収集家！$/.exec(title);
    if (!operator) return null;
    const symbol = operator[1] === "√" ? "r" : operator[1];
    return OPERATORS.includes(symbol) ? symbol : null;
  }

  function emptyPilgrimage() {
    return { version: PILGRIMAGE_VERSION, keys: [], open: false, digits: zeros(DIGITS), operators: zeros(OPERATORS), temples: {} };
  }

  // Make sure profile.pilgrimage is there and sound. A profile without it (from before) starts with no
  // progress, and with the prime stacks its past games earned. Returns the pilgrimage.
  function ensurePilgrimage(profile) {
    const saved = profile.pilgrimage;
    if (!isObject(saved)) {
      const fresh = emptyPilgrimage();
      for (const [title, count] of Object.entries((profile.stats && profile.stats.awards) || {})) {
        const prime = primeOf(title);
        if (prime === null) continue;
        const pool = DIGITS.includes(prime) ? fresh.digits : fresh.operators;
        pool[prime] += toCount(count);
      }
      profile.pilgrimage = fresh;
      return fresh;
    }
    const sound = emptyPilgrimage();
    sound.keys = Array.isArray(saved.keys) ? KEYS.map((key) => key.word).filter((word) => saved.keys.includes(word)) : [];
    sound.open = saved.open === true || sound.keys.length === KEYS.length;
    for (const digit of DIGITS) sound.digits[digit] = toCount(saved.digits && saved.digits[digit]);
    for (const operator of OPERATORS) sound.operators[operator] = toCount(saved.operators && saved.operators[operator]);
    for (const digit of DIGITS) {
      const temple = isObject(saved.temples) && saved.temples[digit];
      if (isObject(temple)) sound.temples[digit] = templeFrom(temple);
    }
    profile.pilgrimage = sound;
    return sound;
  }

  function templeFrom(saved = {}) {
    return {
      opened: saved.opened === true, // 10 made here: its boss may be fought (any number of times)
      fights: toCount(saved.fights),
      wins: toCount(saved.wins),
      winsNoContinue: toCount(saved.winsNoContinue),
      bestSeconds: Number.isFinite(saved.bestSeconds) && saved.bestSeconds > 0 ? saved.bestSeconds : null,
      letter: saved.letter === true, // its letter of TETRACHTYS has been given
      tutorial: saved.tutorial === true, // its boss's guide has been seen (Γ's; shown before the first fight)
    };
  }

  function temple(profile, digit) {
    const pilgrimage = profile.pilgrimage;
    pilgrimage.temples[digit] ??= templeFrom();
    return pilgrimage.temples[digit];
  }

  // ----- prime stacks -----
  // The awards of one formula ([[title, points]]): the prime stacks they give (["2", "+"]).
  // used (the cards of the formula, when given): an award counts only when the cards themselves meet it, wild
  // cards left out — four real 2s for 2愛好家！, three real + for +収集家！ (2026-12-26: after 解き放たれた数字 every
  // card is wild, and (22-2)/2 over and over was the way to gather 2s). The art points stay as they are.
  const PRIME_CARDS = { digit: 4, operator: 3 }; // as the awards ask (game.js artAwards)

  function gainPrimes(profile, awards, used = null) {
    const gained = [];
    for (const [title] of awards) {
      const prime = primeOf(title);
      if (prime === null) continue;
      if (used) {
        const symbol = prime === "r" ? "√" : prime; // as on the card
        const real = used.filter((card) => card.symbol === symbol).length;
        if (real < (DIGITS.includes(prime) ? PRIME_CARDS.digit : PRIME_CARDS.operator)) continue;
      }
      const pool = DIGITS.includes(prime) ? profile.pilgrimage.digits : profile.pilgrimage.operators;
      pool[prime] += 1;
      gained.push(prime);
    }
    return gained;
  }

  function primeCount(profile, symbol) {
    const pilgrimage = profile.pilgrimage;
    return (DIGITS.includes(symbol) ? pilgrimage.digits : pilgrimage.operators)[symbol] || 0;
  }

  function spendPrime(profile, symbol, count = 1) {
    const pool = DIGITS.includes(symbol) ? profile.pilgrimage.digits : profile.pilgrimage.operators;
    if ((pool[symbol] || 0) < count) return false;
    pool[symbol] -= count;
    return true;
  }

  // ----- the keys -----
  // How far each condition has come (the profile's own numbers).
  function keyContext(profile) {
    const byDifficulty = (profile.stats && profile.stats.by_difficulty) || {};
    return {
      clears: Object.values(byDifficulty).reduce((sum, per) => sum + toCount(per && per.clears), 0),
      quiz: Object.keys(profile.quiz_solved || {}).length,
      achievements: Object.keys(profile.unlocked || {}).length,
      speedMakes: toCount(profile.speed && profile.speed.makes),
    };
  }

  // Each key: whether its condition is met (it may then be shown and typed) and whether it was typed.
  function keyStates(profile) {
    const context = keyContext(profile);
    return KEYS.map((key) => ({ ...key, met: context[key.of] >= key.need, entered: profile.pilgrimage.keys.includes(key.word),
                               have: context[key.of] }));
  }

  // A word typed as a command: null when it is no key; otherwise "unmet" (its time has not come: as a
  // wrong command), "used" (typed before), "accepted" or "opened" (the fourth one).
  function enterKey(profile, text) {
    const word = String(text).trim().toLowerCase();
    const key = keyStates(profile).find((each) => each.word === word);
    if (!key) return null;
    if (!key.met) return { result: "unmet", key };
    if (key.entered) return { result: "used", key };
    const pilgrimage = profile.pilgrimage;
    pilgrimage.keys = KEYS.map((each) => each.word).filter((each) => each === word || pilgrimage.keys.includes(each));
    if (pilgrimage.keys.length === KEYS.length) {
      pilgrimage.open = true;
      return { result: "opened", key };
    }
    return { result: "accepted", key };
  }

  // ----- the temples -----
  // The cards a temple offers: its own digit's prime stacks and every operator's (at most CARD_CAP of each).
  function templeCards(profile, digit) {
    const cards = [];
    let id = 1;
    const add = (symbol, count) => {
      for (let i = 0; i < Math.min(count, CARD_CAP); i++) cards.push({ id: id++, symbol });
    };
    add(digit, primeCount(profile, digit));
    for (const operator of OPERATORS) add(operator, primeCount(profile, operator));
    return cards;
  }

  // 「約束の理を示せ」: 10 made from the temple's prime stacks. Throws ExpressionError when it is not;
  // otherwise the cards used are spent, the temple opens its boss, and they are returned.
  function proveAtTemple(profile, digit, formula) {
    const checked = checkFormula(templeCards(profile, digit), formula, { target: 10 });
    for (const card of checked.used) spendPrime(profile, card.symbol);
    temple(profile, digit).opened = true;
    return checked;
  }

  // A boss fight ended. Returns what is new: { firstWin, letter, best }.
  function recordFight(profile, digit, { won, continues = 0, seconds = 0 } = {}) {
    const place = temple(profile, digit);
    place.fights += 1;
    if (!won) return { firstWin: false, letter: null, best: false };
    const firstWin = place.wins === 0;
    place.wins += 1;
    if (continues === 0) place.winsNoContinue += 1;
    const best = place.bestSeconds === null || seconds < place.bestSeconds;
    if (best) place.bestSeconds = Math.round(seconds * 10) / 10;
    const letter = place.letter ? null : LETTERS[Number(digit)];
    place.letter = true;
    return { firstWin, letter, best: best && !firstWin };
  }

  // The letters of TETRACHTYS given so far: ["T", null, "T", ...].
  function letters(profile) {
    return DIGITS.map((digit) => (profile.pilgrimage.temples[digit] && profile.pilgrimage.temples[digit].letter ? LETTERS[Number(digit)] : null));
  }

  return {
    PILGRIMAGE_VERSION, PILGRIMAGE_KEYS: KEYS, PRIME_OPERATORS: OPERATORS, TEMPLE_NAMES, TEMPLE_LETTERS: LETTERS,
    primeOf, emptyPilgrimage, ensurePilgrimage, gainPrimes, primeCount, spendPrime, keyContext, keyStates, enterKey,
    templeCards, proveAtTemple, temple, recordFight, letters,
  };
});
