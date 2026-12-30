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

  // kind: "error" is a mistake to fix; "fatal" ends the game; "zero" is the fatal division by zero
  // (0 to a negative power is one too: 0^-2 = 1/0², so it also counts for fatal error).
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
  // The limits, said with what is allowed (the same texts as createn.py).
  const POWER_BIG_ERROR = "累乗の指数が大きすぎます。指数は−100以上100以下にしてください。";
  // The digits of a whole number (its sign left out).
  const digitCount = (n) => (n < 0n ? -n : n).toString().length;
  // The base's longest number in digits: of a rational, its numerator or denominator; of one with √ or π in it,
  // the longest numerator or denominator of its parts.
  function baseDigits(value) {
    if (value instanceof PiRatio) return Math.max(baseDigits(value.num), baseDigits(value.den));
    if (value instanceof Fraction) return Math.max(digitCount(value.n), digitCount(value.d));
    let most = 1;
    for (const { c } of value.list()) most = Math.max(most, digitCount(c.n), digitCount(c.d));
    return most;
  }
  const powerTooBig = (value, exponent) => baseDigits(value) * Number(exponent < 0n ? -exponent : exponent) > POWER_DIGIT_LIMIT;

  // A fraction as the exponent (4^(3/2) = 8, 2^(1/2) = √2): computed when the answer is a whole number, a fraction
  // or one with √ (what the game can write exactly), as in the Python version.
  const EXPONENT_ERROR = "累乗の指数は整数か分数にしてください";
  const ROOT_DEGREE_ERROR = "分数の指数の分母が大きすぎます。分母は100以下にしてください。";
  const ROOT_INEXACT_ERROR = "分数の指数での累乗は、答えが整数・分数・√で表せるときだけ計算できます";
  // A factorial's answer held to 100,000 digits (2026-12-30; till then the number itself to 100, so 102!/100! could
  // not be worked out): under 2^332192, worked out with createn.py's bounded_multifactorial to the bit. The page's
  // half-integer factorials (Γ) keep their own bound.
  const FACTORIAL_BIG_ERROR = "階乗の値が大きすぎます。階乗の答えは10万桁以下にしてください。";
  const HALF_FACTORIAL_BIG_ERROR = "階乗の値が大きすぎます。階乗は100以下の数にしてください。";
  const FACTORIAL_BIT_LIMIT = 332192;
  // The answer of a power, held to 100,000 digits (2026-12-27): an exponent up to 100 each time, powers of powers
  // grew a hundredfold each, (((9^99)^99)^99)^99 being 92 million digits — minutes to work out, and the page froze
  // (a tester's iPhone). Counted without working it out: the base's longest number (numerator or denominator,
  // of each part with √ in it) in digits, times the exponent, over 100,000 (as createn.py does, to the digit).
  const POWER_DIGIT_LIMIT = 100000;
  const VALUE_BIG_ERROR = "累乗の答えが大きすぎます。累乗の答えは10万桁以下にしてください。";
  const LOG_RANGE_ERROR = "logの結果が対応範囲の有理数になりません。結果が分母12以下、−100以上100以下の分数になる式にしてください。";

  // How the page computes (the window version keeps the first way; tests compare the two in that way):
  // lazy: a factorial over 100 or a power with an exponent over ±100 is not an error at once. It is kept
  // uncomputed (Unevaluated) and is fine as long as it disappears: times 0, to the power 0, as the exponent
  // of 1, −1 or 0, with ', taken from or divided by the very same thing, or as log of a power of its base.
  // Only when its value is really needed is the limit an error.
  // freeRootPi (a boss fight's rule: Γ): ÷√π written as /rpi takes no card (neither ÷ nor √ nor π).
  // wildGamma (Γ's fight): a wild operator may be Γ too.
  const MATH = { lazy: false, freeRootPi: false, wildGamma: false };
  function configureMath(options) {
    Object.assign(MATH, options);
  }
  const SEQUENCE_ERROR = "数字と演算子の並びが正しくありません";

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

  // n(n−k)(n−2k)…, or null when it is 2^FACTORIAL_BIT_LIMIT or more. Its size is reckoned first by a sum of
  // logarithms (no work for what is far too big); only within a bit of the bound is it worked out and measured.
  function boundedMultifactorial(n, order = 1n) {
    if (n > 2n ** 53n) return null; // (some 9×10^15 or more: far over, whatever the order)
    const step = Number(order);
    let bits = 0;
    for (let i = Number(n); i > 1; i -= step) {
      bits += Math.log2(i);
      if (bits > FACTORIAL_BIT_LIMIT + 1) return null;
    }
    const value = multifactorial(n, order);
    if (bits > FACTORIAL_BIT_LIMIT - 1 && value.toString(2).length > FACTORIAL_BIT_LIMIT) return null;
    return value;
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
      throw new ExpressionError("logの底は0より大きく、1以外にしてください");
    }
    if (argument.cmp(0) <= 0) throw new ExpressionError("logの真数は0より大きくしてください");
    const approximation = Math.log(argument.toNumber()) / Math.log(base.toNumber());
    if (!Number.isFinite(approximation)) throw new ExpressionError("logを計算できません");
    for (let denominator = 1; denominator <= 12; denominator++) {
      const numerator = roundHalfEven(approximation * denominator);
      if (Math.abs(numerator) > 100) continue;
      if (base.pow(numerator).equals(argument.pow(denominator))) {
        return new Fraction(numerator, denominator);
      }
    }
    throw new ExpressionError(LOG_RANGE_ERROR);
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
  const SURD_SUM_ERROR = "√を含む足し算・引き算の結果で割る計算には、この形では対応していません";
  const SURD_ROOT_ERROR = "√を含む足し算・引き算の結果の平方根は計算できません";
  const SURD_LOG_ERROR = "logの底と真数には、√を含む足し算・引き算の結果は使えません";
  const PI_ROOT_ERROR = "√π の平方根のような、πの4分の1乗を含む数は計算できません";
  const SURD_BIG_ERROR = "平方根の中の数が大きすぎて計算できません。1億以下の整数か、分子と分母が1万以下の分数にしてください。";
  const HALF = new Fraction(1, 2);

  // A root part [[p, e], ...] (primes ascending, 0 < e < 1) as text: the key of a term.
  // t is √π: a term is c * (roots of primes) * t^k (k any whole number; π is t^2). π is transcendental, so
  // terms with different k never cancel: a sum is zero only when each of its kinds of terms is.
  const keyText = (key, t = 0) => key.map(([p, e]) => `${p}^${e.n}/${e.d}`).join("*") + (t ? `*t^${t}` : "");
  const SQRT_PI = Math.sqrt(Math.PI);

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
      this.terms = new Map(); // key text -> { key, c, t }
      for (const { key, c, t = 0 } of terms) this.addTerm(key, c, t);
      for (const [text, term] of [...this.terms]) if (term.c.isZero()) this.terms.delete(text);
    }

    addTerm(key, c, t = 0) {
      const text = keyText(key, t);
      const old = this.terms.get(text);
      this.terms.set(text, { key, c: old ? old.c.add(c) : c, t });
    }

    // Has some √π in it (only in the page's numbers: π cards, Γ, half-integer factorials).
    hasPi() {
      return this.list().some(({ t }) => t !== 0);
    }

    static of(value) {
      if (value instanceof Surd) return value;
      return new Surd([{ key: [], c: Fraction.of(value) }]);
    }

    list() {
      return [...this.terms.values()];
    }

    isRational() {
      return this.list().every(({ key, t }) => !key.length && !t);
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
      return new Surd(this.list().map(({ key, c, t }) => ({ key, c: c.neg(), t })));
    }

    sub(other) {
      return this.add(other.neg());
    }

    mul(other) {
      const terms = [];
      for (const a of this.list()) {
        for (const b of other.list()) {
          const [key, c] = times(a.key, a.c, b.key, b.c);
          terms.push({ key, c, t: a.t + b.t });
        }
      }
      return new Surd(terms);
    }

    inverse() {
      if (this.isZero()) throw new RangeError("division by zero");
      const terms = this.list();
      if (terms.length === 1) {
        const [{ key, c, t }] = terms;
        let newC = new Fraction(1).div(c);
        const newKey = [];
        for (const [p, e] of key) { // p^-e = p^(1-e) / p
          newC = newC.div(new Fraction(p));
          newKey.push([p, new Fraction(1).sub(e)]);
        }
        return new Surd([{ key: newKey, c: newC, t: -t }]);
      }
      if (this.hasPi()) throw new RangeError("a sum with π: divided as a fraction (PiRatio)");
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
      const [{ key, c, t }] = terms;
      if (c.cmp(0) < 0) throw new ExpressionError("負の数の平方根は計算できません");
      if (t % 2) throw new ExpressionError(PI_ROOT_ERROR);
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
      return new Surd([{ key: rootKey, c: rootC, t: t / 2 }]);
    }

    monomial(error) {
      const terms = this.list();
      if (terms.length > 1) throw new ExpressionError(error);
      return terms[0] || { key: [], c: new Fraction(0), t: 0 };
    }

    // A float near the value (for messages only), added up in a fixed order of the roots.
    approximate() {
      let total = 0;
      for (const text of [...this.terms.keys()].sort()) {
        const { key, c, t } = this.terms.get(text);
        let term = c.toNumber() * SQRT_PI ** t;
        for (const [p, e] of key) term *= Number(p) ** e.toNumber();
        total += term;
      }
      return total;
    }

    // The value written out with √π kept, as 3√π/4 (null when it would be too long, or for a root
    // other than a square root). Only for values with √π: other roots stay as before (as in Python).
    exact() {
      const terms = this.list().sort((a, b) => b.t - a.t);
      if (!terms.length) return "0";
      if (terms.length > 3) return null;
      let text = "";
      for (const [index, { key, c, t }] of terms.entries()) {
        if (key.some(([, e]) => !e.equals(HALF))) return null;
        const inside = key.reduce((product, [p]) => product * p, 1n);
        if (inside > 10000n) return null;
        const top = [];
        const bottom = [];
        const piPart = (k) => (Math.floor(k / 2) ? "π" + (Math.floor(k / 2) > 1 ? "^" + Math.floor(k / 2) : "") : "");
        const radical = (n, pi) => {
          const body = (n > 1n ? String(n) : "") + (pi ? "π" : "");
          return body ? "√" + (body.length > 1 ? "(" + body + ")" : body) : "";
        };
        if (t >= 0) {
          top.push(piPart(t), radical(inside, t % 2 !== 0));
        } else {
          top.push(radical(inside, false));
          bottom.push(piPart(-t), radical(1n, -t % 2 !== 0));
        }
        const size = c.cmp(0) < 0 ? c.neg() : c;
        const numerator = top.join("");
        let term = (size.n === 1n && numerator ? "" : String(size.n)) + numerator;
        const under = [size.d === 1n ? "" : String(size.d), ...bottom].filter(Boolean);
        if (under.length) term += "/" + (under.length > 1 ? "(" + under.join("") + ")" : under[0]);
        if (index === 0) text = (c.cmp(0) < 0 ? "-" : "") + term; // the same minus as the other results
        else text += (c.cmp(0) < 0 ? " - " : " + ") + term;
      }
      return text;
    }

    // The result shown for a formula that is not 10 (format_value). With √π (half-integers' Γ and !),
    // the exact form is shown before the float, so the formula can be read back from it.
    toString() {
      if (this.isRational()) return this.rational().toString();
      const value = this.approximate();
      const near = Number.isFinite(value) ? "約" + formatGeneral(value, 6) : "とても大きな数";
      const exact = this.hasPi() ? this.exact() : null;
      return exact ? `${exact}（${near}）` : near;
    }
  }

  // ---------- a fraction of two sums with √π in them (only when such a sum divides) ----------
  // num / den, both Surd. π is transcendental, so num/den equals x exactly when num = x·den. A fraction
  // that turns out to be a plain number is given back as that number (normalRatio).
  const PI_COMPLEX_ERROR = "πを含む式が複雑すぎて計算できません";
  class PiRatio {
    constructor(num, den) {
      this.num = num;
      this.den = den;
    }
    isZero() { return false; }
    isRational() { return false; }
    hasPi() { return true; }
    rational() { return new Fraction(0); }
    equals(other) {
      const x = other instanceof PiRatio ? other : Surd.of(other instanceof Surd ? other : Fraction.of(other));
      if (x instanceof PiRatio) return this.num.mul(x.den).equals(x.num.mul(this.den));
      return this.num.equals(x.mul(this.den));
    }
    approximate() { return this.num.approximate() / this.den.approximate(); }
    exact() {
      const [top, bottom] = [this.num.exact(), this.den.exact()];
      if (!top || !bottom) return null;
      const wrap = (text, value) => (value.terms.size > 1 || text.includes("/") ? `(${text})` : text);
      return `${wrap(top, this.num)}/${wrap(bottom, this.den)}`;
    }
    toString() {
      const value = this.approximate();
      const near = Number.isFinite(value) ? "約" + formatGeneral(value, 6) : "とても大きな数";
      const exact = this.exact();
      return exact ? `${exact}（${near}）` : near;
    }
  }
  const asRatio = (value) => (value instanceof PiRatio ? value : new PiRatio(value, Surd.of(1)));
  // The coefficient (a Surd without √π) of t^k in a Surd.
  const coefficientAt = (value, k) => new Surd(value.list().filter(({ t }) => t === k).map(({ key, c }) => ({ key, c })));
  const tPower = (k) => new Surd([{ key: [], c: new Fraction(1), t: k }]);
  function normalRatio(num, den) {
    if (num.isZero()) return num;
    if (den.terms.size === 1 || !den.hasPi()) return num.mul(den.inverse());
    const low = Math.min(...den.list().map(({ t }) => t));
    const lead = coefficientAt(den, low);
    let leadInverse = null;
    try {
      leadInverse = lead.inverse();
    } catch (error) {
      if (!(error instanceof ExpressionError) && !(error instanceof RangeError)) throw error;
    }
    if (leadInverse) {
      // A plain number after all? (num = c·den with c = the ratio of the lowest terms)
      const c = coefficientAt(num, low).mul(leadInverse);
      if (num.equals(den.mul(c))) return c;
      const shift = tPower(-low).mul(leadInverse);
      num = num.mul(shift);
      den = den.mul(shift);
    }
    if (num.terms.size + den.terms.size > 24) throw new ExpressionError(PI_COMPLEX_ERROR);
    return new PiRatio(num, den);
  }
  const ratioOps = {
    add(operator, a, b) {
      a = asRatio(a);
      b = asRatio(b);
      const top = a.num.mul(b.den);
      const other = b.num.mul(a.den);
      return normalRatio(operator === "+" ? top.add(other) : top.sub(other), a.den.mul(b.den));
    },
    multiply(operator, a, b) {
      a = asRatio(a);
      b = asRatio(b);
      if (operator === "*") return normalRatio(a.num.mul(b.num), a.den.mul(b.den));
      return normalRatio(a.num.mul(b.den), a.den.mul(b.num));
    },
    power(value, n) { // n: a whole number (BigInt)
      const ratio = asRatio(value);
      if (n < 0n) return normalRatio(ratio.den.pow(-n), ratio.num.pow(-n));
      return normalRatio(ratio.num.pow(n), ratio.den.pow(n));
    },
  };
  const isRatio = (value) => value instanceof PiRatio;
  const piSum = (value) => value instanceof Surd && value.terms.size > 1 && value.hasPi();

  // ---------- Γ and the factorial of half-integers (the page's numbers) ----------
  // Γ(1/2) = √π, Γ(y+1) = y·Γ(y). For y = m/2 (m odd): Γ(y) = (a fraction) · √π.
  function gammaOfHalf(y) {
    let c = new Fraction(1);
    let k = new Fraction(1, 2);
    if (y.cmp(0) > 0) {
      for (; k.cmp(y) < 0; k = k.add(1)) c = c.mul(k);
    } else {
      for (let j = y; j.cmp(0) < 0; j = j.add(1)) c = c.div(j);
    }
    return new Surd([{ key: [], c, t: 1 }]);
  }
  const FACTORIAL_HALF_ERROR = "階乗には0以上の整数か、1/2・3/2・−1/2 のような半整数を使ってください";
  const MULTIFACTORIAL_HALF_ERROR = "!!などの多重階乗には0以上の整数を使ってください。";
  const GAMMA_ERROR = "Γには、1以上の整数か、1/2・3/2・−1/2 のような半整数を使ってください";
  const GAMMA_BIG_ERROR = "Γの値が大きすぎます。Γは101以下の数にしてください。";
  const HALF_SMALL_ERROR = "半整数の階乗やΓには、−100以上の数を使ってください";
  const PI_VALUE = new Surd([{ key: [], c: new Fraction(1), t: 2 }]);

  // log with roots allowed: log(√2)_32 = 10. The answer itself is still rational (surd_log).
  function surdLog(base, argument) {
    if (base.isRational() && argument.isRational()) return Surd.of(exactLog(base.rational(), argument.rational()));
    const b = base.monomial(SURD_LOG_ERROR);
    const a = argument.monomial(SURD_LOG_ERROR);
    if (b.c.cmp(0) <= 0 || base.equals(1)) throw new ExpressionError("logの底は0より大きく、1以外にしてください");
    if (a.c.cmp(0) <= 0) throw new ExpressionError("logの真数は0より大きくしてください");
    const ln = ({ key, c, t }) => key.reduce((sum, [p, e]) => sum + e.toNumber() * Math.log(Number(p)),
                                             Math.log(c.toNumber()) + t * Math.log(SQRT_PI));
    const approximation = ln(a) / ln(b);
    if (!Number.isFinite(approximation)) throw new ExpressionError("logを計算できません");
    for (let denominator = 1; denominator <= 12; denominator++) {
      const numerator = roundHalfEven(approximation * denominator);
      if (Math.abs(numerator) > 100) continue;
      if (base.pow(numerator).equals(argument.pow(denominator))) return Surd.of(new Fraction(numerator, denominator));
    }
    throw new ExpressionError(LOG_RANGE_ERROR);
  }

  // ---------- a number too big to compute, kept until it disappears (MATH.lazy) ----------
  // reason: the error if its value is needed. sign: 1, -1 or 0 (not known). integer, even: true, false
  // or null (not known). form: how it was made, so that the same thing taken from itself is 0.
  // power: { base, exponent } when it is base^exponent (log of it in that base is the exponent).
  class Unevaluated {
    constructor(reason, { sign = 0, integer = null, even = null, form, power = null }) {
      Object.assign(this, { reason, sign, integer, even, form, power });
    }
    isZero() { return false; }
    isRational() { return false; }
    equals() { return false; }
    fail() { throw new ExpressionError(this.reason); }
  }
  const isUnevaluated = (value) => value instanceof Unevaluated;
  const surdForm = (value) => `[${[...value.terms.keys()].sort().map((text) => `${text}:${value.terms.get(text).c}`).join("+")}]`;
  const formOf = (value) => (isUnevaluated(value) ? value.form
    : value instanceof PiRatio ? `${surdForm(value.num)}/${surdForm(value.den)}` : surdForm(value));
  // The sign of a computed number (1, -1, 0), and whether it is a whole number, odd or even.
  const signOf = (value) => {
    if (isUnevaluated(value)) return value.sign;
    if (value.isZero()) return 0;
    if (value.isRational()) return value.rational().cmp(0);
    return Math.sign(value.approximate()); // with roots or π: the float is enough to tell the sign
  };
  const integerOf = (value) => (isUnevaluated(value) ? value.integer : value.isRational() && value.rational().isInteger());
  const evenOf = (value) => {
    if (isUnevaluated(value)) return value.even;
    if (!integerOf(value)) return null;
    return value.rational().n % 2n === 0n;
  };

  // a ± b with something too big in it: x ± 0 keeps x; the same thing taken from itself is 0.
  function sumOf(operator, a, b) {
    if (b.isZero()) return a;
    if (a.isZero()) {
      if (operator === "+") return b;
      return new Unevaluated(b.reason, { ...b, sign: -b.sign, form: `-(${b.form})`, power: null });
    }
    if (operator === "-" && formOf(a) === formOf(b)) return Surd.of(0);
    const big = isUnevaluated(a) ? a : b;
    const bothInteger = integerOf(a) === true && integerOf(b) === true;
    return new Unevaluated(big.reason, { sign: 0, integer: bothInteger ? true : null,
      even: bothInteger && evenOf(a) !== null && evenOf(b) !== null ? evenOf(a) === evenOf(b) : null,
      form: `(${formOf(a)}${operator}${formOf(b)})` });
  }

  // a × b or a ÷ b with something too big in it: times 0 is 0; the same thing divided by itself is 1.
  function productOf(operator, a, b) {
    if (operator === "/" && b.isZero()) throw new ExpressionError("0で割ろうとしました", "zero");
    if (a.isZero() || (operator === "*" && b.isZero())) return Surd.of(0);
    if (operator === "/" && formOf(a) === formOf(b)) return Surd.of(1);
    if (!isUnevaluated(b) && b.equals(1)) return a;
    if (operator === "*" && !isUnevaluated(a) && a.equals(1)) return b;
    const big = isUnevaluated(a) ? a : b;
    const sign = signOf(a) * signOf(b);
    const bothInteger = operator === "*" && integerOf(a) === true && integerOf(b) === true;
    return new Unevaluated(big.reason, { sign, integer: bothInteger ? true : null,
      even: bothInteger ? (evenOf(a) === true || evenOf(b) === true ? true : evenOf(a) === false && evenOf(b) === false ? false : null) : null,
      form: `(${formOf(a)}${operator}${formOf(b)})` });
  }

  // log with something too big in it: only log of a power in its own base (log2_(2^1000) = 1000).
  function lazyLog(base, argument) {
    if (isUnevaluated(argument) && argument.power && !isUnevaluated(base)) {
      if (signOf(base) <= 0 || base.equals(1)) throw new ExpressionError("logの底は0より大きく、1以外にしてください");
      if (formOf(argument.power.base) === formOf(base)) return argument.power.exponent;
    }
    (isUnevaluated(argument) ? argument : base).fail();
  }

  const isDigit = (char) => char >= "0" && char <= "9";

  // ---------- the operations, shared by the parser and the search (so both compute the same) ----------
  // Each takes computed values (Surd, or Unevaluated when lazy) and gives one, or throws ExpressionError.
  const MathOps = {
    add(operator, a, b) { // operator "+" or "-"
      if (isUnevaluated(a) || isUnevaluated(b)) return sumOf(operator, a, b);
      if (isRatio(a) || isRatio(b)) return ratioOps.add(operator, a, b);
      return operator === "+" ? a.add(b) : a.sub(b);
    },
    multiply(operator, a, b) { // operator "*" or "/"
      if (operator === "/" && b.isZero()) throw new ExpressionError("0で割ろうとしました", "zero");
      if (isUnevaluated(a) || isUnevaluated(b)) return productOf(operator, a, b);
      if (isRatio(a) || isRatio(b) || (operator === "/" && piSum(b))) return ratioOps.multiply(operator, a, b);
      return operator === "*" ? a.mul(b) : a.div(b);
    },
    power(value, power, lazy) {
      if (lazy && (isUnevaluated(power) || isUnevaluated(value))) return lazyPower(value, power);
      const exponent = power.rational();
      if (!power.isRational()) throw new ExpressionError(EXPONENT_ERROR);
      if (!exponent.isInteger()) return fractionPower(value, exponent);
      if ((exponent.n < 0n ? -exponent.n : exponent.n) > 100n) {
        if (lazy) return lazyPower(value, power);
        throw new ExpressionError(POWER_BIG_ERROR);
      }
      if (value.isZero() && exponent.n < 0n) {
        throw new ExpressionError("0を負の数で累乗しようとしました", "zero");
      }
      if (powerTooBig(value, exponent.n)) { // (kept uncomputed on the page: fine as long as it disappears)
        if (lazy) return lazyPower(value, power, VALUE_BIG_ERROR);
        throw new ExpressionError(VALUE_BIG_ERROR);
      }
      if (isRatio(value) || (exponent.n < 0n && piSum(value))) return ratioOps.power(value, exponent.n);
      return value.pow(exponent.n);
    },
    negate(value) {
      if (isUnevaluated(value)) {
        return new Unevaluated(value.reason, { ...value, sign: -value.sign, form: `-(${value.form})`, power: null });
      }
      if (isRatio(value)) return new PiRatio(value.num.neg(), value.den);
      return value.neg();
    },
    root(value) {
      if (isUnevaluated(value)) {
        if (value.sign < 0) throw new ExpressionError("負の数の平方根は計算できません");
        if (value.sign === 0) value.fail();
        return new Unevaluated(value.reason, { sign: 1, form: `r(${value.form})` });
      }
      if (isRatio(value)) throw new ExpressionError(SURD_ROOT_ERROR);
      return value.sqrt(); // √2 stays √2 (Surd), √4 is 2
    },
    log(base, argument) {
      if (isUnevaluated(base) || isUnevaluated(argument)) return lazyLog(base, argument);
      if (isRatio(base) || isRatio(argument)) throw new ExpressionError(SURD_LOG_ERROR);
      return surdLog(base, argument);
    },
    pi() {
      return PI_VALUE;
    },
    // Γ(x) = (x−1)!: for whole numbers from 1, and half-integers (Γ(1/2) = √π, Γ(−1/2) = −2√π).
    gamma(value) {
      if (isUnevaluated(value)) {
        if (value.integer === null || value.sign === 0) value.fail();
        if (!value.integer || value.sign < 0) throw new ExpressionError(GAMMA_ERROR);
        return new Unevaluated(GAMMA_BIG_ERROR, { sign: 1, integer: true, even: null, form: `g(${value.form})` });
      }
      if (!value.isRational()) throw new ExpressionError(GAMMA_ERROR);
      const x = value.rational();
      if (x.isInteger()) {
        if (x.cmp(0) <= 0) throw new ExpressionError(GAMMA_ERROR);
        if (x.cmp(101) > 0) return new Unevaluated(GAMMA_BIG_ERROR, { sign: 1, integer: true, even: true, form: `g(${x})` });
        return Surd.of(new Fraction(multifactorial(x.n - 1n, 1n)));
      }
      if (x.d !== 2n) throw new ExpressionError(GAMMA_ERROR);
      if (x.cmp(-100) < 0) throw new ExpressionError(HALF_SMALL_ERROR);
      if (x.cmp(101) > 0) return new Unevaluated(GAMMA_BIG_ERROR, { sign: 1, integer: false, form: `g(${x})` });
      return gammaOfHalf(x);
    },
    factorial(value, order, lazy) { // order: 1n for !, 2n for !!, …
      // The page's numbers: half-integers too, (1/2)! = Γ(3/2) = √π/2.
      if (lazy && !isUnevaluated(value) && value.isRational() && value.rational().d === 2n) {
        if (order !== 1n) throw new ExpressionError(MULTIFACTORIAL_HALF_ERROR);
        const x = value.rational();
        if (x.cmp(-100) < 0) throw new ExpressionError(HALF_SMALL_ERROR);
        if (x.cmp(100) > 0) return new Unevaluated(HALF_FACTORIAL_BIG_ERROR, { sign: 1, integer: false, form: `${x}!` });
        return gammaOfHalf(x.add(1));
      }
      if (isUnevaluated(value)) {
        if (value.integer === null || value.sign === 0) value.fail();
        if (!value.integer || value.sign < 0) throw new ExpressionError("階乗には0以上の整数を使ってください");
        return new Unevaluated(FACTORIAL_BIG_ERROR, { sign: 1, integer: true, even: order === 1n ? true : null,
                                                     form: `(${value.form})${"!".repeat(Number(order))}` });
      }
      const whole = value.rational();
      if (!value.isRational() || !whole.isInteger() || whole.n < 0n) {
        throw new ExpressionError(lazy && order === 1n ? FACTORIAL_HALF_ERROR : "階乗には0以上の整数を使ってください");
      }
      const answer = boundedMultifactorial(whole.n, order);
      if (answer === null) {
        if (!lazy) throw new ExpressionError(FACTORIAL_BIG_ERROR);
        return new Unevaluated(FACTORIAL_BIG_ERROR, { sign: 1, integer: true, even: order === 1n ? true : null,
                                                     form: `${whole}${"!".repeat(Number(order))}` });
      }
      return Surd.of(new Fraction(answer));
    },
    prime() {
      return Surd.of(0); // whatever it was (even too big to compute)
    },
  };

  // The whole n-th root of a whole number n >= 0 when there is one, else null.
  function exactWholeRoot(number, degree) {
    if (number < 2n) return number;
    // From above (2^(bits/degree + 1) is past the root), Newton's steps come down to the floor quickly.
    let root = 1n << (BigInt(number.toString(2).length) / degree + 1n);
    for (;;) {
      const next = ((degree - 1n) * root + number / root ** (degree - 1n)) / degree;
      if (next >= root) break;
      root = next;
    }
    while (root ** degree > number) root -= 1n;
    while ((root + 1n) ** degree <= number) root += 1n;
    return root ** degree === number ? root : null;
  }

  // The odd root (degree 3, 5, ...) of a fraction, exactly (−8 -> −2 for degree 3), or ROOT_INEXACT_ERROR.
  function exactOddRoot(fraction, degree) {
    const top = exactWholeRoot(fraction.n < 0n ? -fraction.n : fraction.n, degree);
    const bottom = exactWholeRoot(fraction.d, degree);
    if (top === null || bottom === null) throw new ExpressionError(ROOT_INEXACT_ERROR);
    return new Fraction(fraction.n < 0n ? -top : top, bottom);
  }

  // value^(p/q), q > 1: the q-th root and the p-th power. q = (odd) * 2^k: the odd root must be exact; each 2 is a
  // square root (√2 stays √2). A rational value is rooted first (smaller numbers); one with √ or π in it is
  // raised first (√2^(2/3) = 2^(1/3), which no √ writes).
  function fractionPower(value, exponent) {
    const p = exponent.n;
    let odd = exponent.d;
    if ((p < 0n ? -p : p) > 100n) throw new ExpressionError(POWER_BIG_ERROR);
    if (odd > 100n) throw new ExpressionError(ROOT_DEGREE_ERROR);
    if (value.isZero()) {
      if (p < 0n) throw new ExpressionError("0を負の数で累乗しようとしました", "zero");
      return value;
    }
    if (isRatio(value)) throw new ExpressionError(SURD_ROOT_ERROR);
    let halves = 0;
    while (odd % 2n === 0n) {
      odd /= 2n;
      halves += 1;
    }
    const whole = Surd.of(new Fraction(p));
    const root = (number) => {
      let result = number;
      if (odd > 1n) {
        if (!result.isRational()) throw new ExpressionError(ROOT_INEXACT_ERROR);
        result = Surd.of(exactOddRoot(result.rational(), odd));
      }
      for (let i = 0; i < halves; i += 1) result = MathOps.root(result);
      return result;
    };
    if (value.isRational()) return MathOps.power(root(value), whole, false);
    return root(MathOps.power(value, whole, false));
  }

  // value^power when one of them is too big to compute (or the exponent is over ±100): what is left.
  function lazyPower(value, power, tooBig = POWER_BIG_ERROR) {
    if (!integerOf(power)) {
      if (isUnevaluated(power)) power.fail(); // too big to tell
      if (power.isRational() && isUnevaluated(value)) value.fail(); // a fraction of something too big
      throw new ExpressionError(EXPONENT_ERROR);
    }
    const exponentSign = signOf(power);
    if (exponentSign === 0 && !isUnevaluated(power)) return Surd.of(1); // anything^0 is 1
    if (value.isZero()) {
      if (exponentSign > 0) return value;
      if (exponentSign < 0) throw new ExpressionError("0を負の数で累乗しようとしました", "zero");
      power.fail();
    }
    if (!isUnevaluated(value) && value.equals(1)) return value;
    if (!isUnevaluated(value) && value.equals(-1)) {
      const even = evenOf(power);
      if (even === null) power.fail();
      return even ? Surd.of(1) : value;
    }
    const baseSign = signOf(value);
    const even = evenOf(power);
    const reason = isUnevaluated(value) ? value.reason : tooBig;
    return new Unevaluated(reason, {
      sign: baseSign > 0 ? 1 : baseSign < 0 && even !== null ? (even ? 1 : -1) : 0,
      integer: exponentSign > 0 && integerOf(value) === true ? true : exponentSign < 0 ? false : null,
      even: exponentSign > 0 && integerOf(value) === true && evenOf(value) !== null ? evenOf(value) : null,
      form: `(${formOf(value)})^(${formOf(power)})`,
      power: isUnevaluated(value) ? null : { base: value, exponent: power },
    });
  }

  class ExpressionParser {
    constructor(source, { lazy = MATH.lazy, doubleRootPi = false } = {}) {
      this.source = source;
      this.lazy = lazy;
      // Γ's fight (freeRootPi): ÷√π written /rpi is free. doubleRootPi: such a √π is read as 2√π
      // (checkRootPi's test).
      this.free = lazy && MATH.lazy && MATH.freeRootPi;
      this.rootPi = doubleRootPi ? new Surd([{ key: [], c: new Fraction(2), t: 1 }]) : new Surd([{ key: [], c: new Fraction(1), t: 1 }]);
      this.freeRootPiAt = -1; // where the rpi of the last /rpi begins
      this.pos = 0;
      this.inventoryProcessing = false; // 在庫処理の鬼！: an operation with 0 or 1 took place
      this.zeroPowerZero = false; // そうさせてもらってます: some 0 was raised to the power 0 (taken as 1)
      this.halfFactorial = false; // よく分かってるね: a half-integer inside ! ((1/2)!)
      this.halfUses = 0; // Γ or ! of a half-integer: each leaves a √π (what a free √π may take away)
      this.gammaDepth = 0; // inside how many Γ the parser is now
      this.bareNumber = false; // some number is not inside a Γ
    }

    parse() {
      rejectMinusRuns(this.source);
      try {
        const value = this.expression();
        if (this.pos !== this.source.length) this.fail();
        if (isUnevaluated(value)) value.fail(); // its value is needed now
        return value;
      } catch (error) {
        if (error instanceof ExpressionError) throw error;
        if (error instanceof RangeError) throw new ExpressionError("計算できない式です");
        throw error;
      }
    }

    expression() {
      let value = this.term();
      while (this.peek() === "+" || this.peek() === "-") {
        const operator = this.take();
        const right = this.term();
        if (value.isZero() || right.isZero()) this.inventoryProcessing = true;
        value = MathOps.add(operator, value, right);
      }
      return value;
    }

    term() {
      let value = this.power();
      while (this.peek() === "*" || this.peek() === "/") {
        const operator = this.take();
        if (operator === "/" && this.free && this.source.startsWith("rpi", this.pos)) this.freeRootPiAt = this.pos;
        const right = this.power();
        if (operator === "/" && right.isZero()) {
          throw new ExpressionError("0で割ろうとしました", "zero");
        }
        const zeroOrOne = (x) => x.isZero() || x.equals(1);
        if ((operator === "*" && (zeroOrOne(value) || zeroOrOne(right))) || (operator === "/" && right.equals(1))) {
          this.inventoryProcessing = true;
        }
        value = MathOps.multiply(operator, value, right);
      }
      return value;
    }

    power() {
      const value = this.prefix();
      if (this.peek() !== "^") return value;
      this.take();
      const power = this.power();
      if (value.isZero() && power.isRational() && power.rational().isZero()) this.zeroPowerZero = true; // 0^0, (3-3)^(1'), …
      return MathOps.power(value, power, this.lazy);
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
        return MathOps.negate(value);
      }
      if (this.free && this.pos === this.freeRootPiAt) { // the √π of a free /rpi
        this.pos += 3;
        return this.rootPi;
      }
      if (this.peek() === "r") {
        this.take();
        return MathOps.root(this.prefix());
      }
      if (this.peek() === "g" && this.lazy) { // Γ (the page's numbers)
        this.take();
        this.gammaDepth += 1;
        const argument = this.prefix();
        this.gammaDepth -= 1;
        if (argument instanceof Surd && argument.isRational() && argument.rational().d === 2n) this.halfUses += 1;
        return MathOps.gamma(argument);
      }
      if (this.source.startsWith("log", this.pos)) {
        this.pos += 3;
        const base = this.power();
        if (this.take() !== "_") throw new ExpressionError("logは log底_真数 の形で入力してください");
        const argument = this.prefix();
        return MathOps.log(base, argument);
      }
      return this.postfix();
    }

    postfix() {
      let value = this.primary();
      while (this.peek() === "!" || this.peek() === "'") {
        const operator = this.take();
        if (operator === "'") {
          value = MathOps.prime(value);
          continue;
        }
        // k marks in a row are the k-fold factorial: 5!! = 5*3*1.
        let order = 1n;
        while (this.peek() === "!") {
          this.take();
          order += 1n;
        }
        if (this.lazy && order === 1n && value instanceof Surd && value.isRational() && value.rational().d === 2n) {
          this.halfFactorial = true;
          this.halfUses += 1;
        }
        value = MathOps.factorial(value, order, this.lazy);
      }
      return value;
    }

    primary() {
      const char = this.peek();
      if (isDigit(char)) {
        const start = this.pos;
        while (isDigit(this.peek())) this.take();
        const digits = this.source.slice(start, this.pos);
        if (!this.gammaDepth) this.bareNumber = true; // a number not inside any Γ (オイラーの申し子！ wants none)
        if (digits.length > 1 && digits.startsWith("0")) {
          throw new ExpressionError("多桁の数の先頭を0にはできません");
        }
        // The page's decimals (半額シール's cards, 1.5): exact, as a fraction.
        if (this.lazy && this.peek() === "." && isDigit(this.source[this.pos + 1] || "")) {
          this.take();
          const from = this.pos;
          while (isDigit(this.peek())) this.take();
          const places = this.source.slice(from, this.pos);
          const scale = 10n ** BigInt(places.length);
          return Surd.of(new Fraction(BigInt(digits) * scale + BigInt(places), scale));
        }
        return Surd.of(new Fraction(BigInt(digits)));
      }
      if (this.lazy && this.source.startsWith("pi", this.pos)) { // π (the page's numbers), written pi like log
        this.pos += 2;
        return MathOps.pi();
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

  function evaluate(source, options) {
    return new ExpressionParser(source, options).parse();
  }

  // Every stack-using symbol of a formula, in order (brackets and _ are free; log is one symbol).
  // Each symbol that takes a card, with the place of the character that stands for it (log: its g; the
  // page's pi: its p). ÷√π written /rpi takes none when MATH.freeRootPi.
  function cardSymbols(source) {
    const symbols = [];
    let index = 0;
    while (index < source.length) {
      if (source.startsWith("log", index)) {
        symbols.push({ symbol: "log", at: index + 2 });
        index += 3;
        continue;
      }
      if (MATH.lazy && MATH.freeRootPi && source.startsWith("/rpi", index)) {
        index += 4;
        continue;
      }
      if (MATH.lazy && source.startsWith("pi", index)) {
        symbols.push({ symbol: "pi", at: index });
        index += 2;
        continue;
      }
      // A card that is a whole little formula (Γ's fight): Γ5 is written g(5). Its
      // tokens may take that one card, or (if there is none) their own cards.
      if (MATH.lazy) {
        const gamma = /^g(?:\(([0-9])\)|([0-9])(?![0-9.]))/.exec(source.slice(index)); // g(5), or g5
        if (gamma) symbols.push({ symbol: "g", at: index, combo: { card: `Γ${gamma[1] ?? gamma[2]}`, tokens: 2 } });
        // 半額シール's cards are decimals (1.5): the whole number is one card (digits before it would make
        // another number, 12.5, and so no card).
        const decimal = /^[0-9]+\.[0-9]+/.exec(source.slice(index));
        if (decimal && !gamma) {
          symbols.push({ symbol: decimal[0], at: index });
          index += decimal[0].length;
          continue;
        }
        if (gamma) {
          index += 1;
          continue;
        }
      }
      if (!"()_".includes(source[index])) symbols.push({ symbol: source[index], at: index });
      index += 1;
    }
    return symbols;
  }
  function consumedSymbols(source) {
    return cardSymbols(source).map(({ symbol }) => symbol);
  }

  // The free ÷√π (Γ's fight) only takes away the √π that a half-integer Γ or ! left: a formula may write it
  // (/rpi) at most as many times as it has such Γ or !, and it must matter — divided by 2√π instead, the
  // formula must come out different (30/rpi*rpi-like cancelling between free ones is no use, so not allowed).
  const ROOT_PI_COUNT_ERROR = (allowed) => (allowed
    ? `÷√π を書けるのは、半整数のΓや!が生んだ√πを消すときだけです（この式では${allowed}回まで）。`
    : "÷√π を書けるのは、半整数のΓや!が生んだ√πを消すときだけです（この式には半整数のΓも!もありません）。");
  const ROOT_PI_CANCEL_ERROR = "÷√π どうしを打ち消す使い方はできません。÷√π は、半整数のΓや!が生んだ√πを消すときだけ使えます。";
  function checkRootPi(source, parser = null, value = null) {
    if (!MATH.lazy || !MATH.freeRootPi) return;
    const uses = (source.match(/\/rpi/g) || []).length;
    if (!uses) return;
    if (!parser) {
      parser = new ExpressionParser(source);
      value = parser.parse();
    }
    if (uses > parser.halfUses) throw new ExpressionError(ROOT_PI_COUNT_ERROR(parser.halfUses));
    let other;
    try {
      other = new ExpressionParser(source, { doubleRootPi: true }).parse();
    } catch (error) {
      if (error instanceof ExpressionError) return; // it matters (written otherwise, it cannot even be worked out)
      throw error;
    }
    if (value.equals(other)) throw new ExpressionError(ROOT_PI_CANCEL_ERROR);
  }

  // The card a formula's letters stand for (r is √; the page's pi is π and g is Γ).
  const CARD_OF_CHAR = { r: "√", pi: "π", g: "Γ" };

  // Match each symbol to the oldest available card, wild cards filling what is missing.
  // Returns { used: [cards], missing: [symbols] } and never throws (the window colours cards with it).
  // prefer: ids of the cards the player clicked. Among cards with the same symbol those go first,
  // so the card that was chosen is the one coloured and the one that leaves the stack.
  // Without it the oldest card goes first, as in the Python version.
  function matchCards(stack, source, prefer = null) {
    const available = stack.slice();
    const used = [];
    const places = []; // for each used card, the place in the formula of the character that took it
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
    const tokens = cardSymbols(source);
    for (let t = 0; t < tokens.length; t++) {
      const { symbol, at, combo } = tokens[t];
      if (combo) { // the card that is the whole little formula, if there is one (a clicked one first)
        let index = findChosen(combo.card);
        if (index < 0) index = find(combo.card);
        if (index >= 0) {
          used.push(available[index]);
          places.push(at);
          available.splice(index, 1);
          t += combo.tokens - 1;
          continue;
        }
      }
      const stackSymbol = symbol === "r" ? "√" : MATH.lazy && CARD_OF_CHAR[symbol] ? CARD_OF_CHAR[symbol] : symbol;
      const wild = isDigit(symbol) ? WILD_NUMBER
        : OPERATOR_SYMBOLS.includes(symbol) || (MATH.wildGamma && symbol === "g") ? WILD_OPERATOR : null;
      let index = findChosen(stackSymbol);
      if (index < 0 && wild) index = findChosen(wild);
      if (index < 0) index = find(stackSymbol);
      if (index < 0 && wild) index = find(wild);
      if (index < 0) {
        missing.push(stackSymbol);
        continue;
      }
      used.push(available[index]);
      places.push(at);
      available.splice(index, 1);
    }
    return { used, missing, places };
  }

  function findItems(stack, source, prefer = null) {
    const { used, missing } = matchCards(stack, source, prefer);
    if (missing.length) throw new ExpressionError(`スタックに「${missing[0]}」が足りません`);
    return used;
  }

  // A number over 30 digits in a message: its first 10 digits and how many there are (2026-12-27: the whole of a
  // 100,000-digit answer made a line the page took long to lay out). As createn.py's shorten_numbers.
  function shortNumbers(text) {
    return text.replace(/[0-9]{31,}/g, (digits) => `${digits.slice(0, 10)}…（${digits.length}桁）`);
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
    if (!source) throw new ExpressionError("式を入力してください");
    if ((MATH.lazy ? /[^0-9+\-*/()^!r_log'pi.]/ : /[^0-9+\-*/()^!r_log']/).test(source)) { // the page: π, Γ (g), decimals
      throw new ExpressionError("使用できない文字が含まれています");
    }
    rejectMinusRuns(source);
    const { used, missing, places } = matchCards(stack, source, prefer);
    if (missing.length) throw new ExpressionError(`スタックに「${missing[0]}」が足りません`);
    if (requireAll && used.length < stack.length) {
      throw new ExpressionError(`すべてのカードを使ってください（あと${stack.length - used.length}枚）`);
    }
    const parser = new ExpressionParser(source);
    const value = parser.parse();
    const targets = Array.isArray(target) ? target : [target];
    const made = targets.find((each) => value.equals(each));
    if (made === undefined) {
      const error = new ExpressionError(`計算結果は ${shortNumbers(String(value))} です。${targets.join("・")}ではありません。`);
      error.value = value; // what it came to (the page: Happy New Year！ is this year's number)
      throw error;
    }
    checkRootPi(source, parser, value);
    return { value, used, places, source, inventoryProcessing: parser.inventoryProcessing, zeroPowerZero: parser.zeroPowerZero,
             halfFactorial: parser.halfFactorial, allInGamma: !parser.bareNumber, target: made };
  }

  return {
    WILD_NUMBER,
    WILD_OPERATOR,
    OPERATOR_SYMBOLS,
    ExpressionError,
    ExpressionParser,
    MINUS_RUN_ERROR,
    POWER_BIG_ERROR,
    VALUE_BIG_ERROR,
    FACTORIAL_BIG_ERROR,
    shortNumbers,
    configureMath,
    Unevaluated,
    PiRatio,
    MathOps,
    CARD_OF_CHAR,
    evaluate,
    exactLog,
    Surd,
    surdLog,
    consumedSymbols,
    cardSymbols,
    checkRootPi,
    matchCards,
    findItems,
    checkFormula,
    closeParentheses,
    multifactorial,
  };
});
