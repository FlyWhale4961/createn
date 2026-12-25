"use strict";
// 巡礼モード's saved progress (pilgrimage.js): prime stacks, keys, temples, letters.
const test = require("node:test");
const assert = require("node:assert/strict");
const P = require("../js/pilgrimage.js");
const { emptyProfile } = require("../js/save.js");

test("a profile from before: no progress, but the prime stacks its past games earned", () => {
  const profile = emptyProfile();
  profile.stats.awards = { "2愛好家！": 5, "+収集家！": 3, "√収集家！": 1, "演算たくさん！": 9, "10愛好家！": 2 };
  const pilgrimage = P.ensurePilgrimage(profile);
  assert.deepEqual([pilgrimage.open, pilgrimage.keys, pilgrimage.temples], [false, [], {}]);
  assert.equal(P.primeCount(profile, "2"), 5);
  assert.equal(P.primeCount(profile, "+"), 3);
  assert.equal(P.primeCount(profile, "r"), 1);
  assert.equal(P.primeCount(profile, "7"), 0);
  // Saved already: read as it is (not filled again).
  profile.stats.awards["2愛好家！"] = 50;
  P.ensurePilgrimage(profile);
  assert.equal(P.primeCount(profile, "2"), 5);
});

test("prime stacks count only the cards that are not wild (the art points stay as they are)", () => {
  const { WILD_NUMBER, WILD_OPERATOR } = require("../js/game.js");
  const profile = emptyProfile();
  P.ensurePilgrimage(profile);
  const cards = (...symbols) => symbols.map((symbol, id) => ({ id, symbol }));
  // (22-2)/2 all from wild cards (after 解き放たれた数字): nothing
  assert.deepEqual(P.gainPrimes(profile, [["2愛好家！", 2]], cards(WILD_NUMBER, WILD_NUMBER, WILD_OPERATOR, WILD_NUMBER, WILD_OPERATOR, WILD_NUMBER)), []);
  // three real 2s and one wild: not yet
  assert.deepEqual(P.gainPrimes(profile, [["2愛好家！", 2]], cards("2", "2", "-", "2", "/", WILD_NUMBER)), []);
  // four real 2s, with a wild operator: yes; √収集家！ from three real √ cards
  assert.deepEqual(P.gainPrimes(profile, [["2愛好家！", 2]], cards("2", "2", WILD_OPERATOR, "2", "/", "2")), ["2"]);
  assert.deepEqual(P.gainPrimes(profile, [["√収集家！", 2]], cards("√", "√", "√", "1", "6")), ["r"]);
  assert.deepEqual(P.gainPrimes(profile, [["√収集家！", 2]], cards("√", "√", WILD_OPERATOR, "1", "6")), []);
});

test("each ●愛好家！ and ○○収集家！ gives one prime stack at once", () => {
  const profile = emptyProfile();
  P.ensurePilgrimage(profile);
  assert.deepEqual(P.gainPrimes(profile, [["2愛好家！", 2], ["*収集家！", 2], ["コンボ！", 1]]), ["2", "*"]);
  assert.equal(P.primeCount(profile, "*"), 1);
  assert.equal(P.spendPrime(profile, "2"), true);
  assert.equal(P.spendPrime(profile, "2"), false);
});

test("the keys: shown and typed once their condition is met; the fourth opens the mode", () => {
  const profile = emptyProfile();
  P.ensurePilgrimage(profile);
  assert.deepEqual(P.enterKey(profile, "monas").result, "unmet");
  assert.equal(P.enterKey(profile, "hello"), null);
  profile.stats.by_difficulty = { easy: { clears: 2 }, hard: { clears: 2 } };
  assert.equal(P.keyStates(profile).find((key) => key.word === "monas").met, false);
  profile.stats.by_difficulty.hard.clears = 3; // five clears in all
  assert.equal(P.keyStates(profile).find((key) => key.word === "monas").met, true);
  for (let i = 0; i < 10; i++) profile.quiz_solved[`q${i}`] = "t";
  for (let i = 0; i < 50; i++) profile.unlocked[`a${i}`] = "t";
  profile.speed.makes = 100;
  assert.ok(P.keyStates(profile).every((key) => key.met));
  assert.equal(P.enterKey(profile, " TRIAS ").result, "accepted");
  assert.equal(P.enterKey(profile, "trias").result, "used");
  P.enterKey(profile, "monas");
  P.enterKey(profile, "tetras");
  assert.equal(profile.pilgrimage.open, false);
  assert.equal(P.enterKey(profile, "dyas").result, "opened");
  assert.deepEqual(profile.pilgrimage.keys, ["monas", "dyas", "trias", "tetras"]);
});

test("約束の理: 10 from the temple's own digit and the operators' prime stacks opens its boss; they are spent", () => {
  const profile = emptyProfile();
  P.ensurePilgrimage(profile);
  for (let i = 0; i < 4; i++) P.gainPrimes(profile, [["2愛好家！"]]);
  P.gainPrimes(profile, [["*収集家！"], ["+収集家！"], ["+収集家！"]]);
  assert.throws(() => P.proveAtTemple(profile, "2", "2*2*2+2")); // one * stack only
  assert.throws(() => P.proveAtTemple(profile, "2", "2+2+2"), /10ではありません/);
  assert.equal(P.temple(profile, "2").opened, false);
  P.proveAtTemple(profile, "2", "2*(2+2)+2");
  assert.equal(P.temple(profile, "2").opened, true);
  assert.deepEqual([P.primeCount(profile, "2"), P.primeCount(profile, "*"), P.primeCount(profile, "+")], [0, 0, 0]);
});

test("a fight's record: the first win gives the letter; the best time; wins without a continue", () => {
  const profile = emptyProfile();
  P.ensurePilgrimage(profile);
  assert.deepEqual(P.recordFight(profile, "2", { won: false }), { firstWin: false, letter: null, best: false });
  assert.deepEqual(P.recordFight(profile, "2", { won: true, continues: 1, seconds: 900 }), { firstWin: true, letter: "T", best: false });
  assert.deepEqual(P.recordFight(profile, "2", { won: true, continues: 0, seconds: 800 }), { firstWin: false, letter: null, best: true });
  const place = P.temple(profile, "2");
  assert.deepEqual([place.fights, place.wins, place.winsNoContinue, place.bestSeconds], [3, 2, 1, 800]);
  assert.deepEqual(P.letters(profile), [null, null, "T", null, null, null, null, null, null, null]);
});
