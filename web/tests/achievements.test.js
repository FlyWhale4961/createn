// The tracker's own behaviour around the page: the first-ten proof, announcing, the play count.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { Game, SHOP_CATALOG, DIFFICULTIES } = require("../js/game.js");
const { Tracker, achievementView } = require("../js/achievements.js");
const { provesNoTen } = require("../js/solver.js");
const save = require("../js/save.js");

function setUp(prover = null) {
  const profile = save.emptyProfile();
  const shown = [];
  let saves = 0;
  const tracker = new Tracker({ profile, catalog: SHOP_CATALOG, difficulties: DIFFICULTIES, prover,
    save: () => { saves += 1; }, notify: (entry) => shown.push(entry.name) });
  const game = new Game({ difficulty: "hard" });
  tracker.gameStarted(game);
  game.listener = (event, data) => tracker.handle(game, event, data);
  return { profile, tracker, game, shown, saves: () => saves };
}

test("「どうしようもないよね」 is proven beside the game and counted by the end", async () => {
  const { tracker, game, shown } = setUp((cards) => provesNoTen(cards, { timeLimit: 20 }));
  let n = 0;
  const symbols = ["1", "1", "1", "1", "1", "1", "1", "1", "+", "1"]; // 1+1+1... never reaches 10 with one +
  game.rng.choice = () => symbols[n++];
  game.rng.random = () => 0.9;
  game.difficulty = { ...game.difficulty, operatorShare: null };
  for (let i = 0; i < 10; i++) game.draw();
  assert.ok(tracker.proof, "the proof starts with the tenth card");
  await tracker.gameEnded(game, "give_up");
  assert.ok(shown.includes("どうしようもないよね"));
});

test("the play count and its milestones come with the end of a game", async () => {
  const { profile, tracker, game, shown } = setUp();
  profile.plays = 9;
  await tracker.gameEnded(game, "timeout");
  assert.equal(profile.plays, 10);
  assert.deepEqual(shown, ["累計プレイ回数10回突破！"]);
});

test("after a clear (free play) nothing more unlocks", () => {
  const { tracker, game, shown } = setUp();
  tracker.enterFreePlay();
  game.stack = [{ id: 1, symbol: "1" }, { id: 2, symbol: "0" }];
  game.submit("10");
  assert.deepEqual(shown, []);
  tracker.unlockOutsideGame("tutorial"); // menus still unlock
  assert.deepEqual(shown, ["はじめの一歩"]);
});

test("the 実績 page sorts by rarity both ways, keeping the usual order within a rarity", () => {
  const { tracker } = setUp();
  const rows = achievementView(tracker.rows(), { tab: "normal", sort: "rarity_down" });
  assert.equal(rows[0][0].rarity, "SS");
  assert.equal(rows.at(-1)[0].rarity, "C");
  const cs = rows.filter(([entry]) => entry.rarity === "C").map(([entry]) => entry.key);
  const usual = tracker.rows().filter(([entry]) => entry.rarity === "C" && !entry.hidden).map(([entry]) => entry.key);
  assert.deepEqual(cs, usual);
  assert.equal(achievementView(tracker.rows(), { tab: "hidden" }).length, 1);
});
