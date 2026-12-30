// The tracker's own behaviour around the page: 「どうしようもないよね」 at the end, announcing, the play count.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { Game, SHOP_CATALOG, DIFFICULTIES } = require("../js/game.js");
const { Tracker, achievementView } = require("../js/achievements.js");
const { provesNoTen } = require("../js/solver.js");
const save = require("../js/save.js");

function setUp() {
  const profile = save.emptyProfile();
  const shown = [];
  let saves = 0;
  const tracker = new Tracker({ profile, catalog: SHOP_CATALOG, difficulties: DIFFICULTIES,
    save: () => { saves += 1; }, notify: (entry) => shown.push(entry.name) });
  const game = new Game({ difficulty: "hard" });
  tracker.gameStarted(game);
  game.listener = (event, data) => tracker.handle(game, event, data);
  return { profile, tracker, game, shown, saves: () => saves };
}

// 「どうしようもないよね」 is judged at the end (2026-12-27): nothing is proven or told while playing; a game that ends
// with the stack full hands that stack over (the card one too many left out), and the page proves it.
function fillStack(game, symbols) {
  let n = 0;
  game.rng.choice = () => symbols[n++];
  game.rng.random = () => 0.9;
  game.difficulty = { ...game.difficulty, operatorShare: null };
  for (let i = 0; i < symbols.length; i++) game.draw();
}

test("「どうしようもないよね」 is told only after the game, once its full stack is proven", async () => {
  const { tracker, game, shown } = setUp();
  fillStack(game, ["1", "1", "1", "1", "1", "1", "1", "1", "+", "1", "1"]); // 1+1+1... never reaches 10 with one +
  assert.ok(game.stackOver, "the eleventh card is one too many");
  assert.equal(shown.includes("どうしようもないよね"), false, "nothing is told while playing");
  await tracker.gameEnded(game, "stack");
  assert.equal(tracker.hopelessCards.length, 10, "the full stack, without the card one too many");
  assert.ok(!tracker.hopelessCards.some((card) => card.id === game.gameOverDrawnId));
  assert.equal(await provesNoTen(tracker.hopelessCards, { timeLimit: 20 }), true);
  tracker.hopelessProven();
  assert.ok(shown.includes("どうしようもないよね"));
});

test("「どうしようもないよね」 is not looked for where it would not be unlocked", async () => {
  const notFull = setUp();
  fillStack(notFull.game, ["1", "1", "+"]);
  await notFull.tracker.gameEnded(notFull.game, "give_up");
  assert.equal(notFull.tracker.hopelessCards, null, "the stack was not full");
  const got = setUp();
  got.profile.unlocked.hopeless = "2026-12-27T00:00:00";
  fillStack(got.game, [..."1111111111"]);
  await got.tracker.gameEnded(got.game, "give_up");
  assert.equal(got.tracker.hopelessCards, null, "already unlocked");
  const free = setUp();
  fillStack(free.game, [..."1111111111"]);
  free.tracker.suppressed = true; // free play after a clear, hidden commands
  await free.tracker.gameEnded(free.game, "give_up");
  assert.equal(free.tracker.hopelessCards, null, "nothing is unlocked there");
  const boss = setUp();
  fillStack(boss.game, [..."1111111111"]);
  boss.tracker.scope = "pilgrimage"; // a boss fight: only 巡礼モード's achievements
  await boss.tracker.gameEnded(boss.game, "give_up");
  assert.equal(boss.tracker.hopelessCards, null, "not Make10モード");
  const make10 = setUp();
  fillStack(make10.game, [..."1111111111"]);
  make10.tracker.scope = "make10";
  await make10.tracker.gameEnded(make10.game, "give_up");
  assert.equal(make10.tracker.hopelessCards.length, 10, "a full stack given up on: proven on the result screen too");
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
  const rows = achievementView(tracker.rows(), { tab: "normal", sort: "rarity_down" })
    .filter(([entry]) => !entry.masked);
  assert.equal(rows[0][0].rarity, "SS");
  assert.equal(rows.at(-1)[0].rarity, "C");
  const cs = rows.filter(([entry]) => entry.rarity === "C").map(([entry]) => entry.key);
  const usual = tracker.rows().filter(([entry]) => entry.rarity === "C" && !entry.hidden).map(([entry]) => entry.key);
  assert.deepEqual(cs, usual);
  assert.equal(achievementView(tracker.rows(), { tab: "hidden" }).length, 4); // (トリセツ読まない派: 巡礼・八, hidden)
});

