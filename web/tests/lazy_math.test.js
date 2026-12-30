// The page's way of computing (configureMath lazy): a factorial over 100 or an exponent over ±100 is fine
// when it disappears, and an error with the limit said when its value is needed.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluate, configureMath, ExpressionError, POWER_BIG_ERROR, FACTORIAL_BIG_ERROR, VALUE_BIG_ERROR, shortNumbers }
  = require("../js/expression.js");
const { Game } = require("../js/game.js");

const value = (formula) => String(evaluate(formula, { lazy: true }));
const error = (formula) => {
  try {
    evaluate(formula, { lazy: true });
  } catch (caught) {
    assert.ok(caught instanceof ExpressionError);
    return caught;
  }
  assert.fail(`${formula} should not be computed`);
};

test("what is too big is fine when it disappears", () => {
  for (const [formula, expected] of [
    ["1^24235879", "1"], ["(2435096!)'", "0"], ["2435096!'+10", "10"], ["(30000!)*0+10", "10"], ["0*30000!+10", "10"],
    ["(30000!)^0*10", "10"], ["(-1)^(30000!)", "1"], ["(-1)^1001", "-1"], ["0^(30000!)", "0"], ["30000!-30000!+10", "10"],
    ["30000!/30000!*10", "10"], ["log2_(2^1000)", "1000"], ["r(30000!)'", "0"], ["(30000!)!'", "0"], ["-(30000!)*0", "0"],
    ["101!!'", "0"], ["2^101*0", "0"], ["10^-200*0", "0"], ["(30000!+5)*0+10", "10"], ["1^(2^1000)", "1"],
  ]) assert.equal(value(formula), expected, formula);
});

test("what is too big is an error, with the limit, when its value is needed", () => {
  for (const formula of ["2^1000", "2^1000/2^999", "2^101+1", "(r2)^200"]) assert.equal(error(formula).message, POWER_BIG_ERROR, formula);
  for (const formula of ["30000!", "30000!+1", "r(30000!)", "log2_(30000!)", "(30000!)^2"]) assert.equal(error(formula).message, FACTORIAL_BIG_ERROR, formula);
  assert.equal(error("0^-1000").fatal, true);
  assert.equal(error("(-(30000!))!").message, "階乗には0以上の整数を使ってください");
  assert.equal(error("2^(r(30000!))").message, FACTORIAL_BIG_ERROR); // whether it is whole is not known
});

test("the strict way (the window version's) is still the default", () => {
  configureMath({ lazy: false });
  assert.throws(() => evaluate("1^1000"), { message: POWER_BIG_ERROR });
  assert.throws(() => evaluate("30000!'"), { message: FACTORIAL_BIG_ERROR });
});

test("a result with √π is shown with √π kept (and the float after it)", () => {
  configureMath({ lazy: true });
  try {
    for (const [formula, expected] of [
      ["g(5/2)", "3√π/4（約1.32934）"],
      ["(5/2)!", "15√π/8（約3.32335）"],
      ["g(-1/2)", "-2√π（約-3.54491）"],
      ["g(1/2)^3", "π√π（約5.56833）"],
      ["r2*g(1/2)", "√(2π)（約2.50663）"],
      ["3/g(5/2)", "4/√π（約2.25676）"],
      ["g(1/2)^-1/3", "1/(3√π)（約0.188063）"],
      ["g(1/2)+g(1/2)^2-1", "π + √π - 1（約3.91405）"],
      ["g(1/2)/(1+g(1/2))", "√π/(√π + 1)（約0.639309）"],
      ["g(5/2)*2/rpi", "3/2"],
      ["r3", "約1.73205"], // no √π: as before (and as the window version)
    ]) assert.equal(String(evaluate(formula)), expected, formula);
  } finally {
    configureMath({ lazy: false });
  }
});

// 2026-12-27: a power's answer is held to 100,000 digits (its base's longest number in digits, times the exponent):
// powers of powers grew a hundredfold each, and (((9^99)^99)^99)^99 froze a tester's iPhone. On the page what is
// too big is still fine when it disappears.
test("a power's answer is held to 100,000 digits", () => {
  for (const formula of ["((9^99)^99)^99", "((99!)^99)^7", "(((9^99)^99)^99)^99", "((9^99)^99)^99+1"]) {
    assert.equal(error(formula).message, VALUE_BIG_ERROR, formula);
    configureMath({ lazy: false });
    assert.throws(() => evaluate(formula), { message: VALUE_BIG_ERROR }, formula);
  }
  assert.ok(value("((99!)^99)^6").length > 92000, "15442 digits x 6: within the limit");
  for (const [formula, expected] of [["10+0*((9^99)^99)^99", "10"], ["(((9^99)^99)^99)^0*10", "10"],
    ["10+((9^99)^99)^99/((9^99)^99)^99-1", "10"]]) assert.equal(value(formula), expected, formula);
  configureMath({ lazy: false });
  assert.throws(() => evaluate("10+0*((9^99)^99)^99"), { message: VALUE_BIG_ERROR });
});

test("big numbers in messages are shortened (over 30 digits)", () => {
  assert.equal(shortNumbers("1".repeat(30)), "1".repeat(30));
  assert.equal(shortNumbers(`計算結果は -${"12345678901".repeat(3)}/7 です`), "計算結果は -1234567890…（33桁）/7 です");
  const game = new Game({ difficulty: "mathematics" });
  game.stack = [..."9^99^99"].map((symbol, id) => ({ id, symbol }));
  assert.throws(() => game.submit("(9^99)^99"), { message: "計算結果は 3394962760…（9353桁） です。10ではありません。" });
});

// 2026-12-30: a factorial's answer is held to 100,000 digits (under 2^332192), no longer its number to 100:
// 102!/100! is worked out; what is too big is still fine on the page when it disappears.
test("a factorial's answer is held to 100,000 digits", () => {
  assert.equal(value("102!/100!"), "10302");
  assert.equal(value("25205!/25204!"), "25205"); // 99,996 digits: within
  assert.equal(error("25206!").message, FACTORIAL_BIG_ERROR); // 100,001 digits
  assert.equal(value("25206!*0+10"), "10");
  configureMath({ lazy: false });
  assert.equal(evaluate("102!/100!").toString(), "10302");
  assert.throws(() => evaluate("25206!*0+10"), { message: FACTORIAL_BIG_ERROR });
});
