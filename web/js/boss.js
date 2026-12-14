// CreaTEN: the rules of a boss fight (巡礼モード), without the page. The page (app.js) draws the fight and
// plays its effects; everything that decides what happens is here, so it can be tested on its own.
//
// A fight is one BossFight: the ground every boss shares (its strength, the player's hearts, the
// continues, the items made for boss fights, the weak spots, the frenzy, the attack's countdown) and a
// kind — the part that is the boss's own (what it attacks with, what may be drawn and written, its own
// items and 芸術点). A boss is a row in BOSSES with its kind; Β's kind is parityKind.
(function (root, factory) {
  const deps = typeof require === "function" ? { ...require("./expression.js") } : root.CreaTEN;
  const api = factory(deps);
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CreaTEN = Object.assign(root.CreaTEN || {}, api);
})(typeof self !== "undefined" ? self : this, function (deps) {
  "use strict";
  const { ExpressionError, WILD_NUMBER } = deps;

  // Hard's rules, with the boss's number to make. Each draw takes DRAW_DAMAGE from the boss, and each
  // number made MAKE_DAMAGE × the points that formula earned (art points count; 力の札 doubles it).
  // What would end a game (the stack over the limit, the time up) costs one heart instead.
  const DRAW_DAMAGE = 2;
  const MAKE_DAMAGE = 4;
  const CONTINUES = 3; // each paid with a prime stack of the temple's digit
  const FRENZY_AT = 0.25; // under a quarter of its strength the boss goes into a frenzy (発狂)
  const MEND_PER_DRAW = 0.05; // 癒しのアミュレット: a twentieth of a heart a draw, for each one held
  const MAX_EVERY = 16; // スピードダウン goes no further
  const POWER_BLOWS = 3; // 力の札: the numbers it doubles
  const BAG_SIZE = 2; // 持ち込み袋: cards a bag holds
  const OPERATOR_SHARE = 0.33; // a third of the draws are operators (as in Easy and Normal)
  const TEMPLE_LETTERS = "TETRACHTYS"; // beating the boss of temple n gives its n-th letter (from 0)
  const RULE_BREAK = ["ルールブレイク！", 1]; // Β: a digit of the other mode (carried, or a wild one) in the number

  // Sold in a boss fight's shop beside the usual items: one of these each time (the shared ones and
  // the boss's own). held: kept in the item slots; otherwise it acts when bought.
  const BOSS_ITEMS = [
    { key: "boss_power", boss: true, held: true, kind: "強化", name: "力の札", price: 3, description: "使うと、次の3回、作ったときのダメージが2倍" },
    { key: "boss_guard", boss: true, kind: "防御", name: "プロテクトプロンプト", price: 1, description: "ボスの攻撃を1回防ぐ" },
    { key: "boss_heal", boss: true, held: true, kind: "回復", name: "癒しのアミュレット", price: 5,
      description: "［パッシブ］ドローのたびにHPが少しずつ回復する（20ドローでハート1つ分）" },
    { key: "boss_vial", boss: true, kind: "回復", name: "エリクサーの空き瓶", price: 3, description: "最大HPが1増える" },
    // Β's own: how often it switches the stacks, and a bag to carry cards from one stack to the other.
    { key: "boss_faster", boss: true, kind: "Β", name: "スピードアップ", price: 1, description: "Β がスタックを切り替える間隔が1ドロー短くなる" },
    { key: "boss_slower", boss: true, kind: "Β", name: "スピードダウン", price: 1, description: "Β がスタックを切り替える間隔が1ドロー長くなる" },
    { key: "boss_bag", boss: true, held: true, kind: "Β", name: "持ち込み袋", price: 3,
      description: "［パッシブ］カードを2枚まで入れておき、いつでも取り出せる。もう一方のスタックへ運べる" },
  ];
  const SHARED_ITEMS = ["boss_guard", "boss_power", "boss_heal", "boss_vial"];
  const bossItem = (key) => BOSS_ITEMS.find((entry) => entry.key === key);

  // ---------- Β: even and odd (parityKind) ----------
  // Two stacks, one for each mode; the boss's attack switches the mode, and with it the stack. Only the
  // present mode's digits are drawn, and only they may be written — but a wild number may be any digit,
  // and a card carried in 持ち込み袋 to the other mode (or a thrown one, once the mode has changed)
  // works in both. In its frenzy it throws a digit of the other mode into each stack that comes in.
  const PARITY = { even: { name: "偶数", digits: "0 2 4 6 8", rest: 0 }, odd: { name: "奇数", digits: "1 3 5 7 9", rest: 1 } };

  function parityKind(fight) {
    const game = fight.game;
    const kind = {
      name: "parity",
      parity: "even",
      stacks: { even: game.stack, odd: [] },
      limits: { even: game.limit, odd: game.limit },
      bag: [],
      modeMakes: 0, // numbers made since the mode last changed (3本の矢)
      thrown: null, // the digit thrown in by the last attack (発狂)

      other() {
        return this.parity === "even" ? "odd" : "even";
      },
      now() {
        return PARITY[this.parity];
      },
      next() {
        return PARITY[this.other()];
      },
      sealed(symbol) {
        return /^[0-9]$/.test(symbol) && Number(symbol) % 2 !== PARITY[this.parity].rest;
      },
      sealedCard(card) {
        return this.sealed(card.symbol) && !card.carried;
      },
      drawFilter(symbol) {
        return !this.sealed(symbol);
      },
      // Asked once before the formula is worked out (more sealed digits than wild or carried cards is
      // wrong at once) and once after (no real sealed card may have been used).
      rule({ source, used }) {
        const now = this.now();
        const refuse = (wrong) => {
          throw new ExpressionError(`今は${now.name}モードです。${[...new Set(wrong)].join("・")} は使えません（使えるのは ${now.digits}`
            + "。ワイルド数字はどの数字にもなれます）。");
        };
        if (used) {
          const wrong = used.filter((card) => this.sealedCard(card)).map((card) => card.symbol);
          if (wrong.length) refuse(wrong);
          return;
        }
        const wrong = [...source].filter((symbol) => this.sealed(symbol));
        const free = game.stack.filter((card) => card.symbol === WILD_NUMBER || (card.carried && this.sealed(card.symbol))).length;
        if (wrong.length > free) refuse(wrong);
      },
      // ルールブレイク！: the number has a digit of the other mode. The rule has let it through, so it came
      // from a carried card or a wild one (the formula's digits are its cards, wild ones as they were used).
      awards(used, source = "") {
        const broken = used.some((card) => card.carried && this.sealed(card.symbol))
          || [...source].some((symbol) => this.sealed(symbol));
        return broken ? [RULE_BREAK] : [];
      },
      made() {
        this.modeMakes += 1;
      },
      // The attack: the present stack waits (with its own limit) and the other one comes in. A digit
      // thrown in earlier becomes an ordinary carried one now, wherever it is.
      attack() {
        this.stacks[this.parity] = game.stack;
        this.limits[this.parity] = game.limit;
        this.parity = this.other();
        game.stack = this.stacks[this.parity];
        game.limit = this.limits[this.parity];
        game.stackName = `${this.now().name}の`;
        this.modeMakes = 0;
        for (const card of [...this.stacks.even, ...this.stacks.odd, ...this.bag]) {
          if (card.thrown) {
            card.carried = true;
            card.thrown = false;
          }
        }
        return { kind: "swap", mode: this.now() };
      },
      // 発狂: a beat after the switch, a digit the new mode cannot use.
      throwDigit() {
        const other = this.next().digits.split(" ");
        const junk = { id: game.nextId++, symbol: other[Math.floor(fight.random() * other.length)], thrown: true };
        game.stack.push(junk);
        this.thrown = junk;
        return junk;
      },
      waiting() {
        return { cards: this.stacks[this.other()], limit: this.limits[this.other()], mode: this.next() };
      },
      // A heart lost: the stack that went over starts again; the waiting one stays.
      resetPresent() {
        game.stack = [];
        this.stacks[this.parity] = game.stack;
      },
      // A continue: both stacks start again (the bag keeps its cards).
      resetAll() {
        this.stacks = { even: [], odd: [] };
        this.resetPresent();
      },
      // 持ち込み袋: how many cards the bags hold, and moving cards in and out (ids). A card comes out
      // carried only in the other mode than the one it went in: in and straight out again changes nothing.
      bagRoom() {
        return BAG_SIZE * game.inventory.filter((held) => held.key === "boss_bag").length;
      },
      moveBag(putInIds, takeOutIds) {
        const putIn = game.stack.filter((card) => putInIds.has(card.id));
        const takeOut = this.bag.filter((card) => takeOutIds.has(card.id));
        if (this.bag.length - takeOut.length + putIn.length > this.bagRoom()) {
          throw new ExpressionError(`持ち込み袋に入るのは${this.bagRoom()}枚までです。`);
        }
        if (game.stack.length - putIn.length + takeOut.length > game.limit) {
          throw new ExpressionError("スタックに入りきらないので、その枚数は出せません。");
        }
        game.stack = game.stack.filter((card) => !putInIds.has(card.id));
        for (const card of takeOut) if (card.bagged !== this.parity) card.carried = true;
        game.stack.push(...takeOut);
        this.stacks[this.parity] = game.stack;
        for (const card of putIn) card.bagged = this.parity;
        this.bag = [...this.bag.filter((card) => !takeOutIds.has(card.id)), ...putIn];
        return { putIn, takeOut };
      },
      // Would this card in the bag still be unusable if it came out now?
      stillSealedOut(card) {
        return this.sealed(card.symbol) && !card.carried && card.bagged === this.parity;
      },
      applyItem(entry) {
        if (entry.key !== "boss_faster" && entry.key !== "boss_slower") return null;
        const step = entry.key === "boss_faster" ? -1 : 1;
        const before = fight.every;
        fight.every = Math.min(MAX_EVERY, Math.max(1, fight.every + step));
        fight.untilAttack = Math.min(fight.every, Math.max(1, fight.untilAttack + step));
        return fight.every === before ? `切り替えの間隔はもう${before}ドローから変わりません。`
          : fight.frenzy ? `切り替えの間隔が${step < 0 ? "短く" : "長く"}なりました（今は怒り狂っていて、いつ来るかは分かりません）。`
          : `切り替えの間隔が${before}ドロー → ${fight.every}ドローになりました（次の切り替えまで あと${fight.untilAttack}ドロー）。`;
      },
    };
    game.stackName = `${PARITY.even.name}の`; // a bag raises only the present stack's limit
    return kind;
  }

  // ---------- the bosses ----------
  // key: the temple's digit. attackEvery: draws between two attacks (until items or the frenzy change it).
  const BOSSES = {
    "2": {
      key: "2", upper: "Β", lower: "β", name: "ベータ", title: "二の神殿の主", target: 20, hp: 1000, lives: 5,
      intro: "boss_2_intro.mp3", music: "boss_2_loop.mp3", clear: "boss_2_clear.mp3", attackEvery: 8,
      items: ["boss_faster", "boss_slower", "boss_bag"], kind: parityKind,
      lore: "Β は偶数と奇数を司る。偶数モードと奇数モードにはそれぞれ専用のスタックがあり、Β の攻撃でモードが入れ替わると、"
        + "もう一方のスタックで戦うことになる（はじめは8ドローごとに入れ替わる）。ドローで引けるのはそのモードの数字だけで、"
        + "使えるのも原則としてそのモードの数字だけ。",
    },
  };

  // ---------- the ground every boss fight stands on ----------
  class BossFight {
    // game: a Game set up with Hard's rules; it is changed to the boss's ways here.
    constructor(def, game, { random = Math.random } = {}) {
      this.def = def;
      this.game = game;
      this.random = random;
      this.hp = def.hp;
      this.lives = def.lives;
      this.maxLives = def.lives;
      this.mend = 0; // the next heart, as 癒しのアミュレット fills it (0–1)
      this.frenzy = false;
      this.continues = 0;
      this.power = 0; // blows still doubled by 力の札
      this.guards = 0; // attacks プロテクトプロンプト still stops
      this.dealt = 0;
      this.hits = 0; // hearts lost
      this.every = def.attackEvery;
      this.untilAttack = def.attackEvery;
      this.done = false;
      this.charging = false;
      this.entering = true;
      game.target = def.target;
      game.difficulty = { ...game.difficulty, operatorShare: OPERATOR_SHARE };
      game.checkClear = () => {}; // no clear in a boss fight
      this.kind = def.kind(this);
      game.formulaRule = (checked) => this.kind.rule(checked);
      game.drawFilter = (symbol) => this.kind.drawFilter(symbol);
      game.cardFilter = (card) => !(this.kind.sealedCard && this.kind.sealedCard(card));
      game.extraAwards = (used, source) => this.kind.awards(used, source);
      // 打ち出の小槌 (and ビックリ箱) may give the fight's own items too.
      game.extraRewards = () => [...SHARED_ITEMS, ...(def.items || [])].map(bossItem);
      game.applyExtraReward = (entry) => this.applyItem(entry);
    }

    get targets() {
      return [this.game.target, ...this.game.weakSpots];
    }

    // The numbers that count now, for the player to read: 「20」, or 「20・30・70」.
    targetsText() {
      return this.targets.join("・");
    }

    // ----- blows -----
    damage(amount) {
      this.hp -= amount;
      this.dealt += amount;
      const frenzy = !this.frenzy && this.hp > 0 && this.hp <= this.def.hp * FRENZY_AT;
      if (frenzy) {
        this.frenzy = true;
        if (!this.charging) this.untilAttack = Math.min(this.untilAttack, this.nextAttack());
      }
      return { beaten: this.hp <= 0, frenzy };
    }

    // After the player's draw: 癒しのアミュレット, the draw's blow and the attack's countdown.
    // A draw that went over the limit is settled first (a heart and that stack); the attack comes later.
    afterDraw() {
      const mended = this.mendStep();
      const { beaten, frenzy } = this.damage(DRAW_DAMAGE);
      let attack = false;
      if (!beaten) {
        this.untilAttack -= 1;
        if (this.untilAttack <= 0 && !this.game.stackOver) {
          this.untilAttack = this.nextAttack();
          attack = true;
        }
      }
      return { mended, beaten, frenzy, attack, amount: DRAW_DAMAGE };
    }

    // A number made: MAKE_DAMAGE × the points it earned, twice that with 力の札.
    afterMake(result) {
      const doubled = this.power > 0;
      if (doubled) this.power -= 1;
      if (this.kind.made) this.kind.made();
      const amount = MAKE_DAMAGE * result.earned * (doubled ? 2 : 1);
      return { amount, doubled, ...this.damage(amount) };
    }

    // The draws to the next attack: the usual count, or in the frenzy a random one around it (3–10 at 8).
    nextAttack() {
      if (!this.frenzy) return this.every;
      const low = Math.max(1, this.every - 5);
      return low + Math.floor(this.random() * (this.every + 2 - low + 1));
    }

    // The attack lands: プロテクトプロンプト stops it, or the boss's own attack happens.
    attack() {
      if (this.guards > 0) {
        this.guards -= 1;
        return { guarded: true };
      }
      return { guarded: false, ...this.kind.attack() };
    }

    // ----- 癒しのアミュレット (passive): each draw mends a little of the next heart -----
    mendStep() {
      const drops = this.game.inventory.filter((held) => held.key === "boss_heal").length;
      if (!drops || this.lives >= this.maxLives) {
        this.mend = 0;
        return false;
      }
      this.mend = Math.round((this.mend + MEND_PER_DRAW * drops) * 1000) / 1000;
      if (this.mend < 1) return false;
      this.lives += 1;
      this.mend = this.lives >= this.maxLives ? 0 : Math.max(0, this.mend - 1);
      return true;
    }

    // ----- items -----
    // The shop: the usual items (no 解き放たれた ones) and one made for the fight.
    offers(usual, rng) {
      const keys = [...SHARED_ITEMS, ...(this.def.items || [])];
      return [...usual.filter((entry) => !["unleashed_number", "unleashed_operator"].includes(entry.key)), bossItem(rng.choice(keys))];
    }

    // What an item that acts at once does: the line that says so.
    applyItem(entry) {
      const own = this.kind.applyItem ? this.kind.applyItem(entry) : null;
      if (own !== null) return own;
      if (entry.key === "boss_guard") {
        this.guards += 1;
        return `次の ${this.def.upper} の攻撃を1回防ぎます。`;
      }
      if (entry.key === "boss_vial") {
        this.maxLives += 1;
        return `最大HPが${this.maxLives}になりました。`;
      }
      return "";
    }

    // 力の札 (held until used).
    usePower() {
      this.power += POWER_BLOWS;
      return this.power;
    }

    // ----- hearts and continues -----
    loseLife() {
      this.lives -= 1;
      this.hits += 1;
      return this.lives;
    }

    // After a heart is lost and there are hearts left: the stack that was lost starts again.
    resetLost() {
      this.kind.resetPresent();
    }

    canContinue(primes) {
      return this.continues < CONTINUES && primes > 0;
    }

    // A continue: every heart back, and every stack starts again (items, points and the boss's strength stay).
    continueFight() {
      this.continues += 1;
      this.lives = this.maxLives;
      this.mend = 0;
      this.kind.resetAll();
    }
  }

  // The letter the boss of a temple gives (TETRACHTYS, from 0).
  const templeLetter = (digit) => TEMPLE_LETTERS[Number(digit)];

  return {
    BOSSES, BOSS_ITEMS, SHARED_ITEMS, bossItem, BossFight, parityKind, PARITY, TEMPLE_LETTERS, templeLetter,
    BOSS_RULES: { DRAW_DAMAGE, MAKE_DAMAGE, CONTINUES, FRENZY_AT, MEND_PER_DRAW, MAX_EVERY, BAG_SIZE, POWER_BLOWS,
                  OPERATOR_SHARE, RULE_BREAK },
  };
});
