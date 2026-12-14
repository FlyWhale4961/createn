"""Achievements for CreaTEN: definitions, the saved profile, and the tracker.

The game does not check achievements itself. It reports what happened (an item was
used, a purchase, a shop at the moment of game over, the end of a game...) to the
tracker, which decides what is unlocked and saves the profile at once, so nothing is
lost if the window is closed or the program is killed.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import sys
import threading
from dataclasses import dataclass, replace
from datetime import datetime
from pathlib import Path

PROFILE_VERSION = 1
RARITIES = ("C", "B", "A", "S", "SS")
PLAY_MILESTONES = ((10, "C"), (20, "B"), (50, "A"), (100, "S"), (1000, "SS"))
# ［スピード］ scores: スピードの師・王・神 (スピードモード is in the browser version for now).
SPEED_SCORES = ((100, "スピードの師", "B"), (150, "スピードの王", "A"), (200, "スピードの神", "S"))
SERIOUS_POINTS = 100  # 今から本気出す
SURPRISE_TEN = "5!!!"  # びっくりするほど5: 5!!! = 5×2
# そうさせてもらってます: 0^0 (taken as 1) written as such: neither number part of a longer one, nor the 0 after ^
# carrying on into !, ' or more digits (0^0! is 0^1). Either 0 may stand in its own parentheses.
ZERO_POWER_ZERO = re.compile(r"(?<![0-9.])(?:0|\(0\))\^(?:0|\(0\))(?![0-9.!'])")
# 天衣無縫: no pass, this many points, this many kinds of 芸術点 (コンボ！ aside) and this many in all.
FLAWLESS_POINTS, FLAWLESS_KINDS, FLAWLESS_AWARDS = 200, 5, 10
NEURON_MAKES = 50  # 迸るニューロン: this many 10s in one play
CLEAR_RARITY = {"easy": "B", "normal": "A", "hard": "S", "mathematics": "SS"}
MASTER_DIFFICULTIES = ("hard", "mathematics")
HISTORY_LIMIT = 200
BEST_FIELDS = (("score", "ドロー回数"), ("makes", "10を作った回数"), ("total", "累計ポイント"))
DIGIT_WILD = "ワイルド数字"


@dataclass(frozen=True)
class Achievement:
    key: str
    name: str
    rarity: str
    condition: str
    reward: str = ""  # what unlocking it opens up, if anything
    hint: str = ""    # set for a hidden achievement: shown instead of the condition until it is unlocked

    @property
    def hidden(self) -> bool:
        return bool(self.hint)


MATHEMATICS_REWARD = "難易度「マスマティクス」が解禁される"
# achievement key -> (the hidden command it reveals, what the command does)
COMMAND_REWARDS = {
    "all_operators": ("operator", "演算子がすべてワイルドになる"),
    "speed_clear": ("number", "数字がすべてワイルドになる"),
    "time_free": ("time", "制限時間がなくなる"),
}
HIDDEN_COMMAND_REWARD = "裏コマンドがひとつ判明する"  # shown until the achievement is unlocked
QUIZ_REWARD = "一問一答の問題が1問解禁される"
# The achievements that open a 一問一答 problem (createn.QUIZ_PROBLEMS; a test keeps the two in step).
QUIZ_REWARD_KEYS = frozenset({
    "use_power_operator", "use_factorial_operator", "use_root_operator", "use_log_operator", "use_prime_operator",
    "fatal_error", "math_user", "minor", "major", "even_bet", "odd_bet", "game_clear_easy", "super_dynamic",
    "game_clear_normal", "operator_feast", "game_clear_hard", "flower_colors", "game_clear_mathematics",
})


def command_reward(key: str, unlocked_in_order) -> str:
    """Show the effect of this achievement's command once it is unlocked."""
    if key not in unlocked_in_order:
        return HIDDEN_COMMAND_REWARD
    command, effect = COMMAND_REWARDS[key]
    return f"裏コマンド「{command}」が判明：メニューで入力すると、{effect}。"


def present(achievement: "Achievement", unlocked_in_order) -> "Achievement":
    """The achievement as shown to the player.

    A hidden achievement shows its hint until it is unlocked, and its condition from then on.
    Command rewards are filled in from what is known.
    """
    if achievement.hidden and achievement.key not in unlocked_in_order:
        achievement = replace(achievement, condition="ヒント：" + achievement.hint)
    if achievement.key not in COMMAND_REWARDS:
        return achievement
    return replace(achievement, reward=command_reward(achievement.key, list(unlocked_in_order)))
