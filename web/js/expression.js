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
  const { Fraction, isqrt, formatGeneral } = deps;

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

  // ---------- numbers with square roots (Surd in createn.py) ----------
  const ROOT_TRIAL_PRIMES = [];
  for (let p = 2; p < 10000; p++) {
    let prime = true;
    for (let q = 2; q * q <= p; q++) {
      if (p % q === 0) {
        prime = false;
        break;
      }
    }
    if (prime) ROOT_TRIAL_PRIMES.push(BigInt(p));
  }
  const ROOT_PRIME_LIMIT = 10000n ** 2n; // a cofactor left below this after trial division is a prime
  const SURD_SUM_ERROR = "√を含む足し算・引き算の結果で割る計算には、この形では対応していません。";
  const SURD_ROOT_ERROR = "√を含む足し算・引き算の結果の平方根は計算できません。";
  const SURD_LOG_ERROR = "logの底と真数には、√を含む足し算・引き算の結果は使えません。";
  const SURD_BIG_ERROR = "平方根の中の数が大きすぎて計算できません。";
  const HALF = new Fraction(1, 2);

  // A root part [[p, e], ...] (primes ascending, 0 < e < 1) as text: the key of a term.
  const keyText = (key) => key.map(([p, e]) => `${p}^${e.n}/${e.d}`).join("*");

  // One term times another: whole powers of a prime move into the coefficient.
  function times(key1, c1, key2, c2) {
    const powers = new Map(key1.map(([p, e]) => [p, e]));
    for (const [p, e] of key2) powers.set(p, (powers.get(p) || new Fraction(0)).add(e));
    let c = c1.mul(c2);
    const key = [];
    for (const p of [...powers.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
      let e = powers.get(p);
      const whole = e.n / e.d; // e >= 0, so this is the floor
      if (whole) {
        c = c.mul(new Fraction(p).pow(whole));
        e = e.sub(new Fraction(whole));
      }
      if (!e.isZero()) key.push([p, e]);
    }
    return [key, c];
  }

  // An exact number with square roots in it: a sum of c * R (see Surd in createn.py).
  class Surd {
    constructor(terms = []) {
      this.terms = new Map(); // key text -> { key, c }
      for (const { key, c } of terms) this.addTerm(key, c);
      for (const [text, term] of [...this.terms]) if (term.c.isZero()) this.terms.delete(text);
    }

    addTerm(key, c) {
      const text = keyText(key);
      const old = this.terms.get(text);
      this.terms.set(text, { key, c: old ? old.c.add(c) : c });
    }

    static of(value) {
      if (value instanceof Surd) return value;
      return new Surd([{ key: [], c: Fraction.of(value) }]);
    }

    list() {
      return [...this.terms.values()];
    }

    isRational() {
      return this.list().every(({ key }) => !key.length);
    }

    rational() {
      const term = this.terms.get("");
      return term ? term.c : new Fraction(0);
    }

    isZero() {
      return this.terms.size === 0;
    }

    equals(other) {
      other = Surd.of(other instanceof Surd ? other : Fraction.of(other));
      if (other.terms.size !== this.terms.size) return false;
      for (const [text, { c }] of this.terms) {
        const match = other.terms.get(text);
        if (!match || !match.c.equals(c)) return false;
      }
      return true;
    }

    add(other) {
      return new Surd([...this.list(), ...other.list()]);
    }

    neg() {
      return new Surd(this.list().map(({ key, c }) => ({ key, c: c.neg() })));
    }

    sub(other) {
      return this.add(other.neg());
    }

    mul(other) {
      const terms = [];
      for (const a of this.list()) {
        for (const b of other.list()) {
          const [key, c] = times(a.key, a.c, b.key, b.c);
          terms.push({ key, c });
        }
      }
      return new Surd(terms);
    }

    inverse() {
      if (this.isZero()) throw new RangeError("division by zero");
      const terms = this.list();
      if (terms.length === 1) {
        const [{ key, c }] = terms;
        let newC = new Fraction(1).div(c);
        const newKey = [];
        for (const [p, e] of key) { // p^-e = p^(1-e) / p
          newC = newC.div(new Fraction(p));
          newKey.push([p, new Fraction(1).sub(e)]);
        }
        return new Surd([{ key: newKey, c: newC }]);
      }
      // A sum of square roots: times all its conjugates (√p -> -√p) the product is rational.
      if (terms.some(({ key }) => key.some(([, e]) => !e.equals(HALF)))) throw new ExpressionError(SURD_SUM_ERROR);
      const primes = [...new Set(terms.flatMap(({ key }) => key.map(([p]) => p)))]
        .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      if (primes.length > 5) throw new ExpressionError(SURD_SUM_ERROR);
      let others = Surd.of(1);
      for (let mask = 1; mask < 1 << primes.length; mask++) {
        const flipped = new Set(primes.filter((_, i) => (mask >> i) & 1));
        others = others.mul(new Surd(terms.map(({ key, c }) => ({
          key, c: key.filter(([p]) => flipped.has(p)).length % 2 ? c.neg() : c,
        }))));
      }
      const norm = this.mul(others);
      return others.mul(Surd.of(new Fraction(1).div(norm.rational())));
    }

    div(other) {
      return this.mul(other.inverse());
    }

    pow(exponent) {
      let k = BigInt(exponent);
      if (k < 0n) return this.inverse().pow(-k);
      let result = Surd.of(1);
      let base = this;
      while (k) {
        if (k & 1n) result = result.mul(base);
        k >>= 1n;
        if (k) base = base.mul(base);
      }
      return result;
    }

    sqrt() {
      if (this.isZero()) return this;
      const terms = this.list();
      if (terms.length > 1) throw new ExpressionError(SURD_ROOT_ERROR);
      const [{ key, c }] = terms;
      if (c.cmp(0) < 0) throw new ExpressionError("負の数の平方根は計算できません。");
      // √(a/b) = √(a*b) / b, and a*b = s^2 * (primes left once each).
      let n = c.n * c.d;
      let square = 1n;
      const once = [];
      for (const p of ROOT_TRIAL_PRIMES) {
        if (n === 1n) break;
        if (n % p) continue;
        let count = 0n;
        while (n % p === 0n) {
          n /= p;
          count += 1n;
        }
        square *= p ** (count / 2n);
        if (count % 2n) once.push(p);
      }
      if (n > 1n) {
        const root = isqrt(n);
        if (root * root === n) square *= root;
        else if (n < ROOT_PRIME_LIMIT) once.push(n);
        else throw new ExpressionError(SURD_BIG_ERROR);
      }
      once.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      const [rootKey, rootC] = times(once.map((p) => [p, HALF]), new Fraction(square, c.d),
                                     key.map(([p, e]) => [p, e.div(new Fraction(2))]), new Fraction(1));
      return new Surd([{ key: rootKey, c: rootC }]);
    }

    monomial(error) {
      const terms = this.list();
      if (terms.length > 1) throw new ExpressionError(error);
      return terms[0] || { key: [], c: new Fraction(0) };
    }

    // A float near the value (for messages only), added up in a fixed order of the roots.
    approximate() {
      let total = 0;
      for (const text of [...this.terms.keys()].sort()) {
        const { key, c } = this.terms.get(text);
        let term = c.toNumber();
        for (const [p, e] of key) term *= Number(p) ** e.toNumber();
        total += term;
      }
      return total;
    }

    // The result shown for a formula that is not 10 (format_value).
    toString() {
      if (this.isRational()) return this.rational().toString();
      const value = this.approximate();
      return Number.isFinite(value) ? "約" + formatGeneral(value, 6) : "とても大きな数";
    }
  }

  // log with roots allowed: log(√2)_32 = 10. The answer itself is still rational (surd_log).
  function surdLog(base, argument) {
    if (base.isRational() && argument.isRational()) return Surd.of(exactLog(base.rational(), argument.rational()));
    const b = base.monomial(SURD_LOG_ERROR);
    const a = argument.monomial(SURD_LOG_ERROR);
    if (b.c.cmp(0) <= 0 || base.equals(1)) throw new ExpressionError("logの底は0より大きく、1以外にしてください。");
    if (a.c.cmp(0) <= 0) throw new ExpressionError("logの真数は0より大きくしてください。");
    const ln = ({ key, c }) => key.reduce((sum, [p, e]) => sum + e.toNumber() * Math.log(Number(p)),
                                          Math.log(c.toNumber()));
    const approximation = ln(a) / ln(b);
    if (!Number.isFinite(approximation)) throw new ExpressionError("logを計算できません。");
    for (let denominator = 1; denominator <= 12; denominator++) {
      const numerator = roundHalfEven(approximation * denominator);
      if (Math.abs(numerator) > 100) continue;
      if (base.pow(numerator).equals(argument.pow(denominator))) return Surd.of(new Fraction(numerator, denominator));
    }
    throw new ExpressionError("logの結果が対応範囲の有理数になりません。");
  }

  const isDigit = (char) => char >= "0" && char <= "9";

  class ExpressionParser {
    constructor(source) {
      this.source = source;
      this.pos = 0;
      this.inventoryProcessing = false; // 在庫処理の鬼！: an operation with 0 or 1 took place
      this.zeroPowerZero = false; // そうさせてもらってます: some 0 was raised to the power 0 (taken as 1)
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
        const power = this.power();
        const exponent = power.rational();
        if (!power.isRational() || !exponent.isInteger()) throw new ExpressionError("累乗の指数は整数にしてください。");
        if ((exponent.n < 0n ? -exponent.n : exponent.n) > 100n) {
          throw new ExpressionError("累乗の指数が大きすぎます。");
        }
        if (value.isZero() && exponent.n === 0n) this.zeroPowerZero = true; // 0^0, (3-3)^(1'), …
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
        return this.prefix().sqrt(); // √2 stays √2 (Surd), √4 is 2
      }
      if (this.source.startsWith("log", this.pos)) {
        this.pos += 3;
        const base = this.power();
        if (this.take() !== "_") throw new ExpressionError("logは log底_真数 の形で入力してください。");
        const argument = this.prefix();
        return surdLog(base, argument);
      }
      return this.postfix();
    }

    postfix() {
      let value = this.primary();
      while (this.peek() === "!" || this.peek() === "'") {
        const operator = this.take();
        if (operator === "'") {
          value = Surd.of(0);
          continue;
        }
        // k marks in a row are the k-fold factorial: 5!! = 5*3*1.
        let order = 1n;
        while (this.peek() === "!") {
          this.take();
          order += 1n;
        }
        const whole = value.rational();
        if (!value.isRational() || !whole.isInteger() || whole.n < 0n) {
          throw new ExpressionError("階乗には0以上の整数を使ってください。");
        }
        if (whole.cmp(100) > 0) throw new ExpressionError("階乗の値が大きすぎます。");
        value = Surd.of(new Fraction(multifactorial(whole.n, order)));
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
        return Surd.of(new Fraction(BigInt(digits)));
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

  // ( left open at the end are closed there: 7-(1-4 is 7-(1-4). A ) too many is left to the parser.
  function closeParentheses(source) {
    let depth = 0;
    for (const char of source) {
      if (char === "(") depth += 1;
      else if (char === ")") {
        depth -= 1;
        if (depth < 0) return source;
      }
    }
    return source + ")".repeat(depth);
  }

  // Everything Make10Game.submit checks before it changes the game. Throws ExpressionError.
  // Returns { value, used, source, inventoryProcessing, zeroPowerZero, target } for a formula that makes 10.
  // A ( left open at the end is closed there, in every mode (Make10Game.submit).
  // target: the number to make (10; a boss asks its own, as 20), or a list of them (a boss with its
  // weak spots found): any one of them will do, and the result says which.
  function checkFormula(stack, expression, { requireAll = false, prefer = null, target = 10 } = {}) {
    const source = closeParentheses(expression.split(" ").join(""));
    if (!source) throw new ExpressionError("式を入力してください。");
    if (/[^0-9+\-*/()^!r_log']/.test(source)) throw new ExpressionError("使用できない文字が含まれています。");
    rejectMinusRuns(source);
    const used = findItems(stack, source, prefer);
    if (requireAll && used.length < stack.length) {
      throw new ExpressionError(`すべてのカードを使ってください（あと${stack.length - used.length}枚）。`);
    }
    const parser = new ExpressionParser(source);
    const value = parser.parse();
    const targets = Array.isArray(target) ? target : [target];
    const made = targets.find((each) => value.equals(each));
    if (made === undefined) throw new ExpressionError(`計算結果は ${value} です。${targets.join("・")}ではありません。`);
    return { value, used, source, inventoryProcessing: parser.inventoryProcessing, zeroPowerZero: parser.zeroPowerZero,
             target: made };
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
    Surd,
    surdLog,
    consumedSymbols,
    matchCards,
    findItems,
    checkFormula,
    closeParentheses,
    multifactorial,
  };
});
