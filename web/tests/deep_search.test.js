// The deep search (solver.js deepSearch): it computes as the game does, so whatever a formula the cards
// allow makes, the search finds too; when it says "none, proven", no formula of those cards makes it.
// Checked against random formulas read by the game itself (the game's reading is the referee).
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { Fraction } = require("../js/fraction.js");
const { evaluate, consumedSymbols, findItems, ExpressionError, WILD_NUMBER, WILD_OPERATOR } = require("../js/expression.js");
const { deepSearchNow } = require("../js/solver.js");

const { configureMath, CARD_OF_CHAR } = require("../js/expression.js");
configureMath({ lazy: true }); // the page's numbers (π, Γ, half-integer factorials; too big is fine when it disappears)
const cards = (symbols) => symbols.map((symbol, id) => ({ id, symbol: CARD_OF_CHAR[symbol] || symbol }));

function seeded(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (random, list) => list[Math.floor(random() * list.length)];

// Small formulas of every kind the game reads (roots, logs, factorials, k-fold factorials, ', powers).
function formula(random, depth = 0) {
  const roll = random();
  if (depth > 2 || roll < 0.3) {
    const leaf = random();
    return leaf < 0.08 ? "pi" : leaf < 0.8 ? pick(random, "0123456789") : pick(random, "123456789") + pick(random, "0123456789");
  }
  if (roll < 0.34) return `g(${formula(random, depth + 1)})`;
  if (roll < 0.38) return `(-(${formula(random, depth + 1)}))`;
  if (roll < 0.46) return `r(${formula(random, depth + 1)})`;
  if (roll < 0.54) return `(${formula(random, depth + 1)})${pick(random, ["!", "!", "!!", "'"])}`;
  if (roll < 0.62) return `log(${formula(random, depth + 1)})_(${formula(random, depth + 1)})`;
  return `(${formula(random, depth + 1)}${pick(random, ["+", "-", "*", "/", "^"])}${formula(random, depth + 1)})`;
}

test("known misses of the quick search are found: log(√2)_32 = 10, 10!/9! = 10", () => {
  assert.equal(deepSearchNow(cards(["2", "3", "2", "√", "log"])).expression, "log(r(2))_(32)");
  const { expression } = deepSearchNow(cards(["1", "0", "9", "!", "!", "/"]), { timeLimit: 20 });
  assert.ok(expression);
  assert.ok(evaluate(expression, { lazy: true }).equals(10));
});

test("none, proven, only when nothing can make it", () => {
  assert.deepEqual(deepSearchNow(cards(["1", "1", "1"])), { expression: null, proven: true });
  assert.deepEqual(deepSearchNow(cards(["9", "9", "!", "!", "/"])), { expression: null, proven: true });
  // Out of room: not proven.
  const tight = deepSearchNow(cards(["9", "8", "7", "+", "*", "-", "/", "^", "!", "6"]), { limits: { values: 50, perSet: 20, bits: 4096 } });
  assert.equal(tight.proven, false);
});

test("whatever a random formula of the cards makes, the deep search finds (never 'none, proven')", () => {
  const random = seeded(20261218);
  let checked = 0;
  for (let i = 0; i < 4000 && checked < 300; i++) {
    const source = formula(random);
    let value;
    try {
      value = evaluate(source, { lazy: true });
    } catch (error) {
      if (error instanceof ExpressionError) continue;
      throw error;
    }
    if (!value.isRational()) continue;
    const target = value.rational();
    const symbols = consumedSymbols(source);
    if (symbols.length > 7) continue;
    // Sometimes a card more, and wild cards in place of some.
    if (random() < 0.3) symbols.push(pick(random, ["3", "+", "*", "!"]));
    const stack = symbols.map((symbol) => (random() < 0.1 && !["pi", "g"].includes(symbol) ? (/[0-9]/.test(symbol) ? WILD_NUMBER : WILD_OPERATOR) : symbol));
    const result = deepSearchNow(cards(stack), { target, timeLimit: 10 });
    assert.ok(result.expression || !result.proven, `${source} = ${target} with [${stack}]: proven none`);
    if (result.expression) {
      assert.ok(evaluate(result.expression, { lazy: true }).equals(target), result.expression);
      assert.doesNotThrow(() => findItems(cards(stack), result.expression));
    }
    checked += 1;
  }
  assert.ok(checked >= 200, `only ${checked} formulas checked`);
});

test("π, Γ and half-integer factorials: exact, and found by the deep search", () => {
  const value = (formula) => String(evaluate(formula));
  for (const [formula, expected] of [["(3/2)!/(1/2)!", "3/2"], ["g4", "6"], ["g(1/2)^2/pi", "1"], ["pi/pi*10", "10"],
    ["(30*pi+30)/(pi+1)", "30"], ["(pi^2-1)/(pi-1)-pi+9", "10"], ["log(pi)_(pi^2)", "2"], ["(201/2)!*0+10", "10"]]) {
    assert.equal(value(formula), expected, formula);
  }
  for (const [formula, message] of [["g0", /Γには/], ["(1/2)!!", /多重階乗/], ["(-1)!", /半整数/], ["r(rpi)", /4分の1乗/], ["2^pi", /整数/]]) {
    assert.throws(() => evaluate(formula), message, formula);
  }
  const found = deepSearchNow(cards(["3", "2", "1", "2", "/", "/", "!", "!", "/"]), { target: new Fraction(3, 2), useAll: true });
  assert.ok(evaluate(found.expression).equals(new Fraction(3, 2)));
  assert.ok(deepSearchNow(cards(["pi", "1", "+", "pi", "1", "+", "/", "3", "0", "*"]), { target: 30, useAll: true }).expression);
});

test("÷√π written /rpi takes no card when it is free (a boss fight's rule); the search uses it up to 4 times", () => {
  configureMath({ freeRootPi: true });
  try {
    assert.deepEqual(consumedSymbols("(1/2)!*2/rpi*10"), ["1", "/", "2", "!", "*", "2", "*", "1", "0"]);
    assert.deepEqual(consumedSymbols("rpi*pi"), ["r", "pi", "*", "pi"]); // √π alone is not free
    assert.equal(String(evaluate("(1/2)!*2/rpi*10")), "10");
    const found = deepSearchNow(cards(["1", "2", "/", "!", "*", "2", "*", "2", "0"]), { target: 20, freeRootPi: true, useAll: true });
    assert.ok(found.expression, found.expression);
    const needed = deepSearchNow(cards(["Γ", "2.5", "*", "4"]), { target: 3, freeRootPi: true, lazy: true });
    assert.ok(needed.expression && needed.expression.includes("/rpi"), needed.expression); // Γ(5/2)÷√π×4
    assert.ok(evaluate(found.expression).equals(20));
    assert.doesNotThrow(() => findItems(cards(["1", "2", "/", "!", "*", "2", "*", "2", "0"]), found.expression));
    assert.equal(deepSearchNow(cards(["1", "1"]), { freeRootPi: true }).proven, false); // never a proof
  } finally {
    configureMath({ freeRootPi: false });
  }
  assert.deepEqual(consumedSymbols("rpi"), ["r", "pi"]); // otherwise √ and π are cards
});

test("only digits: one number or nothing (プリミティブ！), answered at once", () => {
  const { digitsOnlyAnswer } = require("../js/solver.js");
  const { WILD_NUMBER } = require("../js/expression.js");
  assert.deepEqual(digitsOnlyAnswer(cards(["3", "1", "0", "7"]), 10), { expression: "10", proven: false });
  assert.deepEqual(digitsOnlyAnswer(cards(["3", "1", "7"]), 10), { expression: null, proven: true });
  assert.deepEqual(digitsOnlyAnswer(cards(["0", "3", WILD_NUMBER]), 30), { expression: "30", proven: false });
  assert.deepEqual(digitsOnlyAnswer(cards(["2", "0", "6", "2"]), 2026), { expression: "2026", proven: false });
  assert.equal(digitsOnlyAnswer(cards(["3", "+", "7"]), 10), null); // not only digits: search
});

test("digits and one + or * card: two numbers at most, answered at once", () => {
  const { singleOperatorAnswer, deepSearchNow } = require("../js/solver.js");
  const { WILD_NUMBER } = require("../js/expression.js");
  assert.deepEqual(singleOperatorAnswer(cards(["3", "+", "7"]), 10), { expression: "3+7", proven: false });
  assert.deepEqual(singleOperatorAnswer(cards(["1", "0", "+", "7"]), 10), { expression: "10", proven: false }); // fewest cards
  assert.deepEqual(singleOperatorAnswer(cards(["0", "2", "*", "5"]), 10), { expression: "2*5", proven: false });
  assert.deepEqual(singleOperatorAnswer(cards([WILD_NUMBER, "+", "6"]), 10), { expression: "4+6", proven: false });
  assert.deepEqual(singleOperatorAnswer(cards(["1", "9", "+", "3", "7", "2", "4"]), 50), { expression: "1+49", proven: false });
  const none = cards(["9", "9", "9", "+", "8", "8", "7", "7", "6", "6"]);
  assert.deepEqual(singleOperatorAnswer(none, 10), { expression: null, proven: true });
  assert.equal(deepSearchNow(none, { timeLimit: 20 }).proven, true); // the same as the search that goes through all
  assert.equal(singleOperatorAnswer(cards(["3", "-", "7"]), 10), null); // − and ÷: searched
  assert.equal(singleOperatorAnswer(cards(["3", "+", "+", "7"]), 10), null);
  assert.equal(singleOperatorAnswer(cards(["3", "+", "!"]), 10), null);
});