SPECIAL_OPERATORS = {"^": "^", "!": "!", "√": "√", "r": "√", "log": "log", "'": "'"}  # symbol -> its kind
DIGIT_SETS = {  # achievement key -> the only digits a formula may use (four or more of them)
    "minor": frozenset("01234"),
    "major": frozenset("56789"),
    "even_bet": frozenset("02468"),
    "odd_bet": frozenset("13579"),
}


def build_achievements(catalog, difficulties=()) -> tuple[Achievement, ...]:
    """Every achievement, in the order the list shows them.

    `catalog` is the shop catalog; `difficulties` gives one ゲームクリア per difficulty.
    """
    clears = [Achievement(f"game_clear_{d.key}", f"ゲームクリア_{d.name}", CLEAR_RARITY.get(d.key, "S"),
                          f"難易度{d.name}で、解き放たれた数字・演算子を同じプレイ内で両方購入する",
                          MATHEMATICS_REWARD if d.key == "hard" else "")
              for d in difficulties]
    fixed = [
        Achievement("tutorial", "はじめの一歩", "C", "チュートリアルを最後までクリアする"),
        Achievement("operator_feast", "演算盛りだくさん！", "A", "演算子を5個以上使って10を作る"),
        Achievement("flower_colors", "花の色は...", "S", "1から9までの数字を順番に1回ずつ使って10を作る"),
        Achievement("forgot_purchase", "買い忘れ", "B", "ショップを出てからドロー1回以内に、再びショップに入る"),
        Achievement("early_cancel", "早期解約", "B", "効果が残っているVIP会員証をショップで交換に出す"),
        Achievement("no_responsibility", "責任は取れません", "B", "セーフティーネットをショップで交換に出す"),
        Achievement("literal_ten", "make「10」", "C", "1と0のカードだけで10を作る"),
        Achievement("small_bags", "小は大を兼ねる", "A", "1プレイ中に小型バッグを3回以上購入する"),
        Achievement("pushed_out", "決まり手「押し出し」", "B", "アイテムの使用でスタックが上限を超え、ゲームオーバーになる"),
        Achievement("come_again", "またのお越しを", "C", "ショップでアイテムを購入する"),
        Achievement("triple_parfait", "3連パフェ", "A", "1プレイ中に「All Clear！」を3回達成する"),
        Achievement("only_operator", "呼んだ？", "B", "数字だけのスタックの最後の空き枠に、通常ドローで演算子を引く"),
        Achievement("fatal_error", "fatal error", "C", "0除算を行う"),
        Achievement("zero_power_zero", "そうさせてもらってます", "A", "0^0を用いて10を作る"),
        Achievement("stock_sweep", "在庫一掃！", "A", "スタックのカードを10個以上使って10を作る"),
        Achievement("copy_paste", "コピー&ペースト", "B", "同じ式で2回連続して10を作る"),
        Achievement("make100", "make100", "S", "クリア前に、1プレイ中に10を100回作る"),
        Achievement("all_digits", "計算できない", "B",
                    "スタックが上限まで数字で埋まった状態でゲームオーバーになる"),
        Achievement("all_operators", "四則演算（数字抜き）", "SS",
                    "スタックが上限まで演算子で埋まった状態でゲームオーバーになる", HIDDEN_COMMAND_REWARD),
        Achievement("narrow_escape", "首の皮一枚", "S",
                    "何も買わなければゲームオーバーになるショップで、ゲームオーバーを免れる"),
        *clears,
        Achievement("game_master", "ミニマリスト", "SS",
                    "難易度ハード以上で、アイテムを一切購入せずに総獲得ポイント50Pに到達する"),
        Achievement("fake_clear", "ゲームクリア...？", "SS",
                    "解き放たれた数字・演算子を購入せず、数字と演算子のワイルド化率を100%にする"),
        Achievement("coincidence", "なんという偶然！", "S",
                    "ビックリ箱からビックリ箱を出現させる"),
        Achievement("hopeless", "どうしようもないよね", "B",
                    "10を作れる組み合わせが一つもないまま、スタックが満杯になる"),
        Achievement("math_user", "数学の使い手？", "B",
                    "特殊演算子（^ ! √ log '）を2種類以上使って10を作る"),
        Achievement("fighter", "気分は格ゲーマー", "S", "5コンボ以上を達成する"),
        Achievement("speed_clear", "スピードクリア", "SS", "難易度ハード以上で、300ドロー以内にクリアする",
                    HIDDEN_COMMAND_REWARD),
        Achievement("time_free", "時間なんて関係ない", "S", "同じプレイ内で砂時計を10個購入する（ビックリ箱から出た分も数える）",
                    HIDDEN_COMMAND_REWARD),
        Achievement("super_dynamic", "超ダイナミック！", "A", "5桁以上の数字を使って10を作る"),
        Achievement("heartbreak", "断腸の想い", "B", "所持品を1つ手放して、ショップでアイテムを購入する"),
        Achievement("maximalist", "備えあれば患いなし", "S", "同じプレイ内でアイテムを50個以上購入して、クリアする"),
        Achievement("passive_full", "マキシマリスト", "B", "アイテム欄をパッシブアイテムだけで一杯にする"),
        Achievement("inflation", "物価高", "C", "並んだ品がすべてポイント不足で買えないショップに入る"),
        Achievement("overdose", "オーバードーズ", "A", "ポイント増幅器の効果中に、もう1つポイント増幅器を使う"),
        Achievement("minor", "マイナー", "B", "0〜4の数字だけを4つ以上使って10を作る"),
        Achievement("major", "メジャー", "B", "5〜9の数字だけを4つ以上使って10を作る"),
        Achievement("even_bet", "丁半博打_丁", "B", "0・2・4・6・8の数字だけを4つ以上使って10を作る"),
        Achievement("odd_bet", "丁半博打_半", "B", "1・3・5・7・9の数字だけを4つ以上使って10を作る"),
        Achievement("no_sales", "セールスお断り", "B", "ショップ縛りをONにする"),
        Achievement("grand_release", "大解放", "S",
                    "解き放たれた○○購入後、他のアイテムを購入せずに解き放たれた○○を購入する"),
        Achievement("louvre", "アンヴィタシオン・オ・ルーヴル", "SS",
                    "ワイルド数字・ワイルド演算子なしで10を作り、5種類以上の芸術点を一度に獲得する"),
        Achievement("nothing_there", "そこに無ければ無いですね", "B", "カンニングペーパーを消費せずに10回連続で使用する"),
        Achievement("mallet_hoarder", "止まらない物欲", "A", "打ち出の小槌を2個以上所持する"),
        Achievement("full_belly", "お腹いっぱい", "B", "アイテム欄が満杯の時に打ち出の小槌の効果が発動する"),
        # スピードモード (the browser version for now): ［スピード］ marks the mode.
        Achievement("speed_all_clear", "無駄に洗練された無駄のない動き", "B", "［スピード］All Clear！を達成する"),
        Achievement("speed_reroll", "リセマラ", "B", "［スピード］3回連続でパスをする"),
        *(Achievement(f"speed_{points}", name, rarity, f"［スピード］1プレイで{points}Pを達成する")
          for points, name, rarity in SPEED_SCORES),
        Achievement("serious_now", "今から本気出す", "S",
                    "［スピード］10枚のカードを1つの式ですべて使って10を作り、そのプレイを100P以上で終える"),
        Achievement("flawless", "天衣無縫", "SS",
                    "［スピード］1プレイで次の4つをすべて達成する：パスなし／200P以上／コンボ！以外の芸術点を5種類以上・合計10回以上／All Clear！を1回以上"),
        Achievement("neuron_burst", "迸るニューロン", "SS", "［スピード］1プレイで10を50回以上作る"),
    ]
    plays = [Achievement(f"plays_{count}", f"累計プレイ回数{count}回突破！", rarity,
                         f"ゲームを{count}回プレイする")
             for count, rarity in PLAY_MILESTONES]
    items = [Achievement(f"use_{item.key}", f"{item.name}を使おう！", "C",
                         f"「{item.name}」の効果を発動させる（持っているだけで発動）"
                         if item.description.startswith("パッシブ")
                         else f"アイテム「{item.name}」を使用する")
             for item in catalog]
    # Hidden achievements: their own tab in the list, a hint in place of the condition.
    hidden = [
        Achievement("prepared", "せっかく準備したんだから", "B",
                    "ルール説明にある「ここをクリックすると実績を獲得できます」をクリックする",
                    hint="ルール説明をよく読んでください"),
        Achievement("arbitrary_code", "任意コード実行？", "S",
                    "プレイ中に裏コマンドを入力する（判明している裏コマンドに限る）",
                    hint="遊んでいる時に秘密の入力を行うと...？"),
        Achievement("surprise_ten", "びっくりするほど5", "A", "5!!!で10を作る", hint="もっともっと驚こう！"),
    ]
    every = fixed + plays + items + hidden
    # Opening a 一問一答 problem is a reward too (after the others an achievement has).
    return tuple(replace(a, reward=f"{a.reward}／{QUIZ_REWARD}" if a.reward else QUIZ_REWARD)
                 if a.key in QUIZ_REWARD_KEYS else a for a in every)


