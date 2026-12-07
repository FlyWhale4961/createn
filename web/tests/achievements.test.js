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
  assert.equal(achievementView(tracker.rows(), { tab: "hidden" }).length, 2);
});

const { WILD_NUMBER } = require("../js/expression.js");
const deal = (game, symbols) => {
  game.stack = [...symbols].map((symbol, index) => ({ id: index + 1, symbol }));
  game.nextId = symbols.length + 1;
};

test("アンヴィタシオン・オ・ルーヴル: five kinds of award at once, no wild card", () => {
  let { game, shown } = setUp();
  deal(game, "2*3+8/2-0");
  game.submit("2*3+8/2-0"); // four kinds
  assert.ok(!shown.includes("アンヴィタシオン・オ・ルーヴル"));
  deal(game, "100/2/2/5+5*1-0");
  game.submit("100/2/2/5+5*1-0"); // six kinds
  assert.ok(shown.includes("アンヴィタシオン・オ・ルーヴル"));
  ({ game, shown } = setUp());
  const symbols = [..."100/2/2/5+5*1-0"];
  symbols[1] = WILD_NUMBER;
  deal(game, symbols);
  game.submit("100/2/2/5+5*1-0");
  assert.ok(!shown.includes("アンヴィタシオン・オ・ルーヴル"));
});

test("大解放 and セールスお断り", () => {
  let { tracker, game, shown } = setUp();
  game.listener("purchased_item", "unleashed_number");
  game.listener("purchased_item", "hourglass");
  game.listener("purchased_item", "unleashed_operator");
  assert.ok(!shown.includes("大解放"));
  ({ tracker, game, shown } = setUp());
  game.listener("purchased_item", "unleashed_operator");
  game.listener("purchased_item", "unleashed_number");
  assert.ok(shown.includes("大解放"));
  tracker.shopLockOn(game);
  assert.ok(shown.includes("セールスお断り"));
});

test("任意コード実行？ is not for the free play after a clear", () => {
  const { profile, tracker, shown } = setUp();
  profile.unlocked.time_free = "2026-01-01T00:00:00";
  tracker.enterFreePlay();
  assert.equal(tracker.commandTyped(["time"]), false);
  const commandGame = new Game({ difficulty: "hard" });
  commandGame.unlimitedTime = true;
  tracker.gameStarted(commandGame);
  assert.equal(tracker.commandTyped(["time", "number"]), false); // number is not found yet
  assert.equal(tracker.commandTyped(["time"]), true);
  assert.ok(shown.includes("任意コード実行？"));
});

test("そこに無ければ無いですね: the same cheat sheet, ten times in a row, finding nothing", () => {
  const { game, shown } = setUp();
  deal(game, "11");
  const sheet = SHOP_CATALOG.find((entry) => entry.key === "cheat_sheet");
  game.inventory = [sheet, sheet];
  for (let i = 0; i < 9; i++) game.activateItem(1);
  game.activateItem(2); // the other sheet breaks the run
  assert.ok(!shown.includes("そこに無ければ無いですね"));
  for (let i = 0; i < 9; i++) game.activateItem(1);
  assert.ok(!shown.includes("そこに無ければ無いですね"));
  game.activateItem(1);
  assert.ok(shown.includes("そこに無ければ無いですね"));
  assert.equal(game.inventory.length, 2);
});

test("どうしようもないよね waits for the stack to be full (Easy holds 14)", async () => {
  const { tracker, game, shown } = setUp((cards) => provesNoTen(cards, { timeLimit: 20 }));
  game.limit = 14;
  const symbols = [..."23456789922299"];
  let n = 0;
  game.rng.choice = () => symbols[n++];
  game.rng.random = () => 0.9;
  game.difficulty = { ...game.difficulty, operatorShare: null };
  for (let i = 0; i < 10; i++) game.draw();
  assert.equal(tracker.proof, null, "ten cards: room for four more");
  for (let i = 0; i < 4; i++) game.draw();
  assert.ok(tracker.proof, "the proof starts when the stack is full");
  await tracker.gameEnded(game, "give_up");
  assert.ok(shown.includes("どうしようもないよね"));
});
