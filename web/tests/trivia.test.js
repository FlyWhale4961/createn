// 「ちなみに…」 on the result reads like the Python version's result_trivia, and the hidden
// commands are read like apply_mode_commands reads them.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { drawTrivia, hintTrivia, percentText, formatG } = require("../js/records.js");
const { DIFFICULTIES, modeCommands } = require("../js/game.js");

function findPython() {
  for (const command of ["python3", "python"]) {
    const probe = spawnSync(command, ["-c", "import sys; print(sys.version_info[0])"], { encoding: "utf8" });
    if (probe.status === 0 && probe.stdout.trim() === "3") return command;
  }
  return null;
}
const python = findPython();
const REQUIRE_PYTHON = process.env.CREATEN_REQUIRE_PYTHON === "1";
const skip = python || REQUIRE_PYTHON ? false : "Python 3 is not installed";

function seeded(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function runPython(lines, input) {
  const script = ["import json, sys", `sys.path.insert(0, ${JSON.stringify(path.join(__dirname, "..", ".."))})`,
                  ...lines].join("\n");
  const run = spawnSync(python, ["-c", script], { input: JSON.stringify(input), encoding: "utf8",
    env: { ...process.env, PYTHONIOENCODING: "utf-8" }, maxBuffer: 64 * 1024 * 1024 });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}

test("「ちなみに…」 says what the Python version says", { skip }, () => {
  assert.ok(python, "Python 3 is required here (CREATEN_REQUIRE_PYTHON=1)");
  const random = seeded(10);
  const cases = [];
  const digits = "0123456789".split("");
  const operators = ["+", "-", "*", "/", "^", "!", "√", "log", "'", "ワイルド演算子"];
  for (let n = 0; n < 400; n++) {
    const kind = n % 4; // all digits, all operators, mixed, fewer than ten
    const length = kind === 3 ? Math.floor(random() * 10) : 10;
    const draws = [];
    for (let i = 0; i < length; i++) {
      const fromDigits = kind === 0 || (kind >= 2 && random() < 0.6);
      const pool = fromDigits ? digits : operators;
      draws.push(pool[Math.floor(random() * pool.length)]);
    }
    if (kind === 0 && random() < 0.5) { // with or without both 1 and 0
      draws[0] = "1";
      draws[1] = "0";
    }
    cases.push({ draws, difficulty: DIFFICULTIES[n % DIFFICULTIES.length].key, hint: n % 7 ? null : "7+3" });
  }
  const answer = runPython([
    "from unittest.mock import Mock, patch",
    "import createn",
    "out = []",
    "for case in json.load(sys.stdin):",
    "    game = Mock(first_ten_draws=case['draws'], difficulty=createn.DIFFICULTY_BY_KEY[case['difficulty']],",
    "                stack=[], game_over_drawn_item_id=None)",
    "    with patch('createn.find_ten_expression', return_value=case['hint']):",
    "        out.append(createn.result_trivia(game))",
    "print(json.dumps(out, ensure_ascii=False))",
  ], cases);
  cases.forEach((entry, i) => {
    const difficulty = DIFFICULTIES.find((d) => d.key === entry.difficulty);
    const text = drawTrivia(entry.draws, difficulty) ?? hintTrivia(entry.hint);
    assert.equal(text, answer[i], JSON.stringify(entry));
  });
});

test("percentages are rounded like Python's format(x, '.3g')", { skip }, () => {
  const random = seeded(3);
  const values = [0, 1, 0.5, 3.4567, 0.0099999, 0.01, 99.95, 100];
  for (let i = 0; i < 2000; i++) values.push(random() ** (1 + random() * 40) * 100);
  const answer = runPython([
    "import createn",
    "values = json.load(sys.stdin)",
    "print(json.dumps({'percent': [createn.percent_text(v / 100) for v in values],",
    "                  'g3': [format(v, '.3g') for v in values], 'g2': [format(v, '.2g') for v in values]}))",
  ], values);
  values.forEach((value, i) => {
    assert.equal(formatG(value, 3), answer.g3[i], String(value));
    assert.equal(formatG(value, 2), answer.g2[i], String(value));
    assert.equal(percentText(value / 100), answer.percent[i], String(value));
  });
});

test("hidden commands are read like the menu reads them", { skip }, () => {
  const inputs = ["time", " Time ", "time,number", "TIME, operator ,number", "time,", ",", "", "times",
                  "time number", "q", "7+3", "operator,operator", "number,time"];
  const answer = runPython(["import createn",
    "print(json.dumps([createn.mode_commands(text) for text in json.load(sys.stdin)]))"], inputs);
  inputs.forEach((text, i) => assert.deepEqual(modeCommands(text), answer[i], JSON.stringify(text)));
});
