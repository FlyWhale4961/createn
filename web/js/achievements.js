// CreaTEN: achievements — what they are, and the tracker that unlocks them (achievements.py).
// The game reports what happens (an item used, a purchase, a 10, the end of a game...) and the
// tracker decides what is unlocked and saves the profile at once.
// The list, the wording and the rules are those of the Python version (tests/compare_achievements.test.js).
(function (root, factory) {
  const deps = typeof require === "function" ? require("./save.js") : root.CreaTEN;
  const api = factory(deps);
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CreaTEN = Object.assign(root.CreaTEN || {}, api);
})(typeof self !== "undefined" ? self : this, function (deps) {
  "use strict";

  const RARITIES = ["C", "B", "A", "S", "SS"];
  const PLAY_MILESTONES = [[10, "C"], [20, "B"], [50, "A"], [100, "S"], [1000, "SS"]];
  // ［スピード］ scores: スピードの師・王・神.
  const SPEED_SCORES = [[100, "スピードの師", "B"], [150, "スピードの王", "A"], [200, "スピードの神", "S"]];
  const SERIOUS_POINTS = 100; // 今から本気出す
  const SURPRISE_TEN = "5!!!"; // びっくりするほど5: 5!!! = 5×2
  // そうさせてもらってます: 0^0 (taken as 1). The game reports any 0 raised to the power 0 as it computes
  // (zeroPowerZero: (3-3)^(1') counts, 0^0! = 0^1 does not); without that report, 0^0 written as such:
  // neither number part of a longer one, nor the 0 after ^ carrying on into !, ' or more digits.
  const ZERO_POWER_ZERO = /(?<![0-9.])(?:0|\(0\))\^(?:0|\(0\))(?![0-9.!'])/;
  // 天衣無縫: no pass, this many points, this many kinds of 芸術点 (コンボ！ aside) and this many in all.
  const [FLAWLESS_POINTS, FLAWLESS_KINDS, FLAWLESS_AWARDS] = [200, 5, 10];
  const NEURON_MAKES = 50; // 迸るニューロン: this many 10s in one play
  const CLEAR_RARITY = { easy: "B", normal: "A", hard: "S", mathematics: "SS" };
  const MASTER_DIFFICULTIES = ["hard", "mathematics"];
  const DIGIT_WILD = "ワイルド数字";
  const MATHEMATICS_REWARD = "難易度「マスマティクス」が解禁される";
  // achievement key -> [the hidden command it reveals, what the command does]
  const COMMAND_REWARDS = {
    all_operators: ["operator", "演算子がすべてワイルドになる"],
    speed_clear: ["number", "数字がすべてワイルドになる"],
    time_free: ["time", "制限時間がなくなる"],
    // 巡礼モード's (this version only): a beaten boss's number, as Make10モード (records and achievements off).
    pilgrim_beat_2: ["beta", "20を作る Make10モードで遊べる"],
    pilgrim_beat_3: ["gamma", "30を作る Make10モードで遊べる"],
    pilgrim_beat_5: ["epsilon", "50を作る Make10モードで遊べる"],
    pilgrim_beat_8: ["eta", "80を作る Make10モードで遊べる"],
  };
  const HIDDEN_COMMAND_REWARD = "裏コマンドがひとつ判明する"; // shown until the achievement is unlocked
  const QUIZ_REWARD = "一問一答の問題が1問解禁される";
  // The achievements that open a 一問一答 problem (QUIZ_REWARD_KEYS; tests check them against the problems).
  const QUIZ_REWARD_KEYS = new Set([
    "use_power_operator", "use_factorial_operator", "use_root_operator", "use_log_operator", "use_prime_operator",
    "fatal_error", "math_user", "minor", "major", "even_bet", "odd_bet", "game_clear_easy", "super_dynamic",
    "game_clear_normal", "operator_feast", "game_clear_hard", "flower_colors", "game_clear_mathematics",
  ]);
  const SPECIAL_OPERATORS = { "^": "^", "!": "!", "√": "√", r: "√", log: "log", "'": "'" }; // symbol -> its kind
  const DIGIT_SETS = { // achievement key -> the only digits a formula may use (four or more of them)
    minor: "01234",
    major: "56789",
    even_bet: "02468",
    odd_bet: "13579",
  };

  const achievement = (key, name, rarity, condition, reward = "", hint = "") =>
    Object.freeze({ key, name, rarity, condition, reward, hint, hidden: Boolean(hint) });

  // Every achievement, in the order the list shows them (build_achievements).
  function buildAchievements(catalog, difficulties = []) {
    const clears = difficulties.map((d) => achievement(`game_clear_${d.key}`, `ゲームクリア_${d.name}`,
      CLEAR_RARITY[d.key] || "S", `難易度${d.name}で、解き放たれた数字・演算子を同じプレイ内で両方購入する`,
      d.key === "hard" ? MATHEMATICS_REWARD : ""));
    const fixed = [
      achievement("tutorial", "はじめの一歩", "C", "チュートリアルを最後までクリアする"),
      achievement("operator_feast", "演算盛りだくさん！", "A", "演算子を5個以上使って10を作る"),
      achievement("flower_colors", "花の色は...", "S", "1から9までの数字を順番に1回ずつ使って10を作る"),
      achievement("forgot_purchase", "買い忘れ", "B", "ショップを出てからドロー1回以内に、再びショップに入る"),
      achievement("early_cancel", "早期解約", "B", "効果が残っているVIP会員証をショップで交換に出す"),
      achievement("no_responsibility", "責任は取れません", "B", "セーフティーネットをショップで交換に出す"),
      achievement("literal_ten", "make「10」", "C", "1と0のカードだけで10を作る"),
      achievement("small_bags", "小は大を兼ねる", "A", "1プレイ中に小型バッグを3回以上購入する"),
      achievement("pushed_out", "決まり手「押し出し」", "B", "アイテムの使用でスタックが上限を超え、ゲームオーバーになる"),
      achievement("come_again", "またのお越しを", "C", "ショップでアイテムを購入する"),
      achievement("triple_parfait", "3連パフェ", "A", "1プレイ中に「All Clear！」を3回達成する"),
      achievement("only_operator", "呼んだ？", "B", "数字だけのスタックの最後の空き枠に、通常ドローで演算子を引く"),
      achievement("fatal_error", "fatal error", "C", "0除算を行う"),
      achievement("zero_power_zero", "そうさせてもらってます", "A", "0^0を用いて10を作る"),
      achievement("stock_sweep", "在庫一掃！", "A", "スタックのカードを10個以上使って10を作る"),
      achievement("copy_paste", "コピー&ペースト", "B", "同じ式で2回連続して10を作る"),
      achievement("make100", "make100", "S", "クリア前に、1プレイ中に10を100回作る"),
      achievement("all_digits", "計算できない", "B", "スタックが上限まで数字で埋まった状態でゲームオーバーになる"),
      achievement("all_operators", "四則演算（数字抜き）", "SS",
        "スタックが上限まで演算子で埋まった状態でゲームオーバーになる", HIDDEN_COMMAND_REWARD),
      achievement("narrow_escape", "首の皮一枚", "S", "何も買わなければゲームオーバーになるショップで、ゲームオーバーを免れる"),
      ...clears,
      achievement("game_master", "ミニマリスト", "SS", "難易度ハード以上で、アイテムを一切購入せずに総獲得ポイント50Pに到達する"),
      achievement("fake_clear", "ゲームクリア...？", "SS", "解き放たれた数字・演算子を購入せず、数字と演算子のワイルド化率を100%にする"),
      achievement("coincidence", "なんという偶然！", "S", "ビックリ箱からビックリ箱を出現させる"),
      achievement("hopeless", "どうしようもないよね", "B", "10を作れる組み合わせが一つもないまま、スタックが満杯になる"),
      achievement("math_user", "数学の使い手？", "B", "特殊演算子（^ ! √ log '）を2種類以上使って10を作る"),
      achievement("fighter", "気分は格ゲーマー", "S", "5コンボ以上を達成する"),
      achievement("speed_clear", "スピードクリア", "SS", "難易度ハード以上で、300ドロー以内にクリアする", HIDDEN_COMMAND_REWARD),
      achievement("time_free", "時間なんて関係ない", "S", "同じプレイ内で砂時計を10個購入する（ビックリ箱から出た分も数える）",
        HIDDEN_COMMAND_REWARD),
      achievement("super_dynamic", "超ダイナミック！", "A", "5桁以上の数字を使って10を作る"),
      achievement("heartbreak", "断腸の想い", "B", "所持品を1つ手放して、ショップでアイテムを購入する"),
      achievement("maximalist", "備えあれば患いなし", "S", "同じプレイ内でアイテムを50個以上購入して、クリアする"),
      achievement("passive_full", "マキシマリスト", "B", "アイテム欄をパッシブアイテムだけで一杯にする"),
      achievement("inflation", "物価高", "C", "並んだ品がすべてポイント不足で買えないショップに入る"),
      achievement("overdose", "オーバードーズ", "A", "ポイント増幅器の効果中に、もう1つポイント増幅器を使う"),
      achievement("minor", "マイナー", "B", "0〜4の数字だけを4つ以上使って10を作る"),
      achievement("major", "メジャー", "B", "5〜9の数字だけを4つ以上使って10を作る"),
      achievement("even_bet", "丁半博打_丁", "B", "0・2・4・6・8の数字だけを4つ以上使って10を作る"),
      achievement("odd_bet", "丁半博打_半", "B", "1・3・5・7・9の数字だけを4つ以上使って10を作る"),
      achievement("no_sales", "セールスお断り", "B", "ショップ縛りをONにする"),
      achievement("grand_release", "大解放", "S",
        "解き放たれた○○購入後、他のアイテムを購入せずに解き放たれた○○を購入する"),
      achievement("louvre", "アンヴィタシオン・オ・ルーヴル", "SS",
        "ワイルド数字・ワイルド演算子なしで10を作り、5種類以上の芸術点を一度に獲得する"),
      achievement("nothing_there", "そこに無ければ無いですね", "B", "カンニングペーパーを消費せずに10回連続で使用する"),
      achievement("mallet_hoarder", "止まらない物欲", "A", "打ち出の小槌を2個以上所持する"),
      achievement("full_belly", "お腹いっぱい", "B", "アイテム欄が満杯の時に打ち出の小槌の効果が発動する"),
      // スピードモード: ［スピード］ marks the mode.
      achievement("speed_all_clear", "無駄に洗練された無駄のない動き", "B", "［スピード］All Clear！を達成する"),
      achievement("speed_reroll", "リセマラ", "B", "［スピード］3回連続でパスをする"),
      ...SPEED_SCORES.map(([points, name, rarity]) =>
        achievement(`speed_${points}`, name, rarity, `［スピード］1プレイで${points}Pを達成する`)),
      achievement("serious_now", "今から本気出す", "S",
        "［スピード］10枚のカードを1つの式ですべて使って10を作り、そのプレイを100P以上で終える"),
      achievement("flawless", "天衣無縫", "SS",
        "［スピード］1プレイで次の4つをすべて達成する：パスなし／200P以上／コンボ！以外の芸術点を5種類以上・合計10回以上／All Clear！を1回以上"),
      achievement("neuron_burst", "迸るニューロン", "SS", "［スピード］1プレイで10を50回以上作る"),
    ];
    const plays = PLAY_MILESTONES.map(([count, rarity]) =>
      achievement(`plays_${count}`, `累計プレイ回数${count}回突破！`, rarity, `ゲームを${count}回プレイする`));
    const items = catalog.map((entry) => achievement(`use_${entry.key}`, `${entry.name}を使おう！`, "C",
      isPassive(entry) ? `「${entry.name}」の効果を発動させる（持っているだけで発動）` : `アイテム「${entry.name}」を使用する`));
    // Hidden achievements: their own tab in the list, a hint in place of the condition.
    const hidden = [
      achievement("prepared", "せっかく準備したんだから", "B",
        "ルール説明にある「ここをクリックすると実績を獲得できます」をクリックする", "", "ルール説明をよく読んでください"),
      achievement("arbitrary_code", "任意コード実行？", "S",
        "プレイ中に裏コマンドを入力する（判明している裏コマンドに限る）", "", "遊んでいる時に秘密の入力を行うと...？"),
      achievement("surprise_ten", "びっくりするほど5", "A", "5!!!で10を作る", "", "もっともっと驚こう！"),
    ];
    // Opening a 一問一答 problem is a reward too (after the others an achievement has).
    return [...fixed, ...plays, ...items, ...hidden].map((entry) => (QUIZ_REWARD_KEYS.has(entry.key)
      ? { ...entry, reward: entry.reward ? `${entry.reward}／${QUIZ_REWARD}` : QUIZ_REWARD } : entry));
  }

  // This version's own (Make10モード's): for this version's own items (game.js PAGE_ITEMS). Listed only when
  // the catalog has them (the page's), so the list built for the Python version stays the same.
  const PAGE_ACHIEVEMENTS = [
    // おつとめ品: one card halved until it can be halved no more (three times from an odd digit).
    achievement("bargain_goods", "おつとめ品", "B", "同じ数字のカードに、もう半分にできなくなるまで半額シールを使う"),
    // Hidden: a formula that comes to this year's number (2026 in 2026, 2027 in 2027, ...).
    achievement("happy_new_year", "Happy New Year！", "B", `${new Date().getFullYear()}を作る`, "",
                "時期によって難易度が上下しそうです"),
    achievement("mallet_spent", "完食完飲", "A", "打ち出の小槌を使い切る"),
    achievement("persistent", "しつこい！！", "B", "1回のプレイで、5回続けてショップで何も買わずに出る"),
    // Counted from the start of a play, and again after each 解き放たれた○○ bought: the shops entered with the
    // points for one (as the shop opens); one shown there stops the count until one is bought (Tracker.shopOpened).
    achievement("come_already", "いい加減に来てほしい", "S",
                "解き放たれた○○を買えるポイントを持って入った最初の3回のショップで、解き放たれた○○が一度も並ばない"),
    achievement("so_close", "ここまで来たのに", "B", "解き放たれた○○を片方だけ買った状態でゲームオーバーになる"),
  ];

  // 巡礼モード (this version only): always listed, but each stays 「？？？」 (name, rarity and condition)
  // until a 10 has been made at its temple (or it has been unlocked), so the list does not give the mode
  // away. B and A are the same for every temple (-二, -三...); each S is the temple's own. ［巡礼・二］ (the temple's number) marks them.
  const PILGRIMAGE_ACHIEVEMENTS = [
    achievement("pilgrim_beat_2", "討伐-二", "B", "［巡礼・二］撃破する"),
    achievement("pilgrim_conquer_2", "征服-二", "A", "［巡礼・二］ノーコンティニューで撃破する"),
    achievement("two_swords", "二刀流", "S", "［巡礼・二］HPが5以上残った状態で撃破する"),
    achievement("three_arrows", "3本の矢", "S", "［巡礼・二］モードが切り替わるまでに3回攻撃する"),
    achievement("blink_warning", "点滅注意！", "S", "［巡礼・二］攻撃の頻度を1ドローにつき1回にする"),
  ].map((entry) => Object.freeze({ ...entry, pilgrimage: true, temple: "2" })).concat([
    achievement("pilgrim_beat_3", "討伐-三", "B", "［巡礼・三］撃破する"),
    achievement("pilgrim_conquer_3", "征服-三", "A", "［巡礼・三］ノーコンティニューで撃破する"),
    achievement("invitation_to_analysis", "解析学への招待", "S", "［巡礼・三］HPが5以上残った状態で撃破する"),
    achievement("discrete_or_continuous", "離散？連続？", "A", "［巡礼・三］Γと!の両方を使った式で30を作る"),
    achievement("you_get_it", "よく分かってるね", "B", "［巡礼・三］!の中に半整数（1/2、3/2 など）を入れた式で30を作る"),
    achievement("empty_fort", "空城の計", "S", "［巡礼・三］スタックが空のときに攻撃を受ける"),
    achievement("euler_child", "オイラーの申し子", "A", "［巡礼・三］Γを3個以上使った式で30を作る"),
    achievement("cruelty", "非道", "B", "［巡礼・三］ワイルド数字かワイルド演算子が、攻撃でΓに変えられる"),
  ].map((entry) => Object.freeze({ ...entry, pilgrimage: true, temple: "3" }))).concat([
    achievement("pilgrim_beat_5", "討伐-五", "B", "［巡礼・五］撃破する"),
    achievement("pilgrim_conquer_5", "征服-五", "A", "［巡礼・五］ノーコンティニューで撃破する"),
    achievement("robustness", "ロバストネス", "S", "［巡礼・五］HPが5以上残った状態で撃破する"),
    achievement("my_turn", "ずっと俺のターン", "A", "［巡礼・五］チャンスを3回続ける"),
    achievement("samurai_mercy", "武士の情け", "S", "［巡礼・五］すべての部位を壊す前に発狂させる"),
    achievement("seize_the_chance", "機を見るに敏", "A", "［巡礼・五］1回のチャンスの間に、数を作って合わせて25以上のダメージを与える"),
    achievement("accent_siege", "ABCDΕ包囲網", "SS", "［巡礼・五］すべての部位の番にアクセントを付ける"),
    achievement("buy_when_needed", "欲しい時が買い時", "B", "［巡礼・五］発狂する前に、中の腕の妨害で割高になった商品を買う"),
  ].map((entry) => Object.freeze({ ...entry, pilgrimage: true, temple: "5" }))).concat([
    achievement("pilgrim_beat_8", "討伐-八", "B", "［巡礼・八］撃破する"),
    achievement("pilgrim_conquer_8", "征服-八", "A", "［巡礼・八］ノーコンティニューで撃破する"),
    achievement("eight_arms", "八面六臂", "S", "［巡礼・八］HPが5以上残った状態で撃破する"),
    achievement("no_complaints", "強者は環境に不平を言わない", "B", "［巡礼・八］挿入されるカードの候補を一度も選び直さずに、5回続けて挿入を受ける"),
    achievement("bomb_maker", "そいつの開発者 俺だもん。", "A", "［巡礼・八］時限札を一度も爆発させずに撃破する"),
    achievement("manual_unread", "トリセツ読まない派", "S", "［巡礼・八］Η 戦の手引きの1ステップ目で、元からあるスタックを1枚も使わずに80を作る",
      "", "手引書の言うとおりにしなくてもいいんです"),
  ].map((entry) => Object.freeze({ ...entry, pilgrimage: true, temple: "8" })));

  // The modes of the 実績 page's filter: ［スピード］ and ［巡礼・…］ mark theirs, the rest are Make10モード's.
  const ACHIEVEMENT_MODES = ["make10", "speed", "pilgrimage"];
  function modeOf(entry) {
    if (entry.pilgrimage) return "pilgrimage";
    return entry.condition.startsWith("［スピード］") ? "speed" : "make10";
  }
  const MASKED = "？？？";

  function isPassive(entry) {
    return entry.description.startsWith("パッシブ");
  }

  // The achievement as shown: a hidden one shows its hint until unlocked; command rewards are
  // filled in once known (present).
  function present(entry, unlocked) {
    let shown = entry;
    if (entry.hidden && !(entry.key in unlocked)) shown = { ...shown, condition: "ヒント：" + entry.hint };
    if (entry.key in COMMAND_REWARDS) {
      const [command, effect] = COMMAND_REWARDS[entry.key];
      shown = { ...shown, reward: entry.key in unlocked
        ? `裏コマンド「${command}」が判明：メニューで入力すると、${effect}` : HIDDEN_COMMAND_REWARD };
    }
    return shown;
  }

  // Sort by rarity (C→SS or SS→C, keeping the usual order within a rarity), filter, pick a tab
  // (achievement_view). rows: [shown achievement, unlocked time or null].
  // mode: "all" or one of ACHIEVEMENT_MODES. Masked rows (「？？？」) go last in either rarity order.
  function achievementView(rows, { sort = "default", show = "all", tab = null, mode = "all" } = {}) {
    if (tab !== null) rows = rows.filter(([entry]) => entry.hidden === (tab === "hidden"));
    if (mode !== "all") rows = rows.filter(([entry]) => entry.mode === mode);
    if (show === "done") rows = rows.filter(([, when]) => when);
    else if (show === "todo") rows = rows.filter(([, when]) => !when);
    if (sort === "rarity_up" || sort === "rarity_down") {
      const sign = sort === "rarity_up" ? 1 : -1;
      rows = rows.map((row, index) => [row, index])
        .sort(([a, i], [b, j]) => Boolean(a[0].masked) - Boolean(b[0].masked)
          || sign * (RARITIES.indexOf(a[0].rarity) - RARITIES.indexOf(b[0].rarity)) || i - j)
        .map(([row]) => row);
    }
    return [...rows];
  }

  const isDigit = (symbol) => symbol.length === 1 && symbol >= "0" && symbol <= "9";

  class Tracker {
    // profile: the saved profile (save.js). save(): store it. notify(shown achievement): announce.
    constructor({ profile, catalog, difficulties = [], save = () => {}, notify = () => {},
                  now = () => deps.localTime(new Date()) }) {
      this.profile = profile;
      const pageItems = catalog.some((entry) => entry.key === "half_sticker");
      this.achievements = [...buildAchievements(catalog, difficulties), ...(pageItems ? PAGE_ACHIEVEMENTS : []), ...PILGRIMAGE_ACHIEVEMENTS];
      // The page has two tutorials (2026-12-30): はじめの一歩 asks for both (the window version keeps its one).
      if (pageItems) {
        this.achievements = this.achievements.map((entry) => (entry.key === "tutorial"
          ? Object.freeze({ ...entry, condition: "2つのチュートリアルを最後までクリアする" }) : entry));
      }
      this.byKey = Object.fromEntries(this.achievements.map((entry) => [entry.key, entry]));
      this.save = save;
      this.notify = notify;
      this.now = now;
      this.thisGame = [];
      this.purchased = [];
      this.lastShopDraw = null;
      this.lastFormula = null;
      this.hourglasses = 0;
      this.cheatStreak = [null, 0]; // (which cheat sheet, presses in a row that found nothing)
      // Hidden commands and the free play after a clear make most achievements trivial:
      // while this is set nothing is unlocked (counts and records still go on).
      this.suppressed = false;
      this.freePlay = false; // playing on after a clear
      // 「どうしようもないよね」: the full stack a game ended with, to be proven on the result screen (or null).
      this.hopelessCards = null;
      // The mode being played ("make10", "speed" or "pilgrimage", as ACHIEVEMENT_MODES; the page sets it): only that
      // mode's achievements are unlocked while it is played (none of Make10モード's in a boss fight or スピードモード).
      // null outside a play (menus, results, the tutorial, 一問一答): anything may be unlocked.
      this.scope = null;
    }

    // ----- unlocking -----
    unlock(key) {
      if (this.suppressed || key in this.profile.unlocked || !(key in this.byKey)) return;
      if (this.scope && modeOf(this.byKey[key]) !== this.scope) return;
      this.profile.unlocked[key] = this.now();
      this.save();
      const entry = this.byKey[key];
      this.thisGame.push(entry);
      this.notify(present(entry, this.profile.unlocked));
    }

    isUnlocked(key) {
      return key in this.profile.unlocked;
    }

    // Every achievement as shown (with its mode), with when it was unlocked (or null).
    // 巡礼モード's stay 「？？？」 (masked) until a 10 has been made at their temple or they are unlocked.
    rows() {
      const unlocked = this.profile.unlocked;
      const temples = (this.profile.pilgrimage && this.profile.pilgrimage.temples) || {};
      return this.achievements.map((entry) => {
        let shown = { ...present(entry, unlocked), mode: modeOf(entry) };
        if (entry.pilgrimage && !(entry.key in unlocked) && !(temples[entry.temple] && temples[entry.temple].opened)) {
          shown = { ...shown, name: MASKED, condition: MASKED, reward: "", masked: true };
        }
        return [shown, unlocked[entry.key] ?? null];
      });
    }

    unlockOutsideGame(key) {
      const suppressed = this.suppressed;
      this.suppressed = false;
      try {
        this.unlock(key);
      } finally {
        this.suppressed = suppressed;
      }
    }

    enterFreePlay() {
      this.suppressed = true;
      this.freePlay = true;
    }

    // The ショップ縛り button turned on (セールスお断り), whether or not a shop came after.
    shopLockOn() {
      this.unlock("no_sales");
    }

    // Hidden commands typed into the formula during a game (任意コード実行？, command_typed). Only
    // commands this player has found count; then the input is taken as a command (true).
    commandTyped(commands) {
      const known = new Set(Object.entries(COMMAND_REWARDS)
        .filter(([key]) => this.isUnlocked(key)).map(([, [command]]) => command));
      // After a clear the commands are as good as on: no reason to type them (no free play).
      if (this.freePlay || !commands || !commands.length || !commands.every((command) => known.has(command))) return false;
      this.unlockOutsideGame("arbitrary_code");
      return true;
    }

    // A スピードモード play that ran to the end (not one given up): judged only then, so nothing
    // pops up while the player is busy.
    // tenCards: a 10 was made from all the cards of a 10-card stack (今から本気出す).
    // awardCounts: 芸術点 title -> how many times, as on the result (天衣無縫). makes: 10s made (迸るニューロン).
    speedFinished(points, { tenCards = false, passes = 0, awardCounts = {}, makes = 0 } = {}) {
      for (const [goal] of SPEED_SCORES) if (points >= goal) this.unlockOutsideGame(`speed_${goal}`);
      if (tenCards && points >= SERIOUS_POINTS) this.unlockOutsideGame("serious_now");
      const awards = Object.entries(awardCounts).filter(([title, count]) => title !== "コンボ！" && count > 0);
      if (passes === 0 && points >= FLAWLESS_POINTS && awards.length >= FLAWLESS_KINDS
          && awards.reduce((sum, [, count]) => sum + count, 0) >= FLAWLESS_AWARDS
          && (awardCounts["All Clear！"] || 0) >= 1) {
        this.unlockOutsideGame("flawless");
      }
      if (makes >= NEURON_MAKES) this.unlockOutsideGame("neuron_burst");
    }

    // A 10 made in スピードモード (no game events there): びっくりするほど5 and そうさせてもらってます count there too.
    speedMadeTen(source, { zeroPowerZero = false } = {}) {
      if (source === SURPRISE_TEN) this.unlockOutsideGame("surprise_ten");
      if (zeroPowerZero || ZERO_POWER_ZERO.test(source)) this.unlockOutsideGame("zero_power_zero");
    }

    // An 打ち出の小槌 came round with no room for its item (お腹いっぱい).
    malletFull() {
      this.unlock("full_belly");
    }

    tutorialCleared() {
      this.unlockOutsideGame("tutorial");
    }

    // A 一問一答 problem solved: kept with the time it was first solved.
    quizSolved(key) {
      if (!(key in this.profile.quiz_solved)) this.profile.quiz_solved[key] = this.now();
      this.save();
    }

    // ----- events from the game (Game.listener) -----
    handle(game, event, data) {
      const method = EVENTS[event];
      if (method) this[method](game, data);
    }

    gameStarted(game) {
      this.thisGame = [];
      this.purchased = [];
      this.lastShopDraw = null;
      this.lastFormula = null;
      this.hourglasses = 0;
      this.cheatStreak = [null, 0]; // (which cheat sheet, presses in a row that found nothing)
      this.emptyShops = 0; // shops left with nothing bought, in a row (しつこい！！)
      this.unleashedWait = 0; // いい加減に来てほしい: shops counted (null: one was shown, until one is bought)
      this.suppressed = Boolean(game.unlimitedTime || game.operatorsUnleashed || game.numbersUnleashed);
      this.freePlay = false;
      this.hopelessCards = null;
      if (game.difficulty.key !== this.profile.last_difficulty) {
        this.profile.last_difficulty = game.difficulty.key;
        this.save();
      }
    }

    // 「どうしようもないよね」 is judged when the game is over, not while it is played (2026-12-27: told the moment
    // the stack filled, it gave away that no 10 was there, and its proof made a big stack heavy to play on). The page
    // proves it on the result screen (C.provesNoTen and the like) and calls this when no 10 could be made.
    hopelessProven() {
      this.unlock("hopeless");
    }

    hourglassObtained() {
      this.hourglasses += 1;
      if (this.hourglasses >= 10) this.unlock("time_free"); // 時間なんて関係ない
    }

    surpriseChain() {
      this.unlock("coincidence");
    }

    // made: { source, symbols } of the 10 just made.
    madeTen(game, made) {
      if (MASTER_DIFFICULTIES.includes(game.difficulty.key) && !this.purchased.length && game.totalPoints >= 50) {
        this.unlock("game_master");
      }
      const symbols = [...made.symbols];
      const kinds = new Set(symbols.filter((s) => s in SPECIAL_OPERATORS).map((s) => SPECIAL_OPERATORS[s]));
      if (kinds.size >= 2) this.unlock("math_user"); // two different special operators, e.g. ! and √
      if (/\d{5,}/.test(made.source)) this.unlock("super_dynamic");
      if (game.comboCount >= 5) this.unlock("fighter");
      const digits = symbols.filter(isDigit); // each digit of 222 counts
      if (symbols.length - digits.length >= 5) this.unlock("operator_feast");
      if (digits.join("") === "123456789") this.unlock("flower_colors");
      if (symbols.length === 2 && symbols[0] === "1" && symbols[1] === "0") this.unlock("literal_ten");
      if (made.source === SURPRISE_TEN) this.unlock("surprise_ten");
      if (made.zeroPowerZero || ZERO_POWER_ZERO.test(made.source)) this.unlock("zero_power_zero");
      if (symbols.length >= 10) this.unlock("stock_sweep");
      if (this.lastFormula === made.source) this.unlock("copy_paste");
      this.lastFormula = made.source;
      if (game.makes >= 100 && game.clearResult === null) this.unlock("make100");
      this.checkAllClear(game);
      if (digits.length >= 4) {
        for (const [key, allowed] of Object.entries(DIGIT_SETS)) {
          if (digits.every((digit) => allowed.includes(digit))) this.unlock(key);
        }
      }
      // アンヴィタシオン・オ・ルーヴル: five art awards at once (each title counts), with no wild card.
      if (!made.wild && (game.lastAwards || []).length >= 5) this.unlock("louvre");
    }

    // A cheat sheet found nothing and stays: the same sheet ten times in a row (そこに無ければ無いですね).
    cheatSheetMissed(game, which) {
      const [last, count] = this.cheatStreak;
      this.cheatStreak = [which, last === which ? count + 1 : 1];
      if (this.cheatStreak[1] >= 10) this.unlock("nothing_there");
    }

    discardedForPurchase(game, key) {
      if (key === "cheat_sheet") this.cheatStreak = [null, 0];
      this.unlock("heartbreak");
      if (key === "vip_card") this.unlock("early_cancel");
      else if (key === "safety_net") this.unlock("no_responsibility");
    }

    checkAllClear(game) {
      if ((game.artAwardCounts["All Clear！"] || 0) >= 3) this.unlock("triple_parfait");
    }

    onlyOperatorDrawn() {
      this.unlock("only_operator");
    }

    dividedByZero() {
      this.unlock("fatal_error");
    }

    // A purchase in the shop (not a ビックリ箱 prize).
    shopPurchase(game, key) {
      this.unlock("come_again");
      if (key === "small_stack" && this.purchased.filter((bought) => bought === key).length >= 3) {
        this.unlock("small_bags");
      }
    }

    amplifierOverdose() {
      this.unlock("overdose");
    }

    shopOpened(game, offers) {
      if (this.lastShopDraw !== null && game.score - this.lastShopDraw <= 1) this.unlock("forgot_purchase");
      this.lastShopDraw = game.score;
      if (offers.length && offers.every((entry) => game.priceOf(entry) > game.points)) this.unlock("inflation");
      // いい加減に来てほしい: a shop entered with the points for a 解き放たれた○○ not bought yet (as it opens: what
      // is bought there changes nothing) counts when none is shown; one shown stops the count till one is bought.
      const waiting = [["unleashed_number", game.numbersUnleashed], ["unleashed_operator", game.operatorsUnleashed]]
        .filter(([, done]) => !done).map(([key]) => key);
      if (waiting.length && game.points >= game.difficulty.unleashedPrice) {
        if (offers.some((entry) => waiting.includes(entry.key))) this.unleashedWait = null;
        else if (this.unleashedWait !== null && ++this.unleashedWait >= 3) this.unlock("come_already");
      }
    }

    // A shop has closed (the page tells): left with nothing bought five times in a row (しつこい！！).
    shopClosed(game, bought) {
      this.emptyShops = bought ? 0 : this.emptyShops + 1;
      if (this.emptyShops >= 5) this.unlock("persistent");
    }

    // An 打ち出の小槌 has made all its items and is gone (完食完飲).
    malletSpent() {
      this.unlock("mallet_spent");
    }

    itemUsed(game, key) {
      if (key === "cheat_sheet") this.cheatStreak = [null, 0]; // it found a 10 and was used up
      this.profile.items_used[key] = (this.profile.items_used[key] || 0) + 1;
      this.save();
      this.unlock(`use_${key}`);
      this.checkAllClear(game);
      this.checkWildRates(game); // a ビックリ箱 can hand out a 幸運 item too
      this.checkInventory(game); // ...or a passive item that fills the last slot
    }

    itemOverflow() {
      this.unlock("pushed_out");
    }

    purchasedItem(game, key) {
      this.purchased.push(key);
      if (key === "unleashed_number" || key === "unleashed_operator") this.unleashedWait = 0; // counted anew
      if (key === "cheat_sheet") this.cheatStreak = [null, 0]; // the sheets held are counted anew
      const unleashed = ["unleashed_number", "unleashed_operator"];
      const before = this.purchased[this.purchased.length - 2];
      if (unleashed.includes(key) && unleashed.includes(before) && before !== key) {
        this.unlock("grand_release"); // 大解放: the two 解き放たれた○○ with nothing bought between
      }
      this.checkWildRates(game);
      this.checkInventory(game);
    }

    // マキシマリスト: every inventory slot holds a passive item.
    checkInventory(game) {
      const inventory = game.inventory;
      if (inventory.filter((entry) => entry.key === "magic_mallet").length >= 2) this.unlock("mallet_hoarder"); // 止まらない物欲
      if (inventory.length && inventory.length >= game.inventoryLimit && inventory.every(isPassive)) {
        this.unlock("passive_full");
      }
    }

    // ゲームクリア...？: both wild rates at 100% with no 解き放たれた○○ bought.
    checkWildRates(game) {
      if (game.luckyNumberPercent === 100 && game.luckyOperatorPercent === 100
          && !this.purchased.some((key) => key === "unleashed_number" || key === "unleashed_operator")) {
        this.unlock("fake_clear");
      }
    }

    // A shop opened by the draw that broke the stack limit has closed.
    gameOverShopClosed(game) {
      if (!game.stackOver) this.unlock("narrow_escape");
    }

    cleared(game) {
      const key = game.difficulty.key;
      if (this.purchased.includes("unleashed_number") && this.purchased.includes("unleashed_operator")) {
        this.unlock(`game_clear_${key}`);
      }
      if (game.clearResult !== null) {
        if (MASTER_DIFFICULTIES.includes(key) && game.score <= 300) this.unlock("speed_clear");
        if (this.purchased.length >= 50) this.unlock("maximalist");
      }
    }

    // The end of a game.
    async gameEnded(game, reason) {
      // Ended with the stack full (the card one too many left out): 「どうしようもないよね」 if no 10 can be made
      // from it — proven by the page on the result screen (hopelessProven). Not where it would not be unlocked.
      const full = game.stack.filter((card) => card.id !== game.gameOverDrawnId);
      const hopeless = this.byKey.hopeless;
      this.hopelessCards = reason !== "clear" && full.length && full.length >= game.limit && !this.suppressed
        && hopeless && !this.isUnlocked("hopeless") && (!this.scope || modeOf(hopeless) === this.scope) ? full : null;
      if (reason === "stack") {
        const overflow = game.gameOverDrawnId;
        const kept = game.stack.filter((card) => card.id !== overflow).map((card) => card.symbol);
        if (kept.length && kept.length >= game.limit) {
          const numeric = (symbol) => isDigit(symbol) || symbol === DIGIT_WILD;
          if (kept.every(numeric)) this.unlock("all_digits");
          else if (!kept.some(numeric)) this.unlock("all_operators");
        }
      }
      // ここまで来たのに: a game over with one 解き放たれた○○ of the two.
      if (["stack", "timeout", "zero"].includes(reason) && game.numbersUnleashed !== game.operatorsUnleashed) {
        this.unlock("so_close");
      }
      this.profile.plays += 1;
      this.save();
      for (const [count] of PLAY_MILESTONES) {
        if (this.profile.plays >= count) this.unlock(`plays_${count}`);
      }
    }
  }

  // Game.listener's event names (those of the Python version) -> the tracker's methods.
  const EVENTS = {
    item_used: "itemUsed", purchased_item: "purchasedItem", discarded_for_purchase: "discardedForPurchase",
    hourglass_obtained: "hourglassObtained", amplifier_overdose: "amplifierOverdose", surprise_chain: "surpriseChain",
    only_operator_drawn: "onlyOperatorDrawn", cheat_sheet_missed: "cheatSheetMissed", made_ten: "madeTen",
    divided_by_zero: "dividedByZero", item_overflow: "itemOverflow", mallet_full: "malletFull",
    mallet_spent: "malletSpent", // this version's own
  };

  // The sound of an unlock (achieve.mp3; the Python version also looks for achieve_<rarity>.mp3).
  const ACHIEVEMENT_SOUND = "achieve.mp3";

  return { PAGE_ACHIEVEMENTS, PILGRIMAGE_ACHIEVEMENTS, ACHIEVEMENT_MODES, RARITIES, PLAY_MILESTONES, HIDDEN_COMMAND_REWARD, QUIZ_REWARD, QUIZ_REWARD_KEYS, ACHIEVEMENT_SOUND, buildAchievements, present,
           achievementView, Tracker, isPassive };
});
