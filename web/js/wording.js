// CreaTEN: where the page words a shared text (content.js, from createn.py) its own way. The cards here show
// × and ÷ (the window version shows * and /), and the keyboard takes × and ÷ as well as * and /.
// Each key is a whole line exactly as content.js has it (tests/content.test.js checks they are all there).
(function (root) {
  const WEB_WORDING = Object.freeze({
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
  });
  const worded = (line) => (Object.prototype.hasOwnProperty.call(WEB_WORDING, line) ? WEB_WORDING[line] : line);
  const api = { WEB_WORDING, worded };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CreaTEN = Object.assign(root.CreaTEN || {}, api);
})(typeof self !== "undefined" ? self : this);
