// CreaTEN: reading a formula and matching it to the stack.
// A port of ExpressionParser, Make10Game._find_items and the checks of Make10Game.submit in createn.py.
// The messages are the same as in the Python version; test_compare_python.js checks both agree.
(function (root, factory) {
  const deps = typeof require === "function" ? require("./fraction.js") : root.CreaTEN;
  const api = factory(deps);
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CreaTEN = Object.assign(root.CreaTEN || {}, api);
})(typeof self !== "undefined" ? self : this, function (deps) {
  "use strict";
  const { Fraction, isqrt } = deps;

  const WILD_NUMBER = "ワイルド数字";
  const WILD_OPERATOR = "ワイルド演算子";
  // Every symbol a wild operator can stand for (as written in a formula; r is √).
  const OPERATOR_SYMBOLS = ["+", "-", "*", "/", "^", "!", "r", "log", "'"];

  // kind: "error" is a mistake to fix; "fatal" ends the game; "zero" is the fatal division by zero.
  class ExpressionError extends Error {
    constructor(message, kind = "error") {
      super(message);
      this.name = "ExpressionError";
      this.kind = kind;
    }
    get fatal() {
      return this.kind !== "error";
    }
  }

  const MINUS_RUN_ERROR = "-は3個以上続けて書けません。4--6（4-(-6)）のように2個までです。";
  const SEQUENCE_ERROR = "数字と演算子の並びが正しくありません。";

  function rejectMinusRuns(source) {
    if (source.includes("---")) throw new ExpressionError(MINUS_RUN_ERROR);
  }

  // n(n-k)(n-2k)... down to 1 or more (0!! = 1).
  function multifactorial(n, order = 1n) {
    let result = 1n;
    while (n > 0n) {
      result *= n;
      n -= order;
    }
    return result;
  }

  // Python's round(): halves go to the even neighbour.
  function roundHalfEven(x) {
    const floor = Math.floor(x);
    const diff = x - floor;
    if (diff > 0.5) return floor + 1;
    if (diff < 0.5) return floor;
    return floor % 2 === 0 ? floor : floor + 1;
  }

  function exactLog(base, argument) {
    if (base.cmp(0) <= 0 || base.equals(1)) {
      throw new ExpressionError("logの底は0より大きく、1以外にしてください。");
    }
    if (argument.cmp(0) <= 0) throw new ExpressionError("logの真数は0より大きくしてください。");
    const approximation = Math.log(argument.toNumber()) / Math.log(base.toNumber());
    if (!Number.isFinite(approximation)) throw new ExpressionError("logを計算できません。");
    for (let denominator = 1; denominator <= 12; denominator++) {
      const numerator = roundHalfEven(approximation * denominator);
      if (Math.abs(numerator) > 100) continue;
      if (base.pow(numerator).equals(argument.pow(denominator))) {
        return new Fraction(numerator, denominator);
      }
    }
    throw new ExpressionError("logの結果が対応範囲の有理数になりません。");
  }

  const isDigit = (char) => char >= "0" && char <= "9";

  class ExpressionParser {
    constructor(source) {
      this.source = source;
      this.pos = 0;
      this.inventoryProcessing = false; // 在庫処理の鬼！: an operation with 0 or 1 took place
    }

    parse() {
      rejectMinusRuns(this.source);
      try {
        const value = this.expression();
        if (this.pos !== this.source.length) this.fail();
        return value;
      } catch (error) {
        if (error instanceof ExpressionError) throw error;
        if (error instanceof RangeError) throw new ExpressionError("計算できない式です。");
        throw error;
      }
    }

    expression() {
      let value = this.term();
      while (this.peek() === "+" || this.peek() === "-") {
        const operator = this.take();
        const right = this.term();
        if (value.isZero() || right.isZero()) this.inventoryProcessing = true;
        value = operator === "+" ? value.add(right) : value.sub(right);
      }
      return value;
    }

    term() {
      let value = this.power();
      while (this.peek() === "*" || this.peek() === "/") {
        const operator = this.take();
        const right = this.power();
        if (operator === "/" && right.isZero()) {
          throw new ExpressionError("0で割ろうとしました。", "zero");
        }
        const zeroOrOne = (x) => x.isZero() || x.equals(1);
        if ((operator === "*" && (zeroOrOne(value) || zeroOrOne(right))) || (operator === "/" && right.equals(1))) {
          this.inventoryProcessing = true;
        }
        value = operator === "*" ? value.mul(right) : value.div(right);
      }
      return value;
    }

    power() {
      let value = this.prefix();
      if (this.peek() === "^") {
        this.take();
        const exponent = this.power();
        if (!exponent.isInteger()) throw new ExpressionError("累乗の指数は整数にしてください。");
        if ((exponent.n < 0n ? -exponent.n : exponent.n) > 100n) {
          throw new ExpressionError("累乗の指数が大きすぎます。");
        }
        if (value.isZero() && exponent.n < 0n) {
          throw new ExpressionError("0を負の数で累乗しようとしました。", "fatal");
        }
        value = value.pow(exponent.n);
      }
      return value;
    }

    prefix() {
      if (this.peek() === "-") {
        this.take();
        if (this.peek() === "-") {
          // Two minus signs in a row only work right after a number: 4--6 is 4-(-6).
          throw new ExpressionError(
            "-を2個続けられるのは 4--6 のように数の直後だけです。" +
              "負の数を重ねるときは -(-3) のように括弧を使ってください。"
          );
        }
        // Unary minus binds looser than ^, so -2^2 is -(2^2) = -4.
        const value = this.power();
        if (value.isZero()) this.inventoryProcessing = true;
        return value.neg();
      }
      if (this.peek() === "r") {
        this.take();
        const value = this.prefix();
        if (value.cmp(0) < 0) throw new ExpressionError("負の数の平方根は計算できません。");
        const numerator = isqrt(value.n);
        const denominator = isqrt(value.d);
        if (numerator * numerator !== value.n || denominator * denominator !== value.d) {
          throw new ExpressionError("平方根の結果が有理数になりません。");
        }
        return new Fraction(numerator, denominator);
      }
      if (this.source.startsWith("log", this.pos)) {
        this.pos += 3;
        const base = this.power();
        if (this.take() !== "_") throw new ExpressionError("logは log底_真数 の形で入力してください。");
        const argument = this.prefix();
        return exactLog(base, argument);
      }
      return this.postfix();
    }

    postfix() {
      let value = this.primary();
      while (this.peek() === "!" || this.peek() === "'") {
        const operator = this.take();
        if (operator === "'") {
          value = new Fraction(0);
          continue;
        }
        // k marks in a row are the k-fold factorial: 5!! = 5*3*1.
        let order = 1n;
        while (this.peek() === "!") {
          this.take();
          order += 1n;
        }
        if (!value.isInteger() || value.n < 0n) throw new ExpressionError("階乗には0以上の整数を使ってください。");
        if (value.cmp(100) > 0) throw new ExpressionError("階乗の値が大きすぎます。");
        value = new Fraction(multifactorial(value.n, order));
      }
      return value;
    }

    primary() {
      const char = this.peek();
      if (isDigit(char)) {
        const start = this.pos;
        while (isDigit(this.peek())) this.take();
        const digits = this.source.slice(start, this.pos);
        if (digits.length > 1 && digits.startsWith("0")) {
          throw new ExpressionError("多桁の数の先頭を0にはできません。");
        }
        return new Fraction(BigInt(digits));
      }
      if (char === "(") {
        this.take();
        const value = this.expression();
        if (this.take() !== ")") this.fail();
        return value;
      }
      this.fail();
    }

    peek() {
      return this.pos < this.source.length ? this.source[this.pos] : "";
    }

    take() {
      const char = this.peek();
      if (char) this.pos += 1;
      return char;
    }

    fail() {
      throw new ExpressionError(SEQUENCE_ERROR);
    }
  }

  function evaluate(source) {
    return new ExpressionParser(source).parse();
  }

  // Every stack-using symbol of a formula, in order (brackets and _ are free; log is one symbol).
  function consumedSymbols(source) {
    const symbols = [];
    let index = 0;
    while (index < source.length) {
      if (source.startsWith("log", index)) {
        symbols.push("log");
        index += 3;
        continue;
      }
      if (!"()_".includes(source[index])) symbols.push(source[index]);
      index += 1;
    }
    return symbols;
  }

  // Match each symbol to the oldest available card, wild cards filling what is missing.
  // Returns { used: [cards], missing: [symbols] } and never throws (the window colours cards with it).
  // prefer: ids of the cards the player clicked. Among cards with the same symbol those go first,
  // so the card that was chosen is the one coloured and the one that leaves the stack.
  // Without it the oldest card goes first, as in the Python version.
  function matchCards(stack, source, prefer = null) {
    const available = stack.slice();
    const used = [];
    const missing = [];
    const find = (wanted) => {
      if (prefer && prefer.size) {
        const chosen = available.findIndex((card) => card.symbol === wanted && prefer.has(card.id));
        if (chosen >= 0) return chosen;
      }
      return available.findIndex((card) => card.symbol === wanted);
    };
    // A clicked wild card goes before an unclicked card that matches exactly.
    const findChosen = (wanted) => (prefer && prefer.size
      ? available.findIndex((card) => card.symbol === wanted && prefer.has(card.id)) : -1);
    for (const symbol of consumedSymbols(source)) {
      const stackSymbol = symbol === "r" ? "√" : symbol;
      const wild = isDigit(symbol) ? WILD_NUMBER : OPERATOR_SYMBOLS.includes(symbol) ? WILD_OPERATOR : null;
      let index = findChosen(stackSymbol);
      if (index < 0 && wild) index = findChosen(wild);
      if (index < 0) index = find(stackSymbol);
      if (index < 0 && wild) index = find(wild);
      if (index < 0) {
        missing.push(stackSymbol);
        continue;
      }
      used.push(available[index]);
      available.splice(index, 1);
    }
    return { used, missing };
  }

  function findItems(stack, source, prefer = null) {
    const { used, missing } = matchCards(stack, source, prefer);
    if (missing.length) throw new ExpressionError(`スタックに「${missing[0]}」が足りません。`);
    return used;
  }

  // Everything Make10Game.submit checks before it changes the game. Throws ExpressionError.
  // Returns { value, used, source, inventoryProcessing } for a formula that makes 10.
  function checkFormula(stack, expression, { requireAll = false, prefer = null } = {}) {
    const source = expression.split(" ").join("");
    if (!source) throw new ExpressionError("式を入力してください。");
    if (/[^0-9+\-*/()^!r_log']/.test(source)) throw new ExpressionError("使用できない文字が含まれています。");
    rejectMinusRuns(source);
    const used = findItems(stack, source, prefer);
    if (requireAll && used.length < stack.length) {
      throw new ExpressionError(`すべてのカードを使ってください（あと${stack.length - used.length}枚）。`);
    }
    const parser = new ExpressionParser(source);
    const value = parser.parse();
    if (!value.equals(10)) throw new ExpressionError(`計算結果は ${value} です。10ではありません。`);
    return { value, used, source, inventoryProcessing: parser.inventoryProcessing };
  }

  return {
    WILD_NUMBER,
    WILD_OPERATOR,
    OPERATOR_SYMBOLS,
    ExpressionError,
    ExpressionParser,
    MINUS_RUN_ERROR,
    evaluate,
    exactLog,
    consumedSymbols,
    matchCards,
    findItems,
    checkFormula,
    multifactorial,
  };
});
