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
  const { ExpressionError, WILD_NUMBER, WILD_OPERATOR } = deps;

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

  // Sold in a boss fight's shop beside the usual items: one of these each time, more with 武器陳列棚 and
  // every RACK_DRAWS draws (bossSlots; the shared ones and the boss's own). held: kept in the item slots;
  // otherwise it acts when bought.
  const BOSS_ITEMS = [
    { key: "boss_power", boss: true, held: true, kind: "強化", name: "力の札", price: 3, description: "次の3回、作ったときのダメージが2倍" },
    { key: "boss_guard", boss: true, held: true, kind: "防御", name: "プロテクトプロンプト", price: 1, description: "次に来るボスの攻撃を1回防ぐ" },
    { key: "boss_heal", boss: true, held: true, kind: "回復", name: "癒しのアミュレット", price: 5,
      description: "［パッシブ］ドローのたびにHPが少しずつ回復する（20ドローでハート1つ分）。回復するたびに1/3の確率で砕ける" },
    { key: "boss_vial", boss: true, kind: "回復", name: "エリクサーの空き瓶", price: 3, description: "最大HPが1増える" },
    { key: "boss_rack", boss: true, kind: "強化", name: "武器陳列棚", price: 5, description: "ボス戦専用アイテムの陳列数を永続的に+1" },
    // Β's own: how often it switches the stacks, and a bag to carry cards from one stack to the other.
    { key: "boss_faster", boss: true, kind: "Β", name: "スピードアップ", price: 1, description: "Β がスタックを切り替える間隔が1ドロー短くなる" },
    { key: "boss_slower", boss: true, kind: "Β", name: "スピードダウン", price: 1, description: "Β がスタックを切り替える間隔が1ドロー長くなる" },
    { key: "boss_bag", boss: true, held: true, kind: "Β", name: "持ち込み袋", price: 5,
      description: "［パッシブ］カードを2枚まで入れておき、いつでも取り出せる。もう一方のスタックへ運べる" },
    // Ε's own (used from the item slots).
    { key: "boss_accent", boss: true, held: true, kind: "Ε", name: "アクセント", price: 3,
      description: "今の部位の番に印を付ける。以後、その部位の番はダメージが2倍。部位を壊したあとも、発狂中も続く" },
    { key: "boss_unison", boss: true, held: true, kind: "Ε", name: "ユニゾン", price: 2,
      description: "次の部位の番がチャンスになる。次がもともとチャンスなら、その次まで持ち越す" },
    { key: "boss_fermata", boss: true, held: true, kind: "Ε", name: "フェルマータ", price: 1,
      description: "次の番も今の番が続き、その延びた番の間は時間が止まる" },
    // Η's own (acts when bought).
    { key: "boss_dlc", boss: true, kind: "Η", name: "DLC引き換えコード", price: 5,
      description: "Η が挿入するカードの候補が1つ増える（2回まで）" },
    { key: "boss_lucky_convert", boss: true, kind: "Η", name: "幸運の変換", price: 2,
      description: "Η が挿入するカードがワイルドに化ける確率を永続的に+5%（最大100%）" },
    // Γ's own (used from the item slots on a card the player then clicks). 半額シール (half_sticker), an item of
    // every mode (game.js PAGE_ITEMS), is in the usual shelves; the boss's own slot shows only boss items.
    { key: "boss_recur", boss: true, held: true, kind: "Γ", name: "解毒薬", price: 1, select: "gamma", uses: 3,
      description: "使ってΓのカードを1枚選ぶと、元のカードに戻る" }, // 3 uses: the guide says so, the slot counts them
  ];
  const SHARED_ITEMS = ["boss_guard", "boss_power", "boss_heal", "boss_vial", "boss_rack"];
  const RACK_DRAWS = 100; // every this many draws of a fight, one more boss item on the shelf
  const AMULET_HEARTS = 3; // 癒しのアミュレット mends this many hearts on average: each one breaks it with 1/3
  const bossItem = (key) => BOSS_ITEMS.find((entry) => entry.key === key);

  // ---------- Γ: the gamma function (gammaKind) ----------
  // Its attack turns a card of the stack into Γ (the card keeps what it was, for 解毒薬). In its frenzy it
  // also turns a digit 1–9 into Γn (the number Γ(n): Γ5 is 24); with no such digit, a second card into Γ.
  // With nothing in the stack the attack finds nothing (空城の計). In this fight ÷√π (/rpi) takes no card.
  const isGammaCard = (card) => card.symbol === "Γ" || /^Γ[0-9]$/.test(card.symbol);
  const isHalfCard = (card) => /^[0-9]+\.[0-9]+$/.test(card.symbol); // 半額シール's: 1.5, 0.75
  // 解毒薬 on a card: a Γ card back to what it was, Γ5 to 5. { before, after }; throws when it is not a Γ card.
  // (Also the guide's, with no fight.)
  // (A Γ that was never anything else, from ハッキングプロトコル, has nothing to go back to.)
  const curable = (card) => /^Γ[0-9]$/.test(card.symbol) || (card.symbol === "Γ" && card.from !== undefined);
  function cureCard(card) {
    if (!curable(card)) throw new ExpressionError("解毒薬は、元に戻せるΓのカードに使ってください");
    const before = card.symbol;
    card.symbol = card.symbol === "Γ" ? card.from : card.symbol.slice(1);
    delete card.from;
    return { before, after: card.symbol };
  }

  function gammaKind(fight) {
    const game = fight.game;
    return {
      name: "gamma",
      changed: [], // what the last attack did: [{ card, from }]
      drawFilter: () => true,
      rule() {},
      awards: () => [],
      // The cards the coming attack aims at (chosen as it starts charging; the page makes only them blink):
      // one card to become Γ, and in the frenzy a digit 1–9 to become Γn (with no such digit, another card to Γ).
      aimed: null,
      aim() {
        const aims = [];
        const plain = (card) => !isGammaCard(card) && !aims.some((each) => each.card === card);
        const pick = (filter) => {
          const list = game.stack.filter(filter);
          return list.length ? list[Math.floor(fight.random() * list.length)] : null;
        };
        const first = pick(plain);
        if (first) aims.push({ card: first, gamma: false });
        if (fight.frenzy) {
          const digit = pick((card) => plain(card) && /^[1-9]$/.test(card.symbol));
          if (digit) aims.push({ card: digit, gamma: true });
          else {
            const second = pick(plain);
            if (second) aims.push({ card: second, gamma: false });
          }
        }
        this.aimed = aims;
        return aims.map(({ card }) => card);
      },
      // The blow: the first card aimed at changes, if it is still in the stack (and still what it was aimed
      // as). A card used meanwhile is missed (dodged); with nothing in the stack at all, nothing happens
      // (空城の計). In the frenzy the second aim is a second blow a moment later (followUp), as Β's.
      pending: [],
      strike(aims) {
        const changed = [];
        for (const { card, gamma } of aims) {
          if (!game.stack.includes(card) || isGammaCard(card)) continue;
          if (gamma && !/^[1-9]$/.test(card.symbol)) continue;
          changed.push({ card, from: card.symbol });
          card.from = card.symbol;
          card.symbol = gamma ? `Γ${card.symbol}` : "Γ";
        }
        return changed;
      },
      attack() {
        if (!this.aimed) this.aim();
        const aims = this.aimed;
        this.aimed = null;
        this.pending = [];
        if (!game.stack.length) return { kind: "gamma", empty: true, changed: [] };
        const changed = this.strike(aims.slice(0, 1));
        this.pending = aims.slice(1);
        this.changed = changed;
        return { kind: "gamma", empty: false, changed, dodged: aims.length > 0 && !changed.length };
      },
      // The frenzy's second blow (what attack left aimed): { changed } — empty when nothing was left.
      followUp() {
        const aims = this.pending;
        this.pending = [];
        const changed = this.strike(aims);
        if (changed.length) this.changed = changed;
        return { kind: "gamma", changed };
      },
      // Whether an item that is used on a card may be used on this one (解毒薬; 半額シール is the game's).
      choosable(entry, card) {
        if (entry.key === "boss_recur") return curable(card);
        if (entry.key === "half_sticker") return game.halvable(card);
        return false;
      },
      // 解毒薬 (and 半額シール) on the card chosen: { before, after } (throws when it may not).
      useOn(entry, card) {
        if (entry.key === "half_sticker") return game.halveCard(card);
        return cureCard(card);
      },
      // A heart lost, or a continue: the stack starts again.
      resetPresent() {
        game.stack = [];
      },
      resetAll() {
        game.stack = [];
      },
    };
  }

  // ---------- Β: even and odd (parityKind) ----------
  // Two stacks, one for each mode; the boss's attack switches the mode, and with it the stack. Only the
  // present mode's digits are drawn, and only they may be written — but a wild number may be any digit,
  // and a card carried in 持ち込み袋 to the other mode (or a thrown one, once the mode has changed)
  // works in both. In its frenzy it throws a digit of the other mode into each stack that comes in.
  const PARITY = { even: { name: "偶数", digits: "0 2 4 6 8", rest: 0 }, odd: { name: "奇数", digits: "1 3 5 7 9", rest: 1 } };

  // The formula without its decimals (半額シール's 1.5): a number that is not whole is neither even nor odd,
  // so its digits are no mode's (usable in both, and no ルールブレイク！ either).
  const digitChars = (source) => source.replace(/[0-9]+\.[0-9]+/g, "");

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
      // A digit of the other mode: what the draws of this mode leave out.
      otherDigit(symbol) {
        return /^[0-9]$/.test(symbol) && Number(symbol) % 2 !== PARITY[this.parity].rest;
      },
      // Every digit may be used in either mode (since 2026-12-21: the old rule "even mode: no odd digits",
      // from the first days of Β, is gone). Only the digit Β throws in when frenzied may not be used before
      // the next switch.
      sealed() {
        return false;
      },
      sealedCard(card) {
        return Boolean(card.thrown);
      },
      drawFilter(symbol) {
        return !this.otherDigit(symbol); // each mode's stack still draws its own digits
      },
      // Asked once before the formula is worked out: a digit only a thrown card could give is refused at once.
      rule({ source, used }) {
        if (used) return; // (thrown cards are not matched at all: game.cardFilter)
        const thrown = game.stack.filter((card) => card.thrown);
        if (!thrown.length) return;
        const wild = game.stack.filter((card) => card.symbol === WILD_NUMBER).length;
        const wrong = [];
        let short = 0;
        for (const digit of new Set(digitChars(source).replace(/[^0-9]/g, ""))) {
          const need = [...digitChars(source)].filter((symbol) => symbol === digit).length;
          const have = game.stack.filter((card) => !card.thrown && card.symbol === digit).length;
          if (need > have && thrown.some((card) => card.symbol === digit)) {
            wrong.push(digit);
            short += need - have;
          }
        }
        if (wrong.length && short > wild) {
          throw new ExpressionError(`送り込まれた ${wrong.join("・")} は、次の切り替えまで使えません`);
        }
      },
      // ルールブレイク！: the number has a digit of the other mode (a carried card, a wild one, one made by
      // 半額シール, one thrown in earlier...). No rule refuses it any more, but it is still a feat.
      awards(used, source = "") {
        const broken = used.some((card) => this.otherDigit(card.symbol))
          || [...digitChars(source)].some((symbol) => this.otherDigit(symbol));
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
          throw new ExpressionError(`持ち込み袋に入るのは${this.bagRoom()}枚までです`);
        }
        if (game.stack.length - putIn.length + takeOut.length > game.limit) {
          throw new ExpressionError("スタックに入りきらないので、その枚数は出せません");
        }
        game.stack = game.stack.filter((card) => !putInIds.has(card.id));
        for (const card of takeOut) if (card.bagged !== this.parity) card.carried = true;
        game.stack.push(...takeOut);
        this.stacks[this.parity] = game.stack;
        for (const card of putIn) card.bagged = this.parity;
        this.bag = [...this.bag.filter((card) => !takeOutIds.has(card.id)), ...putIn];
        return { putIn, takeOut };
      },
      // Would this card in the bag still be unusable if it came out now? (Only a thrown one.)
      stillSealedOut(card) {
        return Boolean(card.thrown);
      },
      applyItem(entry) {
        if (entry.key !== "boss_faster" && entry.key !== "boss_slower") return null;
        const step = entry.key === "boss_faster" ? -1 : 1;
        const before = fight.every;
        fight.every = Math.min(MAX_EVERY, Math.max(1, fight.every + step));
        fight.untilAttack = Math.min(fight.every, Math.max(1, fight.untilAttack + step));
        return fight.every === before ? `切り替えの間隔はもう${before}ドローから変わりません`
          : fight.frenzy ? `切り替えの間隔が${step < 0 ? "短く" : "長く"}なりました（今は怒り狂っていて、いつ来るかは分かりません）`
          : `切り替えの間隔が${before}ドロー → ${fight.every}ドローになりました（次の切り替えまで あと${fight.untilAttack}ドロー）`;
      },
    };
    game.stackName = `${PARITY.even.name}の`; // a bag raises only the present stack's limit
    return kind;
  }

  // ---------- Ε: five parts and the music (chorusKind) ----------
  // Ε is made of five parts, one for each voice of its music (boss_5.mp3: 100 BPM, 4/4, 48 bars that loop).
  // Each voice has 8 bars (its 4 to shine, then 4 of chorus): while they play, blows reach that part. The
  // last 8 bars (gathering, then all singing as one) are the chance (チャンス): a number made reaches every
  // part still standing (a draw none). The music moves the turns: the page reads where it is, sounds the
  // charge a beat before the turn changes and calls switchTo with the impact. A standing part shields the
  // body: a blow in its turn takes only the part, and reaches the body only once that part is broken (in the
  // chance: once any part is broken). A part's turn marked by アクセント doubles every blow in it, for good.
  // A standing part hinders the player in its own turn (妨害). In the frenzy every part comes back at once
  // and hinders always — a little less hard — and no blow reaches a part any more: only the body.
  const CHORUS = {
    beat: 0.6, bar: 2.4, turn: 19.2, loop: 115.2, // seconds: a beat, a bar, a voice's 8 bars, the whole song
    chargeBefore: 0.6, // the charge sounds a beat before the music changes voice…
    impactAt: 0, // …and the impact (with the change of turn) this long after the change: 0 = on the new bar's
    // first beat (negative: before it). Until 2026-12-24 set by ear for the delay of sound played from a
    // folder (charge 0.8 s before, the impact when the charge had ended); on the published page there is
    // hardly any delay, and that was out of time the other way.
    partHp: 100,
    // 妨害: [in its turn, in the frenzy]
    stackCut: [3, 2], // 縦の柱: the stack's limit lower (cards over it are frozen till it ends)
    drawDamage: [0, 0.1], // 上の腕: a draw's blow
    priceUp: [3, 2], // 中の腕: every price in a shop opened while it hinders
    drawTime: [0, 1.5], // 下の腕: seconds a draw adds (1 and 3 until 2026-12-23: too tight even for the owner)
    makeTime: [0, 4.5], // 下の腕: seconds a number made adds
    accent: 2, // アクセント: blows in a marked part's turn
    artScale: [0, 0.5], // 心臓: the attack's multiplier: 0 = back to ×1; else multiplied by this
  };
  const EPSILON_PARTS = [
    // hindrance: in its turn; frenzied: in the frenzy (the same hindrance, a little less hard).
    { key: "pillar", name: "縦の柱", numeral: "Ⅰ", voice: "メロ1", hindrance: "スタックの上限 −3", frenzied: "スタックの上限 −2" },
    { key: "upper", name: "上の腕", numeral: "Ⅱ", voice: "メロ2", hindrance: "ドローでダメージを与えられない",
      frenzied: "ドローのダメージが0.1になる" },
    { key: "middle", name: "中の腕", numeral: "Ⅲ", voice: "メロ3", hindrance: "ショップの値段 +3P", frenzied: "ショップの値段 +2P" },
    { key: "lower", name: "下の腕", numeral: "Ⅳ", voice: "メロ4", hindrance: "ドローでも数を作っても時間が増えない",
      frenzied: "時間はドローで+1.5秒、数を作って+4.5秒しか増えない" },
    { key: "heart", name: "心臓", numeral: "Ⅴ", voice: "バス", hindrance: "攻撃力の倍率が×1になる", frenzied: "攻撃力の倍率が半分になる" },
  ];
  const CHANCE = EPSILON_PARTS.length; // the turn after the five voices: every part at once (チャンス)

  // Which turn the music is in at this many seconds: 0–4 a part's, 5 the chance.
  function turnAt(seconds) {
    const t = ((seconds % CHORUS.loop) + CHORUS.loop) % CHORUS.loop;
    return Math.min(CHANCE, Math.floor(t / CHORUS.turn + 1e-9)); // 96 / 19.2 is 4.999… in floating point
  }

  function chorusKind(fight) {
    const game = fight.game;
    const kind = {
      name: "chorus",
      turn: 0, // the turn in force (usually the music's; ユニゾン and フェルマータ may change it)
      musicTurn: 0, // the music's own turn, as last landed
      hp: Object.fromEntries(EPSILON_PARTS.map((part) => [part.key, CHORUS.partHp])),
      blocked: false, // this turn's hindrance stopped by プロテクトプロンプト
      limitCut: 0, // how far 縦の柱 has lowered the limit just now
      pillarOn: false,
      frozen: [], // cards over its limit: out of the stack (see-through, not usable) till it ends
      accents: new Set(), // parts whose turns アクセント marks: every blow in them is doubled
      unison: 0, // ユニゾン waiting: the next part's turn becomes the chance
      fermata: null, // フェルマータ waiting: the next turn is this one again
      held: false, // this turn is the one フェルマータ held on: the main clock stands still in it
      chanceRun: 0, // chances in a row (ずっと俺のターン at 3)
      turnCount: 0, // turns so far (each switch one more), so one chance can be told from the next
      chanceDamage: { turn: -1, total: 0 }, // the damage dealt in one chance (機を見るに敏 at 25)
      mercy: false, // the frenzy came with a part still standing (武士の情け)

      part(turn = this.turn) {
        return turn < CHANCE ? EPSILON_PARTS[turn] : null;
      },
      standing(key) {
        return this.hp[key] > 0;
      },
      anyBroken() {
        return EPSILON_PARTS.some((part) => !this.standing(part.key));
      },
      // How hard a hindrance is: in its turn, or (a little less) in the frenzy.
      strength(values) {
        return values[fight.frenzy ? 1 : 0];
      },
      // What a part's hindrance does now (in the frenzy its own, lighter numbers).
      hindranceText(part) {
        return fight.frenzy ? part.frenzied : part.hindrance;
      },
      // The parts that hinder the player now.
      hindrances() {
        const on = new Set();
        const now = this.part();
        if (fight.frenzy) {
          for (const part of EPSILON_PARTS) if (this.standing(part.key)) on.add(part.key);
          if (now && this.blocked) on.delete(now.key);
        } else if (now && this.standing(now.key) && !this.blocked) on.add(now.key);
        return on;
      },
      hindered(key) {
        return this.hindrances().has(key);
      },
      // 縦の柱 in place. As its hindrance comes the limit drops, and cards over the new limit (chosen at
      // random) are frozen: taken out of the stack, shown see-through, not usable — coming in costs no heart,
      // and waiting does not help either. A draw over the limit costs a heart as usual. When it ends the
      // limit is back and the frozen cards return (at the end of the stack). Returns the cards frozen now.
      sync() {
        const want = this.hindered("pillar") ? this.strength(CHORUS.stackCut) : 0;
        const frozenNow = [];
        if (want > this.limitCut) {
          game.limit -= want - this.limitCut;
          this.limitCut = want;
          while (game.stack.length > game.limit) {
            const [card] = game.stack.splice(Math.floor(fight.random() * game.stack.length), 1);
            frozenNow.push(card);
          }
          this.frozen.push(...frozenNow);
        } else if (want < this.limitCut) {
          game.limit += this.limitCut - want;
          this.limitCut = want;
          const room = game.limit - game.stack.length;
          const back = want === 0 ? this.frozen.length : Math.max(0, Math.min(this.frozen.length, room));
          game.stack.push(...this.frozen.splice(0, back));
        }
        this.pillarOn = want > 0;
        return frozenNow;
      },
      // 中の腕: what a shop opened now adds to its prices (decided as it opens, for the whole visit).
      shopPriceUp() {
        return this.hindered("middle") ? this.strength(CHORUS.priceUp) : 0;
      },
      // The music has moved on (Ε's attack): the turn it brings — or the one フェルマータ or ユニゾン
      // put in its place — and its part, if it stands, hinders the player unless プロテクトプロンプト
      // stops it for this turn.
      switchTo(musicTurn) {
        this.musicTurn = musicTurn;
        let turn = musicTurn;
        let by = null;
        if (this.fermata !== null) {
          turn = this.fermata;
          this.fermata = null;
          by = "fermata";
        } else if (this.unison > 0 && musicTurn !== CHANCE) {
          turn = CHANCE;
          this.unison -= 1;
          by = "unison";
        }
        this.chanceRun = turn === CHANCE ? (this.turn === CHANCE ? this.chanceRun + 1 : 1) : 0;
        this.turnCount += 1;
        this.turn = turn;
        this.held = by === "fermata";
        this.blocked = false;
        const part = this.part();
        const hinders = Boolean(part && this.standing(part.key));
        let guarded = false;
        if (hinders && fight.guards > 0) {
          fight.guards -= 1;
          this.blocked = guarded = true;
        }
        const frozen = this.sync();
        return { turn, musicTurn, by, part, hinders, guarded, frozen, chanceRun: this.chanceRun };
      },
      // What the moment of writing a number decides (its blow lands a little later, after the show).
      // heart: null, or how 心臓 changes the multiplier (0: back to ×1; 0.5: halved).
      snapshot() {
        return { turn: this.turn, turnCount: this.turnCount, heart: this.hindered("heart") ? this.strength(CHORUS.artScale) : null,
                 makeTime: this.hindered("lower") ? this.strength(CHORUS.makeTime) : null, accent: this.boost() > 1 };
      },
      // アクセント: how much a blow in this turn is multiplied (a marked part's turn: ×2; else ×1).
      boost(turn = this.turn) {
        return turn < CHANCE && this.accents.has(EPSILON_PARTS[turn].key) ? CHORUS.accent : 1;
      },
      drawDamage(base) {
        return this.hindered("upper") ? this.strength(CHORUS.drawDamage) : base;
      },
      // 下の腕: the seconds a draw adds while it hinders (null: as usual).
      drawTime() {
        return this.hindered("lower") ? this.strength(CHORUS.drawTime) : null;
      },
      // Where a blow in this turn would go (without striking): the parts, and whether the body too.
      targetsFor(turn = this.turn, { draw = false } = {}) {
        if (fight.frenzy) return { parts: [], body: true }; // the parts can no longer be struck
        if (turn < CHANCE) {
          const part = EPSILON_PARTS[turn];
          return this.standing(part.key) ? { parts: [part], body: false } : { parts: [], body: true };
        }
        const parts = draw ? [] : EPSILON_PARTS.filter((part) => this.standing(part.key));
        return { parts, body: this.anyBroken() };
      },
      // A blow in a turn: the turn's part takes it while it stands; once broken, the body does. In the
      // chance a number reaches every standing part (a draw none), and the body once any part is broken.
      hit(amount, turn = this.turn, { draw = false } = {}) {
        const way = this.targetsFor(turn, { draw });
        const targets = way.parts;
        const body = way.body ? amount : 0;
        const broken = [];
        for (const part of targets) {
          this.hp[part.key] = Math.max(0, this.hp[part.key] - amount);
          if (this.hp[part.key] === 0) broken.push(part);
        }
        if (broken.length) this.sync();
        return { targets, broken, body };
      },
      // Ε's own items, used from the item slots. Throws (an ExpressionError, kept) when it cannot be used now.
      useItem(entry) {
        // アクセント: the present part's turn (broken or standing, frenzied or not), once for each part.
        if (entry.key === "boss_accent") {
          const part = this.part();
          if (!part) throw new ExpressionError("チャンスの番には使えません。部位の番に使ってください。");
          if (this.accents.has(part.key)) throw new ExpressionError(`${part.name}の番にはもうアクセントが付いています`);
          this.accents.add(part.key);
          return `${part.numeral} ${part.name}の番にアクセント！ 以後、この番はダメージが2倍`;
        }
        if (entry.key === "boss_unison") {
          this.unison += 1;
          return "ユニゾン：次の部位の番が、チャンスになる";
        }
        if (entry.key === "boss_fermata") {
          if (this.fermata !== null) throw new ExpressionError("フェルマータはもう掛かっています");
          this.fermata = this.turn;
          const part = this.part();
          return `フェルマータ：次の番も${part ? `${part.numeral} ${part.name}` : "チャンス"}の番が続き、その間は時間が止まる`;
        }
        return null;
      },
      // アクセント is no longer sold once every part's turn has one, counting those held and not used yet (it would do nothing).
      sells(key) {
        if (key !== "boss_accent") return true;
        const held = fight.game.inventory.filter((entry) => entry.key === "boss_accent").length;
        return this.accents.size + held < EPSILON_PARTS.length;
      },
      // What is waiting, for the line of buffs under the gauge.
      buffs() {
        return [
          this.unison ? `ユニゾン${this.unison > 1 ? ` ×${this.unison}` : ""}` : "",
          this.fermata !== null ? "フェルマータ" : "",
          ...EPSILON_PARTS.filter((part) => this.accents.has(part.key)).map((part) => `アクセント ${part.numeral}`),
        ].filter(Boolean);
      },
      // The damage of a number written in the chance (draws do not count), added to that one chance's (a chance carried on by
      // フェルマータ or ユニゾン is a new one: each 8 bars count by themselves). The chance's total, or null.
      tally(amount, at = null) {
        const turn = at ? at.turn : this.turn;
        const count = at ? at.turnCount : this.turnCount;
        if (turn !== CHANCE || !amount) return null;
        if (this.chanceDamage.turn !== count) this.chanceDamage = { turn: count, total: 0 };
        this.chanceDamage.total += amount;
        return this.chanceDamage.total;
      },
      // 発狂: every part comes back (and hinders from now on, always).
      frenzied() {
        this.mercy = EPSILON_PARTS.some((part) => this.standing(part.key)); // 武士の情け
        for (const part of EPSILON_PARTS) this.hp[part.key] = CHORUS.partHp;
        this.sync();
      },
      rule() {},
      drawFilter() {
        return true;
      },
      awards() {
        return [];
      },
      resetPresent() {
        game.stack = [];
        this.frozen = []; // they were part of the stack that was lost
        this.sync();
      },
      resetAll() {
        this.resetPresent();
      },
    };
    kind.sync();
    // The frozen cards are still the player's: カンニングペーパー's hint keeps them, and スクラッチ and the breakers
    // can remove them too (Game.aside).
    game.aside = {
      cards: () => kind.frozen,
      remove: (ids) => { kind.frozen = kind.frozen.filter((card) => !ids.has(card.id)); },
      // カンニングペーパー and ちなみに… count them in while 縦の柱 is a turn's (they come back when it ends);
      // in the frenzy it never ends, so there they are left out.
      searched: () => !fight.frenzy,
    };
    return kind;
  }

  // ---------- Η: the inserts (insertKind) ----------
  // Η keeps time with its music (BPM 200, 4/4: a bar is 1.2 s) and inserts a card into the stack every four
  // bars, from the end of the 8th bar (the intro's opening section) on. The card inserted is one of three
  // choices, shown beforehand (one of them chosen at random; Tab and a click choose another). An inserted card
  // is Β's frenzy's thrown card in the rules: no draw (no combo, no time, no blow), and it may send the stack
  // over. A number made without any inserted card is ハンドメイド！. In the frenzy each choice carries a fuse
  // of 3–5 inserts (shown from the start); inserted, it becomes seconds — to that insert's time — and burns
  // down while the board is not held (the page calls burn: not in the shop, an item's choosing, a number being
  // made...: 2026-12-24); at 0 it goes off, unless used or removed — with every other fuse in the stack — and
  // costs a heart. The page reads the music and calls attack at the insert's time.
  const ETA = {
    beat: 0.3, // seconds (BPM 200)
    bar: 1.2,
    every: 4.8, // four bars between two inserts (two, until 2026-12-24: too fast to think)
    first: 9.6, // the first at the end of the 8th bar
    warn: 0.6, // the charge, and the draw button blinking, two beats before
    // boss_8_intro.mp3 is the opening 8 bars and then the 66 bars that boss_8_loop.mp3 repeats (88.8 s; the
    // loop 79.2 s). In those 66 bars the inserts come every four bars — but bars 41–42 of the song (33–34 of
    // the 66: the bass drops out) are a block of two, so the insert at its start is followed by one two bars
    // later, on the chorus's first beat (bar 43). The inserts' places, in bars from the start of the 66:
    pattern: [0, 4, 8, 12, 16, 20, 24, 28, 32, 34, 38, 42, 46, 50, 54, 58, 62],
    // (The owner's other thought, if the two bars are too hard: no insert at 32, six bars from 28 to 34.)
    body: 66, // bars
    intro: 88.8,
    loop: 79.2,
    choices: 3,
    extraMax: 2, // DLC引き換えコード: at most two more choices
    fuse: [5, 10], // the frenzy's fuses: inserts until it goes off (3–5 until 2026-12-25: too short)
    // The choices are drawn as スピードモード's stacks are: digits 58%, of the operators 8% ^ ! √ log ',
    // and 1% wild.
    digitShare: 0.58,
    specialShare: 0.08,
    wildShare: 0.01,
    // Each choice dealt is S (5%; 1% until 2026-12-24: points were left over): inserted, no card comes but the
    // shop opens (an ordinary one).
    shopShare: 0.05,
    // 幸運の変換: each one bought, +5% that the card chosen turns wild at the charge (two beats before).
    convertStep: 5,
  };
  const HANDMADE = ["ハンドメイド！", 1];
  // How many inserts are due by this time of the music (seconds since the intro began): the rounds of the 66
  // bars gone by, and the places passed in this one.
  function insertsBy(seconds) {
    if (seconds + 1e-6 < ETA.first) return 0;
    const bars = (seconds - ETA.first) / ETA.bar + 1e-6;
    const round = Math.floor(bars / ETA.body);
    const within = bars - round * ETA.body;
    return round * ETA.pattern.length + ETA.pattern.filter((place) => place <= within).length;
  }
  // The time of the n-th insert (from 0).
  function insertTime(n) {
    const count = ETA.pattern.length;
    return ETA.first + (Math.floor(n / count) * ETA.body + ETA.pattern[n % count]) * ETA.bar;
  }

  function insertKind(fight) {
    const game = fight.game;
    const kind = {
      name: "insert",
      choices: [], // [{ symbol, fuse? }]
      selected: 0,
      extra: 0, // DLC引き換えコード used
      touched: false, // the choice was changed since the last insert
      steady: 0, // inserts taken in a row without changing the choice (強者は環境に不平を言わない: 5)
      exploded: 0, // fuses that went off (そいつの開発者 俺だもん。)
      inserts: 0,
      convertPercent: 0, // 幸運の変換
      drawFilter: () => true,
      rule() {},
      // ハンドメイド！: a number made with none of Η's cards.
      awards: (used) => (used.length && !used.some((card) => card.inserted) ? [HANDMADE] : []),
      get size() {
        return ETA.choices + this.extra;
      },
      symbol() {
        const random = fight.random;
        const digit = random() < ETA.digitShare;
        if (random() < ETA.wildShare) return digit ? WILD_NUMBER : WILD_OPERATOR;
        if (digit) return String(Math.floor(random() * 10));
        if (random() < ETA.specialShare) return ["^", "!", "√", "log", "'"][Math.floor(random() * 5)];
        return ["+", "-", "*", "/"][Math.floor(random() * 4)];
      },
      candidate() {
        if (fight.random() < ETA.shopShare) return { symbol: "S", shop: true }; // (no fuse: not a card)
        const choice = { symbol: this.symbol() };
        if (fight.frenzy) choice.fuse = ETA.fuse[0] + Math.floor(fight.random() * (ETA.fuse[1] - ETA.fuse[0] + 1));
        return choice;
      },
      // New choices, one of them chosen at random.
      deal() {
        this.choices = Array.from({ length: this.size }, () => this.candidate());
        this.selected = Math.floor(fight.random() * this.choices.length);
        this.touched = false;
      },
      choose(index) {
        if (index < 0 || index >= this.choices.length || index === this.selected) return;
        this.selected = index;
        this.touched = true;
      },
      cycle(step) {
        const count = this.choices.length;
        this.selected = (((this.selected + step) % count) + count) % count;
        this.touched = true;
      },
      // The fuses burn this many seconds. When one reaches 0 it goes off — and every other fuse in the stack goes
      // off with it (2026-12-24: one heart for them all, rather than one after another). The cards that went
      // off (all leave the stack).
      burn(seconds) {
        const fused = game.stack.filter((card) => card.fuse !== undefined);
        if (!fused.some((card) => (card.fuse -= seconds) <= 0)) return [];
        game.stack = game.stack.filter((card) => card.fuse === undefined);
        this.exploded += 1;
        return fused;
      },
      // The insert: the card chosen goes into the stack, and new choices come. A fuse of n inserts becomes
      // seconds (secondsOf(n): the page's, to the n-th insert from this one; or n × 4.8).
      attack(secondsOf = (inserts) => inserts * ETA.every) {
        const chosen = this.choices[this.selected];
        if (chosen.shop) { // S: no card; the page opens the shop
          this.inserts += 1;
          this.steady = this.touched ? 0 : this.steady + 1;
          this.deal();
          return { kind: "insert", card: null, shop: true };
        }
        const card = { id: game.nextId++, symbol: chosen.symbol, inserted: true };
        if (chosen.fuse !== undefined) card.fuse = secondsOf(chosen.fuse);
        game.stack.push(card);
        this.inserts += 1;
        this.steady = this.touched ? 0 : this.steady + 1;
        this.deal();
        return { kind: "insert", card };
      },
      // 幸運の変換, at the charge: the choice chosen may turn wild (a digit 0–9 a wild digit, an operator a wild
      // operator; its fuse kept). Its index, or null.
      convert() {
        const choice = this.choices[this.selected];
        if (!choice || choice.shop || choice.symbol === WILD_NUMBER || choice.symbol === WILD_OPERATOR) return null;
        if (!(fight.random() * 100 < this.convertPercent)) return null;
        choice.symbol = /^[0-9]$/.test(choice.symbol) ? WILD_NUMBER : WILD_OPERATOR;
        return this.selected;
      },
      // (The frenzy, and DLC引き換えコード, take effect from the next choices dealt — after the next insert —
      // not on the choices shown: 2026-12-25.)
      // DLC引き換えコード (twice at most) and 幸運の変換 (to 100%): not sold after that.
      sells: (key) => (key === "boss_dlc" ? kind.extra < ETA.extraMax : key === "boss_lucky_convert" ? kind.convertPercent < 100 : true),
      applyItem(entry) {
        if (entry.key === "boss_lucky_convert") {
          this.convertPercent = Math.min(100, this.convertPercent + ETA.convertStep);
          return `${fight.def.upper} が挿入するカードがワイルドに化ける確率が${this.convertPercent}%になりました`;
        }
        if (entry.key !== "boss_dlc") return null;
        if (this.extra >= ETA.extraMax) return "候補はこれ以上増やせません";
        this.extra += 1;
        return `${fight.def.upper} が挿入するカードの候補が${this.size}つになりました`;
      },
      // A typed formula takes a card with a fuse first (to be rid of it), then the player's own cards, and
      // Η's other cards last (so ハンドメイド！ is not lost by chance). A clicked card goes before all.
      order: (stack) => [...stack.filter((card) => card.fuse !== undefined), ...stack.filter((card) => !card.inserted),
        ...stack.filter((card) => card.inserted && card.fuse === undefined)],
      resetPresent() {
        game.stack = [];
      },
      resetAll() {
        game.stack = [];
      },
    };
    kind.deal();
    game.cardOrder = kind.order;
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
        + "もう一方のスタックで戦うことになる（はじめは8ドローごとに入れ替わる）。ドローで引けるのはそのモードの数字だけ。",
    },
    // Γ: no attack by draws (attackEvery null); it strikes back after every number made (counter), turning a
    // card left in the stack into Γ; in its frenzy a digit into Γn too.
    "3": {
      key: "3", upper: "Γ", lower: "γ", name: "ガンマ", title: "三の神殿の主", target: 30, hp: 1000, lives: 5,
      intro: null, music: "boss_3.mp3", clear: "boss_3_clear.mp3", attackEvery: null, counter: true,
      items: ["boss_recur"], kind: gammaKind, freeRootPi: true, wildGamma: true, hackingExtra: ["Γ"],
      // (What Γ(n) is, half-integers and ÷√π are in its guide: only what the guide does not say here.)
      lore: "Γ はガンマ関数を司る。数を作るたびに反撃し、スタックに残ったカードを1枚 Γ に変えてしまう。",
      frenzyText: "攻撃のたびに、Γ に変えるのに加えて、数字を1枚 Γn に変えてくる",
    },
    // Ε: no attack by draws (attackEvery null); its music moves the turns (chorusKind). No intro: one file loops.
    "5": {
      key: "5", upper: "Ε", lower: "ε", name: "イプシロン", title: "五の神殿の主", target: 50, hp: 500, lives: 5,
      frenzyAt: 0.2, // its frenzy (every hindrance, always; no time added) is hard: it comes later, at 100
      intro: null, music: "boss_5.mp3", clear: "boss_5_clear.mp3", attackEvery: null,
      items: ["boss_accent", "boss_unison", "boss_fermata"], kind: chorusKind,
      guards: "妨害", // what プロテクトプロンプト stops in this fight (by default: 攻撃)
      lore: "Ε は五つの部位から成り、旋律が移るたびに、攻撃の届く部位も移り変わる。部位が残っているあいだ、本体には攻撃が届かず、"
        + "その部位の番には妨害を受ける。壊せば妨害は消え、その部位の番には本体を叩ける。曲の終わりはチャンス。"
        + "作った数が、残るすべての部位に届く。",
    },
    // Η: no attack by draws (attackEvery null); its music brings the inserts (insertKind). Intro, then a loop.
    "8": {
      key: "8", upper: "Η", lower: "η", name: "イータ", title: "八の神殿の主", target: 80, hp: 1000, lives: 5,
      intro: "boss_8_intro.mp3", music: "boss_8_loop.mp3", clear: "boss_8_clear.mp3", attackEvery: null,
      items: ["boss_dlc", "boss_lucky_convert"], kind: insertKind,
      lore: "Η は時を刻み、4小節ごとにスタックへカードを1枚挿入してくる。挿入されるカードは候補から選べる（Tab キーかクリック）。"
        + "挿入されたカードでは時間が増えない。",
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
      // The page sets deferFrenzy: then the frenzy only begins when it is shown (enterFrenzy, with the third
      // beat), and until then it is pending. Without it (the tests), it begins with the blow.
      this.deferFrenzy = false;
      this.frenzyPending = false;
      this.continues = 0;
      this.power = 0; // blows still doubled by 力の札
      this.racks = 0; // 武器陳列棚 bought: one more boss item on the shelf each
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
      game.extraRewards = () => [...SHARED_ITEMS, ...(def.items || [])].filter((key) => this.sells(key)).map((key) => this.item(key));
      game.applyExtraReward = (entry) => this.applyItem(entry);
      game.hackingExtra = def.hackingExtra || []; // ハッキングプロトコル may write these too (Γ's: Γ)
    }

    // The share of its strength under which it goes into its frenzy (a boss may have its own).
    get frenzyAt() {
      return this.def.frenzyAt ?? FRENZY_AT;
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
      const frenzy = !this.frenzy && !this.frenzyPending && this.hp > 0 && this.hp <= this.def.hp * this.frenzyAt;
      if (frenzy) {
        if (this.deferFrenzy) this.frenzyPending = true;
        else this.enterFrenzy();
      }
      return { beaten: this.hp <= 0, frenzy };
    }

    // The frenzy begins (at once, or when the page shows it: deferFrenzy).
    enterFrenzy() {
      if (this.frenzy) return;
      this.frenzy = true;
      this.frenzyPending = false;
      if (!this.charging && this.every) this.untilAttack = Math.min(this.untilAttack, this.nextAttack());
      if (this.kind.frenzied) this.kind.frenzied(); // Ε: every part back, hindering always
    }

    // After the player's draw: 癒しのアミュレット, the draw's blow and the attack's countdown.
    // A draw that went over the limit is settled first (a heart and that stack); the attack comes later.
    afterDraw() {
      const mended = this.mendStep();
      const boost = this.kind.boost ? this.kind.boost() : 1; // Ε's アクセント
      const amount = (this.kind.drawDamage ? this.kind.drawDamage(DRAW_DAMAGE) : DRAW_DAMAGE) * boost;
      const parts = this.kind.hit ? this.kind.hit(amount, undefined, { draw: true }) : null; // Ε: its parts first
      const { beaten, frenzy } = this.damage(parts ? parts.body : amount);
      if (this.kind.sync) this.kind.sync();
      let attack = false;
      if (!beaten && this.every) {
        this.untilAttack -= 1;
        if (this.untilAttack <= 0 && !this.game.stackOver) {
          this.untilAttack = this.nextAttack();
          attack = true;
        }
      }
      return { mended, beaten, frenzy, attack, amount, body: parts ? parts.body : amount, parts };
    }

    // A number made: MAKE_DAMAGE × the points it earned (before ポイント増幅器: it doubles the points, not the
    // damage — that is 力の札's), twice that with 力の札. at: what the boss's kind
    // decided when it was written (Ε: the turn it reaches, and 心臓's hindrance: everything ×1 — the art
    // points and 力の札 too, which is spent all the same).
    afterMake(result, at = null) {
      const doubled = this.power > 0;
      if (doubled) this.power -= 1;
      if (this.kind.made) this.kind.made();
      const heart = at ? at.heart : null; // Ε's 心臓: 0 back to ×1, or a share of the multiplier
      // Ε's アクセント right after 力の札; 心臓's hindrance always last (×1 takes both back too).
      const boost = this.kind.boost ? this.kind.boost(at ? at.turn : undefined) : 1;
      const times = (result.base ?? result.earned) * (doubled ? 2 : 1) * boost;
      const amount = MAKE_DAMAGE * (heart === null ? times : heart === 0 ? 1 : times * heart);
      const parts = this.kind.hit ? this.kind.hit(amount, at ? at.turn : undefined) : null;
      const body = parts ? parts.body : amount;
      const reached = parts && (parts.targets.length || body) ? amount : 0;
      const chanceTotal = this.kind.tally ? this.kind.tally(reached, at) : null;
      const blow = { amount, body, doubled, heart, accent: boost > 1, parts, chanceTotal, ...this.damage(body) };
      if (this.kind.sync) this.kind.sync();
      return blow;
    }

    // The frenzy makes the attack's time hard to read (Β's), unless the boss keeps its count (Γ's).
    get unpredictable() {
      return this.frenzy && !this.def.steadyFrenzy;
    }

    // The draws to the next attack: the usual count, or in the frenzy a random one around it (3–10 at 8).
    nextAttack() {
      if (!this.unpredictable) return this.every;
      const low = Math.max(1, this.every - 5);
      return low + Math.floor(this.random() * (this.every + 2 - low + 1));
    }

    // The attack lands: プロテクトプロンプト stops it, or the boss's own attack happens (with what the page
    // gives it: Η's, the seconds of a fuse).
    attack(...given) {
      if (this.guards > 0) {
        this.guards -= 1;
        return { guarded: true };
      }
      return { guarded: false, ...this.kind.attack(...given) };
    }

    // ----- 癒しのアミュレット (passive): each draw mends a little of the next heart -----
    mendStep() {
      const amulets = this.game.inventory.filter((held) => held.key === "boss_heal");
      if (!amulets.length || this.lives >= this.maxLives) {
        this.mend = 0;
        return false;
      }
      this.mend = Math.round((this.mend + MEND_PER_DRAW * amulets.length) * 1000) / 1000;
      if (this.mend < 1) return false;
      this.lives += 1;
      this.mend = this.lives >= this.maxLives ? 0 : Math.max(0, this.mend - 1);
      // The heart is the oldest amulet's, which may break with it: 1 in AMULET_HEARTS (3 hearts on average).
      if (this.random() < 1 / AMULET_HEARTS) {
        this.game.inventory.splice(this.game.inventory.indexOf(amulets[0]), 1);
        return "broke";
      }
      return true;
    }

    // ----- items -----
    // The shop: the usual items (no 解き放たれた ones) and one made for the fight.
    // How many boss items the shelf shows: 1, +1 for each 武器陳列棚, +1 every RACK_DRAWS draws.
    get bossSlots() {
      return 1 + this.racks + Math.floor(this.game.score / RACK_DRAWS);
    }

    // Whether the fight still sells this boss item (Η's DLC引き換えコード: twice at most).
    sells(key) {
      return !this.kind.sells || this.kind.sells(key);
    }

    offers(usual, rng) {
      const keys = [...SHARED_ITEMS, ...(this.def.items || [])].filter((key) => this.sells(key));
      const own = rng.sample(keys, Math.min(this.bossSlots, keys.length)).map((key) => this.item(key));
      return [...usual.filter((entry) => !["unleashed_number", "unleashed_operator"].includes(entry.key)), ...own];
    }

    // What プロテクトプロンプト stops in this fight: 攻撃, or (Ε) 妨害.
    get guardsAgainst() {
      return this.def.guards || "攻撃";
    }

    // An item as this fight sells it (プロテクトプロンプト says what it stops here).
    item(key) {
      const entry = bossItem(key) || this.game.itemEntry(key); // a fight may list an item of every mode (half_sticker)
      if (key === "boss_guard") return { ...entry, description: `次に来る${this.guardsAgainst}を1回防ぐ` };
      return entry;
    }

    // An item used from its slot (プロテクトプロンプト, Ε's): the line that says what it did; throws when it cannot be used now.
    useItem(entry) {
      if (entry.key === "boss_guard") {
        this.guards += 1;
        return `プロテクトプロンプト：次に来る ${this.def.upper} の${this.guardsAgainst}を1回防ぐ`;
      }
      return this.kind.useItem ? this.kind.useItem(entry) : null;
    }

    // What an item that acts at once does: the line that says so.
    applyItem(entry) {
      const own = this.kind.applyItem ? this.kind.applyItem(entry) : null;
      if (own !== null) return own;
      if (entry.key === "boss_guard") {
        this.guards += 1;
        return `次の ${this.def.upper} の攻撃を1回防ぎます`;
      }
      if (entry.key === "boss_vial") {
        this.maxLives += 1;
        return `最大HPが${this.maxLives}になりました`;
      }
      if (entry.key === "boss_rack") {
        this.racks += 1;
        return `ボス戦専用アイテムの陳列数が${this.bossSlots}になりました`;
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
    gammaKind, isGammaCard, isHalfCard, cureCard, curable, RACK_DRAWS,
    chorusKind, EPSILON_PARTS, CHORUS, turnAt,
    insertKind, ETA, insertsBy, insertTime, HANDMADE,
    BOSS_RULES: { DRAW_DAMAGE, MAKE_DAMAGE, CONTINUES, FRENZY_AT, MEND_PER_DRAW, MAX_EVERY, BAG_SIZE, POWER_BLOWS, AMULET_HEARTS,
                  OPERATOR_SHARE, RULE_BREAK },
  };
});
