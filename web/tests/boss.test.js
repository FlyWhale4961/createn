"use strict";
// The rules of a boss fight (boss.js), without the page: the ground every boss shares and Β's own kind.
const test = require("node:test");
const assert = require("node:assert/strict");
const { Game, SHOP_CATALOG } = require("../js/game.js");
const SHOP_CHEAT = SHOP_CATALOG.find((entry) => entry.key === "cheat_sheet");
const { BossFight, BOSSES, BOSS_RULES, bossItem, templeLetter, PARITY } = require("../js/boss.js");
const PARITY_NAME = { even: PARITY.even.name };

// A fight with Β, its random numbers given (the boss's own: the frenzy, the thrown digits).
function fight(numbers = [0.5]) {
  const game = new Game({ difficulty: "hard", seed: 7 });
  let i = 0;
  const random = () => numbers[i++ % numbers.length];
  return { game, boss: new BossFight(BOSSES["2"], game, { random }) };
}
const cards = (game, symbols, extra = {}) => [...symbols].map((symbol) => ({ id: game.nextId++, symbol, ...extra }));

test("a fight sets the game to the boss's ways: its number, a third operators, no clear, its own hooks", () => {
  const { game, boss } = fight();
  assert.equal(game.target, 20);
  assert.equal(game.difficulty.operatorShare, BOSS_RULES.OPERATOR_SHARE);
  assert.equal(boss.hp, 1000);
  assert.equal(boss.lives, 5);
  assert.equal(boss.untilAttack, 8);
  assert.equal(game.stackName, "偶数の");
  // Even mode: odd digits are neither drawn nor written.
  assert.equal(game.drawFilter("3"), false);
  assert.equal(game.drawFilter("4"), true);
  assert.equal(game.drawFilter("+"), true);
});

test("Β: the other mode's digits are refused, but a wild number may be any digit", () => {
  const { game } = fight();
  game.stack = cards(game, "3+8*2");
  assert.throws(() => game.submit("3+8*2"), /今は偶数モードです。3 は使えません/);
  game.stack = [...cards(game, "*4"), { id: game.nextId++, symbol: "★" }];
  game.stack[2].symbol = require("../js/expression.js").WILD_NUMBER;
  assert.equal(game.submit("5*4").target, 20); // the wild card as 5
});

test("a draw: 2 damage, the countdown, and the attack when it runs out (not on a draw that overflowed)", () => {
  const { game, boss } = fight();
  for (let i = 0; i < 7; i++) assert.equal(boss.afterDraw().attack, false);
  assert.equal(boss.hp, 1000 - 7 * BOSS_RULES.DRAW_DAMAGE);
  game.stack = cards(game, "11111111111"); // over the limit
  assert.equal(boss.afterDraw().attack, false); // settled first; the attack comes on the next draw
  game.stack = [];
  assert.equal(boss.afterDraw().attack, true);
  assert.equal(boss.untilAttack, 8);
});

test("Β's attack switches the stack (each with its own limit); プロテクトプロンプト stops one", () => {
  const { game, boss } = fight();
  game.stack.push(...cards(game, "2+4"));
  game.limit = 13; // a bag bought in even mode
  const even = game.stack;
  boss.applyItem(bossItem("boss_guard"));
  assert.deepEqual(boss.attack(), { guarded: true });
  assert.equal(game.stack, even);
  const outcome = boss.attack();
  assert.equal(outcome.kind, "swap");
  assert.equal(outcome.mode.name, "奇数");
  assert.deepEqual(game.stack, []);
  assert.equal(game.limit, 10);
  assert.equal(game.stackName, "奇数の");
  boss.attack();
  assert.equal(game.stack, even);
  assert.equal(game.limit, 13);
});

test("a number made: 4 × its points, twice that with 力の札; three in one mode for 3本の矢", () => {
  const { game, boss } = fight();
  assert.equal(boss.afterMake({ earned: 3 }).amount, 12);
  boss.usePower();
  const blow = boss.afterMake({ earned: 3 });
  assert.deepEqual([blow.amount, blow.doubled, boss.power], [24, true, 2]);
  boss.afterMake({ earned: 1 });
  assert.equal(boss.kind.modeMakes, 3);
  boss.attack();
  assert.equal(boss.kind.modeMakes, 0);
  assert.equal(game.target, 20);
});

test("the frenzy starts under a quarter, once; then the attack comes after 3–10 draws (at 8)", () => {
  const { boss } = fight([0, 0.999]);
  assert.equal(boss.damage(700).frenzy, false);
  assert.equal(boss.damage(60).frenzy, true);
  assert.equal(boss.damage(10).frenzy, false);
  const seen = new Set(Array.from({ length: 6 }, () => boss.nextAttack()));
  assert.deepEqual([...seen].sort((a, b) => a - b), [3, 10]);
});

