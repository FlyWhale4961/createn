// content.js holds the texts shared with createn.py (説明書, tutorial, 一問一答, item notes).
// It must be exactly what web/tools/export_content.py writes, and every 一問一答 problem must be
// solvable in the browser with its known answer (the answers stay in createn.py, not in the page).
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { CONTENT } = require("../js/content.js");
const { Game } = require("../js/game.js");
const { ExpressionError } = require("../js/expression.js");

function findPython() {
  for (const command of ["python3", "python"]) {
    const probe = spawnSync(command, ["-c", "import sys; print(sys.version_info[0])"], { encoding: "utf8" });
    if (probe.status === 0 && probe.stdout.trim() === "3") return command;
  }
  return null;
}
const python = findPython();
const REQUIRE_PYTHON = process.env.CREATEN_REQUIRE_PYTHON === "1";
const ROOT = path.resolve(__dirname, "..", "..");
const skip = !python && !REQUIRE_PYTHON ? "Python 3 not found" : false;

function runPython(args, input) {
  const result = spawnSync(python, args, {
    cwd: ROOT, input, encoding: "utf8", env: { ...process.env, PYTHONIOENCODING: "utf-8" },
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

test("content.js is what export_content.py writes", { skip }, () => {
  const expected = runPython([path.join("web", "tools", "export_content.py"), "--print"]);
  const actual = fs.readFileSync(path.join(__dirname, "..", "js", "content.js"), "utf8");
  assert.equal(actual.replace(/\r\n/g, "\n"), expected.replace(/\r\n/g, "\n"),
               "content.js is out of date: run  python web/tools/export_content.py");
});

function quizGame(symbols) {
  const game = new Game({ difficulty: "hard", limit: symbols.length });
  game.stack = symbols.map((symbol, index) => ({ id: index + 1, symbol }));
  game.nextId = symbols.length + 1;
  game.unlimitedTime = true;
  return game;
}

test("every 一問一答 problem is solved by its answer, using every card", { skip }, () => {
  const answers = JSON.parse(runPython(["-c",
    "import json, createn; print(json.dumps({p.key: p.answer for p in createn.QUIZ_PROBLEMS}))"]));
  assert.equal(CONTENT.quiz.length, Object.keys(answers).length);
  for (const problem of CONTENT.quiz) {
    const game = quizGame(problem.symbols);
    const result = game.submit(answers[problem.key], null, { requireAll: true });
    assert.equal(game.stack.length, 0, problem.key);
    assert.ok(result.used.length === problem.symbols.length, problem.key);
  }
});

test("requireAll refuses a 10 that leaves cards", () => {
  const game = quizGame(["5", "+", "5", "1"]);
  assert.throws(() => game.submit("5+5", null, { requireAll: true }), ExpressionError);
  const free = quizGame(["5", "+", "5", "1"]);
  free.submit("5+5");
  assert.deepEqual(free.stack.map((card) => card.symbol), ["1"]);
});

test("the tutorial, manual and quiz texts are in place", () => {
  assert.ok(CONTENT.tutorial.steps.length >= 1);
  for (const step of CONTENT.tutorial.steps) {
    assert.ok(step.title && step.symbols.length && step.lines.length && step.after.length);
  }
  const links = CONTENT.manual.flatMap((tab) => tab.pages).filter((page) => page.link);
  assert.equal(links.length, 1);
  assert.equal(links[0].link[1], "prepared");
  for (const problem of CONTENT.quiz) assert.ok(!("answer" in problem), "answers are not shipped");
  // The secret stays a secret: the texts never speak of dividing by zero.
  const text = JSON.stringify(CONTENT);
  assert.ok(!/0除算|ゼロ除算|0で割/.test(text));
});

test("the achievements that open a 一問一答 problem say so as their reward", () => {
  const { QUIZ_REWARD, QUIZ_REWARD_KEYS, buildAchievements } = require("../js/achievements.js");
  const { SHOP_CATALOG, DIFFICULTIES } = require("../js/game.js");
  assert.deepEqual([...QUIZ_REWARD_KEYS].sort(), CONTENT.quiz.map((problem) => problem.unlock).sort());
  for (const entry of buildAchievements(SHOP_CATALOG, DIFFICULTIES)) {
    assert.equal(entry.reward.includes(QUIZ_REWARD), QUIZ_REWARD_KEYS.has(entry.key), entry.key);
  }
});

test("every line wording.js words its own way is a line of content.js", () => {
  const { WEB_WORDING } = require("../js/wording.js");
  const lines = new Set();
  const walk = (value) => {
    if (typeof value === "string") lines.add(value);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object") Object.values(value).forEach(walk);
  };
  walk(CONTENT);
  for (const line of Object.keys(WEB_WORDING)) assert.ok(lines.has(line), `not in content.js: ${line}`);
});

test("the page's tutorial (the first step split: cards, then keys) and Γ's guide can all be solved", () => {
  const { webTutorialSteps, GAMMA_GUIDE } = require("../js/wording.js");
  const { configureMath, checkFormula } = require("../js/expression.js");
  const steps = webTutorialSteps(CONTENT.tutorial.steps);
  assert.deepEqual(steps.slice(0, 2).map((step) => step.via), ["cards", "keys"]);
  assert.equal(steps.length, CONTENT.tutorial.steps.length + 3); // and the two shop steps at the end
  const stack = (symbols) => symbols.map((symbol, id) => ({ id, symbol }));
  for (const [formula, step] of [["3+7", steps[0]], ["6+4", steps[1]]]) {
    assert.equal(String(checkFormula(stack(step.symbols), formula, { target: 10 }).value), "10");
  }
  // The shop steps: no 10 before the shop; with what it sells, the 10 the step asks for.
  const [shop, clear] = steps.slice(-2);
  const { findTenExpression } = require("../js/solver.js");
  const { WILD_NUMBER, WILD_OPERATOR } = require("../js/expression.js");
  for (const step of [shop, clear]) {
    assert.ok(step.shop && step.afterShop.length === 2 && step.draw === null, step.title);
    assert.equal(findTenExpression(stack(step.symbols)), null, step.title);
  }
  // Either item it is made for makes the 10; nothing else it sells can be afforded (no step left stuck).
  assert.deepEqual(shop.shop.want, ["wild_number", "root_operator"]);
  assert.deepEqual(Object.keys(shop.explain), shop.shop.want); // after buying, only the one bought is explained
  assert.equal(String(checkFormula(stack([...shop.symbols, WILD_NUMBER]), "4+6", { target: 10 }).value), "10");
  assert.equal(String(checkFormula(stack([...shop.symbols, "√"]), "r4+8", { target: 10 }).value), "10");
  const { PAGE_CATALOG } = require("../js/game.js");
  for (const key of shop.shop.offers.filter((key) => !shop.shop.want.includes(key))) {
    assert.ok(PAGE_CATALOG.find((item) => item.key === key).price > shop.shop.points, key);
  }
  assert.deepEqual(clear.shop.offers, ["unleashed_number", "unleashed_operator"]);
  assert.equal(clear.shop.points, 200); // both at a hard game's 100P (the tutorial's game is hard)
  assert.equal(String(checkFormula(stack([WILD_NUMBER, WILD_OPERATOR, WILD_NUMBER]), "1+9", { target: 10 }).value), "10");
  const summary = require("../js/wording.js").webTutorialSummary(CONTENT.tutorial.summary);
  assert.ok(summary.indexOf("【クリアの条件】") < summary.indexOf("【ゲームオーバーになるとき】"));
  configureMath({ lazy: true, freeRootPi: true });
  try {
    const answers = ["g(5)+6", "24+6", "g(2.5)/rpi*40"]; // (the second after 解毒薬 has cured the 6)
    GAMMA_GUIDE.steps.forEach((step, i) => {
      assert.equal(String(checkFormula(stack(step.symbols), answers[i], { target: 30 }).value), "30", step.title);
    });
  } finally {
    configureMath({ lazy: false, freeRootPi: false });
  }
});
