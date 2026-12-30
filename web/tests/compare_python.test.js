// Answer the same formulas with the JavaScript port and the Python version, and compare.
// Needs Python 3 (python3 or python); skipped when it is not installed.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { evaluate, ExpressionError, WILD_NUMBER, WILD_OPERATOR, shortNumbers } = require("../js/expression.js");
const { Game } = require("../js/game.js");

const ORACLE = path.join(__dirname, "python_oracle.py");

function findPython() {
  for (const command of ["python3", "python"]) {
    const probe = spawnSync(command, ["-c", "import sys; print(sys.version_info[0])"], { encoding: "utf8" });
    if (probe.status === 0 && probe.stdout.trim() === "3") return command;
  }
  return null;
}

function askPython(python, cases) {
  const run = spawnSync(python, [ORACLE], {
    input: JSON.stringify(cases),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, PYTHONIOENCODING: "utf-8" },
  });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}

function answerInJs(case_) {
  try {
    if ("evaluate" in case_) return { ok: true, value: shortNumbers(evaluate(case_.evaluate).toString()) }; // (format_value)
    const game = new Game();
    game.stack = case_.stack.map((symbol, index) => ({ id: index, symbol }));
    const { used } = game.submit(case_.formula);
    return { ok: true, value: "10", used: used.map((card) => card.id).sort((a, b) => a - b), awards: game.lastAwards };
  } catch (error) {
    if (!(error instanceof ExpressionError)) throw error;
    return { ok: false, message: error.message, kind: error.kind };
  }
}

// A small, seeded random number generator, so a failure can be repeated.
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

const pick = (random, list) => list[Math.floor(random() * list.length)];

// Formulas that are mostly well formed, with values worth comparing.
function wellFormed(random, depth = 0) {
  const roll = random();
  if (depth > 3 || roll < 0.3) {
    const length = random() < 0.8 ? 1 : 2 + Math.floor(random() * 2);
    let digits = "";
    for (let i = 0; i < length; i++) digits += pick(random, "0123456789");
    return digits;
  }
  if (roll < 0.4) return `(${wellFormed(random, depth + 1)})`;
  if (roll < 0.47) return `-${wellFormed(random, depth + 1)}`;
  if (roll < 0.52) return `r${wellFormed(random, depth + 1)}`;
  if (roll < 0.56) return `${pick(random, "123456789")}${pick(random, ["!", "!!", "'"])}`;
  if (roll < 0.6) return `log${pick(random, "23456789")}_${wellFormed(random, depth + 1)}`;
  const operator = pick(random, ["+", "-", "*", "/", "^", "--"]);
  return `${wellFormed(random, depth + 1)}${operator}${wellFormed(random, depth + 1)}`;
}

// Formulas full of square roots of non-squares (√2, √(√2), √8...).
function withRoots(random, depth = 0) {
  const roll = random();
  if (depth > 2 || roll < 0.3) {
    return pick(random, ["r2", "r3", "r5", "r6", "r8", "r12", "r(r2)", "r(r(2))", "2", "3", "10", "r(2/3)", "r50", "r(99999)"]);
  }
  if (roll < 0.4) return `(${withRoots(random, depth + 1)})`;
  if (roll < 0.47) return `r(${withRoots(random, depth + 1)})`;
  if (roll < 0.55) return `(${withRoots(random, depth + 1)})^${pick(random, ["2", "3", "4", "-1", "-2", "8", "20"])}`;
  if (roll < 0.62) return `log(${withRoots(random, depth + 1)})_(${withRoots(random, depth + 1)})`;
  const operator = pick(random, ["+", "-", "*", "/", "*", "/"]);
  return `${withRoots(random, depth + 1)}${operator}${withRoots(random, depth + 1)}`;
}

// Anything the input box accepts, to compare error messages.
function noise(random) {
  const alphabet = ["0", "1", "2", "5", "9", "+", "-", "*", "/", "^", "!", "r", "'", "(", ")", "_", "log", "l", "o", "g", "x", " "];
  let formula = "";
  const length = 1 + Math.floor(random() * 10);
  for (let i = 0; i < length; i++) formula += pick(random, alphabet);
  return formula;
}

