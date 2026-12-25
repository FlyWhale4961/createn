"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { Game, Clock, DIFFICULTIES, DIFFICULTY_BY_KEY } = require("../js/game.js");
const { ExpressionError } = require("../js/expression.js");

// A small, good-quality generator of numbers in [0, 1) from a seed (mulberry32), so a test
// gives the same cases every run. (Integer arithmetic only: plain multiplication of large numbers
// loses digits in JavaScript and would repeat itself after a few dozen cases.)
function seeded(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function withStack(symbols, options = {}) {
  const game = new Game(options);
  game.stack = [...symbols].map((symbol) => ({ id: game.nextId++, symbol }));
  return game;
}

test("the difficulty table matches the Python version", () => {
  assert.deepEqual(
    DIFFICULTIES.map((d) => [d.key, d.stackLimit, d.thinkingTime, d.timeCap, d.drawBonus]),
    [["easy", 14, 40, 120, 8], ["normal", 12, 30, 90, 6], ["hard", 10, 20, 60, 5], ["mathematics", 8, 15, 45, 4]]
  );
});

test("a draw adds one card; going past the stack limit ends the game", () => {
  const game = new Game({ difficulty: "hard", random: seeded(1) });
  for (let i = 0; i < 10; i++) game.draw();
  assert.equal(game.stack.length, 10);
  assert.equal(game.score, 10);
  assert.equal(game.gameOver, false);
  game.draw();
  assert.equal(game.gameOver, true); // over the limit (the page may still open a last shop)
  assert.equal(game.stackOver, true);
  assert.throws(() => game.draw());
});

test("draws come out in the proportions of each difficulty", () => {
  const share = (key) => {
    const game = new Game({ difficulty: key, random: seeded(7) });
    game.limit = Infinity;
    for (let i = 0; i < 20000; i++) game.draw();
    const symbols = game.stack.map((card) => card.symbol);
    const operators = symbols.filter((s) => !/^[0-9]$/.test(s));
    const special = operators.filter((s) => !"+-*/".includes(s));
    return { operators: operators.length / symbols.length, special: special.length / Math.max(1, operators.length) };
  };
  assert.ok(Math.abs(share("hard").operators - 4 / 14) < 0.02);
  assert.ok(Math.abs(share("easy").operators - 0.33) < 0.02);
  const math = share("mathematics");
  assert.ok(Math.abs(math.operators - 0.3) < 0.02);
  assert.ok(Math.abs(math.special - 0.15) < 0.02);
  assert.equal(share("hard").special, 0);
});

test("making 10 uses the cards, scores 1P and the art awards", () => {
  const game = withStack("7+35*");
  const result = game.submit("7+3");
  assert.deepEqual(game.stack.map((card) => card.symbol), ["5", "*"]);
  assert.equal(result.earned, 1);
  assert.equal(game.makes, 1);
  assert.equal(game.points, 1);
  const allClear = withStack("2*3+8/2-0");
  allClear.submit("2*3+8/2-0");
  assert.deepEqual(allClear.lastAwards, [["演算たくさん！", 1], ["四則混合演算！！", 3], ["在庫処理の鬼！", 1], ["All Clear！", 2]]);
  assert.equal(allClear.points, 8);
});

test("a combo grows while 10s come within one draw, and ends after two draws without one", () => {
  const game = new Game({ random: () => 0 }); // every draw is "0"
  const make = (symbols) => {
    game.stack.push(...[...symbols].map((symbol) => ({ id: game.nextId++, symbol })));
    game.submit(symbols);
    return game.lastAwards.find(([title]) => title === "コンボ！");
  };
  assert.equal(make("10"), undefined); // the first 10 starts the chain
  game.draw();
  assert.deepEqual(make("10"), ["コンボ！", 1]);
  assert.deepEqual(make("10"), ["コンボ！", 2]);
  game.draw();
  game.draw();
  assert.equal(make("10"), undefined); // two draws without a 10
});

test("a mistake keeps the game going; dividing by zero ends it", () => {
  const game = withStack("5 5".replace(" ", ""));
  assert.throws(() => game.submit("5+5"), (error) => error instanceof ExpressionError && !error.fatal);
  assert.equal(game.gameOver, false);
  const fatal = withStack("3/0+7");
  assert.throws(() => fatal.submit("3/0+7"), (error) => error.kind === "zero");
  assert.equal(fatal.over, "zero");
});

test("0 to a negative power is a division by zero too (it ends the game and counts for fatal error)", () => {
  const game = withStack("0^-2+10");
  const events = [];
  game.listener = (event) => events.push(event);
  assert.throws(() => game.submit("0^-2+10"), (error) => error.kind === "zero");
  assert.equal(game.over, "zero");
  assert.ok(events.includes("divided_by_zero"));
});

test("the highlight keeps the 10 with the most kinds of awards", () => {
  const game = withStack("7+3123-113");
  game.submit("7+3");
  game.submit("123-113");
  assert.equal(game.highlight.expression, "123-113");
});

test("the clock adds time up to its cap and stops while paused", () => {
  const hard = DIFFICULTY_BY_KEY.hard;
  const clock = new Clock(hard.thinkingTime, hard.timeCap, 0);
  assert.equal(clock.remaining(0), 20);
  assert.equal(clock.add(5, 0), 5);
  assert.equal(clock.remaining(10_000), 15);
  assert.equal(clock.add(100, 10_000), 45); // only up to the 60 second cap
  assert.equal(clock.remaining(10_000), 60);
  clock.pause(20_000);
  assert.equal(clock.remaining(50_000), 50);
  clock.resume(50_000);
  assert.equal(clock.remaining(51_000), 49);
  assert.equal(clock.remaining(1_000_000), 0);
});

test("a clicked card is the one used, even when an older card has the same symbol", () => {
  const game = new Game();
  game.stack = [{ id: 1, symbol: "6" }, { id: 2, symbol: "+" }, { id: 3, symbol: "6" }, { id: 4, symbol: "4" }];
  assert.deepEqual(game.preview("6+4").used.map((card) => card.id), [1, 2, 4]); // nothing clicked: oldest
  assert.deepEqual(game.preview("6+4", new Set([3])).used.map((card) => card.id), [3, 2, 4]);
  game.submit("6+4", new Set([3]));
  assert.deepEqual(game.stack.map((card) => card.id), [1]);
});

test("every sound the page plays is in the game's audio folder", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const root = path.join(__dirname, "..", "..", "audio");
  const names = new Set();
  for (const file of ["app.js", "game.js", "audio.js", "achievements.js", "boss.js"]) {
    const text = fs.readFileSync(path.join(__dirname, "..", "js", file), "utf8");
    for (const match of text.matchAll(/[\w-]+\.mp3/g)) names.add(match[0]);
  }
  // `10kansei_gei${n}.mp3` is built from a number, so check its five files directly.
  for (let n = 1; n <= 5; n++) names.add(`10kansei_gei${n}.mp3`);
  const missing = [...names].filter((name) => !fs.existsSync(path.join(root, name)));
  assert.deepEqual(missing, []);
  assert.ok(names.size > 5);
});

