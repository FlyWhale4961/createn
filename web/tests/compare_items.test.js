// Play the same item scenarios with the JavaScript port and the Python version, and compare
// the game after every step (item_oracle.py). Also compare カンニングペーパー's search.
// Needs Python 3 (python3 or python); skipped when it is not installed.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { Game, SHOP_CATALOG, ITEM_BY_KEY, InventoryFullError, ItemError } = require("../js/game.js");
const { ExpressionError, WILD_NUMBER, WILD_OPERATOR } = require("../js/expression.js");
const { findTenExpression } = require("../js/solver.js");

const ORACLE = path.join(__dirname, "item_oracle.py");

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

function askPython(request) {
  const run = spawnSync(python, [ORACLE], {
    input: JSON.stringify(request),
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, PYTHONIOENCODING: "utf-8" },
  });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}

function seeded(seed) {
  return () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
}
const pick = (random, list) => list[Math.floor(random() * list.length)];

const SYMBOLS = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "+", "-", "*", "/", "^", "!", "√", "log", "'",
  WILD_NUMBER, WILD_OPERATOR];
const KEYS = SHOP_CATALOG.map((entry) => entry.key);
const DIFFICULTY_KEYS = ["easy", "normal", "hard", "mathematics"];
const FORMULAS = ["10", "7+3", "5*2", "2*5", "9+1", "1+9", "8+2", "6+4", "4+6", "3+7", "10/1", "20/2", "12-2", "5+5",
  "2^3+2", "3!+4", "r9+7", "1+2", "(1+4)*2"];

// Games that hold many cards and items in odd mixes, so that edges (full bags, empty stacks,
// VIP cards running out, safety nets) come up often.
function makeScenario(random) {
  const difficulty = pick(random, DIFFICULTY_KEYS);
  const stackSize = Math.floor(random() * 11);
  const stack = Array.from({ length: stackSize }, () => (random() < 0.7 ? pick(random, SYMBOLS.slice(0, 14)) : pick(random, SYMBOLS)));
  const inventory = Array.from({ length: 1 + Math.floor(random() * 3) }, () => pick(random, KEYS));
  const setup = {
    stack,
    points: Math.floor(random() * 30) + (random() < 0.1 ? 150 : 0),
    inventory,
    luckyNumber: pick(random, [0, 0, 0, 5, 50, 100]),
    luckyOperator: pick(random, [0, 0, 0, 5, 50, 100]),
    numbersUnleashed: random() < 0.08,
    operatorsUnleashed: random() < 0.08,
    double: pick(random, [0, 0, 0, 2]),
    combo: pick(random, [0, 0, 1, 3]),
    since: pick(random, [0, 1, 2]),
    shopLocked: random() < 0.1,
  };
  const actions = [];
  for (let i = 0; i < 10; i++) {
    const roll = random();
    if (roll < 0.3) actions.push(["buy", pick(random, KEYS), random() < 0.6 ? null : 1 + Math.floor(random() * 4)]);
    else if (roll < 0.6) {
      const position = random() < 0.9 ? 1 + Math.floor(random() * 3) : Math.floor(random() * 6);
      const targets = random() < 0.5 ? [] : Array.from({ length: 1 + Math.floor(random() * 3) }, () => 1 + Math.floor(random() * 8));
      actions.push(["activate", position, targets]);
    } else if (roll < 0.75) actions.push(["draw", pick(random, [null, null, "digit", "operator"])]);
    else if (roll < 0.83) actions.push(["submit", pick(random, FORMULAS)]);
    else if (roll < 0.93) actions.push(["offers"]);
    else actions.push(["status", pick(random, KEYS)]);
  }
  const numbers = Array.from({ length: 97 }, () => random());
  return { difficulty, setup, actions, numbers };
}

function errorKind(error) {
  if (error instanceof InventoryFullError) return "full";
  if (error instanceof ExpressionError) return "expression";
  if (error instanceof ItemError) return "item";
  return "runtime";
}

function snapshot(game) {
  return {
    stack: game.stack.map((card) => [card.id, card.symbol]),
    points: game.points, total: game.totalPoints, score: game.score, makes: game.makes,
    limit: game.limit, cap: game.mainTimeCap,
    inventory: game.inventory.map((entry) => entry.key),
    labels: game.inventory.map((_, index) => game.itemLabel(index)),
    vip: [...game.vipCharges], slots: game.shopSlots, inventoryLimit: game.inventoryLimit,
    luckyNumber: game.luckyNumberPercent, luckyOperator: game.luckyOperatorPercent,
    vipBonus: game.vipBonus, shopChance: Math.round(game.shopChance * 100),
    double: game.doubleMakesRemaining, hint: [...game.currentHint()].sort((a, b) => a - b),
    combo: game.comboCount, since: game.drawsSinceMake, window: game.comboWindow,
    net: game.safetyNetFired, itemAllClear: game.itemAllClear,
    cleared: game.clearResult !== null, numbersUnleashed: game.numbersUnleashed,
    operatorsUnleashed: game.operatorsUnleashed, shopRequested: game.shopRequested,
    awards: game.lastAwards, artCounts: game.artAwardCounts, discount: game.lastDiscount,
    over: game.stackOver,
  };
}

