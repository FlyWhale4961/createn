// The page's way of computing (configureMath lazy): a factorial over 100 or an exponent over ±100 is fine
// when it disappears, and an error with the limit said when its value is needed.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluate, configureMath, ExpressionError, POWER_BIG_ERROR, FACTORIAL_BIG_ERROR } = require("../js/expression.js");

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
    ["1^24235879", "1"], ["(2435096!)'", "0"], ["2435096!'+10", "10"], ["(200!)*0+10", "10"], ["0*200!+10", "10"],
    ["(200!)^0*10", "10"], ["(-1)^(200!)", "1"], ["(-1)^1001", "-1"], ["0^(200!)", "0"], ["200!-200!+10", "10"],
    ["200!/200!*10", "10"], ["log2_(2^1000)", "1000"], ["r(200!)'", "0"], ["(200!)!'", "0"], ["-(200!)*0", "0"],
    ["101!!'", "0"], ["2^101*0", "0"], ["10^-200*0", "0"], ["(200!+5)*0+10", "10"], ["1^(2^1000)", "1"],
  ]) assert.equal(value(formula), expected, formula);
});

test("what is too big is an error, with the limit, when its value is needed", () => {
  for (const formula of ["2^1000", "2^1000/2^999", "2^101+1", "(r2)^200"]) assert.equal(error(formula).message, POWER_BIG_ERROR, formula);
  for (const formula of ["200!", "200!+1", "r(200!)", "log2_(200!)", "(200!)^2"]) assert.equal(error(formula).message, FACTORIAL_BIG_ERROR, formula);
  assert.equal(error("0^-1000").fatal, true);
  assert.equal(error("(-(200!))!").message, "階乗には0以上の整数を使ってください。");
  assert.equal(error("2^(r(200!))").message, FACTORIAL_BIG_ERROR); // whether it is whole is not known
});

test("the strict way (the window version's) is still the default", () => {
  configureMath({ lazy: false });
  assert.throws(() => evaluate("1^1000"), { message: POWER_BIG_ERROR });
  assert.throws(() => evaluate("200!'"), { message: FACTORIAL_BIG_ERROR });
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