test("effects: the danger level and the combo badge follow the window version", () => {
  const { dangerTarget, comboBadge, mix } = require("../js/effects.js");
  assert.equal(dangerTarget({ stackLeft: 3, remaining: 30 }), 0);
  assert.equal(dangerTarget({ stackLeft: 1, remaining: 30 }), 0.4);
  assert.equal(dangerTarget({ stackLeft: 0, remaining: 30 }), 1);
  assert.equal(dangerTarget({ stackLeft: 3, remaining: 10 }), 0.5);
  assert.equal(dangerTarget({ stackLeft: 3, remaining: 0 }), 1);
  assert.equal(comboBadge({ combo: 0, since: 0 }), null);
  assert.equal(comboBadge({ combo: 2, since: 2 }), null); // two draws without a 10: over
  assert.deepEqual(comboBadge({ combo: 2, since: 0 }), {
    head: "コンボ ×2", note: "次の10で +2P", compactHead: "コンボ×2", compactNote: "+2P", steps: 2, lit: 2, last: false,
  });
  assert.equal(comboBadge({ combo: 2, since: 1 }).note, "次のドローで終了");
  assert.equal(mix("#000000", "#ffffff", 0.5), "#808080");
  assert.equal(mix("#192e38", "#5a1c2a", 0), "#192e38");
});

test("a ( left open at the end is closed there, in every mode", () => {
  const { checkFormula, closeParentheses, ExpressionError } = require("../js/expression.js");
  const stack = [..."7-1-4"].map((symbol, index) => ({ id: index + 1, symbol }));
  assert.equal(checkFormula(stack, "7-(1-4").source, "7-(1-4)");
  assert.equal(checkFormula(stack, "7-(1-4", { requireAll: true }).source, "7-(1-4)"); // 一問一答 too
  assert.throws(() => checkFormula(stack, "7-1-4)"), ExpressionError); // a ) too many is still an error
  assert.equal(closeParentheses("(2+3*2"), "(2+3*2)");
  assert.equal(closeParentheses("((2+3)*2"), "((2+3)*2)");
  assert.equal(closeParentheses("3+7)("), "3+7)(");
});

