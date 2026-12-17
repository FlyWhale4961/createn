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
  const { Fraction, isqrt, exactLog, ExpressionError, WILD_NUMBER, WILD_OPERATOR } = deps;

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
      if (steps % 300 === 0) yield;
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
        const concatenate = (remaining, digits) => {
          steps += 1;
          if (steps % 64 === 0 && now() > deadline) throw TIMEOUT;
          if (!remaining.length) {
            add(result, new Fraction(BigInt(digits)), digits);
            return;
          }
          if (result.size >= 2000) return; // bounded when several wild digits are present
          const tried = new Set(); // identical cards in the same place give the same number
          remaining.forEach((itemIndex, offset) => {
            if (tried.has(symbols[itemIndex])) return;
            tried.add(symbols[itemIndex]);
            const rest = [...remaining.slice(0, offset), ...remaining.slice(offset + 1)];
            for (const [value] of digitValues(symbols[itemIndex])) {
              const digit = value.n.toString();
              if (!digits && digit === "0" && rest.length) continue;
              concatenate(rest, digits + digit);
            }
          });
        };
        concatenate(indices, "");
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

  // True only when the search finished and found no way to make 10 (proves_no_ten).
  // Without any operator card the only possible formula is one number, so 10 needs a 1 and a 0
  // (or wild digits) on two different cards. options as findTenExpressionAsync (slice can hurry it).
  async function provesNoTen(items, options = {}) {
    items = [...items];
    if (!items.length) return true;
    const digitLike = (item) => (item.symbol.length === 1 && item.symbol >= "0" && item.symbol <= "9")
      || item.symbol === WILD_NUMBER;
    if (items.every(digitLike)) {
      const ones = items.filter((item) => item.symbol === "1" || item.symbol === WILD_NUMBER);
      const zeros = items.filter((item) => item.symbol === "0" || item.symbol === WILD_NUMBER);
      return !ones.some((one) => zeros.some((zero) => one !== zero));
    }
    try {
      options.raiseOnTimeout = true; // the same object, so a caller can still raise its slice to hurry
      return (await findTenExpressionAsync(items, options)) === null;
    } catch (error) {
      if (error.message === "timeout") return false;
      throw error;
    }
  }

  return { findTenExpression, findTenExpressionAsync, provesNoTen, MAX_CONCATENATED_DIGITS };
});
