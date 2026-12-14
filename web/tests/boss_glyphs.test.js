// boss_glyphs.js holds the bosses' emblems. It must be exactly what web/tools/boss_glyphs.py writes.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { BOSS_GLYPHS } = require("../js/boss_glyphs.js");

function findPython() {
  for (const command of ["python3", "python"]) {
    const probe = spawnSync(command, ["-c", "import sys; print(sys.version_info[0])"], { encoding: "utf8" });
    if (probe.status === 0 && probe.stdout.trim() === "3") return command;
  }
  return null;
}
const python = findPython();
const skip = !python && process.env.CREATEN_REQUIRE_PYTHON !== "1" ? "Python 3 not found" : false;

test("an emblem for each boss: 0-9, Ω and Χ, as a capital and a small letter", () => {
  assert.deepEqual(Object.keys(BOSS_GLYPHS), ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "Ω", "Χ"]);
  for (const glyph of Object.values(BOSS_GLYPHS)) {
    for (const svg of [glyph.upper, glyph.lower]) assert.match(svg, /^<svg [^>]*viewBox="0 0 100 130"/);
  }
  assert.equal(BOSS_GLYPHS["2"].name, "ベータ");
  assert.ok(!BOSS_GLYPHS["Χ"].upper.includes("var(--boss-gold")); // Χ has no heart
});

test("boss_glyphs.js is what web/tools/boss_glyphs.py writes", { skip }, () => {
  const tools = path.resolve(__dirname, "..", "tools");
  const run = spawnSync(python, ["-c", "import sys; sys.path.insert(0, sys.argv[1]); import boss_glyphs; "
    + "sys.stdout.reconfigure(encoding='utf-8'); sys.stdout.write(boss_glyphs.page_module())", tools],
  { encoding: "utf8", env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(fs.readFileSync(path.resolve(__dirname, "..", "js", "boss_glyphs.js"), "utf8"), run.stdout,
    "run: python web/tools/boss_glyphs.py");
});