def renamed_award(title: str) -> str:
    """An art award's title as it is now: the old ○○愛好家！ (an operator) became ○○収集家！,
    and the old ●，総出動！ (a digit) became ●愛好家！. A title already new is left as it is."""
    if title.endswith("，総出動！"):
        return title[: -len("，総出動！")] + "愛好家！"
    if title.endswith("愛好家！") and not title[: -len("愛好家！")].isdigit():
        return title[: -len("愛好家！")] + "収集家！"
    return title


def rename_awards(profile_data: dict) -> None:
    """Bring the art award titles kept in the history and the statistics up to date (in place)."""
    for entry in profile_data.get("history", []):
        if isinstance(entry.get("awards"), dict):
            entry["awards"] = {renamed_award(str(t)): c for t, c in entry["awards"].items()}
        if isinstance(entry.get("highlight_awards"), list):
            entry["highlight_awards"] = [renamed_award(str(t)) for t in entry["highlight_awards"]]
    stats = profile_data.get("stats")
    if isinstance(stats, dict):
        if isinstance(stats.get("awards"), dict):
            merged: dict[str, int] = {}
            for title, count in stats["awards"].items():
                new = renamed_award(str(title))
                merged[new] = merged.get(new, 0) + int(count)
            stats["awards"] = merged
        best = stats.get("best_formula")
        if isinstance(best, dict) and isinstance(best.get("awards"), list):
            best["awards"] = [renamed_award(str(t)) for t in best["awards"]]


