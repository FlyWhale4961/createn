// CreaTEN: the rules of one game — a port of Make10Game in createn.py, with the shop and items.
// Names follow the Python version (in JavaScript style), and so do the messages, so the two can be
// compared case by case (tests/compare_python.test.js and tests/compare_items.test.js).
(function (root, factory) {
  const deps = typeof require === "function"
    ? { ...require("./expression.js"), ...require("./solver.js") }
    : root.CreaTEN;
  const api = factory(deps);
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CreaTEN = Object.assign(root.CreaTEN || {}, api);
})(typeof self !== "undefined" ? self : this, function (deps) {
  "use strict";
  const { checkFormula, findItems, consumedSymbols, ExpressionError, WILD_NUMBER, WILD_OPERATOR } = deps;

  const BASE_DRAW_POOL = [..."0123456789+-*/"];
  const HACKING_DRAW_POOL = [...BASE_DRAW_POOL, "^", "!", "√", "log", "'"];
  const MAKE_TIME_BONUS = 5; // seconds added for every 10, on every difficulty
  const ALL_CLEAR = "All Clear！";
  const LUCKY_STEP = 5; // % added to a wild chance by each 幸運の数字 / 幸運の演算子
  const VIP_STEP = 2.5; // % added to the shop chance by each 定期購入プラン (5 until 2026-12-22: a hard game's shops doubled at once)
  // A percentage as the shop says it: 7.5 or 10.
  const percent = (value) => String(Number(value.toFixed(1)));
  const VIP_USES = 5; // purchases one VIP会員証 halves before it is used up
  const MALLET_DRAWS = 20; // draws between two items from one 打ち出の小槌 (10 until 2026-12-22)
  const MALLET_MAX = 10; // items one 打ち出の小槌 makes at the most: it is gone with the last
  const SHELF_STEP = 2; // shop slots added by each 陳列棚 (1 until 2026-12-22: the slots grow by themselves anyway)
  const VIP_MAX_CHANCE = 30; // the shop chance never goes above this % through 定期購入プラン
  const SHOP_TIME_LIMIT = 20;
  const PURCHASE_MESSAGE_SECONDS = 5;
  const MAX_INVENTORY = 3;

  // The same table as DIFFICULTIES in createn.py.
  const DIFFICULTIES = [
    { key: "easy", name: "イージー", stackLimit: 14, thinkingTime: 40, timeCap: 120, drawBonus: 8,
      operatorShare: 0.33, pool: BASE_DRAW_POOL, shopChance: 0.10, unleashedPrice: 50, mathAward: 1,
      specialShare: null, music: "createn.mp3", clearMusic: "clear.mp3" },
    { key: "normal", name: "ノーマル", stackLimit: 12, thinkingTime: 30, timeCap: 90, drawBonus: 6,
      operatorShare: 0.33, pool: BASE_DRAW_POOL, shopChance: 0.08, unleashedPrice: 75, mathAward: 1,
      specialShare: null, music: "createn.mp3", clearMusic: "clear.mp3" },
    { key: "hard", name: "ハード", stackLimit: 10, thinkingTime: 20, timeCap: 60, drawBonus: 5,
      operatorShare: null, pool: BASE_DRAW_POOL, shopChance: 0.05, unleashedPrice: 100, mathAward: 1,
      specialShare: null, music: "createn.mp3", clearMusic: "clear.mp3" },
    { key: "mathematics", name: "マスマティクス", stackLimit: 8, thinkingTime: 15, timeCap: 45, drawBonus: 4,
      operatorShare: 0.3, pool: HACKING_DRAW_POOL, shopChance: 0.05, unleashedPrice: 100, mathAward: 1,
      specialShare: 0.15, music: "Vision_loop.mp3", intro: "Vision_intro.mp3", clearMusic: "clear_mathmatics.mp3" },
  ];
  const DIFFICULTY_BY_KEY = Object.fromEntries(DIFFICULTIES.map((d) => [d.key, d]));

  const item = (key, name, price, description) => Object.freeze({ key, name, price, description });
  // SHOP_CATALOG, in the same order (the order decides what a random pick lands on).
  const SHOP_CATALOG = Object.freeze([
    item("time", "砂時計", 3, "購入時にメインタイマーの上限を永続的に+30秒"),
    item("double", "ポイント増幅器", 6, "次に5回10を作るまで、すべての獲得ポイントが2倍"),
    item("stack", "大型バッグ", 6, "購入時にスタック上限を永続的に+3"),
    item("wild_number", WILD_NUMBER, 3, "任意の0〜9として使えるスタックを1個追加"),
    item("wild_operator", WILD_OPERATOR, 3, "任意の演算子として使えるスタックを1個追加"),
    item("power_operator", "累乗演算子 ^", 0, "^ をスタックへ追加。例: 2^3"),
    item("factorial_operator", "階乗演算子 !", 0, "! をスタックへ追加。例: 3!"),
    item("root_operator", "平方根演算子 √", 0, "√ をスタックへ追加。式では √4 ではなく r4 と入力"),
    item("log_operator", "対数演算子 log", 0, "log をスタックへ追加。入力例: log3_9、log5_(5^7)"),
    item("digit_draw", "数字ドローボタン", 1, "アイテム使用時に数字を1個確定ドロー"),
    item("operator_draw", "演算子ドローボタン", 1, "アイテム使用時に演算子を1個確定ドロー"),
    item("breaker", "ランダムブレイカー", 4, "アイテム使用時にスタックを6〜8個ランダムに消去"),
    item("shelf", "陳列棚", 5, `購入時に今後のショップ陳列数を永続的に+${SHELF_STEP}`),
    item("surprise", "ビックリ箱", 2, "ランダムなアイテムを1個入手"),
    item("hacking", "ハッキングプロトコル", 3, "特殊演算子を含む候補で全スタックを一新"),
    item("organizer", "整頓のすゝめ", 4, "購入時に所持できるアイテムの上限を永続的に+1"),
    item("prime_operator", "プライム演算子 '（微分）", 0, "' をスタックへ追加。数字の後につけると0。例: 14'、7'"),
    item("cheat_sheet", "カンニングペーパー", 1, "1回だけ、10を作るために使えるスタックを表示。見つからなければ消費しない"),
    item("shop_bell", "呼び鈴", 2, "その場でショップを開く"),
    item("unleashed_operator", "解き放たれた演算子", 100, "購入時、このプレイ中の現在と今後のすべての演算子をワイルド演算子に変える"),
    item("unleashed_number", "解き放たれた数字", 100, "購入時、このプレイ中の現在と今後のすべての数字をワイルド数字に変える"),
    item("digit_breaker", "数字ブレイカー", 3, "アイテム使用時に数字を4〜6個ランダムに消去"),
    item("operator_breaker", "演算子ブレイカー", 3, "アイテム使用時に演算子を4〜6個ランダムに消去"),
    item("small_stack", "小型バッグ", 3, "購入時にスタック上限を永続的に+1"),
    item("lucky_number", "幸運の数字", 2, `購入時に数字のワイルド化率を永続的に+${LUCKY_STEP}%（最大100%）`),
    item("lucky_operator", "幸運の演算子", 2, `購入時に演算子のワイルド化率を永続的に+${LUCKY_STEP}%（最大100%）`),
    item("subscription", "定期購入プラン", 5, `購入時にショップの出現確率を永続的に+${VIP_STEP}%（最大${VIP_MAX_CHANCE}%）`),
    item("safety_net", "セーフティーネット", 7, "パッシブ：スタックが上限を超えてゲームオーバーになるとき1回だけ発動し、スタックをすべて消去"),
    item("vip_card", "VIP会員証", 5, `パッシブ：持っている間、買い物が半額（切り捨て）。${VIP_USES}回使うとなくなる。`
      + "0Pの品と解き放たれた○○には使われない"),
    // The Python version adds how to name the cards in the terminal; the page has no terminal.
    item("scratch", "スクラッチ", 2, "使用時に選んだカードを1〜3枚消去"),
    item("combo_charm", "コンボのお守り", 3, "パッシブ：持っている間、コンボが途切れるまでのドロー回数+1（複数持つと重なる）"),
    item("pocket_watch", "近未来の懐中時計", 4, "次にドローをするまで時間が減らなくなる"),
    item("magic_mallet", "打ち出の小槌", 15,
      `パッシブ：持っていると${MALLET_DRAWS}ドローに1回アイテムを1個生成する（${MALLET_MAX}個まで）。アイテム欄が満杯の時は生成されない`),
  ]);
  // This version's own items (not in the Python version): sold only by a Game made with { pageItems: true }
  // (the page's), so a plain Game is still the Python version's. Added after the shared ones.
  const HALF_MAX_DENOMINATOR = 8n; // 半額シール halves a digit three times at the most (9 → 4.5 → 2.25 → 1.125)
  const PAGE_ITEMS = Object.freeze([
    Object.freeze({ ...item("half_sticker", "半額シール", 1,
      "使って数字のカードを1枚選ぶと、その数が半分になる（3なら1.5、6なら3）。半分にした数にも使える（1.5なら0.75）"),
      select: "number" }),
  ]);
  const PAGE_CATALOG = Object.freeze([...SHOP_CATALOG, ...PAGE_ITEMS]);
  const ITEM_BY_KEY = Object.fromEntries(PAGE_CATALOG.map((entry) => [entry.key, entry]));
  // A card 半額シール made: a decimal (1.5, 0.75; written as it is). Decimals, not fractions: easier to read
  // and to write (the owner's choice, 2026-12-19, though mixing them is frowned on in mathematics).
  const DECIMAL_CARD = /^([0-9]+)\.([0-9]+)$/;
  // The exact value of a digit or decimal card's symbol: [numerator, denominator] (BigInt).
  function cardFraction(symbol) {
    const decimal = DECIMAL_CARD.exec(symbol);
    if (!decimal) return [BigInt(symbol), 1n];
    const scale = 10n ** BigInt(decimal[2].length);
    return [BigInt(decimal[1]) * scale + BigInt(decimal[2]), scale];
  }
  // n/d with d a power of 2 (so a finite decimal), written as a card: 3, 1.5, 0.125.
  function decimalOf(n, d) {
    const divisor = (a, b) => (b === 0n ? a : divisor(b, a % b));
    const g = divisor(n, d);
    [n, d] = [n / g, d / g];
    if (d === 1n) return String(n);
    let places = 0n;
    while ((10n ** places) % d !== 0n) places += 1n;
    const scaled = n * (10n ** places / d);
    const text = String(scaled).padStart(Number(places) + 1, "0");
    return `${text.slice(0, -Number(places))}.${text.slice(-Number(places))}`;
  }

  // Passive items work just by being owned; they cannot be activated.
  const PASSIVE_ITEM_KEYS = new Set(["safety_net", "vip_card", "combo_charm", "magic_mallet"]);
  const UNLEASHED_KEYS = new Set(["unleashed_number", "unleashed_operator"]);
  const NO_DISCOUNT_KEYS = UNLEASHED_KEYS;
  const IMMEDIATE_ITEM_KEYS = new Set([
    "time", "stack", "small_stack", "shelf", "organizer",
    "lucky_number", "lucky_operator", "unleashed_number", "unleashed_operator", "subscription",
  ]);
  const UNLEASHABLE_OPERATORS = ["+", "-", "*", "/", "^", "!", "√", "log", "'"];
  // g: Γ (the page's; Γ's fight), counted like ! (演算たくさん！, Γ収集家！).
  const ART_OPERATORS = ["+", "-", "*", "/", "^", "!", "r", "log", "'", "g"];

  const isDigit = (symbol) => symbol.length === 1 && symbol >= "0" && symbol <= "9";
  const isNumberCard = (symbol) => isDigit(symbol) || symbol === WILD_NUMBER;

  // Not enough room for a bought item: the player picks one to give up (InventoryFullError).
  class InventoryFullError extends Error {
    constructor(message = "インベントリが満杯です") {
      super(message);
      this.name = "InventoryFullError";
    }
  }

  // A mistake in using an item or buying (ValueError in Python): shown to the player, nothing changes.
  class ItemError extends Error {
    constructor(message) {
      super(message);
      this.name = "ItemError";
    }
  }

  // The random choices the rules make, all built from one random() in [0, 1).
  // The tests give the Python version the same building blocks, so both make the same choices.
  function makeRng(random = Math.random) {
    return {
      random,
      randrange: (n) => Math.floor(random() * n),
      randint: (low, high) => low + Math.floor(random() * (high - low + 1)),
      choice: (list) => list[Math.floor(random() * list.length)],
      sample(list, count) {
        const pool = [...list];
        const picked = [];
        for (let i = 0; i < count; i++) picked.push(pool.splice(Math.floor(random() * pool.length), 1)[0]);
        return picked;
      },
    };
  }

  // The stack as the Python version prints it: [ 3 | + | 7 ].
  function formatStack(cards) {
    return cards.length ? `[ ${cards.map((card) => card.symbol).join(" | ")} ]` : "（空）";
  }

  // The main timer, kept as a deadline. It never holds more than the cap (which 砂時計 raises),
  // and it can be paused (while a finished 10 is shown, or while the shop is open).
  class Clock {
    constructor(seconds, cap, now) {
      this.cap = cap;
      this.deadline = now + Math.min(seconds, cap) * 1000;
      this.pausedAt = null;
    }
    remaining(now) {
      const at = this.pausedAt ?? now;
      return Math.max(0, (this.deadline - at) / 1000);
    }
    add(seconds, now) {
      const at = this.pausedAt ?? now;
      const before = this.remaining(now);
      const after = Math.min(before + seconds, this.cap);
      this.deadline = at + after * 1000;
      return after - before; // what was really added after the cap
    }
    pause(now) {
      if (this.pausedAt === null) this.pausedAt = now;
    }
    resume(now) {
      if (this.pausedAt !== null) {
        this.deadline += now - this.pausedAt;
        this.pausedAt = null;
      }
    }
  }

  class Game {
    constructor({ difficulty = "hard", random = Math.random, limit = null, pageItems = false } = {}) {
      this.difficulty = DIFFICULTY_BY_KEY[difficulty] || DIFFICULTY_BY_KEY.hard;
      this.catalog = pageItems ? PAGE_CATALOG : SHOP_CATALOG; // what the shop (and ビックリ箱) may give
      this.rng = makeRng(random);
      this.limit = limit ?? this.difficulty.stackLimit;
      this.stack = [];
      this.score = 0; // draws so far
      this.firstTenDraws = [];
      this.makes = 0;
      this.points = 0;
      this.totalPoints = 0;
      this.artAwardCounts = {};
      this.comboCount = 0;
      this.drawsSinceMake = 0;
      this.comboCap = Infinity; // the most a コンボ！ can give (スピードモード: 3)
      this.awardRule = null; // スピードモード: (title, points) -> the points it gives there (0: no award)
      this.target = 10; // the number to make (a boss asks its own)
      this.weakSpots = []; // more numbers that count, besides target (none yet use it)
      this.drawFilter = null; // a boss's limit on what can be drawn: (symbol) -> may it come
      this.extraRewards = null; // a boss's own items, among what 打ち出の小槌 and ビックリ箱 give: () -> entries
      this.applyExtraReward = null; // (entry) -> the line saying what one that acts at once did
      this.extraAwards = null; // a boss's own 芸術点: (used cards, source) -> [[title, points]]
      this.cardOrder = null; // a boss's order of the cards a typed formula takes: (cards) -> cards
      this.stackName = ""; // which stack the limit belongs to, where there are several (Β: "偶数の")
      this.priceExtra = 0; // added to every price in the shop (Ε's 中の腕)
      this.cardFilter = null; // a boss's rule: (card) -> may this card be used now (Β: no sealed card)
      this.formulaRule = null; // a boss's rule: ({ source }) -> throws ExpressionError when it may not be written
      this.lastAwards = [];
      this.mainTimeCap = this.difficulty.timeCap;
      this.unlimitedTime = false;
      this.shopRequested = false;
      this.showShopLock = false;
      this.shopLocked = false;
      this.operatorsUnleashed = false;
      this.numbersUnleashed = false;
      this.luckyNumberPercent = 0;
      this.luckyOperatorPercent = 0;
      this.clearResult = null;
      this.highlight = null; // { expression, awards, consumed, afterClear }: the most artistic 10
      this.doubleMakesRemaining = 0;
      this.hintIds = new Set(); // cards the last カンニングペーパー pointed at
      // Cards held aside, out of the stack for a while but still the player's (Ε's 縦の柱 freezes some; the fight sets
      // this): the hint keeps them, and スクラッチ and the breakers can remove them. cards(): the list, in order;
      // remove(ids): take those out of it. searched(): whether カンニングペーパー and ちなみに… look at them too
      // (they will come back; not when they never will, as in Ε's frenzy).
      this.aside = { cards: () => [], remove: () => {}, searched: () => false };
      this.vipBonus = 0; // % added to the shop chance by 定期購入プラン
      this.safetyNetFired = false; // set when セーフティーネット saves the run; the page reports it
      this.itemAllClear = false; // set when a breaker empties the stack
      this.listener = null; // listener(event, data): item use, purchases... (achievements)
      this.vipCharges = []; // uses left on each VIP会員証 held, oldest first
      this.malletCounts = []; // draws so far towards the next item, per 打ち出の小槌 held
      this.malletMade = []; // items made so far, per 打ち出の小槌 held (MALLET_MAX at the most)
      this.timeFrozen = false; // 近未来の懐中時計: the main time stands still until the next draw
      this.notices = []; // messages from passive effects (打ち出の小槌), for the page to show
      this.noticeSounds = []; // and their sounds: shop_buy for an item got, item for one set off at once
      this.lastRewardKey = null; // what the last ビックリ箱 / 打ち出の小槌 gave
      this.lastDiscount = null; // [list price, paid] of the last VIP purchase
      this.lastPointsEarned = 0;
      this.shopSlots = 3;
      this.inventoryLimit = MAX_INVENTORY;
      this.inventory = [];
      this.nextId = 1;
      this.lastDrawnId = null;
      this.gameOverDrawnId = null;
      this.searchSeconds = 5; // カンニングペーパー's time to search, when the page has not searched already
      this.over = null; // "zero" | "timeout" | "give_up" | "stack" | "clear" once the page ends the game
    }

    // Over the stack limit, or ended by the page (time, 0除算, giving up).
    get gameOver() {
      return this.over !== null || this.stack.length > this.limit;
    }

    get stackOver() {
      return this.stack.length > this.limit;
    }

    notify(event, data) {
      // (The page's ポーズ shows how many items were used: used ones and bought ones that act at once,
      // not a passive one taking effect.)
      if (event === "item_used" && !PASSIVE_ITEM_KEYS.has(data)) this.itemsUsed = (this.itemsUsed || 0) + 1;
      if (this.listener) this.listener(event, data);
    }

    // ---------- drawing ----------
    draw(kind = null) {
      if (this.gameOver) throw new Error("ゲームはすでに終了しています");
      let pool;
      if (kind === "digit") pool = [..."0123456789"];
      else if (kind === "operator") pool = this.difficulty.pool.filter((symbol) => !isDigit(symbol));
      else pool = this.difficulty.pool;
      if (this.drawFilter) pool = pool.filter(this.drawFilter);
      const drawnSymbol = this.pickSymbol(pool, kind);
      let symbol = this.unleashedSymbol(drawnSymbol);
      if (symbol === drawnSymbol) {
        const chance = isDigit(drawnSymbol) ? this.luckyNumberPercent : this.luckyOperatorPercent;
        if (chance > 0 && (chance === 100 || this.rng.randrange(100) < chance)) {
          symbol = isDigit(drawnSymbol) ? WILD_NUMBER : WILD_OPERATOR;
        }
      }
      const card = { id: this.nextId++, symbol };
      this.stack.push(card);
      if (kind === null && this.stack.length === this.limit && !isNumberCard(symbol)
          && this.stack.slice(0, -1).every((entry) => isNumberCard(entry.symbol))) {
        this.notify("only_operator_drawn", card);
      }
      if (this.firstTenDraws.length < 10) this.firstTenDraws.push(drawnSymbol);
      this.lastDrawnId = card.id;
      this.score += 1;
      if (kind === null) this.timeFrozen = false; // 近未来の懐中時計 holds the time only until the next draw
      if (this.score % 50 === 0) this.shopSlots += 1;
      if (kind === null) { // draws from 数字/演算子ドローボタン are item use: they never break a combo
        this.drawsSinceMake += 1;
        if (this.drawsSinceMake >= this.comboWindow) this.comboCount = 0;
      }
      this.checkFilled();
      this.catchOverflow();
      if (this.stackOver) this.gameOverDrawnId = card.id;
      if (kind === null) this.malletTick(); // 打ち出の小槌 counts draws: one from a ドローボタン is item use
      return card;
    }

    // One counter per 打ち出の小槌 held: a new mallet starts from 0, one given away drops its count.
    syncMallets() {
      const held = this.inventory.filter((entry) => entry.key === "magic_mallet").length;
      while (this.malletCounts.length < held) this.malletCounts.push(0);
      this.malletCounts.length = held;
      while (this.malletMade.length < held) this.malletMade.push(0);
      this.malletMade.length = held;
    }

    malletCountsHeld() {
      this.syncMallets();
      return [...this.malletCounts];
    }

    malletMadeHeld() {
      this.syncMallets();
      return [...this.malletMade];
    }

    // The nth 打ち出の小槌 held leaves the items (with its counts).
    dropMallet(nth) {
      const positions = this.inventory.flatMap((entry, index) => (entry.key === "magic_mallet" ? [index] : []));
      this.inventory.splice(positions[nth], 1);
      this.malletCounts.splice(nth, 1);
      this.malletMade.splice(nth, 1);
    }

    // Each 打ち出の小槌 counts the draws since it came; every MALLET_DRAWS it makes an item (if there is
    // room), and with its MALLET_MAX-th it is gone.
    malletTick() {
      this.syncMallets();
      const spent = [];
      for (let index = 0; index < this.malletCounts.length; index++) {
        this.malletCounts[index] += 1;
        if (this.malletCounts[index] < MALLET_DRAWS) continue;
        this.malletCounts[index] = 0;
        if (this.inventory.length >= this.inventoryLimit) {
          this.notices.push("打ち出の小槌：アイテム欄が満杯のため、アイテムは出ませんでした");
          this.notify("mallet_full", null);
          continue;
        }
        this.notices.push(this.grantRandomItem({ exclude: "magic_mallet", source: "打ち出の小槌" }));
        // Got (shop_buy) or set off at once (item: only that one, not both one after the other).
        this.noticeSounds.push(this.lastRewardImmediate ? "item.mp3" : "shop_buy.mp3");
        this.notify("item_used", "magic_mallet");
        this.malletMade[index] += 1;
        if (this.malletMade[index] >= MALLET_MAX) spent.push(index);
        this.checkClear();
      }
      for (const nth of spent.reverse()) {
        this.dropMallet(nth);
        this.notices.push(`打ち出の小槌は${MALLET_MAX}個のアイテムを出し終えて、消えました`);
        this.notify("mallet_spent", null); // 完食完飲 (this version's own event)
      }
      this.syncMallets();
    }

    // An item as from a ビックリ箱: 解き放たれた○○ at 0.1% each, any other item equally likely.
    grantRandomItem({ exclude = null, source = "ビックリ箱" } = {}) {
      const rareKeys = ["unleashed_number", "unleashed_operator"];
      const roll = this.rng.randrange(1000);
      let reward;
      if (roll < 2) {
        reward = ITEM_BY_KEY[rareKeys[roll]];
      } else {
        const candidates = this.catalog.filter((c) => !rareKeys.includes(c.key) && c.key !== exclude && this.itemCanAppear(c));
        reward = this.rng.choice(this.extraRewards ? [...candidates, ...this.extraRewards()] : candidates);
      }
      if (rareKeys.includes(reward.key)) this.notify("purchased_item", reward.key); // like paying 100P
      let result;
      this.lastRewardImmediate = IMMEDIATE_ITEM_KEYS.has(reward.key) || (reward.boss === true && !reward.held);
      if (reward.boss && !reward.held) { // a boss's item that acts at once: the page knows what it does
        result = `${source}から「${reward.name}」を入手し、即時発動しました！\n${this.applyExtraReward(reward)}`;
      } else if (IMMEDIATE_ITEM_KEYS.has(reward.key)) {
        const immediate = this.applyImmediateItem(reward);
        result = `${source}から「${reward.name}」を入手し、即時発動しました！\n${immediate}`;
      } else {
        this.inventory.push(reward.boss ? { ...reward } : reward); // a boss's item keeps its own state (癒しのアミュレット)
        result = `${source}から「${reward.name}」を入手しました！`;
      }
      this.lastRewardKey = reward.key;
      return result;
    }

    takeNotices() {
      const notices = this.notices;
      this.notices = [];
      return notices;
    }

    takeNoticeSounds() {
      const sounds = this.noticeSounds;
      this.noticeSounds = [];
      return sounds;
    }

    pickOperator(operators) {
      const share = this.difficulty.specialShare;
      if (share === null) return this.rng.choice(operators);
      const basic = operators.filter((symbol) => BASE_DRAW_POOL.includes(symbol));
      const special = operators.filter((symbol) => !BASE_DRAW_POOL.includes(symbol));
      if (!basic.length || !special.length) return this.rng.choice(operators);
      return this.rng.choice(this.rng.random() < share ? special : basic);
    }

    pickSymbol(pool, kind) {
      const share = this.difficulty.operatorShare;
      if (kind === "operator") return this.pickOperator(pool); // the same special share
      if (kind !== null || share === null) return this.rng.choice(pool);
      const operators = pool.filter((symbol) => !isDigit(symbol));
      const digits = pool.filter(isDigit);
      return this.rng.random() < share ? this.pickOperator(operators) : this.rng.choice(digits);
    }

    // ---------- making 10 ----------
    // Throws ExpressionError; a fatal one ends the game (the page sets over = "zero").
    // prefer: ids of the cards the player clicked (see matchCards).
    // requireAll: every card must be used (一問一答).
    submit(formula, prefer = null, { requireAll = false } = {}) {
      this.lastAwards = [];
      let checked;
      try {
        // A boss's rule speaks first: what may not be written is said before what the formula makes.
        if (this.formulaRule) this.formulaRule({ source: deps.closeParentheses(formula.split(" ").join("")) });
        const target = this.weakSpots.length ? [this.target, ...this.weakSpots] : this.target;
        checked = checkFormula(this.usableStack(), formula, { prefer, requireAll, target });
        if (this.formulaRule) this.formulaRule({ source: checked.source, used: checked.used }); // and what it took
      } catch (error) {
        if (error instanceof ExpressionError && error.kind === "zero") this.notify("divided_by_zero", error);
        if (error instanceof ExpressionError && error.fatal) this.over = "zero";
        throw error;
      }
      const usedIds = new Set(checked.used.map((card) => card.id));
      this.stack = this.stack.filter((card) => !usedIds.has(card.id));
      this.makes += 1;
      this.lastAwards = this.artAwards(checked.source, checked.used, checked.inventoryProcessing, checked.allInGamma);
      if (this.extraAwards) this.lastAwards.push(...this.extraAwards(checked.used, checked.source)); // a boss's own awards
      const base = 1 + this.lastAwards.reduce((sum, [, points]) => sum + points, 0);
      const earned = this.gainPoints(base, { madeTen: true });
      this.lastPointsEarned = earned;
      for (const [title] of this.lastAwards) this.artAwardCounts[title] = (this.artAwardCounts[title] || 0) + 1;
      this.notify("made_ten", { source: checked.source, symbols: consumedSymbols(checked.source),
                                zeroPowerZero: checked.zeroPowerZero,
                                wild: checked.used.some((card) => card.symbol === WILD_NUMBER || card.symbol === WILD_OPERATOR) });
      const highlightAwards = this.lastAwards.map(([title]) => title).filter((title) => title !== "コンボ！");
      const candidate = { expression: checked.source, awards: highlightAwards, consumed: checked.used.length,
                          afterClear: this.clearResult !== null };
      if (!this.highlight || rank(candidate) > rank(this.highlight)) this.highlight = candidate;
      // base: the points before ポイント増幅器 doubles them (a boss's damage goes by these: 力の札 doubles that)
      return { used: checked.used, places: checked.places, source: checked.source, earned, base, multiplier: earned / base,
               target: checked.target, zeroPowerZero: checked.zeroPowerZero, halfFactorial: checked.halfFactorial };
    }

    gainPoints(points, { madeTen = false } = {}) {
      if (this.doubleMakesRemaining > 0) {
        points *= 2;
        if (madeTen) this.doubleMakesRemaining -= 1;
      }
      this.points += points;
      this.totalPoints += points;
      return points;
    }

    // The 芸術点 of a 10 just made (_award_art_points).
    // allInGamma (the page's, Γ's fight): every number of the formula is inside a Γ (Γ4+Γ5, Γ7/Γ5).
    artAwards(source, used, inventoryProcessing, allInGamma = false) {
      const awards = [];
      const consumed = consumedSymbols(source); // a decimal card (1.5) is one symbol: neither digits nor an operator
      const operators = consumed.filter((s) => ART_OPERATORS.includes(s));
      // The number written as it is (any number that counts, with a boss's weak spots).
      if (source === String(this.target) || this.weakSpots.some((spot) => source === String(spot))) awards.push(["プリミティブ！", 1]);
      if (operators.length >= 3) awards.push(["演算たくさん！", 1]);
      if (["+", "-", "*", "/"].every((s) => operators.includes(s))) awards.push(["四則混合演算！！", 3]);
      for (const operator of new Set(operators)) {
        if (operators.filter((s) => s === operator).length >= 3) {
          awards.push([`${operator === "r" ? "√" : operator === "g" ? "Γ" : operator}収集家！`, 2]);
        }
      }
      const digits = consumed.filter(isDigit); // each digit of 222 counts
      for (const digit of new Set(digits)) {
        if (digits.filter((s) => s === digit).length >= 4) awards.push([`${digit}愛好家！`, 2]);
      }
      // Γ (the page's, in Γ's fight) is a special operator too. (オイラーの申し子！, +2 for Γ alone, was dropped on
      // 2026-12-19: too easy. ÷√π, /rpi, is not counted as an operator: it is free there.)
      const plain = source.replace(/\/rpi/g, "");
      const special = /[\^!r']/.test(plain) || plain.includes("log");
      const gamma = /(^|[^o])g/.test(source.replace(/log/g, ""));
      if (special || gamma) awards.push(["算数ではなく数学！", this.difficulty.mathAward]);
      if (inventoryProcessing) awards.push(["在庫処理の鬼！", 1]);
      if (/\d{3,}/.test(source)) awards.push(["ダイナミック！", 1]);
      if (this.comboCount > 0 && this.drawsSinceMake < this.comboWindow) {
        if (this.drawsSinceMake >= 2) this.notify("item_used", "combo_charm"); // without it, the combo had ended
        this.comboCount += 1;
        awards.push(["コンボ！", Math.min(this.comboCount - 1, this.comboCap)]);
      } else {
        this.comboCount = 1;
      }
      this.drawsSinceMake = 0;
      if (used.length && !this.stack.length) awards.push([ALL_CLEAR, 2]);
      const ruled = this.awardRule
        ? awards.map(([title, points]) => [title, this.awardRule(title, points)]).filter(([, points]) => points > 0)
        : awards;
      // All Clear always comes last, so its own sound closes the announcement.
      return [...ruled.filter(([t]) => t !== ALL_CLEAR), ...ruled.filter(([t]) => t === ALL_CLEAR)];
    }

    // The cards a formula would use and the symbols it lacks (for colouring cards while typing).
    preview(formula, prefer = null) {
      return deps.matchCards(this.usableStack(), formula.split(" ").join(""), prefer);
    }

    // The cards a formula may take: a card the boss's rule shuts out is passed over, so a wild card
    // stands in for it (8+12 with a sealed 1 and a wild number in the stack uses the wild one).
    // (cardOrder, a boss's: which card a typed formula takes first — Η's.)
    usableStack() {
      const usable = this.cardFilter ? this.stack.filter(this.cardFilter) : this.stack;
      return this.cardOrder ? this.cardOrder(usable) : usable;
    }

    // The cards held aside that カンニングペーパー and ちなみに… look at too (Game.aside; usually none).
    searchedAside() {
      return this.aside.searched() ? this.aside.cards() : [];
    }

    // The cards カンニングペーパー searches: the usable stack, then the cards held aside that will come back.
    searchStack() {
      const aside = this.searchedAside();
      if (!aside.length) return this.usableStack();
      const cards = [...this.stack, ...aside];
      const usable = this.cardFilter ? cards.filter(this.cardFilter) : cards;
      return this.cardOrder ? this.cardOrder(usable) : usable;
    }

    // ---------- the shop ----------
    shopOffers() {
      const candidates = this.catalog.filter((entry) =>
        !(entry.key === "unleashed_operator" && this.operatorsUnleashed)
        && !(entry.key === "unleashed_number" && this.numbersUnleashed)
        && this.itemCanAppear(entry));
      return this.rng.sample(candidates, Math.min(this.shopSlots, candidates.length));
    }

    // For permanent upgrades: where the value stands now and where buying takes it (item_status).
    itemStatus(entry) {
      const key = entry.key;
      if (key === "lucky_number" || key === "lucky_operator") {
        const now = key === "lucky_number" ? this.luckyNumberPercent : this.luckyOperatorPercent;
        const target = key === "lucky_number" ? "数字" : "演算子";
        return `${target}のワイルド化率 ${now}% → ${Math.min(100, now + LUCKY_STEP)}%`;
      }
      if (key === "subscription") {
        const base = Math.round(this.baseShopChance() * 100);
        const after = base + Math.min(Math.max(0, VIP_MAX_CHANCE - base), this.vipBonus + VIP_STEP);
        return `ショップ出現率 ${percent(this.shopChance * 100)}% → ${percent(after)}%`;
      }
      if (key === "stack" || key === "small_stack") {
        return `${this.stackName}スタック上限 ${this.limit} → ${this.limit + (key === "stack" ? 3 : 1)}`;
      }
      if (key === "time") return `時間の上限 ${this.mainTimeCap}秒 → ${this.mainTimeCap + 30}秒`;
      if (key === "organizer") return `所持品の上限 ${this.inventoryLimit} → ${this.inventoryLimit + 1}`;
      if (key === "shelf") return `陳列数 ${this.shopSlots} → ${this.shopSlots + SHELF_STEP}`;
      return "";
    }

    itemCanAppear(entry) {
      return !((entry.key === "lucky_number" && (this.numbersUnleashed || this.luckyNumberPercent === 100))
        || (entry.key === "lucky_operator" && (this.operatorsUnleashed || this.luckyOperatorPercent === 100))
        || (entry.key === "subscription" && this.shopChance >= VIP_MAX_CHANCE / 100));
    }

    // Buy one offer. replacePosition (1-based) names the item to give up when the inventory is full.
    // Returns the message of an item that works at once, or null. Throws ItemError / InventoryFullError.
    buy(entry, replacePosition = null) {
      const price = this.priceOf(entry);
      if (this.points < price) throw new ItemError("ポイントが足りません");
      this.lastDiscount = null;
      const discount = this.discountApplies(entry);
      this.syncVip();
      const freesSlot = discount && this.vipCharges[0] === 1; // the card's last use frees its slot
      if (!IMMEDIATE_ITEM_KEYS.has(entry.key) && replacePosition === null && !freesSlot
          && this.inventory.length >= this.inventoryLimit) {
        throw new InventoryFullError();
      }
      if (discount) {
        this.vipCharges[0] -= 1;
        if (this.vipCharges[0] === 0) { // used up: the card leaves and its slot is free
          this.vipCharges.shift();
          this.inventory.splice(this.inventory.findIndex((held) => held.key === "vip_card"), 1);
          replacePosition = null;
        }
        this.lastDiscount = [this.listPrice(entry), price];
        this.notify("item_used", "vip_card");
      }
      if (IMMEDIATE_ITEM_KEYS.has(entry.key)) {
        this.points -= price;
        const result = this.applyImmediateItem(entry);
        this.checkClear();
        this.notify("purchased_item", entry.key);
        return result;
      }
      if (this.inventory.length >= this.inventoryLimit) {
        if (replacePosition === null) throw new InventoryFullError();
        if (!(replacePosition >= 1 && replacePosition <= this.inventory.length)) {
          throw new ItemError("交換するアイテム番号が正しくありません");
        }
        this.points -= price;
        const index = replacePosition - 1;
        const discarded = this.inventory[index];
        if (discarded.key === "vip_card") {
          const vipIndex = this.inventory.slice(0, index).filter((held) => held.key === "vip_card").length;
          this.vipCharges.splice(vipIndex, 1);
        }
        if (discarded.key === "magic_mallet") {
          this.syncMallets();
          const nth = this.inventory.slice(0, index).filter((held) => held.key === "magic_mallet").length;
          this.malletCounts.splice(nth, 1);
          this.malletMade.splice(nth, 1);
        }
        this.inventory[index] = entry.boss ? { ...entry } : entry;
        this.notify("discarded_for_purchase", discarded.key);
        this.notify("purchased_item", entry.key);
        return null;
      }
      this.points -= price;
      this.inventory.push(entry.boss ? { ...entry } : entry); // a boss's item keeps its own state
      this.notify("purchased_item", entry.key);
      return null;
    }

    applyImmediateItem(entry) {
      this.notify("item_used", entry.key); // bought, or won from ビックリ箱: either way it took effect
      switch (entry.key) {
        case "time":
          this.mainTimeCap += 30;
          this.notify("hourglass_obtained", null);
          return `メインタイマーの上限が${this.mainTimeCap}秒になりました`;
        case "stack":
          this.limit += 3;
          return `${this.stackName}スタック上限が${this.limit}個になりました`;
        case "small_stack":
          this.limit += 1;
          return `${this.stackName}スタック上限が${this.limit}個になりました`;
        case "lucky_number":
        case "lucky_operator": {
          const numberMode = entry.key === "lucky_number";
          const field = numberMode ? "luckyNumberPercent" : "luckyOperatorPercent";
          const unleashed = numberMode ? this.numbersUnleashed : this.operatorsUnleashed;
          this[field] = unleashed ? this[field] : Math.min(100, this[field] + LUCKY_STEP);
          return `現在の${numberMode ? "数字" : "演算子"}のワイルド化率: ${unleashed ? 100 : this[field]}%`;
        }
        case "unleashed_operator":
        case "unleashed_number":
          if (entry.key === "unleashed_number") this.numbersUnleashed = true;
          else this.operatorsUnleashed = true;
          this.stack = this.stack.map((card) => ({ id: card.id, symbol: this.unleashedSymbol(card.symbol) }));
          return "現在と今後のスタックを解き放ちました: " + formatStack(this.stack);
        case "subscription":
          this.vipBonus = Math.min(Math.max(0, VIP_MAX_CHANCE - Math.round(this.baseShopChance() * 100)),
                                   this.vipBonus + VIP_STEP);
          return `ショップの出現確率が${percent(this.shopChance * 100)}%になりました`;
        case "shelf":
          this.shopSlots += SHELF_STEP;
          return `今後のショップ陳列数が${this.shopSlots}個になりました`;
        case "organizer":
          this.inventoryLimit += 1;
          return `アイテム所持上限が${this.inventoryLimit}個になりました`;
        default:
          throw new ItemError("即時発動できないアイテムです");
      }
    }

    owns(key) {
      return this.inventory.some((held) => held.key === key);
    }

    // Draws without a 10 that end a combo: 2, plus 1 for every コンボのお守り owned.
    get comboWindow() {
      return 2 + this.inventory.filter((held) => held.key === "combo_charm").length;
    }

    // The shelf price on this difficulty (解き放たれた○○ are cheaper on easier ones).
    listPrice(entry) {
      return UNLEASHED_KEYS.has(entry.key) ? this.difficulty.unleashedPrice : entry.price;
    }

    // What the item costs now: VIP会員証 halves it (rounded down); a boss may add to it (priceExtra).
    priceOf(entry) {
      const price = this.listPrice(entry);
      return (this.discountApplies(entry) ? Math.floor(price / 2) : price) + this.priceExtra;
    }

    // One charge counter per VIP会員証 held: new cards start full, cards given away drop theirs.
    syncVip() {
      const held = this.inventory.filter((entry) => entry.key === "vip_card").length;
      while (this.vipCharges.length < held) this.vipCharges.push(VIP_USES);
      this.vipCharges.length = held;
    }

    vipUsesLeft() {
      this.syncVip();
      return [...this.vipCharges];
    }

    discountApplies(entry) {
      return this.owns("vip_card") && this.listPrice(entry) > 0 && !NO_DISCOUNT_KEYS.has(entry.key);
    }

    // セーフティーネット: instead of the game ending, the whole stack is cleared once.
    catchOverflow() {
      if (this.stack.length > this.limit && this.owns("safety_net")) {
        this.inventory.splice(this.inventory.findIndex((held) => held.key === "safety_net"), 1);
        this.safetyNetCards = this.stack.slice(0, -1); // (the page's ちなみに…: the stack before the card that sent it over)
        this.stack = [];
        this.safetyNetFired = true;
        this.notify("item_used", "safety_net");
      }
    }

    baseShopChance() {
      return this.difficulty.shopChance;
    }

    // Chance that a shop opens at the end of a round (定期購入プラン raises it).
    get shopChance() {
      return this.baseShopChance() + this.vipBonus / 100;
    }

    // The cheat sheet's cards, while every one of them is still in the stack.
    currentHint() {
      const ids = new Set([...this.stack, ...this.aside.cards()].map((card) => card.id));
      if (this.hintIds.size && ![...this.hintIds].every((id) => ids.has(id))) this.hintIds = new Set();
      return this.hintIds;
    }

    // ---------- using items ----------
    // position is 1-based. targets: the 1-based stack positions スクラッチ removes.
    // cheatExpression: for カンニングペーパー, the formula the page already searched for
    // (undefined: search here, at once). Returns the message to show; throws ItemError.
    activateItem(position, targets = [], { cheatExpression } = {}) {
      if (!(position >= 1 && position <= this.inventory.length)) throw new ItemError("その番号のアイテムはありません");
      const wasOver = this.stackOver;
      const inventoryBefore = [...this.inventory];
      const entry = this.inventory[position - 1];
      if (PASSIVE_ITEM_KEYS.has(entry.key)) {
        throw new ItemError(`${entry.name}は持っているだけで効果を発揮します。使用はできません。`);
      }
      if (targets.length && entry.key !== "scratch") throw new ItemError("番号を付けて使えるのはスクラッチだけです");
      let result;
      const operatorCards = { power_operator: ["^", "累乗演算子 ^"], factorial_operator: ["!", "階乗演算子 !"],
        root_operator: ["√", "平方根演算子 √"], log_operator: ["log", "対数演算子 log"],
        prime_operator: ["'", "プライム演算子 '"] };
      if (entry.key === "scratch") {
        result = this.scratch(targets);
      } else if (IMMEDIATE_ITEM_KEYS.has(entry.key)) {
        result = this.applyImmediateItem(entry);
      } else if (entry.key === "double") {
        if (this.doubleMakesRemaining > 0) this.notify("amplifier_overdose", entry.key);
        this.doubleMakesRemaining += 5;
        result = "次に5回10を作るまで、すべての獲得ポイントが2倍になります";
      } else if (entry.key === "wild_number") {
        this.addStackItem(WILD_NUMBER);
        result = "ワイルド数字をスタックへ追加しました";
      } else if (entry.key === "wild_operator") {
        this.addStackItem(WILD_OPERATOR);
        result = "ワイルド演算子をスタックへ追加しました";
      } else if (operatorCards[entry.key]) {
        const [symbol, name] = operatorCards[entry.key];
        this.addStackItem(symbol);
        result = `${name} をスタックへ追加しました`;
      } else if (entry.key === "cheat_sheet") {
        const expression = cheatExpression === undefined
          ? deps.findTenExpression(this.searchStack(), { timeLimit: this.searchSeconds, target: this.target }) : cheatExpression;
        if (expression === null) {
          // Which cheat sheet it was: the n-th one held (そこに無ければ無いですね counts presses of one sheet).
          this.notify("cheat_sheet_missed", this.inventory.slice(0, position - 1).filter((held) => held.key === "cheat_sheet").length);
          return `現在のスタックから作れる${this.target}は見つかりませんでした。カンニングペーパーは消費されません。`;
        }
        const usedIds = new Set(findItems(this.searchStack(), expression).map((card) => card.id));
        this.hintIds = usedIds;
        const clue = [...this.stack, ...this.aside.cards()].filter((card) => usedIds.has(card.id));
        result = `${this.target}を作れるスタックが見つかりました。\n\n` + formatStack(clue) + "\n";
      } else if (entry.key === "digit_draw") {
        result = `数字をドローしました: ${this.draw("digit").symbol}`;
      } else if (entry.key === "operator_draw") {
        result = `演算子をドローしました: ${this.draw("operator").symbol}`;
      } else if (["breaker", "digit_breaker", "operator_breaker"].includes(entry.key)) {
        const removed = this.breakStack(entry.key);
        result = "消去しました: " + formatStack(removed);
        if (!this.stack.length && !this.aside.cards().length) {
          const earned = this.gainPoints(2);
          this.itemAllClear = true; // the page plays the All Clear sound
          this.artAwardCounts[ALL_CLEAR] = (this.artAwardCounts[ALL_CLEAR] || 0) + 1;
          result += `\nAll Clear！+${earned}P  ポイント: ${this.points}P`;
        }
      } else if (entry.key === "shop_bell") {
        if (this.shopLocked) throw new ItemError("ショップ縛り中は呼び鈴を使えません");
        this.shopRequested = true;
        result = "呼び鈴でショップを呼び出しました";
      } else if (entry.key === "pocket_watch") {
        this.timeFrozen = true;
        result = "次にドローをするまで、残り時間が減らなくなりました";
      } else if (entry.key === "surprise") {
        result = this.grantRandomItem();
        if (this.lastRewardKey === "surprise") {
          this.notify("surprise_chain", "surprise");
          const earned = this.gainPoints(1);
          result += `\nなんという偶然！ +${earned}P  ポイント: ${this.points}P`;
        }
      } else if (entry.key === "hacking") {
        if (!this.stack.length) throw new ItemError("スタックが空です"); // like the breakers: nothing to rewrite
        // A boss that limits the draw limits this too (Β: only the present mode's digits).
        // (A boss may add its own: Γ's fight, Γ.)
        const every = this.hackingExtra && this.hackingExtra.length ? [...HACKING_DRAW_POOL, ...this.hackingExtra] : HACKING_DRAW_POOL;
        const pool = this.drawFilter ? every.filter(this.drawFilter) : every;
        this.stack = this.stack.map((card) => ({ id: card.id, symbol: this.unleashedSymbol(this.rng.choice(pool)) }));
        result = "スタックを一新しました: " + formatStack(this.stack);
      } else {
        throw new ItemError("使用できないアイテムです");
      }
      if (this.inventory.length < inventoryBefore.length) {
        // A card added by the item can use up a safety net before the item is removed.
        const netIndex = inventoryBefore.findIndex((held) => held.key === "safety_net");
        if (netIndex < position - 1) position -= 1;
      }
      this.inventory.splice(position - 1, 1);
      if (!wasOver && this.stackOver) this.notify("item_overflow", entry.key);
      this.checkClear();
      if (!IMMEDIATE_ITEM_KEYS.has(entry.key)) this.notify("item_used", entry.key);
      return result;
    }

    // Only 解き放たれた数字 and 演算子 together clear the game; 100% wild rates alone do not.
    checkClear() {
      if (this.numbersUnleashed && this.operatorsUnleashed && this.clearResult === null) {
        this.clearResult = { score: this.score, makes: this.makes, points: this.points,
                             totalPoints: this.totalPoints, artAwardCounts: { ...this.artAwardCounts } };
      }
    }

    itemEntry(key) {
      return ITEM_BY_KEY[key] || null;
    }

    // 半額シール: a digit 1–9 or a decimal card it made can be halved (three times from a digit at the most).
    halvable(card) {
      if (/^[1-9]$/.test(card.symbol)) return true;
      if (!DECIMAL_CARD.test(card.symbol)) return false;
      const [, d] = cardFraction(card.symbol);
      const divisor = (a, b) => (b === 0n ? a : divisor(b, a % b));
      const [n] = cardFraction(card.symbol);
      return (d / divisor(n, d)) * 2n <= HALF_MAX_DENOMINATOR;
    }

    // What 半額シール makes of a symbol (3 → 1.5, 6 → 3), without using it (the page shows it while choosing).
    halvedSymbol(symbol) {
      const [n, d] = cardFraction(symbol);
      return decimalOf(n, d * 2n);
    }

    // 半額シール on the card chosen: { before, after } (3 → 1.5, 6 → 3, 1.5 → 0.75). Throws ExpressionError.
    halveCard(card) {
      if (!this.halvable(card)) {
        throw new ExpressionError(DECIMAL_CARD.test(card.symbol) ? "これ以上は半分にできません"
          : "半額シールは、1〜9の数字のカードか、半分にした数のカードに使ってください");
      }
      const before = card.symbol;
      card.symbol = this.halvedSymbol(before);
      this.notify("item_used", "half_sticker");
      return { before, after: card.symbol };
    }

    breakStack(kind = "breaker") {
      let candidates;
      let minimum;
      let maximum;
      const cards = [...this.stack, ...this.aside.cards()]; // the cards held aside (Ε's frozen ones) too
      if (kind === "digit_breaker") {
        // Γn (Γ5, Γ's fight) and 半額シール's (1.5, 0.75) cards are numbers too.
        candidates = cards.filter((card) => isNumberCard(card.symbol) || /^(Γ[0-9]|[0-9]+\.[0-9]+)$/.test(card.symbol));
        [minimum, maximum] = [4, 6];
      } else if (kind === "operator_breaker") {
        candidates = cards.filter((card) => [...UNLEASHABLE_OPERATORS, WILD_OPERATOR, "Γ"].includes(card.symbol)); // Γ: Γ's fight
        [minimum, maximum] = [4, 6];
      } else {
        candidates = cards;
        [minimum, maximum] = [6, 8];
      }
      if (!candidates.length) {
        throw new ItemError(kind === "breaker" ? "スタックが空です"
          : kind === "digit_breaker" ? "消去対象の数字がありません" : "消去対象の演算子がありません");
      }
      const count = Math.min(candidates.length, this.rng.randint(minimum, maximum));
      const removed = this.rng.sample(candidates, count);
      const removedIds = new Set(removed.map((card) => card.id));
      this.stack = this.stack.filter((card) => !removedIds.has(card.id));
      this.aside.remove(removedIds);
      return removed;
    }

    unleashedSymbol(symbol) {
      if (this.numbersUnleashed && isDigit(symbol)) return WILD_NUMBER;
      if (this.operatorsUnleashed && UNLEASHABLE_OPERATORS.includes(symbol)) return WILD_OPERATOR;
      return symbol;
    }

    // Remove the chosen cards (1-based positions in the stack, then on in the cards held aside): one to three.
    scratch(targets) {
      const cards = [...this.stack, ...this.aside.cards()];
      if (!cards.length) throw new ItemError("消せるカードがありません。スクラッチは消費されません。");
      const maximum = Math.min(3, cards.length);
      const numbered = cards.map((card, index) => `${index + 1}:${card.symbol}`).join("  ");
      if (!(targets.length >= 1 && targets.length <= maximum) || new Set(targets).size !== targets.length
          || !targets.every((target) => target >= 1 && target <= cards.length)) {
        throw new ItemError(`消すカードを1〜${maximum}枚選んでください（例: a1 3 5）。スタック: ${numbered}`);
      }
      const removed = [...targets].sort((a, b) => a - b).map((target) => cards[target - 1]);
      this.stack = this.stack.filter((card) => !removed.includes(card));
      this.aside.remove(new Set(removed.map((card) => card.id)));
      return "消去しました: " + formatStack(removed);
    }

    // The stack has just become full: whether it can make a 10 at all is checked elsewhere.
    checkFilled() {
      if (this.stack.length === this.limit) this.notify("stack_filled", [...this.stack]);
    }

    addStackItem(symbol) {
      const card = { id: this.nextId++, symbol: this.unleashedSymbol(symbol) };
      this.stack.push(card);
      this.checkFilled();
      this.catchOverflow();
      if (this.stackOver) this.gameOverDrawnId = card.id;
      return card;
    }

    // The name shown for inventory slot `index` (0-based): VIP会員証 shows its uses left (item_label).
    itemLabel(index) {
      const held = this.inventory[index];
      if (held.key === "magic_mallet") { // 打ち出の小槌 shows its draws towards the next item
        const nth = this.inventory.slice(0, index).filter((entry) => entry.key === "magic_mallet").length;
        return `${held.name}（${this.malletCountsHeld()[nth]}/${MALLET_DRAWS}・あと${MALLET_MAX - this.malletMadeHeld()[nth]}個）`;
      }
      if (held.uses !== undefined) return `${held.name}（残り${held.uses}回）`; // a boss item used a few times (解毒薬)
      if (held.key !== "vip_card") return held.name;
      const nth = this.inventory.slice(0, index).filter((entry) => entry.key === "vip_card").length;
      return `${held.name}（残り${this.vipUsesLeft()[nth]}回）`;
    }
  }

  // More kinds of awards first, then more cards used (Highlight.rank).
  function rank(highlight) {
    return highlight.awards.length * 1000 + highlight.consumed;
  }

  // The hidden commands (裏コマンド): typed at the title or the result (mode_commands).
  const MODE_COMMANDS = ["time", "operator", "number"];

  // The commands in `text` (comma separated), or null if it is not only commands.
  function modeCommands(text) {
    const commands = String(text).trim().toLowerCase().split(",").map((part) => part.trim());
    return commands.every((part) => MODE_COMMANDS.includes(part)) ? commands : null;
  }

  return {
    MODE_COMMANDS, modeCommands,
    Game, Clock, DIFFICULTIES, DIFFICULTY_BY_KEY, MAKE_TIME_BONUS, BASE_DRAW_POOL, HACKING_DRAW_POOL,
    WILD_NUMBER, WILD_OPERATOR, SHOP_CATALOG, PAGE_ITEMS, PAGE_CATALOG, ITEM_BY_KEY, PASSIVE_ITEM_KEYS, IMMEDIATE_ITEM_KEYS,
    SHOP_TIME_LIMIT, PURCHASE_MESSAGE_SECONDS, ALL_CLEAR, InventoryFullError, ItemError, makeRng, formatStack, MALLET_DRAWS, MALLET_MAX,
  };
});