test("an award rule (スピードモード) changes the 芸術点 and drops those worth nothing", () => {
  const rule = (title, points) => (title === "プリミティブ！" ? 0 : title === "All Clear！" ? 5 : points + 1);
  const play = (symbols, formula, awardRule = null) => {
    const game = new Game({ difficulty: "hard" });
    game.awardRule = awardRule;
    game.stack = [...symbols].map((symbol, index) => ({ id: index + 1, symbol }));
    const result = game.submit(formula, new Set());
    return [game.lastAwards, result.earned];
  };
  assert.deepEqual(play("10+", "10"), [[["プリミティブ！", 1]], 2]);
  assert.deepEqual(play("10+", "10", rule), [[], 1]);
  assert.deepEqual(play("2*3+5-1", "2*3+5-1", rule), [[["演算たくさん！", 2], ["All Clear！", 5]], 8]);
});

test("a boss's number and rule: 20 to make, and a rule that may refuse a formula", () => {
  const { ExpressionError } = require("../js/expression.js");
  const game = new Game({ difficulty: "hard" });
  game.target = 20;
  game.stack = [..."4*5+10"].map((symbol, index) => ({ id: index + 1, symbol }));
  assert.throws(() => game.submit("10"), /計算結果は 10 です。20ではありません/);
  game.formulaRule = (checked) => {
    if (/[13579]/.test(checked.source)) throw new ExpressionError("今は偶数モードです。");
  };
  assert.throws(() => game.submit("4*5"), /偶数モード/); // 5 is odd
  assert.equal(game.stack.length, 6); // nothing was used (4 * 5 + 1 0)
  game.formulaRule = null;
  assert.equal(game.submit("4*5").used.length, 3);
  assert.equal(game.makes, 1);
});

test("a boss: the number written as it is is プリミティブ！, and draws keep to the boss's limit", () => {
  const game = new Game({ difficulty: "hard", seed: 5 });
  game.target = 20;
  game.stack = [..."20+"].map((symbol, index) => ({ id: index + 1, symbol }));
  game.submit("20");
  assert.deepEqual(game.lastAwards[0], ["プリミティブ！", 1]);
  game.drawFilter = (symbol) => !/^[0-9]$/.test(symbol) || Number(symbol) % 2 === 1; // odd digits only
  for (let i = 0; i < 200; i++) {
    game.stack = [];
    const { symbol } = game.draw();
    assert.ok(!/^[02468]$/.test(symbol), symbol);
  }
  game.stack = [];
  assert.match(game.draw("digit").symbol, /^[13579]$/); // 数字ドローボタン too
});

test("ハッキングプロトコル needs a stack, as the breakers do; it is not used up", () => {
  const { ITEM_BY_KEY } = require("../js/game.js");
  const game = new Game({ difficulty: "easy", seed: 3 });
  game.stack = [];
  game.inventory = [ITEM_BY_KEY.hacking];
  assert.throws(() => game.activateItem(1), /スタックが空です/);
  assert.deepEqual(game.inventory.map((held) => held.key), ["hacking"]);
});

test("a boss's weak spots: any number that counts will do, and the result says which", () => {
  const game = new Game({ difficulty: "hard", seed: 5 });
  game.target = 20;
  game.weakSpots = [30];
  game.stack = [..."6*5+8"].map((symbol, index) => ({ id: index + 1, symbol }));
  assert.equal(game.submit("6*5").target, 30);
  game.stack = [..."30"].map((symbol, index) => ({ id: index + 11, symbol }));
  game.submit("30");
  assert.ok(game.lastAwards.some(([title]) => title === "プリミティブ！")); // a weak spot written as it is
  game.stack = [..."2+3"].map((symbol, index) => ({ id: index + 21, symbol }));
  assert.throws(() => game.submit("2+3"), /計算結果は 5 です。20・30ではありません。/);
});

test("the search can also use k-fold factorials when asked (5!! = 15), and not otherwise", () => {
  const { findTenExpression } = require("../js/solver.js");
  const { checkFormula } = require("../js/expression.js");
  const cards = ["4", "!", "!", "+", "2"].map((symbol, index) => ({ id: index + 1, symbol }));
  assert.equal(findTenExpression(cards), null); // the desktop version's search: none
  const answer = findTenExpression(cards, { multifactorial: true });
  assert.ok(answer && answer.includes("!!"), answer);
  assert.equal(checkFormula(cards, answer).value.toString(), "10"); // 4!! + 2 = 8 + 2
});
