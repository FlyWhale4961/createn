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
    root_operator: "使用すると √ をスタックへ追加。式には √4（r4 でも可）と入力",
    shelf: "アイテムのショップ陳列数を永続的に+1",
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
    return [cards, keys, ...rest];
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

  const worded = (line) => (Object.prototype.hasOwnProperty.call(WEB_WORDING, line) ? WEB_WORDING[line] : line);
  const api = { WEB_WORDING, WEB_ITEM_TEXT, WEB_ITEM_NOTES, webTutorialSteps, GAMMA_GUIDE, worded };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CreaTEN = Object.assign(root.CreaTEN || {}, api);
})(typeof self !== "undefined" ? self : this);