test("Β's thrown digit: of the other mode, and an ordinary carried one after the next switch", () => {
  const { game, boss } = fight([0.5]);
  boss.attack(); // odd now
  const junk = boss.kind.throwDigit();
  assert.ok("02468".includes(junk.symbol));
  assert.equal(boss.kind.sealedCard(junk), true);
  boss.attack();
  boss.attack(); // odd again
  assert.equal(junk.carried, true);
  assert.equal(boss.kind.sealedCard(junk), false);
  assert.equal(game.stack.includes(junk), true);
});

test("持ち込み袋: 2 a bag; a card comes out carried only in the other mode", () => {
  const { game, boss } = fight();
  game.inventory.push(bossItem("boss_bag"));
  game.stack = cards(game, "48+");
  boss.kind.stacks.even = game.stack;
  assert.throws(() => boss.kind.moveBag(new Set(game.stack.map((card) => card.id)), new Set()), /2枚まで/);
  const [four] = game.stack;
  boss.kind.moveBag(new Set([four.id]), new Set());
  boss.kind.moveBag(new Set(), new Set([four.id])); // straight out again, same mode
  assert.equal(four.carried, undefined);
  boss.kind.moveBag(new Set([four.id]), new Set());
  boss.attack(); // odd
  boss.kind.moveBag(new Set(), new Set([four.id]));
  assert.equal(four.carried, true);
  assert.deepEqual(boss.kind.awards([four]), [BOSS_RULES.RULE_BREAK]); // ルールブレイク！
});

test("a sealed card is passed over for a wild one: 8+12 with a sealed 1 takes the wild number", () => {
  const { game, boss } = fight();
  const { WILD_NUMBER } = require("../js/expression.js");
  assert.ok(boss.kind.sealed("1")); // 偶数モード
  game.stack = cards(game, ["8", "1", "+", "2", WILD_NUMBER]);
  const previewed = game.preview("8+12").used.map((card) => card.symbol);
  assert.ok(previewed.includes(WILD_NUMBER) && !previewed.includes("1"));
  game.submit("8+12");
  assert.deepEqual(game.stack.map((card) => card.symbol), ["1"]); // the sealed 1 stays
  assert.ok(game.lastAwards.some(([title]) => title === "ルールブレイク！"));
});

test("カンニングペーパー leaves the sealed cards out: none found is none, even if they could make 20", () => {
  const { game } = fight();
  game.stack = cards(game, ["1", "8", "0", "/", "9"]); // 偶数モード: 1 and 9 sealed; 180/9 would need them
  game.inventory = [SHOP_CHEAT];
  assert.match(game.activateItem(1), /見つかりませんでした/);
  game.stack = cards(game, ["1", "8", "*", "2", "+", "4"]); // 8*2+4 = 20, with the sealed 1 left alone
  game.inventory = [SHOP_CHEAT];
  game.activateItem(1);
  assert.ok(![...game.currentHint()].some((id) => game.stack.find((card) => card.id === id).symbol === "1"));
});

test("ルールブレイク！ with a wild number as a digit of the other mode, not as one of this mode", () => {
  const { game, boss } = fight();
  const { WILD_NUMBER } = require("../js/expression.js");
  assert.equal(boss.kind.now().name, PARITY_NAME.even); // 偶数モード: 5 is the other mode's
  const titles = () => game.lastAwards.map(([title]) => title);
  game.stack = cards(game, ["4", "*", WILD_NUMBER]);
  game.submit("4*5");
  assert.ok(titles().includes("ルールブレイク！"));
  game.stack = cards(game, ["4", "4", "*", "+", WILD_NUMBER]);
  game.submit("4*4+4");
  assert.ok(!titles().includes("ルールブレイク！"));
});

test("癒しのアミュレット: a twentieth of a heart a draw; nothing saved up at full HP", () => {
  const { game, boss } = fight();
  game.inventory.push(bossItem("boss_heal"));
  for (let i = 0; i < 5; i++) boss.afterDraw();
  assert.equal(boss.mend, 0);
  boss.loseLife();
  let mended = false;
  for (let i = 0; i < 20; i++) mended = boss.afterDraw().mended || mended;
  assert.equal(mended, true);
  assert.equal(boss.lives, 5);
});

test("hearts and continues: a lost heart resets that stack; a continue, every heart and every stack", () => {
  const { game, boss } = fight();
  game.stack.push(...cards(game, "24"));
  boss.attack();
  game.stack.push(...cards(game, "13"));
  boss.loseLife();
  boss.resetLost();
  assert.deepEqual(game.stack, []);
  assert.equal(boss.kind.waiting().cards.length, 2); // the even stack waits on
  assert.equal(boss.canContinue(0), false); // no prime stack
  assert.equal(boss.canContinue(1), true);
  boss.continueFight();
  assert.deepEqual([boss.lives, boss.continues, boss.kind.waiting().cards.length], [5, 1, 0]);
  boss.continueFight();
  boss.continueFight();
  assert.equal(boss.canContinue(5), false); // three in a fight
});

test("the temples' letters spell TETRACHTYS", () => {
  assert.equal([..."0123456789"].map(templeLetter).join(""), "TETRACHTYS");
});
