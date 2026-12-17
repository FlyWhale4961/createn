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

test("プロテクトプロンプト is kept in a slot in every boss fight, and says what it stops there", () => {
  const { boss } = fight();
  const guard = boss.item("boss_guard");
  assert.equal(guard.held, true);
  assert.match(guard.description, /次に来る攻撃を1回防ぐ/);
  assert.match(boss.useItem(guard), /Β の攻撃を1回防ぐ/);
  assert.equal(boss.guards, 1);
  assert.deepEqual(boss.attack(), { guarded: true });
  assert.ok(boss.offers([], { choice: () => "boss_guard" }).at(-1).held);
  const { boss: epsilonFight } = epsilon();
  assert.match(epsilonFight.item("boss_guard").description, /次に来る妨害を1回防ぐ/);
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
  game.inventory.push({ ...bossItem("boss_heal") }); // as bought: its own copy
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

// ---------- Ε (chorusKind) ----------
const { CHORUS, EPSILON_PARTS, turnAt } = require("../js/boss.js");
function epsilon() {
  const game = new Game({ difficulty: "hard", seed: 7 });
  return { game, boss: new BossFight(BOSSES["5"], game, { random: () => 0.5 }) };
}

test("Ε: the music's turns — 8 bars (19.2 s) for each part, then the chance's 8, looping at 115.2 s", () => {
  assert.ok(Math.abs(CHORUS.loop - 48 * CHORUS.bar) < 1e-9);
  assert.deepEqual([0, 19.19, 19.2, 57.6, 95.9, 96, 115.1, 115.2, 134.4].map(turnAt), [0, 0, 1, 3, 4, 5, 5, 0, 1]);
  const { game, boss } = epsilon();
  assert.equal(game.target, 50);
  assert.equal(boss.hp, 500);
  assert.equal(boss.untilAttack, null); // no attack by draws
  assert.deepEqual([...boss.kind.hindrances()], ["pillar"]); // the first turn is 縦の柱's
});

test("Ε: each part hinders in its own turn only; the chance brings none", () => {
  const { game, boss } = epsilon();
  const limit = game.limit + boss.kind.limitCut; // Hard's
  assert.equal(game.limit, limit - 3); // 縦の柱
  boss.kind.switchTo(1);
  assert.equal(game.limit, limit);
  assert.equal(boss.afterDraw().amount, 0); // 上の腕: no blow by drawing
  boss.kind.switchTo(2);
  assert.equal(boss.kind.shopPriceUp(), 3); // 中の腕 (for a shop opened now)
  boss.kind.switchTo(3);
  assert.equal(boss.kind.shopPriceUp(), 0);
  assert.equal(boss.kind.snapshot().makeTime, 0); // 下の腕: no time
  assert.equal(boss.kind.drawTime(), 0);
  boss.kind.switchTo(4);
  assert.equal(boss.kind.drawTime(), null);
  assert.equal(boss.kind.snapshot().heart, 0); // 心臓: ×1
  boss.usePower();
  assert.equal(boss.afterMake({ earned: 9 }, boss.kind.snapshot()).amount, BOSS_RULES.MAKE_DAMAGE); // 力の札 too
  boss.kind.switchTo(5);
  assert.equal(boss.kind.hindrances().size, 0);
});

test("Ε: 縦の柱 — the limit 3 lower; cards over it frozen at random till the turn ends", () => {
  const { game, boss } = epsilon();
  const base = game.limit + boss.kind.limitCut;
  boss.kind.switchTo(1);
  game.stack = cards(game, "123456789".slice(0, base - 1));
  const turn = boss.kind.switchTo(0);
  assert.equal(game.limit, base - 3);
  assert.equal(turn.frozen.length, 2); // base−1 cards, base−3 room
  assert.equal(game.stack.length, base - 3);
  assert.equal(game.gameOver, false); // coming in costs no heart
  game.stack.push(...cards(game, "+")); // a draw over the limit
  boss.afterDraw();
  assert.equal(game.stackOver, true); // a heart, as usual
  game.stack.pop();
  boss.kind.switchTo(1);
  assert.equal(game.limit, base);
  assert.equal(game.stack.length, base - 1); // the frozen ones are back
  assert.deepEqual(boss.kind.frozen, []);
});

test("Ε: a standing part shields the body; once broken its turn reaches the body; the chance reaches every part", () => {
  const { boss } = epsilon();
  boss.kind.switchTo(1);
  const at = boss.kind.snapshot();
  boss.kind.switchTo(2); // the music moved on while the blow was on its way
  const blow = boss.afterMake({ earned: 5 }, at);
  assert.equal(blow.amount, 20);
  assert.equal(blow.body, 0);
  assert.equal(boss.kind.hp.upper, 80);
  assert.equal(boss.kind.hp.middle, 100);
  assert.equal(boss.hp, 500); // the body is shielded
  boss.kind.switchTo(5);
  assert.equal(boss.afterDraw().body, 0); // a draw in the chance reaches nothing while every part stands
  boss.afterMake({ earned: 20 }, boss.kind.snapshot());
  assert.deepEqual(EPSILON_PARTS.map((part) => boss.kind.hp[part.key]), [20, 0, 20, 20, 20]);
  assert.equal(boss.hp, 500);
  boss.afterMake({ earned: 1 }, boss.kind.snapshot()); // the chance with a part broken: the body too
  assert.equal(boss.hp, 500 - 4);
  const turn = boss.kind.switchTo(1); // a broken part's turn: no hindrance, the blows reach the body
  assert.equal(turn.hinders, false);
  assert.equal(boss.afterDraw().body, BOSS_RULES.DRAW_DAMAGE);
  assert.equal(boss.hp, 500 - 4 - 2);
});

test("Ε: the frenzy at 100 — every part back, hindering a little less hard, and only the body is struck", () => {
  const { game, boss } = epsilon();
  boss.kind.switchTo(5);
  boss.kind.hp.heart = 0;
  boss.damage(399);
  assert.equal(boss.frenzy, false);
  boss.damage(1);
  assert.equal(boss.frenzy, true);
  assert.deepEqual(EPSILON_PARTS.map((part) => boss.kind.hp[part.key]), [100, 100, 100, 100, 100]);
  const base = game.limit + boss.kind.limitCut;
  assert.equal(boss.kind.limitCut, 2); // 縦の柱 −2
  assert.equal(boss.kind.shopPriceUp(), 2); // 中の腕 +2P
  assert.equal(boss.kind.drawTime(), 1); // 下の腕 +1 s a draw…
  assert.equal(boss.kind.snapshot().makeTime, 3); // …and +3 s a number
  assert.equal(boss.afterDraw().body, 0.1); // 上の腕: a tenth
  const blow = boss.afterMake({ earned: 6 }, boss.kind.snapshot()); // 心臓: the multiplier halved
  assert.deepEqual(blow.parts.targets, []);
  assert.equal(blow.body, BOSS_RULES.MAKE_DAMAGE * 3);
  assert.ok(base > 0);
});

test("Ε's items: プロテクトプロンプト kept in a slot, アクセント, ユニゾン, フェルマータ", () => {
  const { boss } = epsilon();
  const guard = boss.item("boss_guard");
  assert.equal(guard.held, true);
  boss.useItem(guard);
  assert.equal(boss.kind.switchTo(1).guarded, true);
  // アクセント: the turn's part; its blows reach the body too.
  boss.useItem(bossItem("boss_accent"));
  boss.afterMake({ earned: 5 }, boss.kind.snapshot());
  assert.equal(boss.kind.hp.upper, 80);
  assert.equal(boss.hp, 480);
  assert.throws(() => boss.useItem(bossItem("boss_accent")), /もうアクセント/);
  boss.kind.switchTo(5);
  assert.throws(() => boss.useItem(bossItem("boss_accent")), /印を付けられる部位がありません/);
  // フェルマータ in the chance: the next turn is the chance again, then the music's.
  boss.useItem(bossItem("boss_fermata"));
  assert.deepEqual([boss.kind.switchTo(0).turn, boss.kind.switchTo(1).turn], [5, 1]);
  // ユニゾン: the next part's turn becomes the chance (the chance itself does not use it up).
  boss.useItem(bossItem("boss_unison"));
  assert.equal(boss.kind.switchTo(2).turn, 5);
  boss.useItem(bossItem("boss_unison"));
  assert.equal(boss.kind.switchTo(5).turn, 5);
  assert.equal(boss.kind.switchTo(0).turn, 5);
  assert.equal(boss.kind.unison, 0);
});

test("癒しのアミュレット: each heart it mends breaks it 1 time in 3 (3 hearts on average)", () => {
  const mend = (roll) => {
    const { game, boss } = fight([roll]);
    game.inventory = [{ ...bossItem("boss_heal") }];
    boss.lives = 1;
    let result = false;
    for (let i = 0; i < 20; i++) result = boss.mendStep() || result;
    return { result, lives: boss.lives, left: game.inventory.length };
  };
  assert.deepEqual(mend(0.2), { result: "broke", lives: 2, left: 0 }); // under 1/3: the heart, and it breaks
  assert.deepEqual(mend(0.5), { result: true, lives: 2, left: 1 }); // the heart, and it stays
  assert.equal(BOSS_RULES.AMULET_HEARTS, 3);
});

test("Ε: a heart lost in 縦の柱's turn keeps the limit where it was (not lowered twice)", () => {
  const { game, boss } = epsilon();
  const base = game.limit + boss.kind.limitCut;
  boss.loseLife();
  boss.resetLost();
  assert.equal(game.limit, base - 3);
  boss.continueFight();
  assert.equal(game.limit, base - 3);
  boss.kind.switchTo(1);
  assert.equal(game.limit, base);
});

test("Ε: chances in a row (ずっと俺のターン) — the music's own, フェルマータ and ユニゾン all count", () => {
  const run = (steps) => {
    const { boss } = epsilon();
    let last = null;
    for (const step of steps) {
      if (typeof step === "number") last = boss.kind.switchTo(step);
      else boss.useItem(bossItem(step));
    }
    return last.chanceRun;
  };
  assert.equal(run([5, "boss_fermata", 0, "boss_fermata", 1]), 3); // the music's chance, フェルマータ, フェルマータ
  assert.equal(run([1, "boss_unison", 2, "boss_fermata", 3, "boss_unison", 4]), 3); // ユニゾン, フェルマータ, ユニゾン
  assert.equal(run(["boss_unison", 4, 5, "boss_fermata", 0]), 3); // ユニゾン into the music's chance, then フェルマータ
  assert.equal(run([5, 0]), 0);
});

test("Ε: 機を見るに敏 counts one chance's damage (a carried-on chance starts again); 武士の情け: a part standing at the frenzy", () => {
  const { boss } = epsilon();
  boss.kind.switchTo(5);
  const at = boss.kind.snapshot();
  assert.equal(boss.afterMake({ earned: 3 }, at).chanceTotal, 12);
  assert.equal(boss.afterDraw().chanceTotal, undefined); // draws do not count
  assert.equal(boss.afterMake({ earned: 4 }, boss.kind.snapshot()).chanceTotal, 28);
  boss.useItem(bossItem("boss_fermata"));
  boss.kind.switchTo(0); // the chance again: a new one
  assert.equal(boss.afterMake({ earned: 1 }, boss.kind.snapshot()).chanceTotal, 4);
  boss.kind.switchTo(1);
  assert.equal(boss.afterMake({ earned: 1 }, boss.kind.snapshot()).chanceTotal, null);
  boss.kind.hp.upper = 0; // one broken, the rest standing
  boss.damage(400);
  assert.equal(boss.frenzy, true);
  assert.equal(boss.kind.mercy, true);
  const other = epsilon().boss;
  for (const part of EPSILON_PARTS) other.kind.hp[part.key] = 0;
  other.damage(400);
  assert.equal(other.kind.mercy, false);
});
