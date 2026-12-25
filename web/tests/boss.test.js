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

test("Β: every digit may be used in either mode (the old rule is gone); only a digit Β threw in waits for the next switch", () => {
  const { game, boss } = fight();
  game.stack = cards(game, "3+8+9");
  assert.equal(game.submit("3+8+9").target, 20); // odd digits in 偶数モード: fine now…
  assert.ok(game.lastAwards.some(([title]) => title === "ルールブレイク！")); // …and still ルールブレイク！
  game.stack = cards(game, "4*4+4");
  game.submit("4*4+4");
  assert.ok(!game.lastAwards.some(([title]) => title === "ルールブレイク！"));
  game.stack = cards(game, "4*");
  const thrown = boss.kind.throwDigit(); // an odd digit, thrown in (発狂)
  assert.ok(boss.kind.sealedCard(thrown));
  thrown.symbol = "5";
  assert.throws(() => game.submit("4*5"), /送り込まれた 5 は、次の切り替えまで使えません/);
  boss.attack(); // the switch: it becomes an ordinary card
  assert.equal(boss.kind.sealedCard(thrown), false);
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
  assert.ok(boss.offers([], { sample: () => ["boss_guard"] }).at(-1).held);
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

test("持ち込み袋: 2 a bag; cards go to the other stack", () => {
  const { game, boss } = fight();
  game.inventory.push(bossItem("boss_bag"));
  game.stack = cards(game, "48+");
  boss.kind.stacks.even = game.stack;
  assert.throws(() => boss.kind.moveBag(new Set(game.stack.map((card) => card.id)), new Set()), /2枚まで/);
  const [four] = game.stack;
  boss.kind.moveBag(new Set([four.id]), new Set());
  boss.attack(); // odd
  boss.kind.moveBag(new Set(), new Set([four.id]));
  assert.ok(game.stack.includes(four)); // the 4 has come over to the odd stack
  assert.deepEqual(boss.kind.awards([four]), [BOSS_RULES.RULE_BREAK]); // an even digit used in 奇数モード: ルールブレイク！
});

test("a thrown card is passed over for a wild one: 8+12 with a thrown 1 takes the wild number", () => {
  const { game, boss } = fight();
  const { WILD_NUMBER } = require("../js/expression.js");
  game.stack = cards(game, ["8", "+", "2", WILD_NUMBER]);
  const one = boss.kind.throwDigit();
  one.symbol = "1";
  const previewed = game.preview("8+12").used.map((card) => card.symbol);
  assert.ok(previewed.includes(WILD_NUMBER) && !previewed.includes("1"));
  game.submit("8+12");
  assert.deepEqual(game.stack.map((card) => card.symbol), ["1"]); // the thrown 1 stays
});

test("カンニングペーパー leaves a thrown card out: none found is none, even if it could make 20", () => {
  const { game, boss } = fight();
  game.stack = cards(game, ["*", "1", "0"]);
  const two = boss.kind.throwDigit();
  two.symbol = "2"; // 10*2 = 20 would need the thrown 2
  game.inventory = [SHOP_CHEAT];
  assert.match(game.activateItem(1), /見つかりませんでした/);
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

test("Ε: the frozen cards are still the player's — the hint keeps them; スクラッチ and the breakers remove them too", () => {
  const { game, boss } = epsilon();
  const base = game.limit + boss.kind.limitCut;
  boss.kind.switchTo(1);
  game.stack = cards(game, "123456789".slice(0, base - 1));
  game.hintIds = new Set(game.stack.map((card) => card.id)); // カンニングペーパー pointed at all of them
  boss.kind.switchTo(0);
  const frozen = [...boss.kind.frozen];
  assert.equal(frozen.length, 2);
  assert.equal(game.currentHint().size, base - 1); // the glow stays through 縦の柱
  // スクラッチ: positions after the stack's are the frozen cards
  game.scratch([1, game.stack.length + 1]);
  assert.deepEqual(boss.kind.frozen, [frozen[1]]);
  assert.equal(game.stack.length, base - 4);
  // a breaker draws from both
  const left = [...game.stack, ...boss.kind.frozen];
  const removed = game.breakStack("breaker");
  assert.ok(removed.length >= 6 && removed.every((card) => left.includes(card)));
  assert.equal(game.stack.length + boss.kind.frozen.length, left.length - removed.length);
  boss.kind.switchTo(1); // what is left of the frozen cards comes back
  assert.equal(game.stack.length, left.length - removed.length);
});

test("Ε: カンニングペーパー and ちなみに… count the frozen cards in (they come back), but not in the frenzy", () => {
  const { game, boss } = epsilon();
  const base = game.limit + boss.kind.limitCut;
  boss.kind.switchTo(1);
  game.stack = cards(game, "123456789".slice(0, base - 1));
  boss.kind.switchTo(0);
  const frozen = [...boss.kind.frozen];
  assert.deepEqual(game.searchedAside(), frozen);
  assert.deepEqual(game.searchStack(), [...game.stack, ...frozen]);
  // a way that needs a frozen card: the sheet points at it, and the glow stays on it
  const [a, b] = [game.stack[0], frozen[0]];
  const expression = `${a.symbol}${b.symbol}`; // (only the cards matter here)
  game.inventory = [SHOP_CHEAT];
  game.activateItem(1, [], { cheatExpression: expression });
  assert.deepEqual([...game.currentHint()].sort(), [a.id, b.id].sort());
  boss.frenzy = true; // 縦の柱 never ends now: the frozen cards are left out
  assert.deepEqual(game.searchedAside(), []);
  assert.deepEqual(game.searchStack(), game.usableStack());
});

test("Ε: アクセント is no longer sold once every part's turn has one (counting those held)", () => {
  const { game, boss } = epsilon();
  assert.equal(boss.sells("boss_accent"), true);
  boss.kind.accents = new Set(["pillar", "upper", "middle", "lower"]);
  assert.equal(boss.sells("boss_accent"), true);
  game.inventory = [boss.item("boss_accent")]; // the fifth, held
  assert.equal(boss.sells("boss_accent"), false);
  game.inventory = [];
  boss.kind.accents.add("heart");
  assert.equal(boss.sells("boss_accent"), false);
  assert.ok(boss.offers([], game.rng).every((entry) => entry.key !== "boss_accent"));
  assert.equal(boss.sells("boss_unison"), true);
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
  assert.equal(boss.kind.drawTime(), 1.5); // (1 until 2026-12-23) // 下の腕 +1 s a draw…
  assert.equal(boss.kind.snapshot().makeTime, 4.5); // …and +3 s a number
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
  // アクセント: the turn's part; every blow in its turns is doubled (the part's while it stands, then the body's).
  boss.useItem(bossItem("boss_accent"));
  boss.afterMake({ earned: 5 }, boss.kind.snapshot());
  assert.equal(boss.kind.hp.upper, 60); // 4 × 5 × 2
  assert.equal(boss.hp, 500); // a standing part still shields the body
  assert.equal(boss.afterDraw().parts.targets[0].key, "upper");
  assert.equal(boss.kind.hp.upper, 56); // a draw's 2, doubled
  assert.throws(() => boss.useItem(bossItem("boss_accent")), /もうアクセント/);
  boss.kind.switchTo(5);
  assert.throws(() => boss.useItem(bossItem("boss_accent")), /チャンスの番には使えません/);
  boss.kind.switchTo(1); // its turn again, the part broken: the body, doubled
  boss.kind.hp.upper = 0;
  assert.equal(boss.afterMake({ earned: 5 }, boss.kind.snapshot()).body, 40);
  boss.kind.switchTo(2); // not marked
  boss.kind.hp.middle = 0;
  assert.equal(boss.afterMake({ earned: 5 }, boss.kind.snapshot()).body, 20);
  boss.kind.switchTo(5);
  // フェルマータ in the chance: the next turn is the chance again, then the music's.
  boss.useItem(bossItem("boss_fermata"));
  const held = boss.kind.switchTo(0);
  assert.deepEqual([held.turn, held.by, boss.kind.held], [5, "fermata", true]); // the time stands still in it
  assert.deepEqual([boss.kind.switchTo(1).turn, boss.kind.held], [1, false]);
  // ユニゾン: the next part's turn becomes the chance (the chance itself does not use it up).
  boss.useItem(bossItem("boss_unison"));
  assert.equal(boss.kind.switchTo(2).turn, 5);
  boss.useItem(bossItem("boss_unison"));
  assert.equal(boss.kind.switchTo(5).turn, 5);
  assert.equal(boss.kind.switchTo(0).turn, 5);
  assert.equal(boss.kind.unison, 0);
});

test("Ε: アクセント comes right after 力の札, and 心臓's hindrance is always last (×1 takes it back too)", () => {
  const { boss } = epsilon();
  boss.kind.switchTo(4); // 心臓's turn: its hindrance on
  boss.useItem(bossItem("boss_accent"));
  boss.afterMake({ earned: 5 }, boss.kind.snapshot());
  assert.equal(boss.kind.hp.heart, 96); // 4 × 1, not 4 × 2
  boss.kind.hp.heart = 0; // broken: no hindrance, the body takes it, doubled
  assert.equal(boss.afterMake({ earned: 5 }, boss.kind.snapshot()).body, 40);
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

test("the page shows the frenzy first: with deferFrenzy it is pending until enterFrenzy (Ε's parts come back then)", () => {
  const { boss } = epsilon();
  boss.deferFrenzy = true;
  boss.kind.hp.heart = 0;
  boss.damage(399);
  assert.equal(boss.damage(1).frenzy, true); // the blow says so…
  assert.equal(boss.frenzy, false); // …but it has not begun
  assert.equal(boss.frenzyPending, true);
  assert.equal(boss.kind.hp.heart, 0); // nothing back yet
  assert.equal(boss.damage(1).frenzy, false); // told once
  boss.enterFrenzy();
  assert.equal(boss.frenzy, true);
  assert.equal(boss.frenzyPending, false);
  assert.deepEqual(EPSILON_PARTS.map((part) => boss.kind.hp[part.key]), [100, 100, 100, 100, 100]);
  boss.enterFrenzy(); // once only
  assert.equal(boss.kind.hp.heart, 100);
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

// ---------- Γ ----------
function gamma(random = () => 0) {
  const game = new Game({ difficulty: "hard", seed: 7 });
  return { game, boss: new BossFight(BOSSES["3"], game, { random }) };
}

test("Γ: its attack turns a card into Γ; in the frenzy a digit 1–9 into Γn too (or a second Γ); nothing to turn, nothing", () => {
  const { game, boss } = gamma();
  assert.equal(game.target, 30);
  assert.equal(boss.untilAttack, null); // no attack by draws: it strikes back after every number made
  assert.equal(BOSSES["3"].counter, true);
  game.stack = cards(game, "5+");
  let outcome = boss.attack();
  assert.deepEqual(outcome.changed.map(({ from, card }) => [from, card.symbol]), [["5", "Γ"]]);
  assert.equal(game.stack[0].from, "5");
  boss.frenzy = true;
  game.stack = cards(game, "+70");
  outcome = boss.attack(); // the frenzy's two blows: the + first, then (followUp, a moment later) 7 (not 0)
  assert.deepEqual(outcome.changed.map(({ card }) => card.symbol), ["Γ"]);
  assert.deepEqual(boss.kind.followUp().changed.map(({ card }) => [card.from, card.symbol]), [["7", "Γ7"]]);
  assert.deepEqual(boss.kind.followUp().changed, []); // nothing left
  game.stack = cards(game, "+0*");
  outcome = boss.attack();
  assert.deepEqual(outcome.changed.map(({ card }) => card.symbol), ["Γ"]); // no digit 1–9: two Γ
  assert.deepEqual(boss.kind.followUp().changed.map(({ card }) => card.symbol), ["Γ"]);
  assert.equal(game.stack.filter((card) => card.symbol === "Γ").length, 2);
  game.stack = [];
  assert.equal(boss.attack().empty, true); // 空城の計
  game.stack = cards(game, "Γ");
  assert.deepEqual(boss.attack().changed, []);
});

test("Γ's items: 半額シール halves a digit (3 → 1.5, 6 → 3) and again (1.5 → 0.75); 解毒薬 turns a Γ card back", () => {
  const { game, boss } = gamma();
  const half = boss.item("half_sticker");
  const recur = boss.item("boss_recur");
  assert.equal(half.name, "半額シール");
  const [three, six, plus] = cards(game, "36+");
  assert.deepEqual(boss.kind.useOn(half, three), { before: "3", after: "1.5" });
  assert.deepEqual(boss.kind.useOn(half, three), { before: "1.5", after: "0.75" });
  assert.deepEqual(boss.kind.useOn(half, six), { before: "6", after: "3" });
  assert.throws(() => boss.kind.useOn(half, plus), /1〜9/);
  game.stack = [plus];
  boss.attack();
  assert.deepEqual(boss.kind.useOn(recur, plus), { before: "Γ", after: "+" });
  const five = { id: 99, symbol: "Γ5", from: "5" };
  assert.deepEqual(boss.kind.useOn(recur, five), { before: "Γ5", after: "5" });
  assert.throws(() => boss.kind.useOn(recur, five), /Γのカード/);
});

test("半額シール is this version's own item: sold by the page's games (not a plain one, as the Python version), bosses' too", () => {
  const { PAGE_CATALOG } = require("../js/game.js");
  assert.ok(!SHOP_CATALOG.some((entry) => entry.key === "half_sticker"));
  assert.ok(PAGE_CATALOG.some((entry) => entry.key === "half_sticker"));
  assert.ok(new Game({ pageItems: true }).catalog.some((entry) => entry.key === "half_sticker"));
  const page = (key) => new BossFight(BOSSES[key], new Game({ difficulty: "hard", pageItems: true }), { random: () => 0 });
  assert.ok(page("3").game.catalog.some((entry) => entry.key === "half_sticker"));
  assert.ok(page("2").game.catalog.some((entry) => entry.key === "half_sticker"));
  const game = new Game({ pageItems: true });
  const card = { id: 1, symbol: "9" };
  const seen = [];
  while (game.halvable(card)) seen.push(game.halveCard(card).after);
  assert.deepEqual(seen, ["4.5", "2.25", "1.125"]); // three times from a digit
  const six = { id: 2, symbol: "6" };
  const sixes = [];
  while (game.halvable(six)) sixes.push(game.halveCard(six).after);
  assert.deepEqual(sixes, ["3", "1.5", "0.75", "0.375"]);
  assert.throws(() => game.halveCard(card), /これ以上/);
});

test("Γ's cards in a formula: g(5) takes a Γ5 card (or Γ and 5), 1.5 a 1.5 card; Γ earns 算数ではなく数学！ (オイラーの申し子！ is no more)", () => {
  const { configureMath, findItems, checkFormula } = require("../js/expression.js");
  configureMath({ lazy: true, freeRootPi: true });
  try {
    const { game } = gamma();
    const stack = [{ id: 1, symbol: "Γ5" }, { id: 2, symbol: "+" }, { id: 3, symbol: "6" }, { id: 4, symbol: "Γ" }, { id: 5, symbol: "5" }];
    assert.deepEqual(findItems(stack, "g(5)+6").map((card) => card.id), [1, 2, 3]);
    assert.deepEqual(findItems(stack, "g5+6").map((card) => card.id), [1, 2, 3]); // without brackets too
    assert.deepEqual(findItems(stack.filter((card) => card.id !== 1), "g(5)+6").map((card) => card.id), [4, 5, 2, 3]);
    const halfStack = [{ id: 1, symbol: "1.5" }, { id: 2, symbol: "!" }, { id: 3, symbol: "/" }, { id: 4, symbol: "*" }, { id: 5, symbol: "4" }, { id: 6, symbol: "0" }];
    const checked = checkFormula(halfStack, "1.5!/rpi*40", { target: 30 });
    assert.deepEqual(checked.used.map((card) => card.id), [1, 2, 4, 5, 6]); // the ÷ of ÷√π is free
    assert.equal(checked.halfFactorial, true);
    const has = (name) => game.lastAwards.some(([title]) => title === name);
    game.stack = [{ id: 11, symbol: "Γ5" }, { id: 12, symbol: "+" }, { id: 13, symbol: "6" }];
    assert.deepEqual(game.submit("g(5)+6").used.map((card) => card.id), [11, 12, 13]);
    assert.ok(has("算数ではなく数学！") && !has("オイラーの申し子！")); // 6 has no Γ
    game.stack = [{ id: 21, symbol: "Γ5" }, { id: 22, symbol: "+" }, { id: 23, symbol: "Γ" }, { id: 24, symbol: "4" }];
    game.submit("g(5)+g4");
    assert.ok(has("算数ではなく数学！") && !has("オイラーの申し子！")); // every number inside a Γ: the same now
    game.stack = [{ id: 31, symbol: "Γ" }, { id: 32, symbol: "4" }, { id: 33, symbol: "!" }, { id: 34, symbol: "*" }, { id: 35, symbol: "5" }];
    game.submit("g(4)*5");
    assert.ok(has("算数ではなく数学！") && !has("オイラーの申し子！"));
  } finally {
    configureMath({ lazy: false, freeRootPi: false });
  }
});

test("Γ's free ÷√π only takes away a half-integer's √π: at most once for each, and never cancelling itself", () => {
  const { configureMath, checkFormula } = require("../js/expression.js");
  configureMath({ lazy: true, freeRootPi: true });
  try {
    const st = (symbols) => symbols.map((symbol, id) => ({ id, symbol }));
    const check = (formula, symbols) => () => checkFormula(st(symbols), formula, { target: 30 });
    assert.throws(check("30/rpi*rpi", ["3", "0", "*", "√", "π"]), /半整数のΓも!もありません/);
    assert.doesNotThrow(check("(1/2)!*2/rpi*30", ["1", "/", "2", "!", "*", "2", "*", "3", "0"]));
    assert.doesNotThrow(check("g(1/2)/rpi*30", ["Γ", "1", "/", "2", "*", "3", "0"]));
    assert.throws(check("g(1/2)/rpi/rpi*rpi*30", ["Γ", "1", "/", "2", "*", "√", "π", "*", "3", "0"]), /1回まで/);
    assert.throws(check("(3/2)!/rpi/((1/2)!/rpi)*20", ["3", "/", "2", "!", "/", "1", "/", "2", "!", "*", "2", "0"]), /打ち消す/);
    assert.throws(check("rpi*30", ["*", "3", "0"]), /カード|ありません|足り/); // √π alone (not ÷√π) takes √ and π cards
  } finally {
    configureMath({ lazy: false, freeRootPi: false });
  }
});

test("Γ aims as it charges (only those cards blink); a card no longer there when it lands is missed", () => {
  const { game, boss } = gamma();
  game.stack = cards(game, "5+");
  const aimed = boss.kind.aim();
  assert.deepEqual(aimed.map((card) => card.symbol), ["5"]);
  game.stack = game.stack.filter((card) => card !== aimed[0]); // used during the charge
  const outcome = boss.attack();
  assert.deepEqual(outcome.changed, []);
  assert.equal(outcome.dodged, true);
  assert.equal(game.stack[0].symbol, "+");
  boss.kind.aim();
  game.stack = [];
  assert.equal(boss.attack().empty, true); // 空城の計
});

test("Γ's free ÷√π: /rpi takes no card (not even the ÷), and the search finds formulas with it", () => {
  const { configureMath, evaluate, checkFormula } = require("../js/expression.js");
  const { deepSearchNow } = require("../js/solver.js");
  configureMath({ lazy: true, freeRootPi: true });
  try {
    assert.equal(String(evaluate("g(2.5)/rpi")), "3/4");
    assert.equal(String(evaluate("g(6)*g(2.5)/rpi")), "90");
    const st = (symbols) => symbols.map((symbol, id) => ({ id, symbol }));
    const checked = checkFormula(st(["Γ", "6", "*", "Γ", "2.5"]), "g(6)*g(2.5)/rpi", { target: 90 });
    assert.equal(checked.used.length, 5); // no ÷ card taken
    const found = deepSearchNow(st(["Γ", "6", "*", "Γ", "2.5"]), { target: 90, freeRootPi: true, timeLimit: 5 });
    assert.ok(found.expression && String(evaluate(found.expression)) === "90", found.expression);
    assert.doesNotThrow(() => checkFormula(st(["Γ", "6", "*", "Γ", "2.5"]), found.expression, { target: 90 }));
  } finally {
    configureMath({ lazy: false, freeRootPi: false });
  }
});

test("Γ's cards and the breakers: Γn and half cards are numbers (数字ブレイカー), Γ is an operator (演算子ブレイカー)", () => {
  const { game } = gamma();
  game.stack = [{ id: 1, symbol: "Γ5" }, { id: 2, symbol: "1.5" }, { id: 3, symbol: "Γ" }];
  assert.deepEqual(game.breakStack("digit_breaker").map((card) => card.symbol).sort(), ["1.5", "Γ5"]);
  assert.deepEqual(game.stack.map((card) => card.symbol), ["Γ"]);
  assert.deepEqual(game.breakStack("operator_breaker").map((card) => card.symbol), ["Γ"]);
});

test("Β and 半額シール's decimals: a number that is not whole is neither even nor odd (usable in both modes, no ルールブレイク！)", () => {
  const { configureMath } = require("../js/expression.js");
  configureMath({ lazy: true });
  try {
    const { game, boss } = fight();
    assert.equal(boss.kind.parity, "even");
    game.stack = cards(game, ["2.5", "*", "8"]);
    boss.kind.stacks.even = game.stack;
    game.submit("2.5*8"); // 20, with a 5 written inside 2.5
    assert.ok(!game.lastAwards.some(([title]) => title === "ルールブレイク！"));
    assert.deepEqual(game.stack, []);
  } finally {
    configureMath({ lazy: false });
  }
});

test("Γ's fight: a wild operator may be Γ (wildGamma), in matching and in the deep search; not elsewhere", () => {
  const { configureMath, findItems, WILD_OPERATOR } = require("../js/expression.js");
  const { deepSearchNow } = require("../js/solver.js");
  const st = (symbols) => symbols.map((symbol, id) => ({ id, symbol }));
  assert.equal(BOSSES["3"].wildGamma, true);
  configureMath({ lazy: true, freeRootPi: true, wildGamma: true });
  try {
    assert.deepEqual(findItems(st([WILD_OPERATOR, "5", "+", "6"]), "g(5)+6").map((card) => card.symbol), [WILD_OPERATOR, "5", "+", "6"]);
    const found = deepSearchNow(st([WILD_OPERATOR, "5"]), { target: 24, freeRootPi: true, wildGamma: true, timeLimit: 5 });
    assert.ok(found.expression && found.expression.includes("g"), found.expression); // 24 = Γ(5): only as Γ
    configureMath({ wildGamma: false });
    assert.throws(() => findItems(st([WILD_OPERATOR, "5", "+", "6"]), "g(5)+6"), /Γ/);
  } finally {
    configureMath({ lazy: false, freeRootPi: false, wildGamma: false });
  }
});

test("半額シール's preview: what a card would become, without using it", () => {
  const game = new Game({ pageItems: true });
  assert.equal(game.halvedSymbol("7"), "3.5");
  assert.equal(game.halvedSymbol("6"), "3");
  assert.equal(game.halvedSymbol("3.5"), "1.75");
});

test("the boss items on the shelf: 1, +1 for each 武器陳列棚, +1 every 100 draws", () => {
  const { game, boss } = fight();
  const own = () => boss.offers([], game.rng).length;
  assert.equal(own(), 1);
  assert.match(boss.applyItem(bossItem("boss_rack")), /2になりました/);
  assert.equal(own(), 2);
  game.score = 100;
  assert.equal(boss.bossSlots, 3);
  const shown = boss.offers([], game.rng).map((entry) => entry.key);
  assert.equal(new Set(shown).size, 3); // all different
});

test("Γ's fight: ハッキングプロトコル may write Γ; a Γ from it has nothing for 解毒薬 to go back to", () => {
  const { game } = gamma();
  assert.deepEqual(game.hackingExtra, ["Γ"]);
  const { curable } = require("../js/boss.js");
  assert.equal(curable({ symbol: "Γ" }), false);
  assert.equal(curable({ symbol: "Γ", from: "6" }), true);
  assert.equal(curable({ symbol: "Γ5" }), true);
  game.stack = cards(game, "1234567890");
  let seen = false;
  for (let i = 0; i < 40 && !seen; i++) {
    game.inventory = [require("../js/game.js").ITEM_BY_KEY.hacking];
    game.activateItem(1);
    seen = game.stack.some((card) => card.symbol === "Γ");
  }
  assert.ok(seen);
});

test("打ち出の小槌 counts draws only: 数字/演算子ドローボタン are item use", () => {
  const game = new Game({ pageItems: true });
  game.inventory = [require("../js/game.js").ITEM_BY_KEY.magic_mallet];
  game.syncMallets();
  game.draw();
  assert.deepEqual(game.malletCountsHeld(), [1]);
  game.draw("digit");
  game.draw("operator");
  assert.deepEqual(game.malletCountsHeld(), [1]);
});

test("ポイント増幅器 doubles the points of a blow, not its damage (力の札 doubles that)", () => {
  const { game, boss } = fight();
  game.doubleMakesRemaining = 5;
  game.stack = cards(game, "20");
  const made = game.submit("20");
  assert.equal(made.earned, made.base * 2); // the points: doubled
  assert.equal(boss.afterMake(made).amount, BOSS_RULES.MAKE_DAMAGE * made.base); // the damage: not
  boss.usePower();
  assert.equal(boss.afterMake({ earned: 6, base: 3 }).amount, BOSS_RULES.MAKE_DAMAGE * 3 * 2); // 力の札 doubles it
});

// ---------- Η (insertKind) ----------
const { ETA, insertsBy, insertTime } = require("../js/boss.js");
const { WILD_NUMBER: WILD_DIGIT, WILD_OPERATOR } = require("../js/expression.js");
function etaFight(numbers = [0.5]) {
  const game = new Game({ difficulty: "hard", seed: 7 });
  let i = 0;
  const random = () => numbers[i++ % numbers.length];
  return { game, boss: new BossFight(BOSSES["8"], game, { random }) };
}

test("Η: the inserts keep time with the music — none in the first 8 bars, then every four bars, two before the chorus (bar 43)", () => {
  assert.equal(BOSSES["8"].target, 80);
  assert.equal(BOSSES["8"].hp, 1000);
  assert.equal(insertsBy(0), 0);
  assert.equal(insertsBy(9.59), 0);
  assert.equal(insertsBy(9.6), 1); // the end of the 8th bar
  assert.equal(insertsBy(14.39), 1);
  assert.equal(insertsBy(14.4), 2);
  assert.equal(insertTime(0), 9.6);
  const songBar = (n) => insertTime(n) / ETA.bar + 1; // the bar of the song it lands on (from 1)
  assert.deepEqual([7, 8, 9, 10].map((n) => Math.round(songBar(n))), [37, 41, 43, 47]); // 41–42: two bars
  assert.equal(insertTime(17), ETA.intro); // the loop's start: an insert, as the 66's first bar
  assert.equal(insertTime(17 + 9), ETA.intro + 34 * ETA.bar); // the chorus again, in the loop
  for (let n = 0; n < 60; n++) {
    assert.equal(insertsBy(insertTime(n)), n + 1);
    assert.equal(insertsBy(insertTime(n) - 0.01), n);
    const gap = (insertTime(n + 1) - insertTime(n)) / ETA.bar;
    assert.ok(Math.abs(gap - (n % 17 === 8 ? 2 : 4)) < 1e-9);
  }
});

test("Η: three choices, one chosen at random; the insert puts the chosen card in (not a draw: no score, no combo, no time)", () => {
  const { game, boss } = etaFight([0.7]);
  const kind = boss.kind;
  assert.equal(kind.choices.length, 3);
  assert.equal(kind.selected, 2); // 0.7 × 3
  kind.cycle(1);
  assert.equal(kind.selected, 0);
  kind.cycle(-1);
  assert.equal(kind.selected, 2);
  const symbol = kind.choices[2].symbol;
  game.stack = cards(game, "12");
  const score = game.score;
  const drawsSinceMake = game.drawsSinceMake;
  const { card } = boss.attack();
  assert.equal(card.symbol, symbol);
  assert.equal(card.inserted, true);
  assert.equal(game.stack.at(-1), card);
  assert.equal(game.score, score);
  assert.equal(game.drawsSinceMake, drawsSinceMake);
  assert.equal(kind.choices.length, 3); // new choices
  // プロテクトプロンプト stops one insert.
  boss.guards = 1;
  const length = game.stack.length;
  assert.equal(boss.attack().guarded, true);
  assert.equal(game.stack.length, length);
});

test("Η: an insert can send the stack over the limit, as a draw does", () => {
  const { game, boss } = etaFight();
  game.stack = cards(game, "1".repeat(game.limit));
  boss.attack();
  assert.equal(game.stackOver, true);
});

test("Η: ハンドメイド！ for a number made without Η's cards; a typed formula takes the player's own cards before Η's", () => {
  const { game } = etaFight();
  game.stack = [...cards(game, "8*", { inserted: true }), ...cards(game, "8*10")];
  game.submit("8*10");
  assert.ok(game.lastAwards.some(([title]) => title === "ハンドメイド！"));
  assert.deepEqual(game.stack.map((card) => card.symbol), ["8", "*"]); // Η's 8 and * are left
  game.stack = cards(game, "10", { inserted: true }).concat(cards(game, "8*"));
  game.submit("8*10");
  assert.ok(!game.lastAwards.some(([title]) => title === "ハンドメイド！"));
});

test("Η: in the frenzy each choice has a fuse (5–10 inserts, from the next choices); it goes off unless used — and a typed formula takes it first", () => {
  const { game, boss } = etaFight([0.99]);
  const kind = boss.kind;
  assert.ok(kind.choices.every((choice) => choice.fuse === undefined)); // not before the frenzy
  boss.damage(boss.hp - 200); // under a quarter: the frenzy
  assert.equal(boss.frenzy, true);
  assert.ok(kind.choices.every((choice) => choice.fuse === undefined)); // the choices shown stay as they were
  game.stack = cards(game, "7");
  boss.attack();
  assert.ok(kind.choices.every((choice) => choice.fuse === 10)); // the next ones: 5 + ⌊0.99 × 6⌋
  const { card } = boss.attack();
  assert.equal(card.fuse, 10 * ETA.every); // seconds (the page gives the time to the 10th insert)
  assert.deepEqual(kind.burn(47.9), []);
  assert.deepEqual(kind.burn(0.2), [card]); // after 48 s (held time is not given to burn)
  // One going off sets off every other in the stack (one explosion: one heart).
  const near = { id: game.nextId++, symbol: "3", inserted: true, fuse: 1 };
  const far = { id: game.nextId++, symbol: "+", inserted: true, fuse: 20 };
  const own = { id: game.nextId++, symbol: "4" };
  game.stack = [near, own, far];
  assert.deepEqual(kind.burn(1), [near, far]);
  assert.deepEqual(game.stack, [own]);
  assert.equal(kind.exploded, 2);
  assert.equal(boss.attack((inserts) => inserts * 2).card.fuse, 20);
  game.stack = game.stack.filter((each) => each.fuse === undefined);
  assert.equal(game.stack.includes(card), false);
  assert.equal(kind.exploded, 2);
  // Typed, the card with the fuse is taken before an ordinary one.
  const bomb = { id: game.nextId++, symbol: "8", inserted: true, fuse: 2 };
  game.stack = [...cards(game, "8*10"), bomb];
  game.submit("8*10");
  assert.equal(game.stack.some((each) => each === bomb), false);
});

test("Η: changing the choice breaks the run of inserts taken as they came (強者は環境に不平を言わない: 5 in a row)", () => {
  const { boss } = etaFight();
  const kind = boss.kind;
  boss.attack();
  boss.attack();
  assert.equal(kind.steady, 2);
  kind.cycle(1);
  boss.attack();
  assert.equal(kind.steady, 0);
  kind.choose(kind.selected); // clicking the one already chosen changes nothing
  boss.attack();
  assert.equal(kind.steady, 1);
});

test("Η: DLC引き換えコード adds a choice from the next choices, twice at most (then it is not sold, nor given by 打ち出の小槌)", () => {
  const { game, boss } = etaFight();
  const dlc = boss.item("boss_dlc");
  assert.equal(dlc.name, "DLC引き換えコード");
  assert.equal(boss.applyItem(dlc), "Η が挿入するカードの候補が4つになりました");
  assert.equal(boss.kind.choices.length, 3); // the choices shown stay as they were
  boss.attack();
  assert.equal(boss.kind.choices.length, 4);
  assert.equal(boss.sells("boss_dlc"), true);
  boss.applyItem(dlc);
  assert.equal(boss.sells("boss_dlc"), false);
  assert.ok(!game.extraRewards().some((entry) => entry.key === "boss_dlc"));
  boss.attack();
  assert.equal(boss.kind.choices.length, 5);
});

test("Η: S among the choices (5% each): inserted, no card comes and the shop is to open", () => {
  const { game, boss } = etaFight([0.5]);
  const kind = boss.kind;
  kind.choices = [{ symbol: "S", shop: true }, { symbol: "7" }, { symbol: "+" }];
  kind.selected = 0;
  game.stack = cards(game, "12");
  const outcome = boss.attack();
  assert.equal(outcome.shop, true);
  assert.equal(outcome.card, null);
  assert.equal(game.stack.length, 2);
  assert.equal(kind.inserts, 1);
  // Dealt: S when the draw is under 5%.
  const { boss: lucky } = etaFight([0.04]);
  assert.ok(lucky.kind.choices.every((choice) => choice.shop));
});

test("Η: 幸運の変換 — +5% each (to 100%), and at the charge the choice chosen may turn wild, its fuse kept", () => {
  const { boss } = etaFight([0.5]);
  const kind = boss.kind;
  const convert = boss.item("boss_lucky_convert");
  assert.equal(kind.convert(), null); // 0%
  assert.equal(boss.applyItem(convert), "Η が挿入するカードがワイルドに化ける確率が5%になりました");
  kind.convertPercent = 60; // (0.5 × 100 = 50 < 60: it turns)
  kind.choices = [{ symbol: "7", fuse: 4 }, { symbol: "+" }, { symbol: "S", shop: true }];
  kind.selected = 0;
  assert.equal(kind.convert(), 0);
  assert.deepEqual(kind.choices[0], { symbol: WILD_DIGIT, fuse: 4 });
  assert.equal(kind.convert(), null); // already wild
  kind.selected = 1;
  kind.convert();
  assert.equal(kind.choices[1].symbol, WILD_OPERATOR);
  kind.selected = 2;
  assert.equal(kind.convert(), null); // S stays S
  kind.convertPercent = 95;
  boss.applyItem(convert);
  assert.equal(kind.convertPercent, 100);
  assert.equal(boss.sells("boss_lucky_convert"), false);
});
