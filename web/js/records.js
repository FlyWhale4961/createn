// CreaTEN: the 記録 page's text (statistics_lines, format_record... in createn.py).
(function (root, factory) {
  const deps = typeof require === "function" ? require("./game.js") : root.CreaTEN;
  const api = factory(deps);
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CreaTEN = Object.assign(root.CreaTEN || {}, api);
})(typeof self !== "undefined" ? self : this, function (deps) {
  "use strict";
  const { DIFFICULTIES, DIFFICULTY_BY_KEY, SHOP_CATALOG } = deps;

  const ART_AWARD_TITLES = ["プリミティブ！", "演算たくさん！", "四則混合演算！！", "算数ではなく数学！",
    "在庫処理の鬼！", "ダイナミック！", "コンボ！", "All Clear！"];
  const REASON_TEXT = { clear: "クリア", timeout: "時間切れ", zero: "0除算", give_up: "ギブアップ", stack: "スタック超過" };

  // The fixed award titles, then the ○○愛好家！ / ○，総出動！ ones that occurred (result_art_award_titles).
  function resultArtAwardTitles(...counts) {
    const titles = [...ART_AWARD_TITLES];
    const dynamic = [...new Set(counts.flatMap((c) => Object.keys(c))
      .filter((title) => title.endsWith("愛好家！") || title.endsWith("総出動！")))].sort(codePointOrder);
    titles.push(...dynamic.filter((title) => !titles.includes(title)));
    return titles;
  }

  // Python's sort order for strings (by code point).
  function codePointOrder(a, b) {
    const x = [...a].map((c) => c.codePointAt(0));
    const y = [...b].map((c) => c.codePointAt(0));
    for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] - y[i];
    return x.length - y.length;
  }

  const difficultyName = (key) => (DIFFICULTY_BY_KEY[key] || DIFFICULTY_BY_KEY.hard).name;

  function formatRecord(entry) {
    const when = (entry.time || "").slice(0, 16).replace("T", " ");
    let end = entry.cleared ? "クリア" : REASON_TEXT[entry.reason] || "";
    if (entry.cleared && entry.clear_score !== null && entry.clear_score !== undefined) end = `${entry.clear_score}ドロー目でクリア`;
    const commands = entry.commands && entry.commands.length ? `［${entry.commands.join(",")}］` : "";
    return `${when}  ${difficultyName(entry.difficulty)}${commands}  ${end}  ドロー${entry.score || 0}回・`
      + `10作成${entry.makes || 0}回・累計${entry.total || 0}P`;
  }

  function formatDuration(seconds) {
    const minutes = Math.floor(seconds / 60);
    return minutes >= 60 ? `${Math.floor(minutes / 60)}時間${minutes % 60}分` : `${minutes}分${Math.floor(seconds % 60)}秒`;
  }

  // a / b to one decimal place, rounded as Python's format(…, ".1f") does (half to even).
  function averageText(a, b) {
    const tenths = Math.floor((a * 10) / b);
    const rest = a * 10 - tenths * b;
    const rounded = 2 * rest > b || (2 * rest === b && tenths % 2 === 1) ? tenths + 1 : tenths;
    return `${Math.floor(rounded / 10)}.${rounded % 10}`;
  }

  // summary: { stats, plays, items_used } of the profile. Lines are [kind, text]:
  // kind "section", "line", "formula" or "note".
  function statisticsLines(summary) {
    const stats = summary.stats;
    const lines = [];
    lines.push(["section", "統計"]);
    lines.push(["line", `合計プレイ回数 ${summary.plays}回　合計プレイ時間 ${formatDuration(stats.seconds)}`]);
    lines.push(["line", `クリア ${stats.clears}回　10を作った回数 合計${stats.makes}回　獲得ポイント 合計${stats.points}P`]);
    const ends = ["stack", "timeout", "zero", "give_up", "clear"].map((key) => `${REASON_TEXT[key]} ${stats.reasons[key] || 0}`);
    lines.push(["line", "終わり方　" + ends.join(" / ")]);
    lines.push(["section", "難易度別（裏コマンドなし）"]);
    for (const difficulty of DIFFICULTIES) {
      const per = stats.by_difficulty[difficulty.key];
      if (!per || !per.games) {
        lines.push(["line", `${difficulty.name}　まだ記録がありません`]);
        continue;
      }
      lines.push(["line", `${difficulty.name}　${per.games}回・平均ドロー${averageText(per.draws, per.games)}回`
        + `（最高${per.max_draws}回）・平均10作成${averageText(per.makes, per.games)}回・クリア${per.clears}回`]);
    }
    lines.push(["section", "芸術点の合計回数"]);
    const titles = resultArtAwardTitles(stats.awards);
    lines.push(["line", titles.map((title) => `${title} ${stats.awards[title] || 0}`).join("　")]);
    lines.push(["section", "最も芸術的だった式"]);
    const best = stats.best_formula;
    if (best) {
      lines.push(["formula", `${best.expression} = 10`]);
      lines.push(["note", `${best.awards.join(" / ") || "芸術点なし"}（消費スタック${best.consumed}個・`
        + `${difficultyName(best.difficulty)}・${best.time.slice(0, 10)}）`]);
    } else {
      lines.push(["note", "まだ10を作っていません"]);
    }
    lines.push(["section", "よく使ったアイテム"]);
    const names = Object.fromEntries(SHOP_CATALOG.map((entry) => [entry.key, entry.name]));
    const used = Object.entries(summary.items_used).sort((a, b) => b[1] - a[1]).slice(0, 5);
    lines.push(["line", used.map(([key, count]) => `${names[key] || key} ${count}回`).join("　") || "まだありません"]);
    return lines;
  }

  return { ART_AWARD_TITLES, REASON_TEXT, resultArtAwardTitles, formatRecord, formatDuration, statisticsLines };
});