function runInJs(scenario) {
  let index = 0;
  const random = () => scenario.numbers[index++ % scenario.numbers.length];
  const game = new Game({ difficulty: scenario.difficulty, random });
  game.searchSeconds = 60;
  const setup = scenario.setup;
  game.stack = setup.stack.map((symbol, i) => ({ id: i + 1, symbol }));
  game.nextId = setup.stack.length + 1;
  game.points = setup.points;
  game.inventory = setup.inventory.map((key) => ITEM_BY_KEY[key]);
  game.luckyNumberPercent = setup.luckyNumber;
  game.luckyOperatorPercent = setup.luckyOperator;
  game.numbersUnleashed = setup.numbersUnleashed;
  game.operatorsUnleashed = setup.operatorsUnleashed;
  game.doubleMakesRemaining = setup.double;
  game.comboCount = setup.combo;
  game.drawsSinceMake = setup.since;
  game.shopLocked = setup.shopLocked;
  return scenario.actions.map((action) => {
    game.safetyNetFired = false;
    game.itemAllClear = false;
    game.shopRequested = false;
    const step = {};
    try {
      const [name] = action;
      if (name === "draw") step.result = game.draw(action[1]).symbol;
      else if (name === "buy") step.result = game.buy(ITEM_BY_KEY[action[1]], action[2]);
      else if (name === "activate") step.result = game.activateItem(action[1], action[2]);
      else if (name === "submit") step.result = game.submit(action[1]).used.map((card) => card.id);
      else if (name === "offers") step.result = game.shopOffers().map((entry) => entry.key);
      else if (name === "status") {
        const entry = ITEM_BY_KEY[action[1]];
        step.result = [game.itemStatus(entry), game.priceOf(entry)];
      }
    } catch (error) {
      step.error = [errorKind(error), error.message];
    }
    step.game = snapshot(game);
    return step;
  });
}

test("items, the shop and draws behave exactly like the Python version", { skip: python || REQUIRE_PYTHON ? false : "Python 3 is not installed" }, () => {
  assert.ok(python, "Python 3 is required here (CREATEN_REQUIRE_PYTHON=1)");
  const random = seeded(2026);
  const scenarios = Array.from({ length: 3000 }, () => makeScenario(random));
  // Hand-made cases for the trickier rules, checked every time.
  const base = { stack: [], points: 20, inventory: [], luckyNumber: 0, luckyOperator: 0, numbersUnleashed: false,
                 operatorsUnleashed: false, double: 0, combo: 0, since: 0, shopLocked: false };
  const numbers = [0.1, 0.5, 0.9, 0.3, 0.7];
  scenarios.push(
    // A VIP card halves five purchases, then leaves; its last use frees its own slot.
    { difficulty: "hard", numbers, setup: { ...base, points: 60, inventory: ["vip_card", "scratch", "breaker"] },
      actions: Array.from({ length: 6 }, () => ["buy", "double", null]) },
    // A safety net saves one overflow, even one caused by an item.
    { difficulty: "mathematics", numbers, setup: { ...base, stack: [..."12345678"], inventory: ["safety_net", "wild_number"] },
      actions: [["activate", 2, []], ["draw", null], ["draw", null]] },
    // Both 解き放たれた items clear the game.
    { difficulty: "easy", numbers, setup: { ...base, points: 200, stack: ["1", "+", "9"] },
      actions: [["buy", "unleashed_number", null], ["buy", "unleashed_operator", null], ["draw", null]] },
    // The cheat sheet finds a 10 and lights its cards; a broken card drops the hint.
    { difficulty: "hard", numbers, setup: { ...base, stack: ["7", "+", "3", "5"], inventory: ["cheat_sheet", "scratch"] },
      actions: [["activate", 1, []], ["activate", 1, [1]], ["submit", "7+3"]] },
    // A combo charm keeps a combo through two draws.
    { difficulty: "normal", numbers, setup: { ...base, stack: ["5", "+", "5", "2", "*", "5"], inventory: ["combo_charm"] },
      actions: [["submit", "5+5"], ["draw", null], ["draw", null], ["submit", "2*5"]] },
  );
  const answers = askPython({ scenarios }).scenarios;
  let compared = 0;
  scenarios.forEach((scenario, i) => {
    const mine = runInJs(scenario);
    mine.forEach((step, j) => {
      assert.deepEqual(step, answers[i][j],
        `scenario ${i}, step ${j}: ${JSON.stringify(scenario.actions[j])}\n${JSON.stringify(scenario.setup)}`);
      compared += 1;
    });
  });
  assert.ok(compared > 30000);
});

test("カンニングペーパー's search finds the same formula as the Python version", { skip: python || REQUIRE_PYTHON ? false : "Python 3 is not installed" }, () => {
  assert.ok(python, "Python 3 is required here (CREATEN_REQUIRE_PYTHON=1)");
  const random = seeded(77);
  const searches = [];
  for (let i = 0; i < 400; i++) {
    const size = 1 + Math.floor(random() * 7);
    searches.push(Array.from({ length: size }, () => (random() < 0.85 ? pick(random, SYMBOLS.slice(0, 14)) : pick(random, SYMBOLS))));
  }
  searches.push(["7", "+", "3"], ["1", "0"], ["2", "2", "2", "2", "+", "+"], ["3", "!", "4", "+"], ["9", "√", "7", "+"],
    ["log", "3", "9", "8", "+"], [WILD_NUMBER, WILD_NUMBER], [WILD_OPERATOR, "5", "5"], ["5", "'"], []);
  const answers = askPython({ searches }).searches;
  searches.forEach((symbols, i) => {
    const mine = findTenExpression(symbols.map((symbol, index) => ({ id: index + 1, symbol })), { timeLimit: 60 });
    assert.equal(mine, answers[i], `cards: ${JSON.stringify(symbols)}`);
  });
});