def empty_stats() -> dict:
    return {"games": 0, "seconds": 0.0, "draws": 0, "makes": 0, "points": 0, "clears": 0,
            "reasons": {}, "awards": {}, "best_formula": None, "by_difficulty": {}}


def accumulate(stats: dict, record: dict) -> None:
    """Add one finished game to the lifetime statistics.

    Totals count every game. Averages per difficulty and the most artistic formula
    leave out games played with hidden commands, as personal bests do.
    """
    stats["games"] += 1
    stats["seconds"] += float(record.get("seconds") or 0)
    stats["draws"] += int(record.get("score", 0))
    stats["makes"] += int(record.get("makes", 0))
    stats["points"] += int(record.get("total", 0))
    stats["clears"] += 1 if record.get("cleared") else 0
    reason = "clear" if record.get("cleared") else record.get("reason", "")
    stats["reasons"][reason] = stats["reasons"].get(reason, 0) + 1
    for title, count in dict(record.get("awards", {})).items():
        stats["awards"][title] = stats["awards"].get(title, 0) + int(count)
    if record.get("commands"):
        return
    per = stats["by_difficulty"].setdefault(record.get("difficulty", "hard"),
                                            {"games": 0, "draws": 0, "makes": 0, "clears": 0, "max_draws": 0})
    per["games"] += 1
    per["draws"] += int(record.get("score", 0))
    per["makes"] += int(record.get("makes", 0))
    per["clears"] += 1 if record.get("cleared") else 0
    per["max_draws"] = max(per["max_draws"], int(record.get("score", 0)))
    if record.get("highlight"):
        awards = list(record.get("highlight_awards") or [])
        candidate = {"expression": record["highlight"], "awards": awards,
                     "consumed": int(record.get("highlight_consumed") or 0),
                     "difficulty": record.get("difficulty", "hard"), "time": record.get("time", "")}
        best = stats["best_formula"]
        # The same order as a game's highlight: more kinds of art awards, then more cards used.
        if best is None or (len(awards), candidate["consumed"]) > (len(best["awards"]), best["consumed"]):
            stats["best_formula"] = candidate


APP_FOLDER = "createn"
OLD_APP_FOLDER = "Make10"  # the folder used while the game was called MAKE 10


def data_folder() -> Path:
    """Where settings and the profile are kept: %LOCALAPPDATA%\\createn (~/.local/share/createn elsewhere).

    The first time it is needed, the saves from the MAKE 10 days are copied over. They are only
    copied, never moved, so the old folder stays as it was.
    """
    base = Path(os.environ.get("LOCALAPPDATA", str(Path.home() / ".local" / "share")))
    folder, old = base / APP_FOLDER, base / OLD_APP_FOLDER
    if not folder.exists() and old.is_dir():
        try:
            shutil.copytree(old, folder)
        except OSError:
            pass  # nothing is lost: the old folder is untouched and the game starts fresh
    return folder


