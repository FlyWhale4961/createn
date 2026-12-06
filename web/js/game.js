// CreaTEN: the rules of one game (a port of Make10Game in createn.py, without the shop and items yet).
(function (root, factory) {
  const deps = typeof require === "function" ? require("./expression.js") : root.CreaTEN;
  const api = factory(deps);
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CreaTEN = Object.assign(root.CreaTEN || {}, api);
})(typeof self !== "undefined" ? self : this, function (deps) {
  "use strict";
  const { checkFormula, consumedSymbols, ExpressionError, WILD_NUMBER } = deps;

  const BASE_DRAW_POOL = [..."0123456789+-*/"];
  const HACKING_DRAW_POOL = [...BASE_DRAW_POOL, "^", "!", "√", "log", "'"];
  const MAKE_TIME_BONUS = 5; // seconds added for every 10, on every difficulty
  const ALL_CLEAR = "All Clear！";

  // The same table as DIFFICULTIES in createn.py.
  const DIFFICULTIES = [
    { key: "easy", name: "イージー", stackLimit: 14, thinkingTime: 40, timeCap: 120, drawBonus: 8,
      operatorShare: 0.33, pool: BASE_DRAW_POOL, mathAward: 1, specialShare: null, music: "createn.mp3" },
    { key: "normal", name: "ノーマル", stackLimit: 12, thinkingTime: 30, timeCap: 90, drawBonus: 6,
      operatorShare: 0.33, pool: BASE_DRAW_POOL, mathAward: 1, specialShare: null, music: "createn.mp3" },
    { key: "hard", name: "ハード", stackLimit: 10, thinkingTime: 20, timeCap: 60, drawBonus: 5,
      operatorShare: null, pool: BASE_DRAW_POOL, mathAward: 1, specialShare: null, music: "createn.mp3" },
    { key: "mathematics", name: "マスマティクス", stackLimit: 8, thinkingTime: 15, timeCap: 45, drawBonus: 4,
      operatorShare: 0.3, pool: HACKING_DRAW_POOL, mathAward: 3, specialShare: 0.15,
      music: "Vision_loop.mp3", intro: "Vision_intro.mp3" },
  ];
  const DIFFICULTY_BY_KEY = Object.fromEntries(DIFFICULTIES.map((d) => [d.key, d]));

  const isDigit = (symbol) => symbol.length === 1 && symbol >= "0" && symbol <= "9";
  const ART_OPERATORS = ["+", "-", "*", "/", "^", "!", "r", "log", "'"];

  // The main timer, kept as a deadline. It never holds more than the difficulty's cap,
  // and it can be paused (while a finished 10 is being shown).
  class Clock {
    constructor(seconds, cap, now) {
      this.cap = cap;
      this.deadline = now + Math.min(seconds, cap) * 1000;
      this.pausedAt = null;
    }
    remaining(now) {
      const at = this.pausedAt ?? now;
      return Math.max(0, (this.deadline - at) / 1000);
    }
    add(seconds, now) {
      const at = this.pausedAt ?? now;
      const before = this.remaining(now);
      const after = Math.min(before + seconds, this.cap);
      this.deadline = at + after * 1000;
      return after - before; // what was really added after the cap
    }
    pause(now) {
      if (this.pausedAt === null) this.pausedAt = now;
    }
    resume(now) {
      if (this.pausedAt !== null) {
        this.deadline += now - this.pausedAt;
        this.pausedAt = null;
      }
    }
  }

  class Game {
    constructor({ difficulty = "hard", random = Math.random } = {}) {
      this.difficulty = DIFFICULTY_BY_KEY[difficulty] || DIFFICULTY_BY_KEY.hard;
      this.random = random;
      this.limit = this.difficulty.stackLimit;
      this.stack = [];
      this.nextId = 1;
      this.score = 0; // draws so far
      this.makes = 0;
      this.points = 0;
      this.totalPoints = 0;
      this.artAwardCounts = {};
      this.lastAwards = [];
      this.comboCount = 0;
      this.drawsSinceMake = 0;
      this.comboWindow = 2;
      this.over = null; // "stack" | "zero" | "timeout" | "give_up" once the game has ended
      this.highlight = null; // { expression, awards, consumed }: the most artistic 10
    }

    get gameOver() {
      return this.over !== null;
    }

    choice(list) {
      return list[Math.floor(this.random() * list.length)];
    }

    pickOperator(operators) {
      const share = this.difficulty.specialShare;
      if (share === null) return this.choice(operators);
      const basic = operators.filter((s) => BASE_DRAW_POOL.includes(s));
      const special = operators.filter((s) => !BASE_DRAW_POOL.includes(s));
      if (!basic.length || !special.length) return this.choice(operators);
      return this.choice(this.random() < share ? special : basic);
    }

    pickSymbol() {
      const pool = this.difficulty.pool;
      const share = this.difficulty.operatorShare;
      if (share === null) return this.choice(pool);
      const operators = pool.filter((s) => !isDigit(s));
      const digits = pool.filter(isDigit);
      return this.random() < share ? this.pickOperator(operators) : this.choice(digits);
    }

    draw() {
      if (this.gameOver) throw new Error("ゲームはすでに終了しています。");
      const card = { id: this.nextId++, symbol: this.pickSymbol() };
      this.stack.push(card);
      this.score += 1;
      this.drawsSinceMake += 1;
      if (this.drawsSinceMake >= this.comboWindow) this.comboCount = 0;
      if (this.stack.length > this.limit) this.over = "stack";
      return card;
    }

    // Make 10. Throws ExpressionError; a fatal one ends the game.
    // prefer: ids of the cards the player clicked (see matchCards).
    submit(formula, prefer = null) {
      let checked;
      try {
        checked = checkFormula(this.stack, formula, { prefer });
      } catch (error) {
        if (error instanceof ExpressionError && error.fatal) this.over = "zero";
        throw error;
      }
      const usedIds = new Set(checked.used.map((card) => card.id));
      this.stack = this.stack.filter((card) => !usedIds.has(card.id));
      this.makes += 1;
      this.lastAwards = this.artAwards(checked.source, checked.used, checked.inventoryProcessing);
      const earned = 1 + this.lastAwards.reduce((sum, [, points]) => sum + points, 0);
      this.points += earned;
      this.totalPoints += earned;
      for (const [title] of this.lastAwards) this.artAwardCounts[title] = (this.artAwardCounts[title] || 0) + 1;
      const highlightAwards = this.lastAwards.map(([title]) => title).filter((title) => title !== "コンボ！");
      const candidate = { expression: checked.source, awards: highlightAwards, consumed: checked.used.length };
      if (!this.highlight || rank(candidate) > rank(this.highlight)) this.highlight = candidate;
      return { used: checked.used, source: checked.source, earned };
    }

    // The 芸術点 of a 10 just made (Make10Game._award_art_points).
    artAwards(source, used, inventoryProcessing) {
      const awards = [];
      const consumed = consumedSymbols(source);
      const operators = consumed.filter((s) => ART_OPERATORS.includes(s));
      if (source === "10") awards.push(["プリミティブ！", 1]);
      if (operators.length >= 3) awards.push(["演算たくさん！", 1]);
      if (["+", "-", "*", "/"].every((s) => operators.includes(s))) awards.push(["四則混合演算！！", 3]);
      for (const operator of new Set(operators)) {
        if (operators.filter((s) => s === operator).length >= 3) {
          awards.push([`${operator === "r" ? "√" : operator}愛好家！`, 2]);
        }
      }
      const digits = consumed.filter(isDigit);
      for (const digit of new Set(digits)) {
        if (digits.filter((s) => s === digit).length >= 4) awards.push([`${digit}，総出動！`, 2]);
      }
      if (/[\^!r']/.test(source) || source.includes("log")) awards.push(["算数ではなく数学！", this.difficulty.mathAward]);
      if (inventoryProcessing) awards.push(["在庫処理の鬼！", 1]);
      if (/\d{3,}/.test(source)) awards.push(["ダイナミック！", 1]);
      if (this.comboCount > 0 && this.drawsSinceMake < this.comboWindow) {
        this.comboCount += 1;
        awards.push(["コンボ！", this.comboCount - 1]);
      } else {
        this.comboCount = 1;
      }
      this.drawsSinceMake = 0;
      if (used.length && !this.stack.length) awards.push([ALL_CLEAR, 2]);
      // All Clear always comes last.
      return [...awards.filter(([t]) => t !== ALL_CLEAR), ...awards.filter(([t]) => t === ALL_CLEAR)];
    }

    // The cards a formula would use and the symbols it lacks (for colouring cards while typing).
    preview(formula, prefer = null) {
      return deps.matchCards(this.stack, formula.split(" ").join(""), prefer);
    }
  }

  // More kinds of awards first, then more cards used (Highlight.rank).
  function rank(highlight) {
    return highlight.awards.length * 1000 + highlight.consumed;
  }

  return { Game, Clock, DIFFICULTIES, DIFFICULTY_BY_KEY, MAKE_TIME_BONUS, BASE_DRAW_POOL, HACKING_DRAW_POOL, WILD_NUMBER };
});
