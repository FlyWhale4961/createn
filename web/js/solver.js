// CreaTEN: finding a 10 that the stack can make (find_ten_expression in createn.py).
// Used by カンニングペーパー, and later by the result screen's 「ちなみに」.
// The search is the same as the Python version, step for step, so it finds the same formula.
// It can run in slices (findTenExpressionAsync) so the page keeps moving while it thinks.
(function (root, factory) {
  const deps = typeof require === "function"
    ? { ...require("./fraction.js"), ...require("./expression.js") }
    : root.CreaTEN;
  const api = factory(deps);
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CreaTEN = Object.assign(root.CreaTEN || {}, api);
})(typeof self !== "undefined" ? self : this, function (deps) {
  "use strict";
  const { Fraction, isqrt, exactLog, ExpressionError, WILD_NUMBER, WILD_OPERATOR, MathOps, Surd, Unevaluated, PiRatio, evaluate, checkRootPi } = deps;

  const MAX_CONCATENATED_DIGITS = 7; // longer numbers exceed the search's 1,000,000 bound anyway
  const TEN = new Fraction(10).toString();
  const BOUND = 1000000n;
  const ALL_OPERATORS = ["+", "-", "*", "/", "^", "!", "r", "log", "'"];
  const TIMEOUT = { timeout: true };
  const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

  const isDigit = (symbol) => symbol.length === 1 && symbol >= "0" && symbol <= "9";

  function digitValues(symbol) {
    if (isDigit(symbol)) return [[new Fraction(Number(symbol)), symbol]];
    if (symbol === WILD_NUMBER) {
      return Array.from({ length: 10 }, (_, number) => [new Fraction(number), String(number)]);
    }
    return [];
  }

  function operatorValues(symbol) {
    if (symbol === WILD_OPERATOR) return ALL_OPERATORS;
    if (symbol === "√") return ["r"];
    return ["-", "+", "*", "/", "^", "!", "log", "'"].includes(symbol) ? [symbol] : [];
  }

  function factorial(n) {
    let result = 1n;
    for (let k = 2n; k <= n; k++) result *= k;
    return result;
  }

  // Every way to pick `size` of `count` indices, in the order of Python's itertools.combinations.
  function* combinations(count, size) {
    const chosen = Array.from({ length: size }, (_, i) => i);
    if (size > count) return;
    while (true) {
      yield chosen.slice();
      let i = size - 1;
      while (i >= 0 && chosen[i] === i + count - size) i--;
      if (i < 0) return;
      chosen[i] += 1;
      for (let j = i + 1; j < size; j++) chosen[j] = chosen[j - 1] + 1;
    }
  }

  // The search itself. It yields now and then (when it may pause); it throws TIMEOUT past the deadline.
  // multifactorial: also k "!" cards in a row, the k-fold factorial (5!! = 5·3·1). Off by default, so the
  // search stays the Python version's; the page asks for it in a second search when the first finds none.
  function* search(items, { deadline, useAll = false, target = 10, multifactorial = false }) {
    const goal = target === 10 ? TEN : new Fraction(target).toString();
    const symbols = items.map((item) => item.symbol);
    const memo = new Map(); // sorted symbols -> Map(value string -> [Fraction, expression])
    let steps = 0;

    function* tick() {
      steps += 1;
      if (steps % 64 === 0 && now() > deadline) throw TIMEOUT;
      if (steps % 100 === 0) yield; // (often enough that the page never stalls on it)
    }

    function keyOf(mask) {
      const picked = [];
      for (let i = 0; i < symbols.length; i++) if (mask & (1 << i)) picked.push(symbols[i]);
      return picked.sort().join("\u0000");
    }

    // Bounds keep giant factorial/power intermediates from crowding out the useful values.
    function add(result, value, expression) {
      const n = value.n < 0n ? -value.n : value.n;
      if (n <= BOUND * value.d && value.d <= 10000n) {
        const key = value.toString();
        if (!result.has(key)) result.set(key, [value, expression]);
      }
    }

    function* solve(mask) {
      const key = keyOf(mask);
      if (memo.has(key)) return memo.get(key);
      yield* tick();
      const indices = [];
      for (let i = 0; i < symbols.length; i++) if (mask & (1 << i)) indices.push(i);
      const result = new Map();

      if (indices.length === 1) {
        for (const [value, expression] of digitValues(symbols[indices[0]])) add(result, value, expression);
      }

      // Any collection of digit cards may be joined into one number, in any order.
      if (indices.length && indices.length <= MAX_CONCATENATED_DIGITS
          && indices.every((index) => digitValues(symbols[index]).length)) {
        // (A generator, so the page can breathe in the middle: the same numbers in the same order.)
        const concatenate = function* (remaining, digits) {
          yield* tick();
          if (!remaining.length) {
            add(result, new Fraction(BigInt(digits)), digits);
            return;
          }
          if (result.size >= 2000) return; // bounded when several wild digits are present
          const tried = new Set(); // identical cards in the same place give the same number
          for (const [offset, itemIndex] of remaining.entries()) {
            if (tried.has(symbols[itemIndex])) continue;
            tried.add(symbols[itemIndex]);
            const rest = [...remaining.slice(0, offset), ...remaining.slice(offset + 1)];
            for (const [value] of digitValues(symbols[itemIndex])) {
              const digit = value.n.toString();
              if (!digits && digit === "0" && rest.length) continue;
              yield* concatenate(rest, digits + digit);
            }
          }
        };
        yield* concatenate(indices, "");
      }

      for (const opIndex of indices) {
        const operations = operatorValues(symbols[opIndex]);
        if (!operations.length) continue;
        const remaining = mask ^ (1 << opIndex);

        for (const operation of operations) {
          if (!["!", "r", "-", "'"].includes(operation)) continue;
          const inner = memo.get(keyOf(remaining)) ?? (yield* solve(remaining));
          for (const [value, expression] of inner.values()) {
            if (operation === "'") {
              add(result, new Fraction(0), `(${expression})'`);
            } else if (operation === "!" && value.d === 1n && value.n >= 0n && value.n <= 8n) {
              add(result, new Fraction(factorial(value.n)), `(${expression})!`);
            } else if (operation === "r" && value.n >= 0n) {
              const numerator = isqrt(value.n);
              const denominator = isqrt(value.d);
              if (numerator * numerator === value.n && denominator * denominator === value.d) {
                add(result, new Fraction(numerator, denominator), `r(${expression})`);
              }
            } else if (operation === "-") {
              add(result, value.neg(), `-(${expression})`);
            }
          }
        }

        // k-fold factorials: this "!" card and the next k−1 cards that can be "!" (higher places only,
        // so each group is tried once), around the value of the rest.
        if (multifactorial && operations.includes("!")) {
          const bangs = indices.filter((index) => index > opIndex && operatorValues(symbols[index]).includes("!"));
          for (let order = 2; order <= Math.min(4, bangs.length + 1); order++) {
            const group = bangs.slice(0, order - 1);
            const rest = group.reduce((left, index) => left ^ (1 << index), remaining);
            if (!rest) continue;
            const inner = memo.get(keyOf(rest)) ?? (yield* solve(rest));
            for (const [value, expression] of inner.values()) {
              if (value.d !== 1n || value.n < 0n || value.n > 60n) continue;
              let product = 1n;
              for (let k = value.n; k > 1n && product <= BOUND; k -= BigInt(order)) product *= k;
              if (product <= BOUND) add(result, new Fraction(product), `(${expression})${"!".repeat(order)}`);
            }
          }
        }

        // Split the other cards around this binary operator card.
        let leftMask = (remaining - 1) & remaining;
        while (leftMask) {
          const rightMask = remaining ^ leftMask;
          if (rightMask) {
            const leftValues = memo.get(keyOf(leftMask)) ?? (yield* solve(leftMask));
            const rightValues = memo.get(keyOf(rightMask)) ?? (yield* solve(rightMask));
            for (const [left, leftExpression] of leftValues.values()) {
              for (const [right, rightExpression] of rightValues.values()) {
                yield* tick();
                for (const operation of operations) {
                  const expression = `(${leftExpression}${operation}${rightExpression})`;
                  if (operation === "+") add(result, left.add(right), expression);
                  else if (operation === "-") add(result, left.sub(right), expression);
                  else if (operation === "*") add(result, left.mul(right), expression);
                  else if (operation === "/" && !right.isZero()) add(result, left.div(right), expression);
                  else if (operation === "^" && right.d === 1n) {
                    const exponent = right.n;
                    if ((exponent < 0n ? -exponent : exponent) <= 12n && !(left.isZero() && exponent < 0n)) {
                      add(result, left.pow(exponent), expression);
                    }
                  } else if (operation === "log") {
                    let value;
                    try {
                      value = exactLog(left, right);
                    } catch (error) {
                      if (!(error instanceof ExpressionError)) throw error;
                      continue;
                    }
                    add(result, value, `log${leftExpression}_(${rightExpression})`);
                  }
                }
              }
            }
          }
          leftMask = (leftMask - 1) & remaining;
        }
      }

      memo.set(key, result);
      return result;
    }

    // Prefer a hint that uses fewer cards.
    const sizes = useAll ? [items.length] : Array.from({ length: items.length }, (_, i) => i + 1);
    for (const size of sizes) {
      for (const selected of combinations(items.length, size)) {
        const mask = selected.reduce((sum, index) => sum | (1 << index), 0);
        const values = memo.get(keyOf(mask)) ?? (yield* solve(mask));
        const found = values.get(goal);
        if (found) {
          const expression = found[1];
          return expression.startsWith("(") && expression.endsWith(")") ? expression.slice(1, -1) : expression;
        }
      }
    }
    return null;
  }

  // The answer at once (the page waits). null: no 10, or the time ran out (unless raiseOnTimeout).
  function findTenExpression(items, { timeLimit = 5, useAll = false, raiseOnTimeout = false, target = 10, multifactorial = false } = {}) {
    items = [...items];
    if (!items.length) return null;
    const run = search(items, { deadline: now() + timeLimit * 1000, useAll, target, multifactorial });
    try {
      for (;;) {
        const step = run.next();
        if (step.done) return step.value;
      }
    } catch (error) {
      if (error !== TIMEOUT) throw error;
      if (raiseOnTimeout) throw new Error("timeout");
      return null;
    }
  }

  // The same, a slice at a time, so the page keeps animating. Resolves with the formula or null.
  // options.slice (ms of work between pauses) may be raised while it runs, to hurry it.
  // With raiseOnTimeout, running out of time rejects (Error "timeout") instead of giving null.
  function findTenExpressionAsync(items, options = {}) {
    const { timeLimit = 5, useAll = false, raiseOnTimeout = false, target = 10, multifactorial = false } = options;
    if (options.slice === undefined) options.slice = 12;
    items = [...items];
    if (!items.length) return Promise.resolve(null);
    const run = search(items, { deadline: now() + timeLimit * 1000, useAll, target, multifactorial });
    return new Promise((resolve, reject) => {
      const work = () => {
        if (options.cancelled && options.cancelled()) return resolve(null); // no longer wanted
        const until = now() + options.slice;
        try {
          while (now() < until) {
            const step = run.next();
            if (step.done) return resolve(step.value);
          }
        } catch (error) {
          if (error === TIMEOUT) return raiseOnTimeout ? reject(new Error("timeout")) : resolve(null);
          return reject(error);
        }
        setTimeout(work, 0);
      };
      work();
    });
  }

  // Without any operator card the only possible formula is one number, so 10 needs a 1 and a 0
  // (or wild digits) on two different cards: null when there are operator cards (it cannot say).
  function digitsOnlyMake(items, target) {
    const digitLike = (item) => isDigit(item.symbol) || item.symbol === WILD_NUMBER;
    if (!items.every(digitLike)) return null;
    if (target !== 10) return null;
    const ones = items.filter((item) => item.symbol === "1" || item.symbol === WILD_NUMBER);
    const zeros = items.filter((item) => item.symbol === "0" || item.symbol === WILD_NUMBER);
    return ones.some((one) => zeros.some((zero) => one !== zero));
  }

  // Only digits (and wild digits): the only formula is one number, its digits on different cards
  // (プリミティブ！). So the answer is at once: { expression, proven } (the number itself, or proven none),
  // or null when there are other cards. (Instead of searching every way to join digits, which is slow.)
  function digitsOnlyAnswer(items, target) {
    const digitLike = (item) => isDigit(item.symbol) || item.symbol === WILD_NUMBER;
    if (!items.length || !items.every(digitLike)) return null;
    const goal = Number(target);
    if (!Number.isInteger(goal) || goal < 0) return { expression: null, proven: true };
    const count = (symbol) => items.filter((item) => item.symbol === symbol).length;
    let wild = count(WILD_NUMBER);
    const need = {};
    for (const digit of String(goal)) need[digit] = (need[digit] || 0) + 1;
    for (const [digit, n] of Object.entries(need)) wild -= Math.max(0, n - count(digit));
    return wild >= 0 ? { expression: String(goal), proven: false } : { expression: null, proven: true };
  }

  // Digits and a single + or * card: the formula is one number, or two numbers joined by it (X+Y, X*Y; each
  // number's digits on their own cards, a leading 0 only alone). For a whole-number target that is a short
  // list to check (X from 0 to the target, or the target's divisors), instead of joining the digits every
  // way they can be. { expression, proven } with the fewest cards, or null when the cards are anything else.
  // (- and / are left to the search: X−Y and X/Y have no such short list.)
  function singleOperatorAnswer(items, target) {
    const digitLike = (item) => isDigit(item.symbol) || item.symbol === WILD_NUMBER;
    const operators = items.filter((item) => !digitLike(item));
    if (operators.length !== 1 || !["+", "*"].includes(operators[0].symbol)) return null;
    const goal = Number(target);
    if (!Number.isSafeInteger(goal) || goal < 1) return null;
    const digits = items.filter(digitLike);
    const have = {};
    for (const item of digits) have[item.symbol] = (have[item.symbol] || 0) + 1;
    const fits = (numbers) => {
      let wild = have[WILD_NUMBER] || 0;
      const need = {};
      for (const digit of numbers.join("")) need[digit] = (need[digit] || 0) + 1;
      for (const [digit, n] of Object.entries(need)) wild -= Math.max(0, n - (have[digit] || 0));
      return wild >= 0;
    };
    if (fits([String(goal)])) return { expression: String(goal), proven: false };
    const operator = operators[0].symbol;
    let best = null;
    for (let x = operator === "+" ? 0 : 1; x <= goal; x++) {
      if (operator === "*" && goal % x) continue;
      const pair = [String(x), String(operator === "+" ? goal - x : goal / x)];
      const cards = pair[0].length + pair[1].length;
      if ((!best || cards < best.cards) && fits(pair)) best = { cards, expression: pair.join(operator) };
    }
    return best ? { expression: best.expression, proven: false } : { expression: null, proven: true };
  }

  // True only when no formula of these cards makes 10 at all (proves_no_ten): the deep search went
  // through everything. Running out of time or room is not a proof. options: timeLimit, slice (raise to hurry).
  async function provesNoTen(items, options = {}) {
    items = [...items];
    if (options.freeRootPi) return false; // √π can always be written once more: never proven
    if (!items.length) return true;
    const digitsOnly = digitsOnlyMake(items, options.target ?? 10);
    if (digitsOnly !== null) return !digitsOnly;
    const { expression, proven } = await deepSearchAsync(items, options);
    return expression === null && proven;
  }

  // ---------- the deep search: every formula the cards allow, computed as the game computes ----------
  // The same dynamic programming over sets of cards (each set: every value it can make, with a formula),
  // but with the game's own numbers and operations (MathOps: roots, any size, too-big-to-compute kept while
  // it may still disappear). Nothing is left out for being big or odd; only when the search itself runs
  // out of room (values or time) does it give up a part, and then it says it did (exhaustive: false).
  // So its answer is one of three: a formula; none, proven (exhaustive); or none found (not proven).
  const DEEP_LIMITS = { values: 1000000, perSet: 500000, bits: 65536 };

  // Values are kept small: a rational one as a Fraction (most are), others as the game's Surd or
  // Unevaluated; each formula as a link to its parts, written out only for the one that is found.
  const asSurd = (value) => (value instanceof Fraction ? Surd.of(value) : value);
  // A set's values: key -> link; the value itself is kept only when it is not a plain fraction (the key of a
  // fraction is the fraction, written n or n/d, and is read back when needed).
  class ValueSet {
    constructor() {
      this.links = new Map();
      this.others = new Map();
    }
    get size() { return this.links.size; }
    has(key) { return this.links.has(key); }
    set(key, value, link) {
      this.links.set(key, link);
      if (!(value instanceof Fraction)) this.others.set(key, value);
    }
    get(key) { return this.links.get(key); }
    value(key) {
      const other = this.others.get(key);
      if (other) return other;
      const slash = key.indexOf("/");
      return slash < 0 ? new Fraction(BigInt(key)) : new Fraction(BigInt(key.slice(0, slash)), BigInt(key.slice(slash + 1)));
    }
    *entries() {
      for (const [key, link] of this.links) yield [this.value(key), link];
    }
  }
  const compact = (value) => (value instanceof Surd && value.isRational() ? value.rational() : value);

  // A value's key: equal values, equal keys.
  const surdKey = (value) => [...value.terms.keys()].sort().map((text) => `${text}:${value.terms.get(text).c}`).join("+");
  function valueKey(value) {
    if (value instanceof Fraction) return value.toString();
    if (value instanceof Unevaluated) return `U${value.form}`;
    if (value instanceof PiRatio) return `Q${surdKey(value.num)}|${surdKey(value.den)}`;
    return surdKey(value);
  }

  // About how many bits the numbers of a value take (too many: the search leaves it out, and says so).
  const fractionBits = (c) => (c.n < 0n ? -c.n : c.n).toString(16).length * 4 + c.d.toString(16).length * 4;
  function valueBits(value) {
    if (value instanceof Fraction) return fractionBits(value);
    if (value instanceof Unevaluated) return 0;
    if (value instanceof PiRatio) return valueBits(value.num) + valueBits(value.den);
    let bits = 0;
    for (const { c } of value.terms.values()) bits += fractionBits(c);
    return bits;
  }

  // A formula from its links: [text] for a number, [kind, part] or [kind, left, right].
  function written(link) {
    const [kind, a, b] = link;
    if (link.length === 1) return kind;
    if (kind === "neg") return `(-${written(a)})`;
    if (kind === "r") return `r(${written(a)})`;
    if (kind === "g") return `g(${written(a)})`;
    if (kind === "dr") return `(${written(a)}/rpi)`; // ÷√π, free (Γ's fight)
    if (kind === "'") return `(${written(a)})'`;
    if (kind.startsWith("!")) return `(${written(a)})${kind}`;
    if (kind === "log") return `log(${written(a)})_(${written(b)})`;
    return `(${written(a)}${kind}${written(b)})`;
  }

  // ÷√π written /rpi when it takes no card (a boss fight's rule): searched as up to FREE_ROOT_PI_USES extra
  // cards that are not in the stack. Then "none" is never a proof (more could be written).
  const FREE_ROOT_PI = "rpi";
  const FREE_ROOT_PI_USES = 4;

  // maxConcat: the most digit cards joined into one number (ちなみに… during play: the permutations of many
  // digits are slow and heavy, and seldom any use); more are left out, and then it is not exhaustive.
  function* deepSearch(items, { deadline, useAll = false, target = 10, lazy = true, limits = DEEP_LIMITS, freeRootPi = false,
                                wildGamma = false, maxConcat = Infinity }) {
    if (freeRootPi) {
      items = [...items, ...Array.from({ length: FREE_ROOT_PI_USES }, (_, i) => ({ id: `rpi${i}`, symbol: FREE_ROOT_PI }))];
    }
    const goal = Fraction.of(target).toString();
    const symbols = items.map((item) => item.symbol);
    const memo = new Map();
    let stored = 0;
    let exhaustive = true;
    let steps = 0;

    function* tick() {
      steps += 1;
      if (steps % 64 === 0 && now() > deadline) throw TIMEOUT;
      if (steps % 50 === 0) yield;
    }

    function keyOf(mask) {
      const picked = [];
      for (let i = 0; i < symbols.length; i++) if (mask & (1 << i)) picked.push(symbols[i]);
      return picked.sort().join("\u0000");
    }

    const digitsOf = (symbol) => (isDigit(symbol) ? [symbol] : symbol === WILD_NUMBER ? [..."0123456789"] : []);
    // The page's cards: π (a number that cannot be joined to digits) and Γ (one-card, like √).
    // (wildGamma, Γ's fight: a wild operator may be Γ too.)
    const operationsOf = (symbol) => (symbol === "Γ" ? ["g"]
      : wildGamma && symbol === WILD_OPERATOR ? [...operatorValues(symbol), "g"] : operatorValues(symbol));

    // One more value for this set (a computation that throws is not a formula the game accepts).
    function add(result, compute, link) {
      let value;
      try {
        value = compact(compute());
      } catch (error) {
        if (error instanceof ExpressionError || error instanceof RangeError) return;
        throw error;
      }
      if (valueBits(value) > limits.bits || result.size >= limits.perSet || stored >= limits.values) {
        exhaustive = false;
        return;
      }
      const key = valueKey(value);
      if (!result.has(key)) {
        result.set(key, value, link);
        stored += 1;
      }
    }

    // Too big to compute here (the game would compute it): left out, and so not exhaustive.
    function tooBig(...values) {
      return values.reduce((sum, value) => sum + valueBits(value), 0) > limits.bits * 2;
    }

    function* solve(mask) {
      const key = keyOf(mask);
      if (memo.has(key)) return memo.get(key);
      yield* tick();
      const indices = [];
      for (let i = 0; i < symbols.length; i++) if (mask & (1 << i)) indices.push(i);
      const result = new ValueSet();
      if (indices.length === 1 && symbols[indices[0]] === "π") add(result, () => MathOps.pi(), ["pi"]);
      // Γ's cards: Γ5 (the number Γ(5)) is written g(5); 半額シール's 1.5 as it is. Neither joins other digits.
      if (indices.length === 1 && /^Γ[0-9]$/.test(symbols[indices[0]])) {
        const digit = symbols[indices[0]][1];
        add(result, () => MathOps.gamma(Surd.of(new Fraction(BigInt(digit)))), [`g(${digit})`]);
      }
      const decimal = indices.length === 1 && /^([0-9]+)\.([0-9]+)$/.exec(symbols[indices[0]]); // 半額シール's
      if (decimal) {
        const scale = 10n ** BigInt(decimal[2].length);
        add(result, () => Surd.of(new Fraction(BigInt(decimal[1]) * scale + BigInt(decimal[2]), scale)), [decimal[0]]);
      }

      // Digit cards side by side make one number (a leading 0 only alone).
      if (indices.length > maxConcat && indices.every((index) => digitsOf(symbols[index]).length)) exhaustive = false;
      else if (indices.every((index) => digitsOf(symbols[index]).length)) {
        const concatenate = function* (remaining, digits) {
          yield* tick();
          if (!remaining.length) {
            add(result, () => new Fraction(BigInt(digits)), [digits]);
            return;
          }
          const tried = new Set();
          for (let offset = 0; offset < remaining.length; offset++) {
            const index = remaining[offset];
            if (tried.has(symbols[index])) continue;
            tried.add(symbols[index]);
            const rest = [...remaining.slice(0, offset), ...remaining.slice(offset + 1)];
            for (const digit of digitsOf(symbols[index])) {
              if (!digits && digit === "0" && rest.length) continue;
              yield* concatenate(rest, digits + digit);
            }
          }
        };
        yield* concatenate(indices, "");
      }

      // Γ's fight: the value of the rest divided by √π, free (/rpi). One of the free ÷√π (the first in this
      // set; they are all alike) does it.
      const rootPiIndex = indices.find((index) => symbols[index] === FREE_ROOT_PI);
      if (rootPiIndex !== undefined && indices.length > 1) {
        const rest = mask ^ (1 << rootPiIndex);
        const inner = memo.get(keyOf(rest)) ?? (yield* solve(rest));
        const rootPi = MathOps.root(MathOps.pi());
        for (const entry of [...inner.entries()]) {
          yield* tick();
          add(result, () => MathOps.multiply("/", asSurd(entry[0]), rootPi), ["dr", entry[1]]);
        }
      }

      for (const opIndex of indices) {
        const operations = operationsOf(symbols[opIndex]);
        if (!operations.length) continue;
        const remaining = mask ^ (1 << opIndex);
        if (!remaining) continue;

        // One-card operations around the value of the rest: -x, √x, x!, x'.
        if (operations.some((operation) => ["-", "r", "!", "'", "g"].includes(operation))) {
          const inner = memo.get(keyOf(remaining)) ?? (yield* solve(remaining));
          for (const entry of [...inner.entries()]) {
            yield* tick();
            const value = asSurd(entry[0]);
            const link = entry[1];
            if (operations.includes("-")) add(result, () => MathOps.negate(value), ["neg", link]);
            if (operations.includes("r")) add(result, () => MathOps.root(value), ["r", link]);
            if (operations.includes("!")) {
              if (tooBig(value)) exhaustive = false;
              else add(result, () => MathOps.factorial(value, 1n, lazy), ["!", link]);
            }
            if (operations.includes("'")) add(result, () => MathOps.prime(value), ["'", link]);
            if (operations.includes("g")) add(result, () => MathOps.gamma(value), ["g", link]);
          }
        }

        // k-fold factorials: this "!" card and the next k−1 cards that can be "!" (higher places only).
        if (operations.includes("!")) {
          const bangs = indices.filter((index) => index > opIndex && operationsOf(symbols[index]).includes("!"));
          for (let order = 2; order <= bangs.length + 1; order++) {
            const group = bangs.slice(0, order - 1);
            const rest = group.reduce((left, index) => left ^ (1 << index), remaining);
            if (!rest) continue;
            const inner = memo.get(keyOf(rest)) ?? (yield* solve(rest));
            for (const entry of [...inner.entries()]) {
              yield* tick();
              const value = asSurd(entry[0]);
              add(result, () => MathOps.factorial(value, BigInt(order), lazy), ["!".repeat(order), entry[1]]);
            }
          }
        }

        // Two-sided operations: the other cards split in two around this one.
        const binary = operations.filter((operation) => ["+", "-", "*", "/", "^", "log"].includes(operation));
        if (!binary.length) continue;
        let leftMask = (remaining - 1) & remaining;
        while (leftMask) {
          const rightMask = remaining ^ leftMask;
          if (rightMask) {
            const leftValues = memo.get(keyOf(leftMask)) ?? (yield* solve(leftMask));
            const rightValues = memo.get(keyOf(rightMask)) ?? (yield* solve(rightMask));
            const rights = [...rightValues.entries()];
            for (const [leftRaw, leftLink] of leftValues.entries()) {
              const left = asSurd(leftRaw);
              for (const [rightRaw, rightLink] of rights) {
                yield* tick();
                const right = asSurd(rightRaw);
                for (const operation of binary) {
                  if (operation === "+" || operation === "-") {
                    add(result, () => MathOps.add(operation, left, right), [operation, leftLink, rightLink]);
                  } else if (operation === "*" || operation === "/") {
                    if (operation === "*" && tooBig(left, right)) exhaustive = false;
                    else add(result, () => MathOps.multiply(operation, left, right), [operation, leftLink, rightLink]);
                  } else if (operation === "^") {
                    const exponent = rightRaw instanceof Fraction ? rightRaw : null;
                    const size = exponent && exponent.isInteger() ? (exponent.n < 0n ? -exponent.n : exponent.n) : 0n;
                    if (size && size <= 100n && valueBits(leftRaw) * Number(size) > limits.bits * 2) {
                      exhaustive = false; // the game computes it; here it would take too long
                    } else {
                      add(result, () => MathOps.power(left, right, lazy), ["^", leftLink, rightLink]);
                    }
                  } else {
                    add(result, () => MathOps.log(left, right), ["log", leftLink, rightLink]);
                  }
                }
              }
            }
          }
          leftMask = (leftMask - 1) & remaining;
        }
      }

      memo.set(key, result);
      return result;
    }

    // Prefer a formula that uses fewer cards. Each one found is read again by the game, to be sure.
    // With free √π, "every card" means every card of the stack, with any number of the free ones.
    const real = freeRootPi ? items.length - FREE_ROOT_PI_USES : items.length;
    const masks = function* () {
      if (useAll) {
        for (let free = 0; free <= items.length - real; free++) yield ((1 << (real + free)) - 1);
        return;
      }
      for (let size = 1; size <= items.length; size++) {
        for (const selected of combinations(items.length, size)) yield selected.reduce((sum, index) => sum | (1 << index), 0);
      }
    };
    for (const mask of masks()) {
      {
        const values = memo.get(keyOf(mask)) ?? (yield* solve(mask));
        const found = values.get(goal);
        if (found) {
          const text = written(found);
          const expression = text.startsWith("(") && text.endsWith(")") ? text.slice(1, -1) : text;
          try {
            if (evaluate(expression, { lazy }).equals(target)) {
              if (freeRootPi) checkRootPi(expression); // Γ's fight: √π only to take away a half-integer's √π
              return { expression, exhaustive };
            }
          } catch (error) {
            if (!(error instanceof ExpressionError)) throw error;
          }
          exhaustive = false; // should not happen: the search and the game disagree
        }
      }
    }
    return { expression: null, exhaustive: exhaustive && !freeRootPi };
  }

  // The deep search a slice at a time: resolves { expression, proven } — expression null and proven true
  // when no formula can make the number at all; proven false when it ran out of time or room.
  function deepSearchAsync(items, options = {}) {
    const { timeLimit = 5, useAll = false, target = 10, lazy = true, limits = DEEP_LIMITS, freeRootPi = false, wildGamma = false,
            maxConcat = Infinity } = options;
    if (options.slice === undefined) options.slice = 12;
    items = [...items];
    if (!freeRootPi && !items.length) return Promise.resolve({ expression: null, proven: true });
    if (!freeRootPi && digitsOnlyMake(items, target) === false) return Promise.resolve({ expression: null, proven: true });
    const run = deepSearch(items, { deadline: now() + timeLimit * 1000, useAll, target, lazy, limits, freeRootPi, wildGamma, maxConcat });
    return new Promise((resolve, reject) => {
      const work = () => {
        if (options.cancelled && options.cancelled()) return resolve({ expression: null, proven: false, cancelled: true });
        const until = now() + options.slice;
        try {
          while (now() < until) {
            const step = run.next();
            if (step.done) return resolve({ expression: step.value.expression, proven: step.value.expression === null && step.value.exhaustive });
          }
        } catch (error) {
          if (error === TIMEOUT) return resolve({ expression: null, proven: false });
          return reject(error);
        }
        setTimeout(work, 0);
      };
      work();
    });
  }

  // The same at once (for tests and small stacks).
  function deepSearchNow(items, options = {}) {
    const { timeLimit = 5, useAll = false, target = 10, lazy = true, limits = DEEP_LIMITS, freeRootPi = false, wildGamma = false,
            maxConcat = Infinity } = options;
    if (!freeRootPi && (!items.length || digitsOnlyMake(items, target) === false)) return { expression: null, proven: true };
    const run = deepSearch([...items], { deadline: now() + timeLimit * 1000, useAll, target, lazy, limits, freeRootPi, wildGamma, maxConcat });
    try {
      for (;;) {
        const step = run.next();
        if (step.done) return { expression: step.value.expression, proven: step.value.expression === null && step.value.exhaustive };
      }
    } catch (error) {
      if (error !== TIMEOUT) throw error;
      return { expression: null, proven: false };
    }
  }

  return { findTenExpression, findTenExpressionAsync, provesNoTen, digitsOnlyAnswer, singleOperatorAnswer, MAX_CONCATENATED_DIGITS,
           deepSearchAsync, deepSearchNow, DEEP_LIMITS, FREE_ROOT_PI_USES };
});