test("the 実績 page filters by mode; 巡礼モード's stay 「？？？」 until a 10 at their temple", () => {
  const { tracker } = setUp();
  const names = (mode) => achievementView(tracker.rows(), { tab: "normal", mode }).map(([entry]) => entry.name);
  assert.ok(names("speed").includes("リセマラ") && !names("speed").includes("はじめの一歩"));
  assert.ok(names("make10").includes("はじめの一歩") && !names("make10").includes("リセマラ"));
  assert.deepEqual(names("pilgrimage"), Array(26).fill("？？？"));
  // Masked rows go last in either rarity order.
  assert.equal(achievementView(tracker.rows(), { tab: "normal", sort: "rarity_up" }).at(-1)[0].masked, true);
  tracker.profile.pilgrimage = { open: true, temples: { 2: { opened: true } } };
  assert.ok(names("pilgrimage").includes("討伐-二"));
  tracker.profile.pilgrimage = { open: true, temples: {} };
  tracker.profile.unlocked.two_swords = "2026-12-13T00:00:00";
  assert.deepEqual(names("pilgrimage").filter((name) => name !== "？？？"), ["二刀流"]);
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

test("どうしようもないよね needs the stack full (Easy holds 14)", async () => {
  const short = setUp();
  short.game.limit = 14;
  fillStack(short.game, [..."2345678992"]);
  await short.tracker.gameEnded(short.game, "give_up");
  assert.equal(short.tracker.hopelessCards, null, "ten cards: room for four more");
  const { tracker, game, shown } = setUp();
  game.limit = 14;
  fillStack(game, [..."23456789922299"]);
  await tracker.gameEnded(game, "give_up");
  assert.equal(await provesNoTen(tracker.hopelessCards, { timeLimit: 20 }), true);
  tracker.hopelessProven();
  assert.ok(shown.includes("どうしようもないよね"));
});

test("打ち出の小槌 makes an item every twenty draws, never another mallet; two make 止まらない物欲", () => {
  const { game, shown } = setUp();
  game.limit = 40;
  game.points = 100;
  const mallet = SHOP_CATALOG.find((entry) => entry.key === "magic_mallet");
  game.buy(mallet);
  assert.equal(game.itemLabel(0), "打ち出の小槌（0/20・あと10個）");
  const offered = [];
  const randrange = game.rng.randrange.bind(game.rng);
  game.rng.randrange = (n) => (n === 1000 ? 500 : randrange(n)); // never the rare 解き放たれた○○
  const choice = game.rng.choice.bind(game.rng);
  game.rng.choice = (options) => {
    if (typeof options[0] === "object") {
      offered.push(options);
      return options.find((entry) => entry.key === "breaker");
    }
    return choice(options);
  };
  for (let i = 0; i < 19; i++) game.draw();
  assert.equal(game.itemLabel(0), "打ち出の小槌（19/20・あと10個）");
  game.draw();
  assert.equal(game.itemLabel(0), "打ち出の小槌（0/20・あと9個）");
  assert.deepEqual(game.inventory.map((entry) => entry.key), ["magic_mallet", "breaker"]);
  assert.ok(!offered[0].some((entry) => entry.key === "magic_mallet"));
  assert.match(game.takeNotices()[0], /打ち出の小槌から「ランダムブレイカー」/);
  assert.deepEqual(game.takeNoticeSounds(), ["shop_buy.mp3"]); // kept in the bag: the sound of getting it
  assert.ok(shown.includes("打ち出の小槌を使おう！"));
  game.buy(mallet);
  assert.ok(shown.includes("止まらない物欲"));
  assert.deepEqual(game.malletCountsHeld(), [0, 0]);
  // With the bag full, the next one makes nothing: お腹いっぱい.
  assert.ok(!shown.includes("お腹いっぱい"));
  game.inventoryLimit = game.inventory.length;
  for (let i = 0; i < 20; i++) game.draw();
  assert.ok(shown.includes("お腹いっぱい"));
  assert.match(game.takeNotices().at(-1), /満杯/);
  assert.deepEqual(game.takeNoticeSounds(), []); // nothing came: no sound
});

test("打ち出の小槌 makes ten items at the most, and is gone with the tenth", () => {
  const { Game, ITEM_BY_KEY, MALLET_MAX } = require("../js/game.js");
  const game = new Game({ difficulty: "hard", seed: 3 });
  game.limit = 400;
  game.inventoryLimit = 20;
  game.inventory = [ITEM_BY_KEY.breaker, ITEM_BY_KEY.magic_mallet];
  game.rng.randrange = (n) => (n === 1000 ? 500 : 0);
  game.rng.choice = (options) => (typeof options[0] === "object" ? options.find((entry) => entry.key === "scratch") : options[0]);
  for (let i = 0; i < 20 * (MALLET_MAX - 1); i++) game.draw();
  assert.deepEqual(game.malletMadeHeld(), [9]);
  assert.equal(game.itemLabel(1), "打ち出の小槌（0/20・あと1個）");
  game.takeNotices();
  for (let i = 0; i < 20; i++) game.draw();
  assert.deepEqual(game.inventory.map((entry) => entry.key), ["breaker", ...Array(10).fill("scratch")]);
  assert.match(game.takeNotices().at(-1), /10個のアイテムを出し終えて、消えました/);
  assert.deepEqual([game.malletCountsHeld(), game.malletMadeHeld()], [[], []]);
});

test("定期購入プラン: +2.5% each, told as 7.5%", () => {
  const { Game, ITEM_BY_KEY } = require("../js/game.js");
  const game = new Game({ difficulty: "hard", seed: 1 });
  assert.equal(game.itemStatus(ITEM_BY_KEY.subscription), "ショップ出現率 5% → 7.5%");
  game.inventory = [ITEM_BY_KEY.subscription];
  assert.match(game.activateItem(1), /7.5%になりました/);
  assert.ok(Math.abs(game.shopChance - 0.075) < 1e-9);
  for (let i = 0; i < 12; i++) { game.inventory = [ITEM_BY_KEY.subscription]; game.activateItem(1); }
  assert.ok(Math.abs(game.shopChance - 0.30) < 1e-9); // the cap
});

test("近未来の懐中時計 holds the time until the next real draw", () => {
  const { game, shown } = setUp();
  game.limit = 40;
  const watch = SHOP_CATALOG.find((entry) => entry.key === "pocket_watch");
  const digitDraw = SHOP_CATALOG.find((entry) => entry.key === "digit_draw");
  game.inventory = [watch, digitDraw];
  game.activateItem(1);
  assert.equal(game.timeFrozen, true);
  game.activateItem(1); // a draw by an item does not end it
  assert.equal(game.timeFrozen, true);
  game.draw();
  assert.equal(game.timeFrozen, false);
  assert.ok(shown.includes("近未来の懐中時計を使おう！"));
});

test("スピードの師・王・神 come only with the end of a スピードモード play", () => {
  const { profile, tracker, shown } = setUp();
  tracker.speedFinished(99);
  assert.deepEqual(shown, []);
  tracker.speedFinished(150);
  assert.deepEqual(shown, ["スピードの師", "スピードの王"]);
  tracker.enterFreePlay(); // judged even after a clear in the main game
  tracker.speedFinished(200);
  assert.deepEqual(shown, ["スピードの師", "スピードの王", "スピードの神"]);
  assert.ok(["speed_100", "speed_150", "speed_200"].every((key) => key in profile.unlocked));
  tracker.speedFinished(99, { tenCards: true }); // 今から本気出す needs both
  assert.ok(!shown.includes("今から本気出す"));
  tracker.speedFinished(100, { tenCards: true });
  assert.equal(shown.at(-1), "今から本気出す");
});

test("びっくりするほど5: 5!!! and nothing more, in Make10モード and スピードモード", () => {
  const { tracker, game, shown } = setUp();
  game.stack = [..."5!!!*1"].map((symbol, index) => ({ id: index + 1, symbol }));
  game.submit("5!!!*1", new Set());
  assert.ok(!shown.includes("びっくりするほど5"));
  game.stack = [..."5!!!"].map((symbol, index) => ({ id: index + 11, symbol }));
  game.submit("5!!!", new Set());
  assert.ok(shown.includes("びっくりするほど5"));
  const other = setUp();
  other.tracker.speedMadeTen("5!!!");
  assert.deepEqual(other.shown, ["びっくりするほど5"]);
  assert.ok(tracker.isUnlocked("surprise_ten"));
});

test("そうさせてもらってます: 0^0 itself, in Make10モード and スピードモード", () => {
  const { tracker, game, shown } = setUp();
  for (const [index, formula] of ["10^0*10", "0^0!+10"].entries()) { // 10^0, and 0^(0!) = 0^1, are not 0^0
    game.stack = [...formula].map((symbol, at) => ({ id: index * 20 + at + 1, symbol }));
    game.submit(formula, new Set());
  }
  assert.ok(!shown.includes("そうさせてもらってます"));
  game.stack = [..."0^0*5*2"].map((symbol, index) => ({ id: index + 61, symbol }));
  game.submit("0^0*5*2", new Set());
  assert.ok(shown.includes("そうさせてもらってます"));
  const other = setUp();
  other.tracker.speedMadeTen("2^0^0*9+1");
  assert.deepEqual(other.shown, ["そうさせてもらってます"]);
  assert.ok(tracker.isUnlocked("zero_power_zero"));
});

test("そうさせてもらってます: a 0^0 that only comes out in the computing counts too", () => {
  for (const formula of ["7+2--0^(1')", "(3-3)^(2-2)*10"]) { // 0^(1') = 0^0, and (3-3)^(2-2)
    const { game, shown } = setUp();
    game.stack = [...formula].map((symbol, index) => ({ id: index + 1, symbol }));
    game.submit(formula, new Set());
    assert.ok(shown.includes("そうさせてもらってます"), formula);
  }
  const { game, shown } = setUp();
  game.stack = [..."0^(1'+1)+10"].map((symbol, index) => ({ id: index + 1, symbol })); // 0^1
  game.submit("0^(1'+1)+10", new Set());
  assert.ok(!shown.includes("そうさせてもらってます"));
  const other = setUp();
  other.tracker.speedMadeTen("(1-1)^0+9", { zeroPowerZero: true });
  assert.deepEqual(other.shown, ["そうさせてもらってます"]);
});

test("天衣無縫: no pass, 200P and five kinds of 芸術点 (コンボ！ aside), ten in all", () => {
  const { tracker, shown } = setUp();
  const awardCounts = { "コンボ！": 30, "演算たくさん！": 2, "1愛好家！": 1, "算数ではなく数学！": 2,
                        "在庫処理の鬼！": 2, "-収集家！": 1, "All Clear！": 2 };
  tracker.speedFinished(209, { passes: 1, awardCounts });
  tracker.speedFinished(199, { awardCounts });
  tracker.speedFinished(209, { awardCounts: { ...awardCounts, "All Clear！": 1 } }); // nine in all
  tracker.speedFinished(209, { awardCounts: { "コンボ！": 30, "演算たくさん！": 6, "在庫処理の鬼！": 6 } });
  // Five kinds and ten in all, but no All Clear！.
  tracker.speedFinished(209, { awardCounts: { ...awardCounts, "All Clear！": 0, "演算たくさん！": 4 } });
  assert.ok(!shown.includes("天衣無縫"));
  tracker.speedFinished(209, { passes: 0, awardCounts });
  assert.ok(shown.includes("天衣無縫"));
});

test("迸るニューロン: fifty 10s in one スピードモード play", () => {
  const { tracker, shown } = setUp();
  tracker.speedFinished(120, { makes: 49 });
  assert.ok(!shown.includes("迸るニューロン"));
  tracker.speedFinished(120, { makes: 50 });
  assert.ok(shown.includes("迸るニューロン"));
});

test("an item 打ち出の小槌 sets off at once sounds item.mp3 only", () => {
  const { Game, ITEM_BY_KEY, IMMEDIATE_ITEM_KEYS } = require("../js/game.js");
  const immediate = [...IMMEDIATE_ITEM_KEYS][0];
  const game = new Game({ difficulty: "hard", seed: 3 });
  game.points = 100;
  game.limit = 40; // (twenty draws)
  game.buy(ITEM_BY_KEY.magic_mallet);
  game.rng.randrange = () => 500;
  game.rng.choice = (options) => (typeof options[0] === "object" ? options.find((entry) => entry.key === immediate) : options[0]);
  for (let i = 0; i < 20; i++) game.draw();
  assert.match(game.takeNotices().join(), /即時発動/);
  assert.deepEqual(game.takeNoticeSounds(), ["item.mp3"]);
});

test("おつとめ品 is this version's own: listed with the page's items (半額シール), not in the Python version's list", () => {
  const { PAGE_CATALOG } = require("../js/game.js");
  const page = new Tracker({ profile: {}, catalog: PAGE_CATALOG, difficulties: DIFFICULTIES });
  const plain = new Tracker({ profile: {}, catalog: SHOP_CATALOG, difficulties: DIFFICULTIES });
  assert.ok(page.achievements.some((entry) => entry.key === "bargain_goods" && entry.name === "おつとめ品" && entry.rarity === "B"));
  assert.ok(page.achievements.some((entry) => entry.key === "use_half_sticker"));
  assert.ok(!plain.achievements.some((entry) => entry.key === "bargain_goods"));
});

test("Happy New Year！ (hidden, this version's own): this year's number, whichever year it is", () => {
  const { PAGE_CATALOG } = require("../js/game.js");
  const page = new Tracker({ profile: {}, catalog: PAGE_CATALOG, difficulties: DIFFICULTIES });
  const entry = page.achievements.find((each) => each.key === "happy_new_year");
  assert.equal(entry.condition, `${new Date().getFullYear()}を作る`);
  assert.equal(entry.hidden, true);
  assert.equal(entry.hint, "時期によって難易度が上下しそうです");
  const { checkFormula } = require("../js/expression.js");
  try {
    checkFormula([{ id: 1, symbol: "2" }, { id: 2, symbol: "0" }, { id: 3, symbol: "2" }, { id: 4, symbol: "6" }], "2026");
    assert.fail("2026 is not 10");
  } catch (error) {
    assert.ok(error.value.equals(2026)); // the page compares it with this year
  }
});

test("while a mode is played, only its own achievements are unlocked", () => {
  const { profile, tracker, shown } = setUp();
  tracker.scope = "pilgrimage"; // a boss fight
  tracker.unlock("fatal_error");
  tracker.unlock("speed_reroll");
  assert.deepEqual(shown, []);
  tracker.unlock("empty_fort");
  assert.deepEqual(shown, ["空城の計"]);
  tracker.scope = "speed";
  tracker.unlockOutsideGame("fatal_error");
  assert.ok(!("fatal_error" in profile.unlocked));
  tracker.unlockOutsideGame("speed_reroll");
  assert.ok("speed_reroll" in profile.unlocked);
  tracker.scope = "make10";
  tracker.unlock("fatal_error");
  assert.ok("fatal_error" in profile.unlocked);
  tracker.scope = null; // menus, results: anything
  tracker.unlock("three_arrows");
  assert.ok("three_arrows" in profile.unlocked);
});

function pageSetUp() {
  const { PAGE_CATALOG } = require("../js/game.js");
  const profile = save.emptyProfile();
  const shown = [];
  const tracker = new Tracker({ profile, catalog: PAGE_CATALOG, difficulties: DIFFICULTIES, save: () => {},
    notify: (entry) => shown.push(entry.name) });
  const game = new Game({ difficulty: "hard", pageItems: true });
  tracker.gameStarted(game);
  game.listener = (event, data) => tracker.handle(game, event, data);
  return { tracker, game, shown };
}
const offer = (key) => ({ key, name: key, price: 3 });

test("しつこい！！: five shops in a row left with nothing bought (a purchase starts the count again)", () => {
  const { tracker, game, shown } = pageSetUp();
  for (let i = 0; i < 4; i += 1) tracker.shopClosed(game, false);
  tracker.shopClosed(game, true);
  for (let i = 0; i < 4; i += 1) tracker.shopClosed(game, false);
  assert.deepEqual(shown, []);
  tracker.shopClosed(game, false);
  assert.deepEqual(shown, ["しつこい！！"]);
});

test("いい加減に来てほしい: the first three shops entered with the points for one, none shown", () => {
  const { tracker, game, shown: all } = pageSetUp();
  const got = () => all.filter((name) => name === "いい加減に来てほしい");
  const plain = [offer("hourglass"), offer("scratch")];
  game.points = 99; // not enough on ハード (100P): not counted, and one shown then does not matter
  tracker.shopOpened(game, [offer("unleashed_number")]);
  game.points = 150;
  tracker.shopOpened(game, plain);
  tracker.shopOpened(game, [offer("unleashed_operator")]); // shown with the points for it: the count stops
  tracker.shopOpened(game, plain);
  tracker.shopOpened(game, plain);
  tracker.shopOpened(game, plain);
  assert.deepEqual(got(), []);
  tracker.purchasedItem(game, "unleashed_operator"); // bought: counted anew
  game.operatorsUnleashed = true;
  tracker.shopOpened(game, plain);
  tracker.shopOpened(game, [offer("unleashed_operator")]); // the one bought: it does not count
  assert.deepEqual(got(), []);
  tracker.shopOpened(game, plain);
  assert.deepEqual(got(), ["いい加減に来てほしい"]);
});

test("ここまで来たのに: a game over with one 解き放たれた○○; 完食完飲: an 打ち出の小槌 used up", async () => {
  const { tracker, game, shown } = pageSetUp();
  game.numbersUnleashed = true;
  await tracker.gameEnded(game, "give_up"); // not a game over
  assert.ok(!shown.includes("ここまで来たのに"));
  await tracker.gameEnded(game, "stack");
  assert.ok(shown.includes("ここまで来たのに"));
  game.listener("mallet_spent", null);
  assert.ok(shown.includes("完食完飲"));
});
