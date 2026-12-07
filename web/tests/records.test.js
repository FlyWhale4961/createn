// The 記録 page's text is the Python version's (statistics_lines, format_record).
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const save = require("../js/save.js");
const { statisticsLines, formatRecord, formatDuration } = require("../js/records.js");

function findPython() {
  for (const command of ["python3", "python"]) {
    const probe = spawnSync(command, ["-c", "import sys; print(sys.version_info[0])"], { encoding: "utf8" });
    if (probe.status === 0 && probe.stdout.trim() === "3") return command;
  }
  return null;
}
const python = findPython();
const REQUIRE_PYTHON = process.env.CREATEN_REQUIRE_PYTHON === "1";

function seeded(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (random, list) => list[Math.floor(random() * list.length)];

function randomRecord(random, index) {
  const awards = {};
  for (const title of ["プリミティブ！", "コンボ！", "All Clear！", "+愛好家！", "7，総出動！", "√愛好家！"]) {
    if (random() < 0.4) awards[title] = 1 + Math.floor(random() * 4);
  }
  const cleared = random() < 0.15;
  const made = random() < 0.7;
  return {
    time: `2026-12-${String(1 + (index % 28)).padStart(2, "0")}T1${index % 10}:0${index % 6}:00`,
    difficulty: pick(random, ["easy", "normal", "hard", "mathematics"]),
    commands: random() < 0.1 ? ["time"] : [],
    reason: pick(random, ["stack", "timeout", "zero", "give_up"]),
    cleared, score: Math.floor(random() * 300), makes: Math.floor(random() * 40),
    points: Math.floor(random() * 50), total: Math.floor(random() * 120),
    clear_score: cleared ? Math.floor(random() * 300) : null, awards,
    highlight: made ? pick(random, ["7+3", "2*5", "(1+4)*2", "√9+7"]) : null,
    highlight_awards: made ? Object.keys(awards).slice(0, Math.floor(random() * 3)) : [],
    highlight_consumed: made ? 3 + Math.floor(random() * 6) : 0,
    seconds: Math.round(random() * 9000) / 10,
    achievements: [],
  };
}

test("the 記録 page reads exactly like the Python version's", { skip: python || REQUIRE_PYTHON ? false : "Python 3 is not installed" }, () => {
  assert.ok(python, "Python 3 is required here (CREATEN_REQUIRE_PYTHON=1)");
  const random = seeded(4);
  const summaries = [];
  const records = [];
  for (let n = 0; n < 40; n++) {
    const stats = save.emptyStats();
    const count = n === 0 ? 0 : Math.floor(random() * 30);
    for (let i = 0; i < count; i++) {
      const record = randomRecord(random, i);
      records.push(record);
      save.accumulate(stats, record);
    }
    const itemsUsed = {};
    for (const key of ["scratch", "time", "breaker", "double", "safety_net", "cheat_sheet", "hacking"]) {
      if (random() < 0.5) itemsUsed[key] = Math.floor(random() * 9);
    }
    summaries.push({ stats, plays: count + Math.floor(random() * 3), items_used: itemsUsed });
  }
  const script = [
    "import json, sys",
    `sys.path.insert(0, ${JSON.stringify(path.join(__dirname, "..", ".."))})`,
    "import createn",
    "data = json.load(sys.stdin)",
    "print(json.dumps({'lines': [createn.statistics_lines(s) for s in data['summaries']],",
    "                  'records': [createn.format_record(r) for r in data['records']],",
    "                  'durations': [createn.format_duration(x) for x in data['durations']]}, ensure_ascii=False))",
  ].join("\n");
  const durations = [0, 59.9, 60, 3599.5, 3600, 7322.2, 123456];
  const run = spawnSync(python, ["-c", script], { input: JSON.stringify({ summaries, records, durations }),
    encoding: "utf8", env: { ...process.env, PYTHONIOENCODING: "utf-8" }, maxBuffer: 64 * 1024 * 1024 });
  assert.equal(run.status, 0, run.stderr);
  const answer = JSON.parse(run.stdout);
  summaries.forEach((summary, i) => assert.deepEqual(statisticsLines(summary), answer.lines[i], `summary ${i}`));
  records.forEach((record, i) => assert.equal(formatRecord(record), answer.records[i]));
  durations.forEach((seconds, i) => assert.equal(formatDuration(seconds), answer.durations[i]));
});