def default_profile_path() -> Path:
    return data_folder() / "profile.json"


class Profile:
    """The lifetime record. Saved as JSON with a version number for later migrations."""

    def __init__(self, path: Path | None = None) -> None:
        self.path = path
        self.lock = threading.RLock()  # the background proof may unlock while the game saves
        self.unlocked: dict[str, str] = {}   # achievement key -> ISO time of unlocking
        self.plays = 0
        self.items_used: dict[str, int] = {}
        self.history: list[dict] = []        # the latest games, oldest first
        self.bests: dict[str, dict] = {}     # difficulty key -> personal bests (no hidden commands)
        self.stats: dict = empty_stats()     # lifetime totals; unlike the history they never drop games
        self.last_difficulty = "hard"
        self.quiz_solved: dict[str, str] = {}  # 一問一答 problem key -> ISO time of the first correct answer
        self.speed: dict = {}  # スピードモード records (played in the browser version), kept as they are

    @classmethod
    def load(cls, path: Path | None = None) -> "Profile":
        profile = cls(path or default_profile_path())
        try:
            data = json.loads(profile.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return profile  # first run, or an unreadable file: start fresh (the old file is kept)
        if isinstance(data, dict):
            profile.unlocked = {str(k): str(v) for k, v in dict(data.get("unlocked", {})).items()}
            profile.plays = int(data.get("plays", 0))
            profile.items_used = {str(k): int(v) for k, v in dict(data.get("items_used", {})).items()}
            profile.history = [entry for entry in list(data.get("history", [])) if isinstance(entry, dict)]
            profile.bests = {str(k): dict(v) for k, v in dict(data.get("bests", {})).items()}
            profile.last_difficulty = str(data.get("last_difficulty", "hard"))
            profile.quiz_solved = {str(k): str(v) for k, v in dict(data.get("quiz_solved", {})).items()}
            if isinstance(data.get("speed"), dict):
                profile.speed = dict(data["speed"])
            if isinstance(data.get("stats"), dict):
                profile.stats = {**empty_stats(), **data["stats"]}
            else:  # statistics are newer than the history: rebuild them once from what is kept
                for entry in profile.history:
                    accumulate(profile.stats, entry)
            rename_awards({"history": profile.history, "stats": profile.stats})
            # Before difficulties existed every game was Hard: the old clear becomes Hard's.
            if "game_clear" in profile.unlocked:
                profile.unlocked.setdefault("game_clear_hard", profile.unlocked["game_clear"])
                del profile.unlocked["game_clear"]
        return profile

    def to_json(self) -> dict:
        return {"version": PROFILE_VERSION, "plays": self.plays, "last_difficulty": self.last_difficulty,
                "items_used": self.items_used, "unlocked": self.unlocked,
                "bests": self.bests, "stats": self.stats, "history": self.history,
                "quiz_solved": self.quiz_solved, "speed": self.speed}

    def save(self) -> bool:
        if self.path is None:
            return True
        with self.lock:
            return self._write()

    def _write(self) -> bool:
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            temporary = self.path.with_suffix(".tmp")
            temporary.write_text(json.dumps(self.to_json(), ensure_ascii=False, indent=2), encoding="utf-8")
            os.replace(temporary, self.path)  # atomic: a crash never leaves half a file
            return True
        except OSError:
            return False


class NullTracker:
    """Used when nothing should be recorded (tests, or before main() starts)."""

    this_game: list = []
    hopeless_ids = None

    def __getattr__(self, name):
        return lambda *args, **kwargs: None


class AchievementTracker:
    def __init__(self, profile: Profile, catalog, difficulties=(), notify=None, prover=None) -> None:
        self.profile = profile
        self.achievements = build_achievements(catalog, difficulties)
        self.by_key = {achievement.key: achievement for achievement in self.achievements}
        self.notify = notify or (lambda achievement: None)
        self.this_game: list[Achievement] = []
        self.purchased: list[str] = []
        self.last_shop_draw: int | None = None
        self.last_formula: str | None = None
        self.hourglasses = 0  # hourglasses gained this play, from the shop or a ビックリ箱
        self.cheat_streak = (None, 0)  # (which cheat sheet, presses in a row that found nothing)
        # Hidden commands and the free play after a clear make most achievements trivial:
        # while this is set, nothing is unlocked (counts and records still go on).
        self.suppressed = False
        self.free_play = False  # playing on after a clear
        # prover(items, hurry) -> True when no 10 can be made. It may take seconds, so it runs in
        # a thread, gently while the game goes on, and at full speed once `hurry` is set.
        self.prover = prover
        self.proof: dict | None = None
        self.hopeless_ids: frozenset | None = None  # the cards proven unable to make 10

    # ----- unlocking -----
    def unlock(self, key: str) -> None:
        if self.suppressed:
            return
        with self.profile.lock:
            if key in self.profile.unlocked or key not in self.by_key:
                return
            self.profile.unlocked[key] = datetime.now().isoformat(timespec="seconds")
            self.profile.save()
            achievement = self.by_key[key]
            self.this_game.append(achievement)
            shown = present(achievement, self.profile.unlocked)
        self.notify(shown)

    def is_unlocked(self, key: str) -> bool:
        return key in self.profile.unlocked

    def rows(self) -> list[tuple[Achievement, str | None]]:
        unlocked = self.profile.unlocked  # in the order things were unlocked
        return [(present(achievement, unlocked), unlocked.get(achievement.key)) for achievement in self.achievements]

    # ----- events from the game -----
    def game_started(self, game) -> None:
        self.this_game = []
        self.purchased = []
        self.last_shop_draw = None
        self.last_formula = None
        self.hourglasses = 0
        self.cheat_streak = (None, 0)
        self.suppressed = bool(getattr(game, "unlimited_time", False) or getattr(game, "operators_unleashed", False)
                               or getattr(game, "numbers_unleashed", False))  # a hidden command is on
        self.free_play = False
        self.proof = None
        self.hopeless_ids = None
        difficulty = getattr(game, "difficulty", None)
        if difficulty is not None and difficulty.key != self.profile.last_difficulty:
            with self.profile.lock:
                self.profile.last_difficulty = difficulty.key
                self.profile.save()

    def stack_filled(self, game, items) -> None:
        """Start proving, in the background, that the stack that just became full cannot make a 10."""
        if self.prover is None or self.is_unlocked("hopeless"):
            return
        if self.proof is not None and not self.proof["done"].is_set():
            return  # one proof at a time (the one running is just as good)
        proof = {"done": threading.Event(), "hurry": threading.Event(), "hopeless": False,
                 "ids": frozenset(item.id for item in items)}

        def work():
            # A short switch interval keeps the window animating while this thread computes.
            interval = sys.getswitchinterval()
            sys.setswitchinterval(0.0005)
            try:
                proof["hopeless"] = bool(self.prover(items, proof["hurry"]))
                if proof["hopeless"]:
                    self.hopeless_ids = proof["ids"]
                    self.unlock("hopeless")  # announced the moment it is proven
            finally:
                sys.setswitchinterval(interval)
                proof["done"].set()

        self.proof = proof
        threading.Thread(target=work, daemon=True).start()

    def poll(self, game, wait: bool = False) -> None:
        """With wait, finish the background proof (at full speed) before going on."""
        if self.proof is None:
            return
        if wait:
            self.proof["hurry"].set()
            self.proof["done"].wait()  # the prover stops itself at its time limit
        if self.proof["done"].is_set():
            self.proof = None

    def unlock_outside_game(self, key: str) -> None:
        """Unlock from a menu (tutorial, rules): a hidden command of the last game does not count there."""
        suppressed, self.suppressed = self.suppressed, False
        try:
            self.unlock(key)
        finally:
            self.suppressed = suppressed

    def command_typed(self, commands) -> bool:
        """Hidden commands typed into the formula during a game (任意コード実行？).

        Only commands this player has found (their achievement is unlocked) count; then the input is
        taken as a command (True) and does nothing else. It counts in hidden-command games too
        (typing it is the whole feat), but not in the free play after a clear.
        """
        known = {command for key, (command, _) in COMMAND_REWARDS.items() if self.is_unlocked(key)}
        if self.free_play or not commands or not set(commands) <= known:
            return False  # after a clear the commands are as good as on: no reason to type them
        self.unlock_outside_game("arbitrary_code")
        return True

    def speed_finished(self, points: int, ten_cards: bool = False, passes: int = 0,
                       award_counts: dict[str, int] | None = None, makes: int = 0) -> None:
        """A スピードモード play that ran to the end: judged only then, so nothing pops up mid-play.
        ten_cards: a 10 was made from all the cards of a 10-card stack (今から本気出す).
        award_counts: 芸術点 title -> how many times, as on the result (天衣無縫).
        makes: how many 10s were made (迸るニューロン)."""
        for goal, _name, _rarity in SPEED_SCORES:
            if points >= goal:
                self.unlock_outside_game(f"speed_{goal}")
        if ten_cards and points >= SERIOUS_POINTS:
            self.unlock_outside_game("serious_now")
        awards = {title: count for title, count in (award_counts or {}).items() if title != "コンボ！" and count > 0}
        if (passes == 0 and points >= FLAWLESS_POINTS and len(awards) >= FLAWLESS_KINDS
                and sum(awards.values()) >= FLAWLESS_AWARDS and awards.get("All Clear！", 0) >= 1):
            self.unlock_outside_game("flawless")
        if makes >= NEURON_MAKES:
            self.unlock_outside_game("neuron_burst")

    def mallet_full(self, game, _data=None) -> None:
        """An 打ち出の小槌 came round with no room for its item (お腹いっぱい)."""
        self.unlock("full_belly")

    def tutorial_cleared(self) -> None:
        self.unlock_outside_game("tutorial")

    def quiz_solved(self, key: str) -> None:
        with self.profile.lock:
            self.profile.quiz_solved.setdefault(key, datetime.now().isoformat(timespec="seconds"))
            self.profile.save()

    def hourglass_obtained(self, game, data) -> None:
        self.hourglasses += 1
        if self.hourglasses >= 10:  # 時間なんて関係ない
            self.unlock("time_free")

    def enter_free_play(self) -> None:
        self.suppressed = True
        self.free_play = True

    def shop_lock_on(self, game) -> None:
        """The ショップ縛り button turned on (セールスお断り), whether or not a shop came after."""
        self.unlock("no_sales")

    def surprise_chain(self, game, key: str) -> None:
        self.unlock("coincidence")

    def made_ten(self, game, made) -> None:
        """Achievements about the formula itself. made: {"source", "symbols"} of the 10 just made."""
        if (game.difficulty.key in MASTER_DIFFICULTIES and not self.purchased
                and game.total_points_earned >= 50):
            self.unlock("game_master")
        symbols = list(made["symbols"])
        kinds = {SPECIAL_OPERATORS[symbol] for symbol in symbols if symbol in SPECIAL_OPERATORS}
        if len(kinds) >= 2:  # two different special operators, e.g. ! and √
            self.unlock("math_user")
        if re.search(r"\d{5,}", made["source"]):
            self.unlock("super_dynamic")
        if game.combo_count >= 5:
            self.unlock("fighter")
        digits = [symbol for symbol in symbols if symbol.isdigit()]  # each digit of 222 counts
        if len(symbols) - len(digits) >= 5:
            self.unlock("operator_feast")
        if "".join(digits) == "123456789":
            self.unlock("flower_colors")
        if symbols == ["1", "0"]:
            self.unlock("literal_ten")
        if made["source"] == SURPRISE_TEN:
            self.unlock("surprise_ten")
        if ZERO_POWER_ZERO.search(made["source"]):
            self.unlock("zero_power_zero")
        if len(symbols) >= 10:
            self.unlock("stock_sweep")
        if self.last_formula == made["source"]:
            self.unlock("copy_paste")
        self.last_formula = made["source"]
        if game.make10_count >= 100 and game.clear_result is None:
            self.unlock("make100")
        self.check_all_clear(game)
        if len(digits) >= 4:
            for key, allowed in DIGIT_SETS.items():
                if set(digits) <= allowed:
                    self.unlock(key)
        # アンヴィタシオン・オ・ルーヴル: five art awards at once (each title counts), with no wild card.
        if not made.get("wild") and len(getattr(game, "last_art_awards", ())) >= 5:
            self.unlock("louvre")

    def discarded_for_purchase(self, game, key: str) -> None:
        if key == "cheat_sheet":
            self.cheat_streak = (None, 0)
        self.unlock("heartbreak")
        if key == "vip_card":
            self.unlock("early_cancel")
        elif key == "safety_net":
            self.unlock("no_responsibility")

    def check_all_clear(self, game) -> None:
        if game.art_award_counts.get("All Clear！", 0) >= 3:
            self.unlock("triple_parfait")

    def only_operator_drawn(self, game, item) -> None:
        self.unlock("only_operator")

    def divided_by_zero(self, game, error) -> None:
        self.unlock("fatal_error")

    def shop_purchase(self, game, key: str) -> None:
        self.unlock("come_again")
        if key == "small_stack" and self.purchased.count(key) >= 3:
            self.unlock("small_bags")

    def amplifier_overdose(self, game, key: str) -> None:
        self.unlock("overdose")

    def shop_opened(self, game, offers) -> None:
        if self.last_shop_draw is not None and game.score - self.last_shop_draw <= 1:
            self.unlock("forgot_purchase")
        self.last_shop_draw = game.score
        if offers and all(game.price_of(item) > game.points for item in offers):
            self.unlock("inflation")

    def cheat_sheet_missed(self, game, which: int) -> None:
        """A cheat sheet found nothing and stays: the same sheet ten times in a row (そこに無ければ無いですね)."""
        last, count = self.cheat_streak
        count = count + 1 if last == which else 1
        self.cheat_streak = (which, count)
        if count >= 10:
            self.unlock("nothing_there")

    def item_used(self, game, key: str) -> None:
        if key == "cheat_sheet":
            self.cheat_streak = (None, 0)  # it found a 10 and was used up
        with self.profile.lock:
            self.profile.items_used[key] = self.profile.items_used.get(key, 0) + 1
            self.profile.save()
        self.unlock(f"use_{key}")
        self.check_all_clear(game)
        self.check_wild_rates(game)  # a ビックリ箱 can hand out a 幸運 item too
        self.check_inventory(game)   # ...or a passive item that fills the last slot

    def item_overflow(self, game, key: str) -> None:
        self.unlock("pushed_out")

    def purchased_item(self, game, key: str) -> None:
        self.purchased.append(key)
        if key == "cheat_sheet":
            self.cheat_streak = (None, 0)  # the sheets held are counted anew
        unleashed = ("unleashed_number", "unleashed_operator")
        if key in unleashed and len(self.purchased) >= 2 and self.purchased[-2] in unleashed \
                and self.purchased[-2] != key:
            self.unlock("grand_release")  # 大解放: the two 解き放たれた○○ with nothing bought between
        self.check_wild_rates(game)
        self.check_inventory(game)

    def check_inventory(self, game) -> None:
        """マキシマリスト: every inventory slot holds a passive item. 止まらない物欲: two 打ち出の小槌."""
        inventory = getattr(game, "inventory", [])
        if sum(1 for item in inventory if item.key == "magic_mallet") >= 2:
            self.unlock("mallet_hoarder")
        if (inventory and len(inventory) >= game.inventory_limit
                and all(item.description.startswith("パッシブ") for item in inventory)):
            self.unlock("passive_full")

    def check_wild_rates(self, game) -> None:
        """ゲームクリア...？: both wild rates at 100% with no 解き放たれた○○ bought."""
        if (game.lucky_number_percent == 100 and game.lucky_operator_percent == 100
                and not {"unleashed_number", "unleashed_operator"} & set(self.purchased)):
            self.unlock("fake_clear")

    def game_over_shop_closed(self, game) -> None:
        """A shop opened by the draw that broke the stack limit has closed."""
        if not game.game_over:
            self.unlock("narrow_escape")

    def cleared(self, game) -> None:
        bought = set(self.purchased)
        both = {"unleashed_number", "unleashed_operator"}
        key = game.difficulty.key
        if both <= bought:
            self.unlock(f"game_clear_{key}")
        if game.clear_result is not None:
            if key in MASTER_DIFFICULTIES and game.score <= 300:
                self.unlock("speed_clear")
            if len(self.purchased) >= 50:
                self.unlock("maximalist")

    def record_result(self, record: dict) -> list[str]:
        """Keep the game in the history; returns the personal bests it beat."""
        beaten = []
        with self.profile.lock:
            self.profile.history.append(record)
            del self.profile.history[:-HISTORY_LIMIT]
            accumulate(self.profile.stats, record)
            if not record.get("commands"):  # hidden commands make for incomparable runs
                best = self.profile.bests.setdefault(record["difficulty"], {})
                for field, label in BEST_FIELDS:
                    if record.get(field, 0) > best.get(field, 0):
                        if field in best:
                            beaten.append(label)
                        best[field] = record[field]
                if record.get("cleared"):
                    best["cleared"] = True
            self.profile.save()
        return beaten

    def game_ended(self, game, reason: str) -> None:
        self.poll(game, wait=True)
        if reason == "stack":
            overflow = game.game_over_drawn_item_id
            kept = [entry.symbol for entry in game.stack if entry.id != overflow]
            if kept and len(kept) >= game.limit:
                if all(symbol.isdigit() or symbol == DIGIT_WILD for symbol in kept):
                    self.unlock("all_digits")
                elif not any(symbol.isdigit() or symbol == DIGIT_WILD for symbol in kept):
                    self.unlock("all_operators")
        with self.profile.lock:
            self.profile.plays += 1
            self.profile.save()
        for count, _ in PLAY_MILESTONES:
            if self.profile.plays >= count:
                self.unlock(f"plays_{count}")
