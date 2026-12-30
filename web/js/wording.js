// CreaTEN: where the page words a shared text (content.js, from createn.py) its own way. The cards here show
// × and ÷ (the window version shows * and /), and the keyboard takes × and ÷ as well as * and /.
// Each key is a whole line exactly as content.js has it (tests/content.test.js checks they are all there).
(function (root) {
  const WEB_WORDING = Object.freeze({
    // √ is typed as √ too (as × and ÷ are), not only as r.
    "・算数ではなく数学！（+1P）：^、!、√（入力はr）、log、'のいずれかを使って10を作る":
      "・算数ではなく数学！（+1P）：^、!、√（入力は √ か r）、log、'のいずれかを使って10を作る",
    "・√ 平方根：入力は r。r9 = 3": "・√ 平方根：入力は √ か r。√9 = 3",
    "・キーボードで入力する（× は *、÷ は / で入力）": "・キーボードで入力する（× は * か ×、÷ は / か ÷ で入力）",
    "式に使えるのは、スタックにあるカードだけです。+ や * などの演算子も、カードとして引く必要があります。":
      "式に使えるのは、スタックにあるカードだけです。+ や × などの演算子も、カードとして引く必要があります。",
    "* と / は、+ と - より先に計算します。": "×（*）と ÷（/）は、+ と - より先に計算します。",
    "・四則混合演算！！（+3P）：+、-、*、/をすべて1回以上使って10を作る":
      "・四則混合演算！！（+3P）：+、-、×、÷をすべて1回以上使って10を作る",
    "+ や * などの演算子も、スタックにあるカードしか使えません。数字だけでは10を作れないのです。":
      "+ や × などの演算子も、スタックにあるカードしか使えません。数字だけでは10を作れないのです。",
    "* と / は + と - より先に計算するので、括弧がないと 2+3*2 = 8 になります。":
      "×（*）と ÷（/）は + と - より先に計算するので、括弧がないと 2+3*2 = 8 になります。",
    "・! 階乗：3! = 6。続けると 5!! = 5×3×1 = 15":
      "・! 階乗：3! = 6。続けると 5!! = 5×3×1 = 15。1/2 や 3/2 のような半整数の階乗もあり、(1/2)! = √π/2。" +
      "(3/2)!/(1/2)! = 3/2 のように √π が消えれば、ふつうの数として使えます（!! などの多重階乗は整数だけ）",
  });
  // The page's wording of a shared item's description (game.js SHOP_CATALOG, the same as createn.py's).
  const WEB_ITEM_TEXT = Object.freeze({
    root_operator: "√ をスタックへ追加。式には √4（r4 でも可）と入力",
    shelf: "アイテムのショップ陳列数を永続的に+2",
  });

  // The page's own items (game.js PAGE_ITEMS): their notes, after the shared ones of アイテム一覧.
  const WEB_ITEM_NOTES = Object.freeze([
    "【半額シールの補足】",
    "使ってから、半分にしたい数字のカードをクリックします。もう一度アイテムを押すかEscでやめられます。",
    "奇数は 1.5 のような小数のカードに、偶数はその半分の数字のカードになります。小数のカードにも使え、1.5 は 0.75 になります（1枚の数字から3回まで）。",
    "小数のカードは1枚で1つの数です。式には 1.5 のようにそのまま書きます（カードをクリックすると入ります）。",
  ]);
  // The page's tutorial: the shared steps, with the first split in two. A tester (a high-school student) never
  // found that the cards themselves can be clicked, so the first step is done by clicking the cards and the
  // next by the keys (via: what the step accepts; the keyboard needs no word, it has its key settings).
  function webTutorialSteps(steps) {
    const [first, ...rest] = steps;
    const cards = {
      ...first,
      title: "カードをクリックして入力",
      lines: [
        "手持ちのカード（スタック）を組み合わせて、計算結果が10になる式を作るゲームです。",
        "まずは、上に並んでいるスタックのカードを 3、+、7 の順にクリックしてみましょう。クリックしたカードが、そのまま式に入ります。",
        "もう一度クリックすると取り消せます。カードの並び順は関係ありません。",
        "",
        "式ができたら「決定」ボタンかEnterキーで提出します。",
      ],
      after: ["10ができると、使ったカードはスタックから消えます。", "スタックのカードをクリックするだけで、式が作れました。"],
      via: "cards",
      viaHint: "このステップでは、上のスタックのカードをクリックして式を作ってみましょう。",
    };
    const keys = {
      ...first,
      title: "キーで入力",
      symbols: ["6", "+", "4"],
      lines: [
        "今度は、左下のキーを押して 6+4 を入力してみましょう。",
        "カードをクリックしても、キーを押しても、同じように式に入ります。慣れてきたら、混ぜて使っても構いません。",
        "キーボードがあれば、キーボードからも入力できます。",
      ],
      after: ["スタックのカードでも、キーでも入力できます。好きな方を使ってください。"],
      via: "keys",
      viaHint: "このステップでは、カードをクリックせずに、左下のキー（かキーボード）で式を入力してみましょう。",
    };
    // The shop, tried out: a shop opens with the draw button (as it does now and then in a game), with points
    // given for the step. shop: { points, offers (item keys) }. First an item that helps make the 10, then
    // the clear itself (解き放たれた数字 and 演算子), the thing to aim at: shown as strongly as can be.
    const shop = {
      title: "ショップでアイテムを買う",
      // Either item makes the 10 (4+6 with the wild digit, √4+8 with √); the third costs more than there is.
      symbols: ["4", "+", "8"],
      shop: { points: 3, offers: ["wild_number", "root_operator", "stack"], want: ["wild_number", "root_operator"] },
      lines: [
        "10を作るとポイントがもらえます。工夫した式ほど、たくさんもらえます。",
        "ドローすると、ときどきショップが開きます。ポイントでアイテムを買って、ゲームを有利に進めましょう。",
        "",
        "今のスタックでは10を作れません。このステップでは特別に 3P を用意しました。",
        "「次をドロー」を押してショップを開き、10を作れるようになりそうなアイテムを買ってみましょう。",
      ],
      // after leaving the shop: [bought what the step wants, left without it]; explain: only the one bought
      // (the choice is the player's: no more told than that)
      afterShop: [
        ["買ったアイテムはアイテム欄に入ります。アイテム欄のアイテムを押して、スタックに加えましょう。"],
        ["10を作れるアイテムを買わずに出ました。もう一度「次をドロー」を押すと、ショップが開きます。"],
      ],
      explain: {
        wild_number: "ワイルド数字は 0〜9 のどれとしても使えます。スタックに加えたら、10を作ってみましょう。",
        root_operator: "√ は平方根です（√4 は 2）。スタックに加えたら、10を作ってみましょう。",
      },
      after: [
        "アイテムをうまく使うと、作れなかった10も作れるようになります。",
        "ショップにいる間は時間が止まります。何も買わずに出ても構いません。",
      ],
    };
    const clear = {
      title: "クリアの条件",
      symbols: ["3", "+", "3"], // no 10 until both are bought (then 1+9, with every card wild)
      shop: { points: 200, offers: ["unleashed_number", "unleashed_operator"], clear: true },
      lines: [
        "Make10モードのクリア条件は、ショップで「解き放たれた数字」と「解き放たれた演算子」の2つを買うことです。",
        "どちらも値段が高く、イージーで50P、ノーマルで75P、ハードとマスマティクスで100Pです。"
          + "10を作ってポイントを貯めておき、ショップに並んだら買いましょう。",
        "",
        "このステップでは特別に 200P を用意しました。「次をドロー」を押してショップを開き、2つとも買ってみましょう。"
          + "ショップで買えるのは1回に1つなので、2回開きます。",
      ],
      afterShop: [
        ["あと1つです。もう一度「次をドロー」を押して、ショップを開きましょう。"],
        ["2つとも買うとクリアです。もう一度「次をドロー」を押して、ショップを開きましょう。"],
      ],
      beforeClear: "まずはショップで2つとも買いましょう。「次をドロー」でショップが開きます。",
      cleared: [
        "本番なら、ここでクリアです！",
        "すべての数字と演算子がワイルドになりました。好きな式で10を作ってみましょう。",
      ],
      after: [
        "解き放たれた○○を2つそろえれば、どのカードも好きな数字・演算子として使えます。",
        "クリアしたあとは、そのまま自由にプレイを続けることもできます。まずはこの2つを目指しましょう！",
      ],
    };
    return [cards, keys, ...rest, ...[shop, clear].map((step) => ({ draw: null, missing: [], ...step }))];
  }

  // The tutorial's last page, with the clear first and loudest (the page's tutorial has the shop steps).
  function webTutorialSummary(summary) {
    const clear = [
      "【クリアの条件】",
      "・ショップで「解き放たれた数字」と「解き放たれた演算子」の2つを買うとクリアです。",
      "・10を作ってポイントを貯め、ショップに並んだら逃さず買いましょう。",
      "",
    ];
    const at = summary.indexOf("【ゲームオーバーになるとき】");
    return at < 0 ? [...summary, "", ...clear] : [...summary.slice(0, at), ...clear, ...summary.slice(at)];
  }

  // Γ's fight's guide (三の神殿, played like the tutorial: its music is 一問一答's). Numbers to make are 30.
  // Nothing of Γ's attacks beyond what one step shows (the frenzy keeps its surprise), and nothing that is an
  // achievement's condition. demo: the step shows a blow of Γ (the card turned into Γ) and gives the item.
  const GAMMA_GUIDE = Object.freeze({
    steps: [
      {
        title: "Γ関数",
        symbols: ["Γ", "5", "+", "6"],
        lines: [
          "三の神殿の主 Γ との戦いでは、Γ（ガンマ関数）が登場します。",
          "Γ(n) は (n−1)! のことです。Γ(4) = 3! = 6、Γ(5) = 4! = 24 になります。",
          "Γ のカードは「Γ」のキーで入力し、Γ5 や Γ(5) のように Γ の後ろに数をつけて使います。",
          "",
          "この戦いで作る数は30です。Γ(5)+6 で30を作ってみましょう。",
        ],
        after: ["Γ をうまく使えば、強力な武器になります。"],
      },
      {
        title: "解毒薬",
        symbols: ["2", "4", "+", "6"],
        demo: { strike: "6", item: "boss_recur" },
        lines: [
          "Γ は攻撃して、スタックのカードを Γ に変えてきます。",
          "変えられたカードは、アイテム「解毒薬」で元に戻せます。アイテム欄の解毒薬を押してから、Γ に変えられたカードをクリックしてみましょう。",
          "",
          "元に戻したら、24+6 で30を作ってみましょう。",
        ],
        after: ["解毒薬は1つにつき、合わせて3回まで使えます。"],
      },
      {
        title: "半整数と ÷√π",
        symbols: ["Γ", "2.5", "*", "4", "0"],
        lines: [
          "Γ は 0.5 や 2.5 のような半整数にも使えます。",
          "値は早見表で確かめられます。濃い行は、今のスタックのカードでそのまま書ける Γ です。早見表は「早見表」のボタンで出したりしまったりできます。",
          "2.5 のようなカードは、アイテム「半額シール」を数字のカードに使うと作れます。",
          "",
          "Γ(0.5) = √π、Γ(2.5) = 3√π/4 のように、値に √π が付きます。このままでは √π が残って、30になりません。"
            + "そこで、「÷√π」のキーを使って打ち消しましょう。",
          "Γ(2.5)÷√π×40 で30を作ってみましょう。",
        ],
        after: [
          "÷√π はスタックを消費せずに書けますが、半整数の Γ や ! が生んだ √π を消すときのみ使えます。何個でも使えるわけではありません。",
        ],
      },
    ].map((step) => Object.freeze({ draw: null, missing: [], ...step })),
    summary: [
      "これで Γ との戦い方はばっちりです。",
      "",
      "【この戦いだけのこと】",
      "・÷√π はカードを使わずに書けます。半整数の Γ や ! が生んだ √π を消すときだけで、何個でも使えるわけではありません。",
      "・早見表で、Γ の値をいつでも確かめられます。",
      "",
      "手引きは、三の神殿の「手引きを見る」からいつでも見直せます。",
    ],
  });

  // Η's guide: shown before the first fight at 八の神殿, and whenever 「手引きを見る」 is pressed. (Its frenzy is
  // left for the fight to show.)
  const ETA_GUIDE = Object.freeze({
    steps: [
      {
        title: "挿入されるカードを選ぶ",
        symbols: ["1", "0", "8"],
        choices: ["-", "*", "5"],
        want: "*",
        then: "8×10 で80を作ってみましょう",
        lines: [
          "八の神殿の主 Η は、4小節ごとにスタックへカードを1枚挿入してきます。",
          "挿入されるカードは、候補の中から選べます。Tab キー（Shift+Tab で逆向き）か、候補をクリックして選びましょう。",
          "挿入の直前には、ドローのボタンが点滅します。",
          "",
          "候補から × を選んで挿入させ、8×10 で80を作ってみましょう。",
        ],
        after: ["挿入されたカードは色がくすみ、小さく「Η」の印が付きます。"],
      },
      {
        title: "S でショップを呼ぶ",
        symbols: ["8", "*", "1"],
        choices: ["7", "S", "+"],
        want: "S",
        // S's shop (as a game's own): the wild digit makes 80 (8×1 and the wild as 0); スタック costs too much.
        sShop: { points: 3, offers: ["wild_number", "stack"], want: ["wild_number"] },
        lines: [
          "候補には、まれに「S」が混ざります。S を挿入させると、カードの代わりにショップが開きます。",
          "",
          "今のスタックでは80を作れません。このステップでは特別に 3P を用意しました。",
          "候補から S を選んで挿入させ、ショップで80を作れそうなアイテムを買ってみましょう。",
        ],
        afterShop: [
          ["買ったアイテムはアイテム欄に入ります。アイテム欄のアイテムを押して、スタックに加えましょう。"],
          ["80を作れるアイテムを買わずに出ました。もう一度 S を選んで、挿入させましょう。"],
        ],
        explain: { wild_number: "ワイルド数字は 0〜9 のどれとしても使えます。スタックに加えたら、80を作ってみましょう。" },
        after: ["S から開くショップは、ふだんのショップと同じです。"],
      },
    ].map((step) => Object.freeze({ draw: null, missing: [], ...step })),
    summary: [
      "これで Η との戦い方はばっちりです。",
      "",
      "【この戦いだけのこと】",
      "・Η は4小節ごとに、候補から選ばれているカードをスタックへ挿入してきます。候補は Tab キーかクリックで選べます。",
      "・挿入されたカードでは時間が増えません。スタックがあふれないように気をつけましょう。",
      "・候補に「S」が出たら、挿入させるとショップが開きます。",
      "・Η が挿入したカードを使わずに80を作ると、芸術点「ハンドメイド！」が付きます。",
      "",
      "手引きは、八の神殿の「手引きを見る」からいつでも見直せます。",
    ],
  });

  const worded = (line) => (Object.prototype.hasOwnProperty.call(WEB_WORDING, line) ? WEB_WORDING[line] : line);
  // チュートリアル2: the special operators, one step each (2026-12-30: a tester took log for the common or natural
  // logarithm alone, the rules unread). Played straight after チュートリアル1 on a first visit, or on its own.
  // Each step's stack makes a 10 only with its operator (checked: without it none can be made); the prime's step
  // asks for all the cards (requireAll), as its use is to put away a card that is in the way.
  const SPECIAL_TUTORIAL = Object.freeze({
    steps: [
      {
        title: "累乗 ^",
        symbols: ["3", "^", "2", "+", "1"],
        lines: [
          "ここからは、特殊演算子の使い方です。特殊演算子はショップで手に入るほか、難易度マスマティクスではドローでも出てきます。",
          "^ は累乗です。2^3 は2を3回掛けた数で、2×2×2 = 8 です。",
          "3^2+1 を作ってみましょう。",
        ],
        after: ["^ の右側が指数です。分数の指数も使えます（4^(3/2) = 8）。",
                "-2^2 は -(2^2) = −4 になります。負の数を累乗するときは (-2)^2 のように括弧で囲みましょう。"],
      },
      {
        title: "階乗 !",
        symbols: ["3", "!", "+", "4"],
        lines: [
          "! は階乗です。数のあとにつけると、1からその数までを掛け合わせた数になります。3! = 3×2×1 = 6 です。",
          "3!+4 を作ってみましょう。",
        ],
        after: ["階乗をうまく使えば、+-×÷なしで10を作れるかもしれません。"],
      },
      {
        title: "平方根 √",
        symbols: ["√", "4", "9", "+", "3"],
        lines: [
          "√ は平方根です。2回掛けるとその数になる数のことで、√49 = 7 です。",
          "√ は数の前につけます。左下のキーの √ で入力できます（キーボードでは r）。",
          "√49+3 を作ってみましょう。",
        ],
        after: ["√ のあとに括弧をつけると、式全体の平方根になります。√(4+5) = 3 です。"],
      },
      {
        title: "対数 log",
        symbols: ["5", "*", "log", "4", "1", "6"],
        lines: [
          "log は対数です。「底を何乗すると真数になるか」を表します。",
          "log底_真数 の形で入力します。2を3乗すると8なので、log2_8 = 3 です。log と _ は左下のキーにあります（キーボードでは log は l）。",
          "5*log4_16 を作ってみましょう。",
        ],
        after: ["このゲームの log には、底を省いた書き方（常用対数・自然対数）はありません。底は必ず書きます。",
                "底や真数は、log(2+2)_16 のように括弧で囲めば式にもできます。"],
      },
      {
        title: "プライム '",
        symbols: ["5", "*", "2", "+", "7", "'"],
        requireAll: true,
        lines: [
          "' はプライム（微分）です。数のあとにつけると、その数が0になります。7' = 0 です。",
          "使い道のないカードを片付けたいときに便利です。",
          "このステップでは、スタックのカードをすべて使って10を作ってみましょう。",
        ],
        after: ["0が欲しい時に使いやすい演算子です。他の特殊演算子と組み合わせると、より高いポテンシャルを発揮するでしょう。"],
      },
    ],
    summary: [
      "特殊演算子の使い方はばっちりです。",
      "",
      "・^ 累乗：2^3 = 8",
      "・! 階乗：3! = 6",
      "・√ 平方根：√49 = 7（キーボードでは r）",
      "・log 対数：log底_真数 と入力。log2_8 = 3（キーボードでは log は l）",
      "・' プライム（微分）：数のあとにつけると0。7' = 0",
      "",
      "特殊演算子を使った式には「算数ではなく数学！」のボーナスがつきます。",
      "くわしいルールは、タイトル画面の「ルール説明」でいつでも読めます。早速ゲームを始めましょう！",
    ],
  });

  const api = { WEB_WORDING, WEB_ITEM_TEXT, WEB_ITEM_NOTES, webTutorialSteps, webTutorialSummary, GAMMA_GUIDE, ETA_GUIDE,
                SPECIAL_TUTORIAL, worded };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CreaTEN = Object.assign(root.CreaTEN || {}, api);
})(typeof self !== "undefined" ? self : this);