function makeCases(count, seed) {
  const random = seeded(seed);
  const cases = [];
  const symbols = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "+", "-", "*", "/", "^", "!", "√", "log", "'", WILD_NUMBER, WILD_OPERATOR];
  for (let i = 0; i < count; i++) {
    const formula = random() < 0.75 ? wellFormed(random) : noise(random);
    if (random() < 0.4) {
      cases.push({ evaluate: formula.split(" ").join("") || "1" });
      continue;
    }
    const stack = [];
    const size = Math.floor(random() * 12);
    for (let j = 0; j < size; j++) stack.push(pick(random, symbols));
    cases.push({ stack, formula });
  }
  // Submissions that do make 10 (f*0 vanishes), from shuffled cards with wild cards and spares,
  // so the matching of cards on success is compared too.
  for (let i = 0; i < 1200; i++) {
    const formula = `10+(${wellFormed(random)})*0`;
    const cards = [...formula.replace(/log/g, "L")].filter((c) => !"()_".includes(c)).map((c) => (c === "L" ? "log" : c === "r" ? "√" : c));
    const stack = cards.map((symbol) => (random() < 0.15 ? (/[0-9]/.test(symbol) ? WILD_NUMBER : WILD_OPERATOR) : symbol));
    for (let j = 0; j < 3; j++) stack.push(pick(random, symbols));
    for (let j = stack.length - 1; j > 0; j--) {
      const k = Math.floor(random() * (j + 1));
      [stack[j], stack[k]] = [stack[k], stack[j]];
    }
    cases.push({ stack, formula });
  }
  // Square roots that stay roots (√2), their sums, products, powers, quotients and logs.
  for (let i = 0; i < 1500; i++) {
    const formula = withRoots(random);
    cases.push(random() < 0.7 ? { evaluate: formula } : { stack: [...formula.replace(/log/g, "L")].filter((c) => !"()_".includes(c))
      .map((c) => (c === "L" ? "log" : c === "r" ? "√" : c)), formula });
  }
  // Fixed cases from the rules, checked every time.
  for (const formula of ["7+3", "4--6", "4-(-6)", "2*-3", "2*--3", "9---8", "-2^2", "(-2)^2", "017-7", "10/0", "0^-1",
    "5!!", "r9+7", "log3_9+8", "log5_(5^7)+3", "7'+10", "(3+7)'", "1/3*30", "0", "", "  ", "10+0", "3+7)",
    "log(r2)_32", "(r2)^20", "r2*r2+8", "r8-r2-r2+10", "1/(r2-1)-r2+9", "(r2+r3)^2-2*r6+5", "r(3+2*r2)", "2/(r(r2)+1)",
    "log(r(r2))_2+6", "r(100!)", "(r2)^(r2)", "r2!", "-r2*3", "r(-2)", "log(1+r2)_2",
    "4^(3/2)+2", "log(2^(1/2))_32", "(-8)^(1/3)+12", "2^(1/3)", "(r2)^(2/3)", "16^(3/4)+2", "8^(1/6)", "(-4)^(1/2)",
    "27^(-2/3)", "0^(1/2)+10", "0^(-1/2)", "2^(1/200)", "(r2)^(2/4)", "(10^30)^(1/3)",
    "(3+7", "7-(1-4", ")7+3(",
    // The answer of a power held to 100,000 digits, and big numbers shortened in messages (2026-12-27).
    "(9^99)^99", "((9^99)^99)^99", "10+0*((9^99)^99)^99", "(99!)^99", "((99!)^99)^99", "(9^99)^(-99)", "2^100/3",
    "2^99/3", "-(9^40)", "10^30", "(1+r2)^99", "(r(r2))^100", "((99!)^99)^6", "((99!)^99)^7",
    // A factorial's answer held to 100,000 digits, no longer the number to 100 (2026-12-30).
    "102!/100!", "101!", "200!!/198!!", "25205!/25204!", "25206!", "50000!!", "3!!!", "(5!)!/119!"]) {
    cases.push({ evaluate: formula });
    cases.push({ stack: [...formula].filter((c) => !"() _".includes(c)), formula });
  }
  return cases;
}

const python = findPython();
// The publishing check sets this, so a missing Python fails instead of quietly skipping.
const REQUIRE_PYTHON = process.env.CREATEN_REQUIRE_PYTHON === "1";

test("the JavaScript port answers exactly like the Python version", { skip: python || REQUIRE_PYTHON ? false : "Python 3 is not installed" }, () => {
  assert.ok(python, "Python 3 is required here (CREATEN_REQUIRE_PYTHON=1)");
  const cases = makeCases(4000, 20261207);
  const expected = askPython(python, cases);
  let differences = [];
  cases.forEach((case_, index) => {
    const actual = answerInJs(case_);
    try {
      assert.deepEqual(actual, expected[index]);
    } catch {
      differences.push({ case: case_, javascript: actual, python: expected[index] });
    }
  });
  assert.deepEqual(differences.slice(0, 5), [], `${differences.length} of ${cases.length} cases differ`);
  // Make sure the comparison was meaningful: plenty of successes, errors and fatal ones.
  const ok = expected.filter((answer) => answer.ok).length;
  const madeTen = expected.filter((answer) => answer.ok && answer.used).length;
  const fatal = expected.filter((answer) => answer.kind && answer.kind !== "error").length;
  console.log(`compared ${cases.length} cases: ${ok} calculated (${madeTen} made 10 from cards), ${fatal} fatal`);
  assert.ok(ok > 400, `only ${ok} cases calculated`);
  assert.ok(madeTen > 500, `only ${madeTen} submissions made 10`);
  assert.ok(fatal > 20, `only ${fatal} fatal cases`);
});
