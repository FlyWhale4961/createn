// CreaTEN: exact fractions with BigInt (the browser counterpart of Python's fractions.Fraction).
// Ordinary JavaScript numbers lose precision (0.1 + 0.2 !== 0.3), so every calculation in the
// game uses these instead.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CreaTEN = Object.assign(root.CreaTEN || {}, api);
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const abs = (n) => (n < 0n ? -n : n);

  function gcd(a, b) {
    a = abs(a);
    b = abs(b);
    while (b) [a, b] = [b, a % b];
    return a;
  }

  function bitLength(n) {
    return n === 0n ? 0 : abs(n).toString(2).length;
  }

  // floor(sqrt(n)) for n >= 0
  function isqrt(n) {
    if (n < 0n) throw new RangeError("negative");
    if (n < 2n) return n;
    let x = 1n << BigInt(Math.ceil(bitLength(n) / 2));
    for (;;) {
      const y = (x + n / x) >> 1n;
      if (y >= x) return x;
      x = y;
    }
  }

  class Fraction {
    constructor(numerator, denominator = 1n) {
      let n = BigInt(numerator);
      let d = BigInt(denominator);
      if (d === 0n) throw new RangeError("division by zero");
      if (d < 0n) {
        n = -n;
        d = -d;
      }
      const g = gcd(n, d) || 1n;
      this.n = n / g;
      this.d = d / g;
      Object.freeze(this);
    }

    static of(value) {
      return value instanceof Fraction ? value : new Fraction(value);
    }

    add(other) {
      other = Fraction.of(other);
      return new Fraction(this.n * other.d + other.n * this.d, this.d * other.d);
    }

    sub(other) {
      other = Fraction.of(other);
      return new Fraction(this.n * other.d - other.n * this.d, this.d * other.d);
    }

    mul(other) {
      other = Fraction.of(other);
      return new Fraction(this.n * other.n, this.d * other.d);
    }

    div(other) {
      other = Fraction.of(other);
      if (other.n === 0n) throw new RangeError("division by zero");
      return new Fraction(this.n * other.d, this.d * other.n);
    }

    neg() {
      return new Fraction(-this.n, this.d);
    }

    // Integer powers, negative ones included (like Fraction ** int in Python).
    pow(exponent) {
      const k = BigInt(exponent);
      if (k >= 0n) return new Fraction(this.n ** k, this.d ** k);
      if (this.n === 0n) throw new RangeError("division by zero");
      return new Fraction(this.d ** -k, this.n ** -k);
    }

    cmp(other) {
      other = Fraction.of(other);
      const left = this.n * other.d;
      const right = other.n * this.d;
      return left < right ? -1 : left > right ? 1 : 0;
    }

    equals(other) {
      return this.cmp(other) === 0;
    }

    isInteger() {
      return this.d === 1n;
    }

    isZero() {
      return this.n === 0n;
    }

    // A close float, also for numbers too big or small for Number(n) / Number(d);
    // Infinity or 0 when the value itself is out of the float range (Python raises there).
    toNumber() {
      if (this.n === 0n) return 0;
      const sign = this.n < 0n ? -1 : 1;
      const a = abs(this.n);
      const shift = bitLength(a) - bitLength(this.d) - 60;
      let value;
      if (shift >= 0) value = Number(a / (this.d << BigInt(shift))) * 2 ** shift;
      else value = Number((a << BigInt(-shift)) / this.d) / 2 ** -shift;
      return sign * value;
    }

    // The way the game shows a result: "7", "-3", "7/2" (Python's format_fraction).
    toString() {
      return this.d === 1n ? this.n.toString() : `${this.n}/${this.d}`;
    }
  }

  // Python's format(x, ".<precision>g") for a finite float.
  function formatGeneral(x, precision) {
    if (x === 0) return Object.is(x, -0) ? "-0" : "0";
    const strip = (text) => (text.includes(".") ? text.replace(/0+$/, "").replace(/\.$/, "") : text);
    const [mantissa, power] = x.toExponential(precision - 1).split("e");
    const exponent = Number(power);
    if (exponent < -4 || exponent >= precision) {
      return `${strip(mantissa)}e${exponent < 0 ? "-" : "+"}${String(Math.abs(exponent)).padStart(2, "0")}`;
    }
    return strip(x.toFixed(Math.max(0, precision - 1 - exponent)));
  }

  return { Fraction, gcd, isqrt, bitLength, formatGeneral };
});
