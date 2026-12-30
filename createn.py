"""CreaTEN (クリエイテン): a small, dependency-free game of making 10, for the terminal (createn_ui.pyw is the window)."""

from __future__ import annotations

import achievements
import math
import json
import unicodedata
import os
import queue
import random
import re
import sys
import threading
import time
from itertools import combinations
import dataclasses
from datetime import datetime
from dataclasses import dataclass
from fractions import Fraction
from typing import Iterable
from pathlib import Path


# Tracks played louder or quieter than the BGM setting (1.0 = as set). MCI tops out at 100%.
MUSIC_GAIN = {
    "createn.mp3": 0.6,
}


class GameAudio:
    """Play MP3s with Windows MCI, keeping music and effects independent."""

    def __init__(self, config_path: Path | None = None) -> None:
        self.config_path = config_path or achievements.data_folder() / "config.json"
        self.bgm_volume = 50
        self.se_volume = 100
        self.shop_purchase_wait = True
        self.show_shop_lock = False
        self.commands_unlocked = False
        self.cleared_this_session = False
        try:
            settings = json.loads(self.config_path.read_text(encoding="utf-8"))
            if isinstance(settings, dict):
                self.commands_unlocked = settings.get("commands_unlocked") is True
                self.shop_purchase_wait = settings.get("shop_purchase_wait") is not False
                self.show_shop_lock = settings.get("show_shop_lock") is True
                for key in ("bgm_volume", "se_volume"):
                    value = settings.get(key)
                    if type(value) is int and 0 <= value <= 100:
                        setattr(self, key, value)
        except (OSError, ValueError):
            pass
        self._send = None
        self._effects: list[str] = []
        self._serial = 0
        self._jobs = None
        self._worker = None
        self._music_generation = 0  # bumped by every new piece of music; stops a pending intro→loop switch
        self._intro_playing = False
        self._music_gain = 1.0      # loudness of the current track relative to the BGM setting
        if sys.platform == "win32":
            import ctypes
            self._send = ctypes.windll.winmm.mciSendStringW
            self._send.argtypes = [ctypes.c_wchar_p, ctypes.c_wchar_p,
                                   ctypes.c_uint, ctypes.c_void_p]
            self._send.restype = ctypes.c_uint
            self._start_worker()

    def _start_worker(self) -> None:
        # MCI devices belong to the thread that opened them, and sounds are now requested
        # from several threads (the game, the background achievement check). One worker
        # thread therefore makes every MCI call.
        self._jobs = queue.Queue()
        self._worker = threading.Thread(target=self._serve, daemon=True)
        self._worker.start()

    def _serve(self) -> None:
        while True:
            job, done, box = self._jobs.get()
            try:
                box.append(job())
            except Exception as exc:  # never let one bad call stop all sound
                box.append(exc)
            done.set()

    def _run(self, job):
        """Run job on the audio thread and return its result."""
        if self._worker is None or threading.current_thread() is self._worker:
            return job()
        done, box = threading.Event(), []
        self._jobs.put((job, done, box))
        done.wait()
        result = box[0]
        return None if isinstance(result, Exception) else result

    def _command(self, command: str) -> bool:
        return bool(self._run(lambda: self._send is not None and self._send(command, None, 0, None) == 0))

    def _status(self, alias: str) -> str:
        import ctypes
        status = ctypes.create_unicode_buffer(32)
        error = self._send(f"status {alias} mode", status, len(status), None)
        return "" if error else status.value

    def _open(self, filename: str, alias: str) -> bool:
        path = sound_folder() / filename
        return self._command(f'open "{path}" type mpegvideo alias {alias}')

    def _bgm_level(self) -> int:
        """MCI volume (0-1000) for the BGM setting times the track's gain; MCI cannot go past 1000."""
        return min(1000, round(self.bgm_volume * 10 * self._music_gain))

    def music(self, filename: str, *, loop: bool = True) -> None:
        self._music_generation += 1
        self._music_gain = MUSIC_GAIN.get(filename, 1.0)

        def job():
            self._command("close make10_bgm_intro")
            self._intro_playing = False
            self._command("close make10_bgm")
            if self._open(filename, "make10_bgm"):
                self._command(f"setaudio make10_bgm volume to {self._bgm_level()}")
                self._command("play make10_bgm" + (" repeat" if loop else ""))
        self._run(job)

    def stop_music(self) -> None:
        self._music_generation += 1

        def job():
            self._command("close make10_bgm_intro")
            self._intro_playing = False
            self._command("close make10_bgm")
        self._run(job)

    def music_with_intro(self, intro: str, loop: str, gain: float | None = None) -> None:
        """Play `intro` once, then `loop` over and over.

        The loop is opened while the intro plays and started the moment the intro ends,
        so the join is as tight as MCI allows. Without the intro file only the loop plays.
        """
        self._music_generation += 1
        self._music_gain = MUSIC_GAIN.get(loop, 1.0) if gain is None else gain
        generation = self._music_generation
        if self._send is None:
            return

        def start() -> bool:
            self._command("close make10_bgm_intro")
            self._command("close make10_bgm")
            has_loop = self._open(loop, "make10_bgm")
            if has_loop:
                self._command(f"setaudio make10_bgm volume to {self._bgm_level()}")
            if not self._open(intro, "make10_bgm_intro"):
                if has_loop:
                    self._command("play make10_bgm repeat")
                return False
            self._command(f"setaudio make10_bgm_intro volume to {self._bgm_level()}")
            self._command("play make10_bgm_intro")
            self._intro_playing = True
            return True

        if self._run(start):
            threading.Thread(target=self._join_loop, args=(generation,), daemon=True).start()

    def _join_loop(self, generation: int) -> None:
        while self._music_generation == generation:
            if self._run(lambda: self._status("make10_bgm_intro")) != "playing":
                def switch():
                    if self._music_generation != generation:
                        return  # other music has started meanwhile
                    self._command("play make10_bgm repeat")
                    self._command("close make10_bgm_intro")
                    self._intro_playing = False
                self._run(switch)
                return
            time.sleep(0.01)

    def effect(self, filename: str, *, wait: bool = False) -> None:
        if self._send is None:
            return

        def start() -> str | None:
            for alias in self._effects[:]:
                if self._status(alias) != "playing":
                    self._command(f"close {alias}")
                    self._effects.remove(alias)
            self._serial += 1
            alias = f"make10_effect_{self._serial}"
            if not self._open(filename, alias):
                return None
            self._effects.append(alias)
            self._command(f"setaudio {alias} volume to {self.se_volume * 10}")
            self._command(f"play {alias}")
            return alias

        alias = self._run(start)
        # Waiting happens here, on the caller's thread, so other sounds can still start meanwhile.
        while wait and alias is not None and self._run(lambda: self._status(alias)) == "playing":
            time.sleep(0.02)

    def set_volume(self, channel: str, volume: int) -> None:
        if channel not in ("bgm", "se") or type(volume) is not int or not 0 <= volume <= 100:
            raise ValueError("音量は0〜100の整数で入力してください。")
        setattr(self, f"{channel}_volume", volume)
        aliases = (["make10_bgm"] + (["make10_bgm_intro"] if self._intro_playing else [])
                   if channel == "bgm" else self._effects)
        for alias in aliases:
            level = self._bgm_level() if channel == "bgm" else volume * 10
            self._command(f"setaudio {alias} volume to {level}")

    def save_config(self) -> bool:
        try:
            self.config_path.parent.mkdir(parents=True, exist_ok=True)
            temporary = self.config_path.with_suffix(".tmp")
            temporary.write_text(json.dumps({"bgm_volume": self.bgm_volume,
                                             "se_volume": self.se_volume,
                                             "shop_purchase_wait": self.shop_purchase_wait,
                                             "show_shop_lock": self.show_shop_lock,
                                             "commands_unlocked": self.commands_unlocked}), encoding="utf-8")
            temporary.replace(self.config_path)
        except OSError:
            return False
        return True

    def close(self) -> None:
        self._music_generation += 1

        def job():
            self._command("close make10_bgm_intro")
            self._intro_playing = False
            self._command("close make10_bgm")
            for alias in self._effects:
                self._command(f"close {alias}")
            self._effects.clear()
        self._run(job)


ACHIEVEMENT_SOUND = "achieve.mp3"


def sound_folder() -> Path:
    """Where the sound files are: the audio folder next to the game (both versions share it)."""
    return Path(__file__).resolve().parent / "audio"


def achievement_sound(rarity: str) -> str:
    """achieve_<rarity>.mp3 if such a file is present (e.g. achieve_SS.mp3), else achieve.mp3."""
    special = f"achieve_{rarity}.mp3"
    if (sound_folder() / special).exists():
        return special
    return ACHIEVEMENT_SOUND


class AchievementAnnouncer:
    """Shows unlocked achievements and plays their sound.

    While a 10 is being announced, notices are held and released afterwards, so the
    achievement sound never lands on the scoring sounds. Several unlocks close together
    show one notice each but play the sound once (the rarest one's, if files differ).
    """

    COOLDOWN = 1.2

    def __init__(self, audio: "GameAudio") -> None:
        self.audio = audio
        self.held = False
        self.pending: list = []
        self.last_sound = -float("inf")
        self.lock = threading.Lock()

    def announce(self, achievement) -> None:
        with self.lock:
            if self.held:
                self.pending.append(achievement)
                return
        self._show([achievement])

    def hold(self) -> None:
        with self.lock:
            self.held = True

    def release(self) -> None:
        with self.lock:
            self.held = False
            waiting, self.pending = self.pending, []
        if waiting:
            self._show(waiting)

    def _show(self, unlocked: list) -> None:
        for achievement in unlocked:
            presenter.achievement_unlocked(achievement)
        rarest = max(unlocked, key=lambda a: achievements.RARITIES.index(a.rarity))
        now = time.monotonic()
        with self.lock:
            if now - self.last_sound < self.COOLDOWN:
                return
            self.last_sound = now
        self.audio.effect(achievement_sound(rarest.rarity))


announcer: AchievementAnnouncer | None = None


EQUAL_SOUND = "10kansei_equal.mp3"
ALL_CLEAR_SOUND = "Allclear.mp3"


def first_present(*filenames: str) -> str | None:
    """The first of these sound files that is in the audio folder, or None."""
    folder = sound_folder()
    return next((name for name in filenames if (folder / name).exists()), None)
ALL_CLEAR = "All Clear！"


def equal_sound() -> str:
    """The "=10" hit; falls back to the reveal sound if the new file has not been added yet."""
    if (sound_folder() / EQUAL_SOUND).exists():
        return EQUAL_SOUND
    return "10kansei_open.mp3"


def show_ten_completion(expression: str, awards: list[tuple[str, int]],
                        audio: GameAudio, *, show_character=None,
                        on_points=None, multiplier: int = 1) -> None:
    """Reveal the expression, then announce each award.

    on_points(points) is called at the moment each scoring sound starts:
    the base 1P with 10kansei_last, then each award with its 10kansei_gei.
    """
    def score(points: int) -> None:
        if on_points is not None:
            on_points(points * multiplier)

    if show_character is not None:
        beat = 0.2
        for index, char in enumerate("".join(expression.split())):
            if index:
                time.sleep(beat)
            # The three letters of log consume one operator tile.
            show_character("√" if char == "r" else char, char not in "()_lo")
            audio.effect("10kansei_open.mp3")
        time.sleep(2 * beat)
        show_character("=10", False)
        audio.effect(equal_sound(), wait=True)
        audio.effect("10kansei_last.mp3")
        score(1)
    else:
        tokens = re.findall(r"\d+|log|[^\s]", expression)
        tokens = ["√" if token == "r" else token for token in tokens] + ["=", "10"]
        for index, token in enumerate(tokens):
            if index:
                time.sleep(0.2)
            print(f"[{token}]", end="", flush=True)
            last = index == len(tokens) - 1
            audio.effect("10kansei_last.mp3" if last else equal_sound() if token == "=" else "10kansei_open.mp3")
            if last:
                score(1)
    print()
    for index, (title, points) in enumerate(awards, 1):
        time.sleep(0.5)
        print(f"{title}+{points}", flush=True)
        audio.effect(ALL_CLEAR_SOUND if title == ALL_CLEAR else f"10kansei_gei{min(index, 5)}.mp3")
        score(points)

BASE_DRAW_POOL = tuple("0123456789+-*/")
VERSION = "1.2"
DRAW_POOL = BASE_DRAW_POOL  # Kept as a public alias for compatibility.
HACKING_DRAW_POOL = BASE_DRAW_POOL + ("^", "!", "√", "log", "'")
THINKING_TIME = 20
DRAW_TIME_BONUS = 5
SHOP_CHANCE = 0.05
LUCKY_STEP = 5         # % added to a wild chance by each 幸運の数字 / 幸運の演算子
VIP_STEP = 2.5         # % added to the shop chance by each 定期購入プラン (5 until 2026-12-22: a hard game's shops doubled at once)
VIP_USES = 5           # purchases one VIP会員証 halves before it is used up
MALLET_DRAWS = 20      # draws between two items from one 打ち出の小槌 (10 until 2026-12-22)
MALLET_MAX = 10        # items one 打ち出の小槌 makes at the most: it is gone with the last
SHELF_STEP = 2         # shop slots added by each 陳列棚 (1 until 2026-12-22: the slots grow by themselves anyway)
VIP_MAX_CHANCE = 30    # the shop chance never goes above this % through VIP会員証


def percent(value: float) -> str:
    """A percentage as the shop says it: 7.5 or 10 (定期購入プラン goes by 2.5)."""
    return f"{round(value, 1):g}"

SHOP_TIME_LIMIT = 20
PURCHASE_MESSAGE_SECONDS = 5
NORMAL_EXIT_DELAY = 3
CLEAR_EXIT_DELAY = 5
MAX_INVENTORY = 3
MAIN_TIME_CAP_START = 60
WILD_NUMBER = "ワイルド数字"
WILD_OPERATOR = "ワイルド演算子"
ART_AWARD_TITLES = (
    "プリミティブ！", "演算たくさん！", "四則混合演算！！", "算数ではなく数学！",
    "在庫処理の鬼！", "ダイナミック！", "コンボ！", "All Clear！",
)


@dataclass(frozen=True)
class ShopItem:
    key: str
    name: str
    price: int
    description: str


@dataclass
class SessionOptions:
    unlimited_time: bool = False
    wild_operators: bool = False
    wild_numbers: bool = False
    difficulty: str = "hard"


@dataclass(frozen=True)
class Difficulty:
    """Everything a difficulty changes. Hard is the original game."""
    key: str
    name: str
    stack_limit: int
    thinking_time: int        # seconds on the clock at the start
    time_cap: int             # the main timer never holds more than this
    draw_bonus: int           # seconds added by each draw
    operator_share: float | None  # chance a draw is an operator; None: every symbol equally likely
    pool: tuple[str, ...]
    shop_chance: float
    unleashed_price: int
    math_award: int           # points for 算数ではなく数学！
    music: tuple = (None, "createn.mp3")  # (intro played once or None, the part that loops)
    clear_music: tuple = ("clear.mp3",)    # the first file present is played on clearing
    special_share: float | None = None     # share of special operators among drawn operators


DIFFICULTIES = (
    Difficulty("easy", "イージー", 14, 40, 120, 8, 0.33, BASE_DRAW_POOL, 0.10, 50, 1),
    Difficulty("normal", "ノーマル", 12, 30, 90, 6, 0.33, BASE_DRAW_POOL, 0.08, 75, 1),
    Difficulty("hard", "ハード", 10, THINKING_TIME, MAIN_TIME_CAP_START, DRAW_TIME_BONUS, None,
               BASE_DRAW_POOL, SHOP_CHANCE, 100, 1),
    # The special operators join the draw: stronger tools, a smaller stack and less time.
    # Operators are 30% of the draws, and 15% of those are special: about one draw in 22.
    Difficulty("mathematics", "マスマティクス", 8, 15, 45, 4, 0.30, HACKING_DRAW_POOL, 0.05, 100, 1,
               ("Vision_intro.mp3", "Vision_loop.mp3"),
               ("clear_mathmatics.mp3", "clear_mathematics.mp3", "clear.mp3"), special_share=0.15),
)
DIFFICULTY_BY_KEY = {difficulty.key: difficulty for difficulty in DIFFICULTIES}
UNLEASHED_KEYS = frozenset({"unleashed_number", "unleashed_operator"})


SHOP_CATALOG = (
    ShopItem("time", "砂時計", 3, "購入時にメインタイマーの上限を永続的に+30秒"),
    ShopItem("double", "ポイント増幅器", 6, "次に5回10を作るまで、すべての獲得ポイントが2倍"),
    ShopItem("stack", "大型バッグ", 6, "購入時にスタック上限を永続的に+3"),
    ShopItem("wild_number", WILD_NUMBER, 3, "任意の0〜9として使えるスタックを1個追加"),
    ShopItem("wild_operator", WILD_OPERATOR, 3, "任意の演算子として使えるスタックを1個追加"),
    ShopItem("power_operator", "累乗演算子 ^", 0, "^ をスタックへ追加。例: 2^3"),
    ShopItem("factorial_operator", "階乗演算子 !", 0, "! をスタックへ追加。例: 3!"),
    ShopItem(
        "root_operator",
        "平方根演算子 √",
        0,
        "√ をスタックへ追加。式では √4 ではなく r4 と入力",
    ),
    ShopItem(
        "log_operator",
        "対数演算子 log",
        0,
        "log をスタックへ追加。入力例: log3_9、log5_(5^7)",
    ),
    ShopItem("digit_draw", "数字ドローボタン", 1, "アイテム使用時に数字を1個確定ドロー"),
    ShopItem("operator_draw", "演算子ドローボタン", 1, "アイテム使用時に演算子を1個確定ドロー"),
    ShopItem("breaker", "ランダムブレイカー", 4, "アイテム使用時にスタックを6〜8個ランダムに消去"),
    ShopItem("shelf", "陳列棚", 5, f"購入時に今後のショップ陳列数を永続的に+{SHELF_STEP}"),
    ShopItem("surprise", "ビックリ箱", 2, "ランダムなアイテムを1個入手"),
    ShopItem("hacking", "ハッキングプロトコル", 3, "特殊演算子を含む候補で全スタックを一新"),
    ShopItem("organizer", "整頓のすゝめ", 4, "購入時に所持できるアイテムの上限を永続的に+1"),
    ShopItem("prime_operator", "プライム演算子 '（微分）", 0,
             "' をスタックへ追加。数字の後につけると0。例: 14'、7'"),
    ShopItem("cheat_sheet", "カンニングペーパー", 1,
             "1回だけ、10を作るために使えるスタックを表示。見つからなければ消費しない"),
    ShopItem("shop_bell", "呼び鈴", 2, "その場でショップを開く"),
    ShopItem("unleashed_operator", "解き放たれた演算子", 100,
             "購入時、このプレイ中の現在と今後のすべての演算子をワイルド演算子に変える"),
    ShopItem("unleashed_number", "解き放たれた数字", 100,
             "購入時、このプレイ中の現在と今後のすべての数字をワイルド数字に変える"),
    ShopItem("digit_breaker", "数字ブレイカー", 3, "アイテム使用時に数字を4〜6個ランダムに消去"),
    ShopItem("operator_breaker", "演算子ブレイカー", 3, "アイテム使用時に演算子を4〜6個ランダムに消去"),
    ShopItem("small_stack", "小型バッグ", 3, "購入時にスタック上限を永続的に+1"),
    ShopItem("lucky_number", "幸運の数字", 2,
             f"購入時に数字のワイルド化率を永続的に+{LUCKY_STEP}%（最大100%）"),
    ShopItem("lucky_operator", "幸運の演算子", 2,
             f"購入時に演算子のワイルド化率を永続的に+{LUCKY_STEP}%（最大100%）"),
    ShopItem("subscription", "定期購入プラン", 5,
             f"購入時にショップの出現確率を永続的に+{VIP_STEP}%（最大{VIP_MAX_CHANCE}%）"),
    ShopItem("safety_net", "セーフティーネット", 7,
             "パッシブ：スタックが上限を超えてゲームオーバーになるとき1回だけ発動し、スタックをすべて消去"),
    ShopItem("vip_card", "VIP会員証", 5,
             f"パッシブ：持っている間、買い物が半額（切り捨て）。{VIP_USES}回使うとなくなる。"
             "0Pの品と解き放たれた○○には使われない"),
    ShopItem("scratch", "スクラッチ", 2,
             "使用時に選んだカードを1〜3枚消去。ターミナルでは a1 3 5 のようにスタックの番号を付ける"),
    ShopItem("combo_charm", "コンボのお守り", 3,
             "パッシブ：持っている間、コンボが途切れるまでのドロー回数+1（複数持つと重なる）"),
    ShopItem("pocket_watch", "近未来の懐中時計", 4, "次にドローをするまで時間が減らなくなる"),
    ShopItem("magic_mallet", "打ち出の小槌", 15,
             f"パッシブ：持っていると{MALLET_DRAWS}ドローに1回アイテムを1個生成する（{MALLET_MAX}個まで）。アイテム欄が満杯の時は生成されない"),
)

# Passive items work just by being owned; they cannot be activated.
PASSIVE_ITEM_KEYS = frozenset({"safety_net", "vip_card", "combo_charm", "magic_mallet"})
NO_DISCOUNT_KEYS = frozenset({"unleashed_number", "unleashed_operator"})

IMMEDIATE_ITEM_KEYS = frozenset({
    "time", "stack", "small_stack", "shelf", "organizer",
    "lucky_number", "lucky_operator", "unleashed_number", "unleashed_operator", "subscription",
})


class ExpressionError(ValueError):
    """Raised when a submitted expression is invalid."""


class FatalExpressionError(ExpressionError):
    """Raised when a submitted expression immediately ends the game."""


class DivisionByZeroError(FatalExpressionError):
    """An expression divides by zero (with / or as 0 to a negative power)."""


class InventoryFullError(ValueError):
    """Raised when obtaining an item requires choosing a replacement."""


@dataclass(frozen=True)
class Item:
    id: int
    symbol: str


@dataclass(frozen=True)
class ClearResult:
    score: int
    make10_count: int
    points: int
    total_points_earned: int
    art_award_counts: dict[str, int]


@dataclass(frozen=True)
class Highlight:
    expression: str
    awards: tuple[str, ...]
    consumed_count: int
    after_clear: bool

    @property
    def rank(self) -> tuple[int, int]:
        return len(self.awards), self.consumed_count


class Make10Game:
    def __init__(self, limit: int = 10, rng: random.Random | None = None,
                 difficulty: "Difficulty | None" = None) -> None:
        self.difficulty = difficulty or DIFFICULTY_BY_KEY["hard"]
        self.limit = limit
        self.rng = rng or random.Random()
        self.stack: list[Item] = []
        self.score = 0
        self.first_ten_draws: list[str] = []
        self.make10_count = 0
        self.points = 0
        self.total_points_earned = 0
        self.art_award_counts: dict[str, int] = {}
        self.combo_count = 0
        self.draws_since_make10 = 0
        self.last_art_awards: list[tuple[str, int]] = []
        self.main_time_cap = self.difficulty.time_cap
        self.unlimited_time = False
        self.shop_requested = False
        self.show_shop_lock = False
        self.shop_locked = False
        self.operators_unleashed = False
        self.numbers_unleashed = False
        self.lucky_number_percent = 0
        self.lucky_operator_percent = 0
        self.clear_result: ClearResult | None = None
        self.highlight: Highlight | None = None
        self.double_point_makes_remaining = 0
        self.hint_ids: frozenset[int] = frozenset()  # stack items the last cheat sheet pointed at
        self.vip_bonus = 0  # % added to the shop chance by 定期購入プラン
        self.safety_net_fired = False  # set when セーフティーネット saves the run; the loop reports it
        self.item_all_clear = False  # set when a breaker empties the stack
        self.listener = None  # listener(event, data): reports item use, purchases... (achievements)
        self.vip_charges: list[int] = []  # uses left on each VIP会員証 held, oldest first
        self.mallet_counts: list[int] = []  # draws so far towards the next item, per 打ち出の小槌 held
        self.mallet_made: list[int] = []  # items made so far, per 打ち出の小槌 held (MALLET_MAX at the most)
        self.time_frozen = False  # 近未来の懐中時計: the main time stands still until the next draw
        self.notices: list[str] = []  # messages from passive effects (打ち出の小槌), for the loop to show
        self.notice_sounds: list[str] = []  # and their sounds: shop_buy for an item got, item for one set off at once
        self.last_reward_key: str | None = None  # what the last ビックリ箱 / 打ち出の小槌 gave
        self.last_discount: tuple[int, int] | None = None  # (list price, paid) of the last VIP purchase
        self.last_points_earned = 0
        self.shop_slots = 3
        self.inventory_limit = MAX_INVENTORY
        self.inventory: list[ShopItem] = []
        self._next_id = 1
        self.last_drawn_item_id: int | None = None
        self.game_over_drawn_item_id: int | None = None

    @property
    def game_over(self) -> bool:
        return len(self.stack) > self.limit

    def draw(self, kind: str | None = None) -> Item:
        if self.game_over:
            raise RuntimeError("ゲームはすでに終了しています")
        if kind == "digit":
            pool = tuple("0123456789")
        elif kind == "operator":
            pool = tuple(symbol for symbol in self.draw_pool if not symbol.isdigit())
        else:
            pool = self.draw_pool
        drawn_symbol = self._pick_symbol(pool, kind)
        symbol = self._unleashed_symbol(drawn_symbol)
        if symbol == drawn_symbol:
            chance = self.lucky_number_percent if drawn_symbol.isdigit() else self.lucky_operator_percent
            if chance > 0 and (chance == 100 or self.rng.randrange(100) < chance):
                symbol = WILD_NUMBER if drawn_symbol.isdigit() else WILD_OPERATOR
        item = Item(self._next_id, symbol)
        self._next_id += 1
        self.stack.append(item)
        if (kind is None and len(self.stack) == self.limit
                and not (symbol.isdigit() or symbol == WILD_NUMBER)
                and all(card.symbol.isdigit() or card.symbol == WILD_NUMBER
                        for card in self.stack[:-1])):
            self._notify("only_operator_drawn", item)
        if len(self.first_ten_draws) < 10:
            self.first_ten_draws.append(drawn_symbol)
        self.last_drawn_item_id = item.id
        self.score += 1
        if kind is None:
            self.time_frozen = False  # 近未来の懐中時計 holds the time only until the next draw
        if self.score % 50 == 0:
            self.shop_slots += 1
        if kind is None:  # draws from 数字/演算子ドローボタン are item use: they never break a combo
            self.draws_since_make10 += 1
            if self.draws_since_make10 >= self.combo_window:
                self.combo_count = 0
        self._check_filled()
        self._catch_overflow()
        if self.game_over:
            self.game_over_drawn_item_id = item.id
        if kind is None:  # 打ち出の小槌 counts draws: one from 数字/演算子ドローボタン is item use, not a draw
            self._mallet_tick()
        return item

    def _sync_mallets(self) -> None:
        """One counter per 打ち出の小槌 held: a new mallet starts from 0, one given away drops its count."""
        held = sum(1 for entry in self.inventory if entry.key == "magic_mallet")
        while len(self.mallet_counts) < held:
            self.mallet_counts.append(0)
        del self.mallet_counts[held:]
        while len(self.mallet_made) < held:
            self.mallet_made.append(0)
        del self.mallet_made[held:]

    def mallet_counts_held(self) -> list[int]:
        self._sync_mallets()
        return list(self.mallet_counts)

    def mallet_made_held(self) -> list[int]:
        self._sync_mallets()
        return list(self.mallet_made)

    def _drop_mallet(self, nth: int) -> None:
        """The nth 打ち出の小槌 held leaves the items (with its counts)."""
        positions = [index for index, entry in enumerate(self.inventory) if entry.key == "magic_mallet"]
        del self.inventory[positions[nth]]
        del self.mallet_counts[nth]
        del self.mallet_made[nth]

    def _mallet_tick(self) -> None:
        """Each 打ち出の小槌 counts the draws since it came; every MALLET_DRAWS it makes an item (if there is
        room), and with its MALLET_MAX-th it is gone."""
        self._sync_mallets()
        spent = []
        for index in range(len(self.mallet_counts)):
            self.mallet_counts[index] += 1
            if self.mallet_counts[index] < MALLET_DRAWS:
                continue
            self.mallet_counts[index] = 0
            if len(self.inventory) >= self.inventory_limit:
                self.notices.append("打ち出の小槌：アイテム欄が満杯のため、アイテムは出ませんでした")
                self._notify("mallet_full", None)
                continue
            self.notices.append(self._grant_random_item(exclude="magic_mallet", source="打ち出の小槌"))
            # Got (shop_buy) or set off at once (item: only that one, not both one after the other).
            self.notice_sounds.append("item.mp3" if self.last_reward_key in IMMEDIATE_ITEM_KEYS else "shop_buy.mp3")
            self._notify("item_used", "magic_mallet")
            self.mallet_made[index] += 1
            if self.mallet_made[index] >= MALLET_MAX:
                spent.append(index)
            self.check_clear()
        for nth in reversed(spent):
            self._drop_mallet(nth)
            self.notices.append(f"打ち出の小槌は{MALLET_MAX}個のアイテムを出し終えて、消えました")
        self._sync_mallets()

    def _grant_random_item(self, exclude: str | None = None, source: str = "ビックリ箱") -> str:
        """An item as from a ビックリ箱: 解き放たれた○○ at 0.1% each, any other item equally likely."""
        rare_keys = ("unleashed_number", "unleashed_operator")
        roll = self.rng.randrange(1000)
        if roll < 2:
            reward = next(candidate for candidate in SHOP_CATALOG if candidate.key == rare_keys[roll])
        else:
            candidates = [candidate for candidate in SHOP_CATALOG
                          if candidate.key not in rare_keys and candidate.key != exclude
                          and self._item_can_appear(candidate)]
            reward = self.rng.choice(candidates)
        if reward.key in rare_keys:
            self._notify("purchased_item", reward.key)  # counts like paying 100P in the shop
        if reward.key in IMMEDIATE_ITEM_KEYS:
            immediate_result = self._apply_immediate_item(reward)
            result = (f"{source}から「{reward.name}」を入手し、即時発動しました！"
                      f"\n{immediate_result}")
        else:
            self.inventory.append(reward)
            result = f"{source}から「{reward.name}」を入手しました！"
        self.last_reward_key = reward.key
        return result

    def take_notices(self) -> list[str]:
        notices, self.notices = self.notices, []
        return notices

    def take_notice_sounds(self) -> list[str]:
        sounds, self.notice_sounds = self.notice_sounds, []
        return sounds

    @property
    def draw_pool(self) -> tuple[str, ...]:
        return self.difficulty.pool

    def _pick_operator(self, operators: tuple[str, ...]) -> str:
        special_share = self.difficulty.special_share
        if special_share is None:
            return self.rng.choice(operators)
        basic = tuple(symbol for symbol in operators if symbol in BASE_DRAW_POOL)
        special = tuple(symbol for symbol in operators if symbol not in BASE_DRAW_POOL)
        if not basic or not special:
            return self.rng.choice(operators)
        return self.rng.choice(special if self.rng.random() < special_share else basic)

    def _pick_symbol(self, pool: tuple[str, ...], kind: str | None) -> str:
        share = self.difficulty.operator_share
        if kind == "operator":  # 演算子ドローボタン follows the same special share
            return self._pick_operator(pool)
        if kind is not None or share is None:
            return self.rng.choice(pool)
        operators = tuple(symbol for symbol in pool if not symbol.isdigit())
        digits = tuple(symbol for symbol in pool if symbol.isdigit())
        return self._pick_operator(operators) if self.rng.random() < share else self.rng.choice(digits)

    def submit(self, expression: str, require_all: bool = False) -> tuple[Surd, list[Item]]:
        """Evaluate a direct expression and consume matching stack items.

        require_all (一問一答) rejects a formula that leaves any card unused.
        """
        self.last_art_awards = []
        source = close_parentheses(expression.replace(" ", ""))  # a ( left open is closed at the end
        if not source:
            raise ExpressionError("式を入力してください")
        if re.search(r"[^0-9+\-*/()^!r_log']", source):
            raise ExpressionError("使用できない文字が含まれています")
        reject_minus_runs(source)  # before matching, so the reason is the formula, not a missing "-"

        # Match the stack first: an expression the stack cannot build is only an
        # input error, even if it would divide by zero.
        used = self._find_items(source)
        if require_all and len(used) < len(self.stack):
            raise ExpressionError(f"すべてのカードを使ってください（あと{len(self.stack) - len(used)}枚）")
        parser = ExpressionParser(source)
        try:
            value = parser.parse()
        except FatalExpressionError as exc:
            if isinstance(exc, DivisionByZeroError):
                self._notify("divided_by_zero", exc)  # fatal error, on every difficulty
            raise
        if value != 10:
            raise ExpressionError(f"計算結果は {format_value(value)} です。10ではありません。")

        used_ids = {item.id for item in used}
        self.stack = [item for item in self.stack if item.id not in used_ids]
        self.make10_count += 1
        self._award_art_points(source, used, parser.inventory_processing)
        earned = 1 + sum(points for _, points in self.last_art_awards)
        earned = self._gain_points(earned, made_ten=True)
        self.last_points_earned = earned
        for title, _ in self.last_art_awards:
            self.art_award_counts[title] = self.art_award_counts.get(title, 0) + 1
        self._notify("made_ten", {"source": source, "symbols": self._consumed_symbols(source),
                                  "wild": any(item.symbol in (WILD_NUMBER, WILD_OPERATOR) for item in used)})
        highlight_awards = tuple(
            title for title, _ in self.last_art_awards if title != "コンボ！"
        )
        candidate = Highlight(source, highlight_awards,
                              len(used), self.clear_result is not None)
        if self.highlight is None or candidate.rank > self.highlight.rank:
            self.highlight = candidate
        return value, used

    def _gain_points(self, points: int, *, made_ten: bool = False) -> int:
        if self.double_point_makes_remaining > 0:
            points *= 2
            if made_ten:
                self.double_point_makes_remaining -= 1
        self.points += points
        self.total_points_earned += points
        return points

    def _award_art_points(self, source: str, used: list[Item], inventory_processing: bool = False) -> None:
        awards: list[tuple[str, int]] = []
        consumed = self._consumed_symbols(source)
        operators = [
            symbol
            for symbol in consumed
            if symbol in ("+", "-", "*", "/", "^", "!", "r", "log", "'")
        ]

        if source == "10":
            awards.append(("プリミティブ！", 1))
        if len(operators) >= 3:
            awards.append(("演算たくさん！", 1))
        if {"+", "-", "*", "/"}.issubset(operators):
            awards.append(("四則混合演算！！", 3))
        for operator in dict.fromkeys(operators):
            if operators.count(operator) >= 3:
                display_operator = "√" if operator == "r" else operator
                awards.append((f"{display_operator}収集家！", 2))
        digits = [symbol for symbol in consumed if symbol.isdigit()]  # each digit of 222 counts
        for digit in dict.fromkeys(digits):
            if digits.count(digit) >= 4:
                awards.append((f"{digit}愛好家！", 2))
        if any(symbol in source for symbol in "^!r'") or "log" in source:
            awards.append(("算数ではなく数学！", self.difficulty.math_award))
        if inventory_processing:
            awards.append(("在庫処理の鬼！", 1))
        if re.search(r"\d{3,}", source):
            awards.append(("ダイナミック！", 1))

        if self.combo_count > 0 and self.draws_since_make10 < self.combo_window:
            if self.draws_since_make10 >= 2:  # without コンボのお守り this combo would have ended
                self._notify("item_used", "combo_charm")
            self.combo_count += 1
            awards.append(("コンボ！", self.combo_count - 1))
        else:
            self.combo_count = 1
        self.draws_since_make10 = 0

        # This runs only after a valid expression consumed at least one item,
        # so the empty stack at game initialization can never trigger it.
        if used and not self.stack:
            awards.append((ALL_CLEAR, 2))

        # All Clear always comes last, so its own sound closes the announcement.
        self.last_art_awards = ([award for award in awards if award[0] != ALL_CLEAR]
                                + [award for award in awards if award[0] == ALL_CLEAR])

    def _find_items(self, source: str) -> list[Item]:
        """Match each visible symbol to the oldest available stack item."""
        available = list(self.stack)
        used: list[Item] = []
        for symbol in self._consumed_symbols(source):
            stack_symbol = "√" if symbol == "r" else symbol
            match = next((item for item in available if item.symbol == stack_symbol), None)
            if match is None and symbol.isdigit():
                match = next((item for item in available if item.symbol == WILD_NUMBER), None)
            if match is None and symbol in ("+", "-", "*", "/", "^", "!", "r", "log", "'"):
                match = next((item for item in available if item.symbol == WILD_OPERATOR), None)
            if match is None:
                raise ExpressionError(f"スタックに「{stack_symbol}」が足りません")
            used.append(match)
            available.remove(match)
        return used

    @staticmethod
    def _consumed_symbols(source: str) -> list[str]:
        """Return every visible stack-consuming symbol (parentheses are free)."""
        symbols: list[str] = []
        index = 0
        while index < len(source):
            if source.startswith("log", index):
                symbols.append("log")
                index += 3
                continue
            if source[index] not in "()_":
                symbols.append(source[index])
            index += 1
        return symbols

    @property
    def draw_time_bonus(self) -> int:
        return self.difficulty.draw_bonus

    def add_main_time(
        self, deadline: float, seconds: float, now: float | None = None
    ) -> float:
        """Add time up to the current cap, discarding any overflow."""
        now = time.monotonic() if now is None else now
        remaining = max(0.0, deadline - now)
        return now + min(remaining + seconds, self.main_time_cap)

    def finish_round(self) -> None:
        pass

    def shop_offers(self) -> list[ShopItem]:
        candidates = [item for item in SHOP_CATALOG
                      if not (item.key == "unleashed_operator" and self.operators_unleashed)
                      and not (item.key == "unleashed_number" and self.numbers_unleashed)
                      and self._item_can_appear(item)]
        count = min(self.shop_slots, len(candidates))
        return self.rng.sample(candidates, count)

    def item_status(self, item: ShopItem) -> str:
        """For permanent upgrades, where the value stands now and where buying takes it.

        Shown with the shop offer, because the main panel can scroll the current value out of sight.
        """
        key = item.key
        if key in ("lucky_number", "lucky_operator"):
            now = self.lucky_number_percent if key == "lucky_number" else self.lucky_operator_percent
            target = "数字" if key == "lucky_number" else "演算子"
            return f"{target}のワイルド化率 {now}% → {min(100, now + LUCKY_STEP)}%"
        if key == "subscription":
            base = round(self._base_shop_chance() * 100)
            after = base + min(max(0, VIP_MAX_CHANCE - base), self.vip_bonus + VIP_STEP)
            return f"ショップ出現率 {percent(self.shop_chance * 100)}% → {percent(after)}%"
        if key in ("stack", "small_stack"):
            return f"スタック上限 {self.limit} → {self.limit + (3 if key == 'stack' else 1)}"
        if key == "time":
            return f"時間の上限 {self.main_time_cap}秒 → {self.main_time_cap + 30}秒"
        if key == "organizer":
            return f"所持品の上限 {self.inventory_limit} → {self.inventory_limit + 1}"
        if key == "shelf":
            return f"陳列数 {self.shop_slots} → {self.shop_slots + SHELF_STEP}"
        return ""

    def _item_can_appear(self, item: ShopItem) -> bool:
        return not ((item.key == "lucky_number" and (self.numbers_unleashed or self.lucky_number_percent == 100))
                    or (item.key == "lucky_operator" and (self.operators_unleashed or self.lucky_operator_percent == 100))
                    or (item.key == "subscription" and self.shop_chance >= VIP_MAX_CHANCE / 100))

    def buy(self, item: ShopItem, replace_position: int | None = None) -> str | None:
        price = self.price_of(item)
        if self.points < price:
            raise ValueError("ポイントが足りません")
        self.last_discount = None
        discount = self._discount_applies(item)
        self._sync_vip()
        frees_slot = discount and self.vip_charges[0] == 1  # the card's last use frees its slot
        if (item.key not in IMMEDIATE_ITEM_KEYS and replace_position is None and not frees_slot
                and len(self.inventory) >= self.inventory_limit):
            raise InventoryFullError("インベントリが満杯です")
        if discount:
            self.vip_charges[0] -= 1
            if self.vip_charges[0] == 0:  # used up: the card leaves and its slot is free
                self.vip_charges.pop(0)
                self.inventory.remove(next(entry for entry in self.inventory if entry.key == "vip_card"))
                replace_position = None
            self.last_discount = (self.list_price(item), price)
            self._notify("item_used", "vip_card")
        if item.key in IMMEDIATE_ITEM_KEYS:
            self.points -= price
            result = self._apply_immediate_item(item)
            self.check_clear()
            self._notify("purchased_item", item.key)
            return result
        if len(self.inventory) >= self.inventory_limit:
            if replace_position is None:
                raise InventoryFullError("インベントリが満杯です")
            if not 1 <= replace_position <= len(self.inventory):
                raise ValueError("交換するアイテム番号が正しくありません")
            self.points -= price
            index = replace_position - 1
            discarded = self.inventory[index]
            if discarded.key == "vip_card":
                vip_index = sum(entry.key == "vip_card" for entry in self.inventory[:index])
                self.vip_charges.pop(vip_index)
            if discarded.key == "magic_mallet":
                self._sync_mallets()
                nth = sum(entry.key == "magic_mallet" for entry in self.inventory[:index])
                self.mallet_counts.pop(nth)
                self.mallet_made.pop(nth)
            self.inventory[index] = item
            self._notify("discarded_for_purchase", discarded.key)
            self._notify("purchased_item", item.key)
            return None
        self.points -= price
        self.inventory.append(item)
        self._notify("purchased_item", item.key)
        return None

    def _apply_immediate_item(self, item: ShopItem) -> str:
        self._notify("item_used", item.key)  # bought, or won from ビックリ箱: either way it took effect
        if item.key == "time":
            self.main_time_cap += 30
            self._notify("hourglass_obtained", None)  # bought or out of a ビックリ箱: both count
            return f"メインタイマーの上限が{self.main_time_cap}秒になりました"
        if item.key == "stack":
            self.limit += 3
            return f"スタック上限が{self.limit}個になりました"
        if item.key == "small_stack":
            self.limit += 1
            return f"スタック上限が{self.limit}個になりました"
        if item.key in ("lucky_number", "lucky_operator"):
            number_mode = item.key == "lucky_number"
            attribute = "lucky_number_percent" if number_mode else "lucky_operator_percent"
            unleashed = self.numbers_unleashed if number_mode else self.operators_unleashed
            chance = getattr(self, attribute) if unleashed else min(100, getattr(self, attribute) + LUCKY_STEP)
            setattr(self, attribute, chance)
            target = "数字" if number_mode else "演算子"
            effective_chance = 100 if unleashed else chance
            return f"現在の{target}のワイルド化率: {effective_chance}%"
        if item.key in ("unleashed_operator", "unleashed_number"):
            if item.key == "unleashed_number":
                self.numbers_unleashed = True
            else:
                self.operators_unleashed = True
            self.stack = [Item(entry.id, self._unleashed_symbol(entry.symbol)) for entry in self.stack]
            return "現在と今後のスタックを解き放ちました: " + format_stack(self.stack)
        if item.key == "subscription":
            self.vip_bonus = min(max(0, VIP_MAX_CHANCE - round(self._base_shop_chance() * 100)),
                                 self.vip_bonus + VIP_STEP)
            return f"ショップの出現確率が{percent(self.shop_chance * 100)}%になりました"
        if item.key == "shelf":
            self.shop_slots += SHELF_STEP
            return f"今後のショップ陳列数が{self.shop_slots}個になりました"
        if item.key == "organizer":
            self.inventory_limit += 1
            return f"アイテム所持上限が{self.inventory_limit}個になりました"
        raise ValueError("即時発動できないアイテムです")

    def _notify(self, event: str, data) -> None:
        if self.listener is not None:
            self.listener(event, data)

    def owns(self, key: str) -> bool:
        return any(entry.key == key for entry in self.inventory)

    @property
    def combo_window(self) -> int:
        """Draws without a 10 that end a combo: 2, plus 1 for every コンボのお守り owned."""
        return 2 + sum(1 for entry in self.inventory if entry.key == "combo_charm")

    def list_price(self, item: ShopItem) -> int:
        """The shelf price on this difficulty (解き放たれた○○ are cheaper on easier ones)."""
        return self.difficulty.unleashed_price if item.key in UNLEASHED_KEYS else item.price

    def price_of(self, item: ShopItem) -> int:
        """What the item costs now: VIP会員証 halves it (rounded down)."""
        price = self.list_price(item)
        return price // 2 if self._discount_applies(item) else price

    def _sync_vip(self) -> None:
        """One charge counter per VIP会員証 held: new cards start full, cards given away drop theirs."""
        held = sum(1 for entry in self.inventory if entry.key == "vip_card")
        while len(self.vip_charges) < held:
            self.vip_charges.append(VIP_USES)
        del self.vip_charges[held:]

    def vip_uses_left(self) -> list[int]:
        self._sync_vip()
        return list(self.vip_charges)

    def _discount_applies(self, item: ShopItem) -> bool:
        return self.owns("vip_card") and self.list_price(item) > 0 and item.key not in NO_DISCOUNT_KEYS

    def _catch_overflow(self) -> None:
        """セーフティーネット: instead of the game ending, the whole stack is cleared once."""
        if len(self.stack) > self.limit and self.owns("safety_net"):
            self.inventory.remove(next(entry for entry in self.inventory if entry.key == "safety_net"))
            self.stack = []
            self.safety_net_fired = True
            self._notify("item_used", "safety_net")

    def _base_shop_chance(self) -> float:
        # Hard reads the module constant at call time, so tests that patch SHOP_CHANCE keep working.
        return SHOP_CHANCE if self.difficulty.key == "hard" else self.difficulty.shop_chance

    @property
    def shop_chance(self) -> float:
        """Chance that a shop opens at the end of a round (定期購入プラン raises it)."""
        return self._base_shop_chance() + self.vip_bonus / 100  # vip_bonus itself stops at the cap

    def current_hint(self) -> frozenset[int]:
        """The cheat sheet's cards, while every one of them is still in the stack.

        Once any of them is used or broken the hint no longer adds up, so it is dropped.
        """
        if self.hint_ids and not self.hint_ids <= {entry.id for entry in self.stack}:
            self.hint_ids = frozenset()
        return self.hint_ids

    def activate_item(self, position: int, targets: list[int] | None = None) -> str:
        if not 1 <= position <= len(self.inventory):
            raise ValueError("その番号のアイテムはありません")
        was_over = self.game_over
        inventory_before = self.inventory.copy()
        item = self.inventory[position - 1]
        if item.key in PASSIVE_ITEM_KEYS:
            raise ValueError(f"{item.name}は持っているだけで効果を発揮します。使用はできません。")
        if targets and item.key != "scratch":
            raise ValueError("番号を付けて使えるのはスクラッチだけです")
        if item.key == "scratch":
            result = self._scratch(targets or [])
        elif item.key in IMMEDIATE_ITEM_KEYS:
            result = self._apply_immediate_item(item)
        elif item.key == "double":
            if self.double_point_makes_remaining > 0:
                self._notify("amplifier_overdose", item.key)
            self.double_point_makes_remaining += 5
            result = "次に5回10を作るまで、すべての獲得ポイントが2倍になります"
        elif item.key == "wild_number":
            self._add_stack_item(WILD_NUMBER)
            result = "ワイルド数字をスタックへ追加しました"
        elif item.key == "wild_operator":
            self._add_stack_item(WILD_OPERATOR)
            result = "ワイルド演算子をスタックへ追加しました"
        elif item.key == "power_operator":
            self._add_stack_item("^")
            result = "累乗演算子 ^ をスタックへ追加しました"
        elif item.key == "factorial_operator":
            self._add_stack_item("!")
            result = "階乗演算子 ! をスタックへ追加しました"
        elif item.key == "root_operator":
            self._add_stack_item("√")
            result = "平方根演算子 √ をスタックへ追加しました"
        elif item.key == "log_operator":
            self._add_stack_item("log")
            result = "対数演算子 log をスタックへ追加しました"
        elif item.key == "prime_operator":
            self._add_stack_item("'")
            result = "プライム演算子 ' をスタックへ追加しました"
        elif item.key == "cheat_sheet":
            expression = find_ten_expression(self.stack)
            if expression is None:
                # Which cheat sheet it was: the n-th one held (そこに無ければ無いですね counts presses of one sheet).
                self._notify("cheat_sheet_missed",
                             sum(entry.key == "cheat_sheet" for entry in self.inventory[:position - 1]))
                return ("現在のスタックから作れる10は見つかりませんでした。"
                        "カンニングペーパーは消費されません。")
            used_ids = {entry.id for entry in self._find_items(expression)}
            self.hint_ids = frozenset(used_ids)
            clue_items = [entry for entry in self.stack if entry.id in used_ids]
            result = "10を作れるスタックが見つかりました。\n\n" + format_stack(clue_items) + "\n"
        elif item.key == "digit_draw":
            drawn = self.draw("digit")
            result = f"数字をドローしました: {drawn.symbol}"
        elif item.key == "operator_draw":
            drawn = self.draw("operator")
            result = f"演算子をドローしました: {drawn.symbol}"
        elif item.key in ("breaker", "digit_breaker", "operator_breaker"):
            removed = self._break_stack(item.key)
            result = "消去しました: " + format_stack(removed)
            if not self.stack:
                earned = self._gain_points(2)
                self.item_all_clear = True  # the loop plays the All Clear sound
                self.art_award_counts["All Clear！"] = self.art_award_counts.get("All Clear！", 0) + 1
                result += f"\nAll Clear！+{earned}P  ポイント: {self.points}P"
        elif item.key == "shop_bell":
            if self.shop_locked:
                raise ValueError("ショップ縛り中は呼び鈴を使えません")
            self.shop_requested = True
            result = "呼び鈴でショップを呼び出しました"
        elif item.key == "pocket_watch":
            self.time_frozen = True
            result = "次にドローをするまで、残り時間が減らなくなりました"
        elif item.key == "surprise":
            result = self._grant_random_item()
            reward_key = self.last_reward_key
            if reward_key == "surprise":
                self._notify("surprise_chain", reward_key)
                earned = self._gain_points(1)
                result += f"\nなんという偶然！ +{earned}P  ポイント: {self.points}P"
        elif item.key == "hacking":
            if not self.stack:  # like the breakers: nothing to rewrite
                raise ValueError("スタックが空です")
            self.stack = [
                Item(stack_item.id, self._unleashed_symbol(self.rng.choice(HACKING_DRAW_POOL)))
                for stack_item in self.stack
            ]
            result = "スタックを一新しました: " + format_stack(self.stack)
        else:
            raise ValueError("使用できないアイテムです")
        if len(self.inventory) < len(inventory_before):
            # A card added by the item can use up a safety net before the item is removed.
            net_index = next(i for i, entry in enumerate(inventory_before)
                             if entry.key == "safety_net")
            if net_index < position - 1:
                position -= 1
        self.inventory.pop(position - 1)
        if not was_over and self.game_over:
            self._notify("item_overflow", item.key)
        self.check_clear()
        if item.key not in IMMEDIATE_ITEM_KEYS:  # immediate ones reported themselves when applied
            self._notify("item_used", item.key)
        return result

    def check_clear(self) -> None:
        # Only 解き放たれた数字 and 演算子 together clear the game; 100% wild rates alone do not.
        if self.numbers_unleashed and self.operators_unleashed and self.clear_result is None:
            self.clear_result = ClearResult(self.score, self.make10_count, self.points,
                                            self.total_points_earned, self.art_award_counts.copy())

    def _break_stack(self, kind: str = "breaker") -> list[Item]:
        if kind == "digit_breaker":
            candidates = [item for item in self.stack if item.symbol.isdigit() or item.symbol == WILD_NUMBER]
            minimum, maximum = 4, 6
        elif kind == "operator_breaker":
            candidates = [item for item in self.stack if item.symbol in
                          ("+", "-", "*", "/", "^", "!", "√", "log", "'", WILD_OPERATOR)]
            minimum, maximum = 4, 6
        else:
            candidates = self.stack
            minimum, maximum = 6, 8
        if not candidates:
            message = "スタックが空です" if kind == "breaker" else (
                "消去対象の数字がありません" if kind == "digit_breaker" else "消去対象の演算子がありません")
            raise ValueError(message)
        count = min(len(candidates), self.rng.randint(minimum, maximum))
        removed = self.rng.sample(candidates, count)
        removed_ids = {item.id for item in removed}
        self.stack = [item for item in self.stack if item.id not in removed_ids]
        return removed

    def _unleashed_symbol(self, symbol: str) -> str:
        if self.numbers_unleashed and symbol.isdigit():
            return WILD_NUMBER
        if self.operators_unleashed and symbol in ("+", "-", "*", "/", "^", "!", "√", "log", "'"):
            return WILD_OPERATOR
        return symbol

    def _scratch(self, targets: list[int]) -> str:
        """Remove the chosen cards (1-based stack positions): one to three."""
        if not self.stack:
            raise ValueError("消せるカードがありません。スクラッチは消費されません。")
        maximum = min(3, len(self.stack))
        numbered = "  ".join(f"{index}:{entry.symbol}" for index, entry in enumerate(self.stack, 1))
        if (not 1 <= len(targets) <= maximum or len(set(targets)) != len(targets)
                or not all(1 <= target <= len(self.stack) for target in targets)):
            raise ValueError(f"消すカードを1〜{maximum}枚選んでください（例: a1 3 5）。スタック: {numbered}")
        removed = [self.stack[target - 1] for target in sorted(targets)]
        self.stack = [entry for entry in self.stack if entry not in removed]
        return "消去しました: " + format_stack(removed)

    def _check_filled(self) -> None:
        """The stack has just become full: whether it can make a 10 at all is checked elsewhere."""
        if len(self.stack) == self.limit:
            self._notify("stack_filled", list(self.stack))

    def _add_stack_item(self, symbol: str) -> Item:
        item = Item(self._next_id, self._unleashed_symbol(symbol))
        self._next_id += 1
        self.stack.append(item)
        self._check_filled()
        self._catch_overflow()
        if self.game_over:
            self.game_over_drawn_item_id = item.id
        return item

    @staticmethod
    def _evaluate(source: str) -> "Surd":
        return ExpressionParser(source).parse()


def exact_log(base: Fraction, argument: Fraction) -> Fraction:
    """Return an exactly verified rational logarithm."""
    if base <= 0 or base == 1:
        raise ExpressionError("logの底は0より大きく、1以外にしてください")
    if argument <= 0:
        raise ExpressionError("logの真数は0より大きくしてください")
    try:
        approximation = math.log(float(argument)) / math.log(float(base))
    except (OverflowError, ValueError, ZeroDivisionError) as exc:
        raise ExpressionError("logを計算できません") from exc

    for denominator in range(1, 13):
        numerator = round(approximation * denominator)
        if abs(numerator) > 100:
            continue
        try:
            if base**numerator == argument**denominator:
                return Fraction(numerator, denominator)
        except (OverflowError, ZeroDivisionError):
            continue
    raise ExpressionError("logの結果が対応範囲の有理数になりません。結果が分母12以下、−100以上100以下の分数になる式にしてください。")


ROOT_TRIAL_PRIMES = tuple(p for p in range(2, 10_000) if all(p % q for q in range(2, math.isqrt(p) + 1)))
ROOT_PRIME_LIMIT = 10_000 ** 2  # a cofactor left below this after trial division is a prime
SURD_SUM_ERROR = "√を含む足し算・引き算の結果で割る計算には、この形では対応していません"
SURD_ROOT_ERROR = "√を含む足し算・引き算の結果の平方根は計算できません"
SURD_LOG_ERROR = "logの底と真数には、√を含む足し算・引き算の結果は使えません"
SURD_BIG_ERROR = "平方根の中の数が大きすぎて計算できません。1億以下の整数か、分子と分母が1万以下の分数にしてください。"
POWER_BIG_ERROR = "累乗の指数が大きすぎます。指数は−100以上100以下にしてください。"
# The answer of a power, held to 100,000 digits (2026-12-27): with an exponent up to 100 each time, powers of powers
# grew a hundredfold each ((((9^99)^99)^99)^99 is 92 million digits: minutes to work out). Counted without working
# it out: the base's longest numerator or denominator in digits, times the exponent (the browser version to the digit).
POWER_DIGIT_LIMIT = 100_000
VALUE_BIG_ERROR = "累乗の答えが大きすぎます。累乗の答えは10万桁以下にしてください。"
# A factorial's answer held to 100,000 digits (2026-12-30; till then the number itself to 100, so 102!/100! could
# not be worked out): under 2^332192 (bounded_multifactorial; the browser version to the bit).
FACTORIAL_BIG_ERROR = "階乗の値が大きすぎます。階乗の答えは10万桁以下にしてください。"
FACTORIAL_BIT_LIMIT = 332_192
# A fraction as the exponent (4^(3/2) = 8, 2^(1/2) = √2): computed when the answer is a whole number, a fraction
# or one with √ (what the game can write exactly). The same in the browser version.
EXPONENT_ERROR = "累乗の指数は整数か分数にしてください"
ROOT_DEGREE_ERROR = "分数の指数の分母が大きすぎます。分母は100以下にしてください。"
ROOT_INEXACT_ERROR = "分数の指数での累乗は、答えが整数・分数・√で表せるときだけ計算できます"


def exact_whole_root(number: int, degree: int) -> int | None:
    """The whole degree-th root of number >= 0 when there is one, else None."""
    if number < 2:
        return number
    root = 1 << (number.bit_length() // degree + 1)  # past the root: Newton's steps come down to the floor quickly
    while True:
        following = ((degree - 1) * root + number // root ** (degree - 1)) // degree
        if following >= root:
            break
        root = following
    while root ** degree > number:
        root -= 1
    while (root + 1) ** degree <= number:
        root += 1
    return root if root ** degree == number else None


def exact_odd_root(value: Fraction, degree: int) -> Fraction:
    """The odd root (degree 3, 5, ...) of a fraction, exactly (−8 -> −2 for degree 3)."""
    top = exact_whole_root(abs(value.numerator), degree)
    bottom = exact_whole_root(value.denominator, degree)
    if top is None or bottom is None:
        raise ExpressionError(ROOT_INEXACT_ERROR)
    return Fraction(-top if value < 0 else top, bottom)


class Surd:
    """An exact number with square roots in it: a sum of c * R.

    c is a Fraction and R a product of primes to fractional powers 0 < e < 1 (√2 = 2^(1/2),
    √√2 = 2^(1/4)), kept as a sorted tuple ((p, e), ...); () is the rational part. Distinct R are
    linearly independent over the rationals, so two numbers are equal exactly when their terms are,
    and log(√2)_32 = 10 or (√2)^20 = 1024 are seen exactly.
    """

    __slots__ = ("terms",)

    def __init__(self, terms=None) -> None:
        self.terms: dict[tuple, Fraction] = {key: c for key, c in (terms or {}).items() if c != 0}

    @staticmethod
    def of(value) -> "Surd":
        return value if isinstance(value, Surd) else Surd({(): Fraction(value)})

    def is_rational(self) -> bool:
        return all(not key for key in self.terms)

    def rational(self) -> Fraction:
        return self.terms.get((), Fraction(0))

    def is_zero(self) -> bool:
        return not self.terms

    def __eq__(self, other) -> bool:
        if isinstance(other, (int, Fraction)):
            other = Surd.of(other)
        return isinstance(other, Surd) and self.terms == other.terms

    __hash__ = None

    def __add__(self, other: "Surd") -> "Surd":
        terms = dict(self.terms)
        for key, c in other.terms.items():
            terms[key] = terms.get(key, Fraction(0)) + c
        return Surd(terms)

    def __neg__(self) -> "Surd":
        return Surd({key: -c for key, c in self.terms.items()})

    def __sub__(self, other: "Surd") -> "Surd":
        return self + (-other)

    @staticmethod
    def _times(key1, c1, key2, c2):
        """One term times another: whole powers of a prime move into the coefficient."""
        powers = dict(key1)
        for p, e in key2:
            powers[p] = powers.get(p, Fraction(0)) + e
        c = c1 * c2
        key = []
        for p in sorted(powers):
            e = powers[p]
            whole = e.numerator // e.denominator
            if whole:
                c *= Fraction(p) ** whole
                e -= whole
            if e:
                key.append((p, e))
        return tuple(key), c

    def __mul__(self, other: "Surd") -> "Surd":
        terms: dict[tuple, Fraction] = {}
        for key1, c1 in self.terms.items():
            for key2, c2 in other.terms.items():
                key, c = Surd._times(key1, c1, key2, c2)
                terms[key] = terms.get(key, Fraction(0)) + c
        return Surd(terms)

    def inverse(self) -> "Surd":
        if not self.terms:
            raise ZeroDivisionError
        if len(self.terms) == 1:
            ((key, c),) = self.terms.items()
            new_c = 1 / c
            new_key = []
            for p, e in key:  # p^-e = p^(1-e) / p
                new_c /= p
                new_key.append((p, 1 - e))
            return Surd({tuple(new_key): new_c})
        # A sum of square roots: times all its conjugates (√p -> -√p) the product is rational.
        if any(e != Fraction(1, 2) for key in self.terms for _, e in key):
            raise ExpressionError(SURD_SUM_ERROR)
        primes = sorted({p for key in self.terms for p, _ in key})
        if len(primes) > 5:
            raise ExpressionError(SURD_SUM_ERROR)
        others = Surd.of(1)
        for mask in range(1, 1 << len(primes)):
            flipped = {primes[i] for i in range(len(primes)) if mask >> i & 1}
            others = others * Surd({key: -c if sum(p in flipped for p, _ in key) % 2 else c
                                    for key, c in self.terms.items()})
        norm = self * others
        return others * Surd.of(1 / norm.rational())

    def __truediv__(self, other: "Surd") -> "Surd":
        return self * other.inverse()

    def __pow__(self, exponent: int) -> "Surd":
        if exponent < 0:
            return self.inverse() ** -exponent
        result, base = Surd.of(1), self
        while exponent:
            if exponent & 1:
                result = result * base
            exponent >>= 1
            if exponent:
                base = base * base
        return result

    def sqrt(self) -> "Surd":
        if not self.terms:
            return self
        if len(self.terms) > 1:
            raise ExpressionError(SURD_ROOT_ERROR)
        ((key, c),) = self.terms.items()
        if c < 0:
            raise ExpressionError("負の数の平方根は計算できません")
        # √(a/b) = √(a*b) / b, and a*b = s^2 * (primes left once each).
        n = c.numerator * c.denominator
        square, once = 1, []
        for p in ROOT_TRIAL_PRIMES:
            if n == 1:
                break
            if n % p:
                continue
            count = 0
            while n % p == 0:
                n //= p
                count += 1
            square *= p ** (count // 2)
            if count % 2:
                once.append(p)
        if n > 1:
            root = math.isqrt(n)
            if root * root == n:
                square *= root
            elif n < ROOT_PRIME_LIMIT:
                once.append(n)
            else:
                raise ExpressionError(SURD_BIG_ERROR)
        half = Fraction(1, 2)
        root_key, root_c = Surd._times(tuple((p, half) for p in sorted(once)), Fraction(square, c.denominator),
                                       tuple((p, e / 2) for p, e in key), Fraction(1))
        return Surd({root_key: root_c})

    def monomial(self, error: str) -> tuple[tuple, Fraction]:
        if len(self.terms) > 1:
            raise ExpressionError(error)
        return next(iter(self.terms.items()), ((), Fraction(0)))

    def approximate(self) -> float:
        """A float near the value (for messages only), added up in a fixed order of the roots."""
        total = 0.0
        for key in sorted(self.terms, key=surd_key_text):
            term = float(self.terms[key])
            for p, e in key:
                term *= p ** float(e)
            total += term
        return total


def surd_key_text(key: tuple) -> str:
    return "*".join(f"{p}^{e.numerator}/{e.denominator}" for p, e in key)


def digit_count(n: int) -> int:
    """The digits of a whole number, its sign left out (without str(): Python refuses over 4,300 digits)."""
    n = abs(n)
    if n < 10:
        return 1
    k = int(n.bit_length() * 0.30102999566398120)  # about log10(n): k or k + 1 digits... checked
    while 10 ** k <= n:
        k += 1
    while k > 1 and 10 ** (k - 1) > n:
        k -= 1
    return k


def number_text(n: int) -> str:
    """A whole number as written in a message: over 30 digits, its first 10 digits and how many there are
    (2026-12-27; the browser version's shortNumbers. str() alone failed over 4,300 digits)."""
    digits = digit_count(n)
    if digits <= 30:
        return str(n)
    return f"{'-' if n < 0 else ''}{abs(n) // 10 ** (digits - 10)}…（{digits}桁）"


def format_value(value: Surd) -> str:
    """The result shown for a formula that is not 10: exact, or about so much with roots in it."""
    if value.is_rational():
        fraction = value.rational()
        return number_text(fraction.numerator) if fraction.denominator == 1 \
            else f"{number_text(fraction.numerator)}/{number_text(fraction.denominator)}"
    try:
        approximate = value.approximate()
    except OverflowError:
        approximate = math.inf
    return "約" + format(approximate, ".6g") if math.isfinite(approximate) else "とても大きな数"


def surd_log(base: Surd, argument: Surd) -> Surd:
    """log with roots allowed: log(√2)_32 = 10. The answer itself is still rational."""
    if base.is_rational() and argument.is_rational():
        return Surd.of(exact_log(base.rational(), argument.rational()))
    base_key, base_c = base.monomial(SURD_LOG_ERROR)
    argument_key, argument_c = argument.monomial(SURD_LOG_ERROR)
    if base_c <= 0 or base == 1:
        raise ExpressionError("logの底は0より大きく、1以外にしてください")
    if argument_c <= 0:
        raise ExpressionError("logの真数は0より大きくしてください")
    def ln(key, c):
        total = math.log(float(c))
        for p, e in key:
            total += float(e) * math.log(p)
        return total

    try:
        approximation = ln(argument_key, argument_c) / ln(base_key, base_c)
    except (OverflowError, ValueError, ZeroDivisionError) as exc:
        raise ExpressionError("logを計算できません") from exc
    for denominator in range(1, 13):
        numerator = round(approximation * denominator)
        if abs(numerator) > 100:
            continue
        if base ** numerator == argument ** denominator:
            return Surd.of(Fraction(numerator, denominator))
    raise ExpressionError("logの結果が対応範囲の有理数になりません。結果が分母12以下、−100以上100以下の分数になる式にしてください。")


MINUS_RUN_ERROR = "-は3個以上続けて書けません。4--6（4-(-6)）のように2個までです。"


def close_parentheses(source: str) -> str:
    """( left open at the end are closed there: 7-(1-4 is 7-(1-4). A ) too many is left to the parser."""
    depth = 0
    for char in source:
        if char == "(":
            depth += 1
        elif char == ")":
            depth -= 1
            if depth < 0:
                return source
    return source + ")" * depth


def reject_minus_runs(source: str) -> None:
    """4--6 means 4-(-6), but a run of three or more minus signs is not a formula."""
    if "---" in source:
        raise ExpressionError(MINUS_RUN_ERROR)


def multifactorial(n: int, order: int = 1) -> int:
    """n(n-k)(n-2k)... down to 1 or more; 0 and every n <= k give their own start (0!! = 1)."""
    result = 1
    while n > 0:
        result *= n
        n -= order
    return result


def bounded_multifactorial(n: int, order: int = 1) -> "int | None":
    """n(n-k)(n-2k)..., or None when it is 2**FACTORIAL_BIT_LIMIT or more. Its size is reckoned first by a sum of
    logarithms (no work for what is far too big); only within a bit of the bound is it worked out and measured."""
    if n > 2 ** 53:
        return None
    bits = 0.0
    i = n
    while i > 1:
        bits += math.log2(i)
        if bits > FACTORIAL_BIT_LIMIT + 1:
            return None
        i -= order
    value = multifactorial(n, order)
    if bits > FACTORIAL_BIT_LIMIT - 1 and value.bit_length() > FACTORIAL_BIT_LIMIT:
        return None
    return value


def checked_power(value: Surd, exponent: int) -> Surd:
    """value ** exponent, unless the answer would be over POWER_DIGIT_LIMIT digits (VALUE_BIG_ERROR)."""
    longest = max([1] + [digit_count(part) for c in value.terms.values() for part in (c.numerator, c.denominator)])
    if longest * abs(exponent) > POWER_DIGIT_LIMIT:
        raise ExpressionError(VALUE_BIG_ERROR)
    return value ** exponent


class ExpressionParser:
    """Safe recursive-descent parser for the game's arithmetic symbols."""

    def __init__(self, source: str) -> None:
        self.source = source
        self.pos = 0
        self.inventory_processing = False

    def parse(self) -> Surd:
        reject_minus_runs(self.source)
        try:
            value = self.expression()
            if self.pos != len(self.source):
                self.fail()
            return value
        except (OverflowError, ValueError, ZeroDivisionError) as exc:
            if isinstance(exc, ExpressionError):
                raise
            raise ExpressionError("計算できない式です") from exc

    def expression(self) -> Surd:
        value = self.term()
        while self.peek() in ("+", "-"):
            operator = self.take()
            right = self.term()
            if value == 0 or right == 0:
                self.inventory_processing = True
            value = value + right if operator == "+" else value - right
        return value

    def term(self) -> Surd:
        value = self.power()
        while self.peek() in ("*", "/"):
            operator = self.take()
            right = self.power()
            if operator == "/" and right == 0:
                raise DivisionByZeroError("0で割ろうとしました")
            if (operator == "*" and (value in (0, 1) or right in (0, 1))) or (operator == "/" and right == 1):
                self.inventory_processing = True
            value = value * right if operator == "*" else value / right
        return value

    def power(self) -> Surd:
        value = self.prefix()
        if self.peek() == "^":
            self.take()
            power = self.power()
            exponent = power.rational()
            if not power.is_rational():
                raise ExpressionError(EXPONENT_ERROR)
            if abs(exponent.numerator) > 100:
                raise ExpressionError(POWER_BIG_ERROR)
            if exponent.denominator > 100:
                raise ExpressionError(ROOT_DEGREE_ERROR)
            if value == 0 and exponent < 0:
                raise DivisionByZeroError("0を負の数で累乗しようとしました")  # 1/0^n: a division by zero (fatal error)
            if exponent.denominator == 1:
                value = checked_power(value, exponent.numerator)
            elif value != 0:
                value = self.fraction_power(value, exponent)
        return value

    @staticmethod
    def fraction_power(value: Surd, exponent: Fraction) -> Surd:
        """value^(p/q), q > 1: the q-th root and the p-th power. q = (odd) * 2^k: the odd root must be exact;
        each 2 is a square root (√2 stays √2). A rational value is rooted first; one with √ in it is raised first
        (√2^(2/3) = 2^(1/3), which no √ writes)."""
        odd, halves = exponent.denominator, 0
        while odd % 2 == 0:
            odd //= 2
            halves += 1

        def root(number: Surd) -> Surd:
            if odd > 1:
                if not number.is_rational():
                    raise ExpressionError(ROOT_INEXACT_ERROR)
                number = Surd.of(exact_odd_root(number.rational(), odd))
            for _ in range(halves):
                number = number.sqrt()
            return number

        if value.is_rational():
            return checked_power(root(value), exponent.numerator)
        return root(checked_power(value, exponent.numerator))

    def prefix(self) -> Surd:
        if self.peek() == "-":
            self.take()
            if self.peek() == "-":
                # Two minus signs in a row only work right after a number: 4--6 is 4-(-6).
                # Elsewhere a minus is one negative sign; -(-3) needs its brackets.
                raise ExpressionError("-を2個続けられるのは 4--6 のように数の直後だけです。"
                                      "負の数を重ねるときは -(-3) のように括弧を使ってください。")
            # Unary minus binds looser than ^, so -2^2 is -(2^2) = -4.
            value = self.power()
            if value == 0:
                self.inventory_processing = True
            return -value
        if self.peek() == "r":
            self.take()
            return self.prefix().sqrt()  # √2 stays √2 (Surd), √4 is 2
        if self.source.startswith("log", self.pos):
            self.pos += 3
            base = self.power()
            if self.take() != "_":
                raise ExpressionError("logは log底_真数 の形で入力してください")
            argument = self.prefix()
            return surd_log(base, argument)
        return self.postfix()

    def postfix(self) -> Surd:
        value = self.primary()
        while self.peek() in ("!", "'"):
            operator = self.take()
            if operator == "'":
                value = Surd.of(0)
                continue
            # k marks in a row are the k-fold factorial: 5!! = 5*3*1, 7!!! = 7*4*1.
            # (3!)! needs brackets, as in mathematics.
            order = 1
            while self.peek() == "!":
                self.take()
                order += 1
            whole = value.rational()
            if not value.is_rational() or whole.denominator != 1 or whole < 0:
                raise ExpressionError("階乗には0以上の整数を使ってください")
            answer = bounded_multifactorial(whole.numerator, order)
            if answer is None:
                raise ExpressionError(FACTORIAL_BIG_ERROR)
            value = Surd.of(answer)
        return value

    def primary(self) -> Surd:
        char = self.peek()
        if char.isdigit():
            start = self.pos
            while self.peek().isdigit():
                self.take()
            digits = self.source[start : self.pos]
            if len(digits) > 1 and digits.startswith("0"):
                raise ExpressionError("多桁の数の先頭を0にはできません")
            return Surd.of(int(digits))
        if char == "(":
            self.take()
            value = self.expression()
            if self.take() != ")":
                self.fail()
            return value
        self.fail()

    def peek(self) -> str:
        return self.source[self.pos] if self.pos < len(self.source) else ""

    def take(self) -> str:
        char = self.peek()
        if char:
            self.pos += 1
        return char

    @staticmethod
    def fail() -> None:
        raise ExpressionError("数字と演算子の並びが正しくありません")


FIRST_TEN_PROOF_SECONDS = 20.0  # background budget for 「どうしようもないよね」
MAX_CONCATENATED_DIGITS = 7  # longer numbers exceed the solver's 1,000,000 bound anyway


def find_ten_expression(items: Iterable[Item], time_limit: float = 5.0,
                        raise_on_timeout: bool = False, pause=None, use_all: bool = False) -> str | None:
    """Find one valid expression using a subset of the stack, within a time budget.

    The search keeps values within |v| <= 1,000,000 and denominators <= 10,000.
    With raise_on_timeout, running out of time raises TimeoutError instead of
    returning None, so "no expression" can be told apart from "gave up".
    pause(), if given, is called every few hundred steps so a background search
    can let the window keep animating. use_all only accepts formulas using every card
    (the 一問一答 rule).
    """
    items = list(items)
    if not items:
        return None
    deadline = time.monotonic() + time_limit
    # Keyed by the multiset of symbols: two subsets holding the same symbols give the same values.
    memo: dict[tuple[str, ...], dict[Fraction, str]] = {}

    steps = [0]

    def check_time() -> None:
        if pause is not None:
            steps[0] += 1
            if steps[0] % 300 == 0:
                pause()
        if time.monotonic() > deadline:
            raise TimeoutError

    def digit_values(symbol: str) -> list[tuple[Fraction, str]]:
        if symbol.isdigit():
            return [(Fraction(int(symbol)), symbol)]
        if symbol == WILD_NUMBER:
            return [(Fraction(number), str(number)) for number in range(10)]
        return []

    def operator_values(symbol: str) -> tuple[str, ...]:
        if symbol == WILD_OPERATOR:
            return ("+", "-", "*", "/", "^", "!", "r", "log", "'")
        if symbol == "√":
            return ("r",)
        return (symbol,) if symbol in ("+", "-", "*", "/", "^", "!", "log", "'") else ()

    def add(result: dict[Fraction, str], value: Fraction, expression: str) -> None:
        # Bounds prevent giant factorial/power intermediates from dominating hints.
        if abs(value) <= 1_000_000 and value.denominator <= 10_000:
            result.setdefault(value, expression)

    def solve(mask: int) -> dict[Fraction, str]:
        indices = [index for index in range(len(items)) if mask & (1 << index)]
        key = tuple(sorted(items[index].symbol for index in indices))
        if key in memo:
            return memo[key]
        check_time()
        result: dict[Fraction, str] = {}

        if len(indices) == 1:
            for value, expression in digit_values(items[indices[0]].symbol):
                add(result, value, expression)

        # Any collection of digit items may be concatenated in any order.
        if (indices and len(indices) <= MAX_CONCATENATED_DIGITS
                and all(digit_values(items[index].symbol) for index in indices)):
            def concatenate(remaining: tuple[int, ...], digits: str) -> None:
                check_time()
                if not remaining:
                    add(result, Fraction(int(digits)), digits)
                    return
                # Keep hint generation bounded when several wild digits are present.
                if len(result) >= 2_000:
                    return
                tried = set()  # identical cards in the same place give the same number
                for offset, item_index in enumerate(remaining):
                    if items[item_index].symbol in tried:
                        continue
                    tried.add(items[item_index].symbol)
                    rest = remaining[:offset] + remaining[offset + 1 :]
                    for value, _ in digit_values(items[item_index].symbol):
                        digit = str(value.numerator)
                        if not digits and digit == "0" and rest:
                            continue
                        concatenate(rest, digits + digit)

            concatenate(tuple(indices), "")

        for op_index in indices:
            operations = operator_values(items[op_index].symbol)
            if not operations:
                continue
            remaining = mask ^ (1 << op_index)

            for operation in operations:
                if operation not in ("!", "r", "-", "'"):
                    continue
                for value, expression in solve(remaining).items():
                    if operation == "'":
                        add(result, Fraction(0), f"({expression})'")
                    elif operation == "!" and value.denominator == 1 and 0 <= value <= 8:
                        add(result, Fraction(math.factorial(value.numerator)), f"({expression})!")
                    elif operation == "r" and value >= 0:
                        numerator = math.isqrt(value.numerator)
                        denominator = math.isqrt(value.denominator)
                        if numerator**2 == value.numerator and denominator**2 == value.denominator:
                            add(result, Fraction(numerator, denominator), f"r({expression})")
                    elif operation == "-":
                        add(result, -value, f"-({expression})")

            # Split the operands around this binary operator item.
            left_mask = (remaining - 1) & remaining
            while left_mask:
                right_mask = remaining ^ left_mask
                if right_mask:
                    left_values = solve(left_mask)
                    right_values = solve(right_mask)
                    for left, left_expression in left_values.items():
                        for right, right_expression in right_values.items():
                            check_time()
                            for operation in operations:
                                expression = f"({left_expression}{operation}{right_expression})"
                                if operation == "+":
                                    add(result, left + right, expression)
                                elif operation == "-":
                                    add(result, left - right, expression)
                                elif operation == "*":
                                    add(result, left * right, expression)
                                elif operation == "/" and right != 0:
                                    add(result, left / right, expression)
                                elif operation == "^" and right.denominator == 1:
                                    exponent = right.numerator
                                    if abs(exponent) <= 12 and not (left == 0 and exponent < 0):
                                        add(result, left**exponent, expression)
                                elif operation == "log":
                                    try:
                                        value = exact_log(left, right)
                                    except ExpressionError:
                                        continue
                                    add(result, value, f"log{left_expression}_({right_expression})")
                left_mask = (left_mask - 1) & remaining

        memo[key] = result
        return result

    try:
        # Prefer a hint that consumes fewer stack items.
        for size in (range(len(items), len(items) + 1) if use_all else range(1, len(items) + 1)):
            for selected_indices in combinations(range(len(items)), size):
                mask = sum(1 << index for index in selected_indices)
                expression = solve(mask).get(Fraction(10))
                if expression is not None:
                    return expression[1:-1] if expression.startswith("(") and expression.endswith(")") else expression
    except TimeoutError:
        if raise_on_timeout:
            raise
        return None
    return None


def proves_no_ten(items: Iterable[Item], time_limit: float = 5.0, pause=None) -> bool:
    """True only when the search finished and found no way to make 10.

    Without any operator card the only possible formula is one number,
    so 10 needs a 1 and a 0 (or wild digits) on two different cards.
    """
    items = list(items)
    if not items:
        return True
    digit_like = [item for item in items if item.symbol.isdigit() or item.symbol == WILD_NUMBER]
    if len(digit_like) == len(items):
        ones = [item for item in items if item.symbol in ("1", WILD_NUMBER)]
        zeros = [item for item in items if item.symbol in ("0", WILD_NUMBER)]
        return not any(one is not zero for one in ones for zero in zeros)
    try:
        return find_ten_expression(items, time_limit, raise_on_timeout=True, pause=pause) is None
    except TimeoutError:
        return False


def format_fraction(value: Fraction) -> str:
    return str(value.numerator) if value.denominator == 1 else str(value)


def format_stack(items: Iterable[Item]) -> str:
    items = list(items)
    if not items:
        return "（空）"
    return "[ " + " | ".join(item.symbol for item in items) + " ]"


def timed_input(prompt: str, seconds: float | None, recall_text: str = "") -> str | None:
    """Read a line with a live countdown; return None at the deadline."""
    if seconds is None:
        try:
            return input(f"{prompt}> ")
        except EOFError:
            return "q"
    if os.name == "nt" and sys.stdin.isatty():
        return _timed_input_windows(prompt, seconds, recall_text)

    # Redirected input and non-Windows terminals retain the safe fallback.
    answers: queue.Queue[str] = queue.Queue(maxsize=1)

    def read() -> None:
        try:
            answers.put(input(f"{prompt}（残り{max(0, math.ceil(seconds))}秒）> "))
        except EOFError:
            answers.put("q")

    threading.Thread(target=read, daemon=True).start()
    try:
        return answers.get(timeout=max(0, seconds))
    except queue.Empty:
        return None


def _timed_input_windows(prompt: str, seconds: float, recall_text: str = "") -> str | None:
    import msvcrt

    deadline = time.monotonic() + max(0, seconds)
    typed: list[str] = []
    last_second: int | None = None

    def redraw(remaining: int) -> None:
        # Clear and redraw one terminal line while preserving what was typed.
        print(
            f"\r\x1b[2K{prompt}（残り{remaining}秒）> {''.join(typed)}",
            end="",
            flush=True,
        )

    while True:
        remaining = max(0, math.ceil(deadline - time.monotonic()))
        if remaining != last_second:
            redraw(remaining)
            last_second = remaining
        if time.monotonic() >= deadline:
            print()
            return None

        if not msvcrt.kbhit():
            time.sleep(0.03)
            continue

        char = msvcrt.getwch()
        if char in ("\x00", "\xe0"):
            special_key = msvcrt.getwch()
            if special_key == "H" and recall_text:  # Up arrow: recall the last failed expression.
                typed[:] = recall_text
                redraw(remaining)
            elif special_key == "P":  # Down arrow: return to an empty input line.
                typed.clear()
                redraw(remaining)
            continue
        if char == "\x03":
            raise KeyboardInterrupt
        if char == "\r":
            print()
            return "".join(typed)
        if char == "\b":
            if typed:
                typed.pop()
            redraw(remaining)
            continue
        if char.isprintable():
            typed.append(char)
            redraw(remaining)


def item_label(game: Make10Game, index: int) -> str:
    """The name shown for inventory slot `index` (0-based): VIP会員証 shows its uses left,
    打ち出の小槌 its draws towards the next item."""
    item = game.inventory[index]
    if item.key == "magic_mallet":
        nth = sum(1 for entry in game.inventory[:index] if entry.key == "magic_mallet")
        left = MALLET_MAX - game.mallet_made_held()[nth]
        return f"{item.name}（{game.mallet_counts_held()[nth]}/{MALLET_DRAWS}・あと{left}個）"
    if item.key != "vip_card":
        return item.name
    nth = sum(1 for entry in game.inventory[:index] if entry.key == "vip_card")
    return f"{item.name}（残り{game.vip_uses_left()[nth]}回）"


def inventory_text(game: Make10Game) -> str:
    if not game.inventory:
        return "（空）"
    return " / ".join(f"a{index + 1}:{item_label(game, index)}" for index in range(len(game.inventory)))


def display_width(text: str) -> int:
    return sum(0 if unicodedata.combining(char) else
               2 if unicodedata.east_asian_width(char) in ("W", "F") else 1 for char in text)


def print_item_table(items: Iterable[ShopItem], prices: list[int] | None = None,
                     statuses: list[str] | None = None) -> None:
    items = list(items)
    prices = prices if prices is not None else [item.price for item in items]
    name_width = max([display_width("アイテム名")] + [display_width(item.name) for item in items])
    number_width = max(2, len(str(len(items))))
    print(f"{'No':>{number_width}}  {'アイテム名'}{' ' * (name_width - display_width('アイテム名'))}  価格  効果")
    statuses = statuses if statuses is not None else [""] * len(items)
    for index, (item, price, status) in enumerate(zip(items, prices, statuses), 1):
        name = item.name + " " * (name_width - display_width(item.name))
        print(f"{index:>{number_width}}. {name}  {str(price) + 'P':>4}  {item.description}")
        if status:
            print(" " * (number_width + 2) + f"（{status}）")


def run_shop(game: Make10Game, audio: GameAudio | None = None) -> None:
    """Run one timed shop visit; at most one purchase is allowed."""
    if game.shop_locked:
        return
    audio = audio or GameAudio()
    audio.effect("shop_enter.mp3")
    offers = game.shop_offers()
    presenter.shop(game, offers)
    tracker.shop_opened(game, offers)
    deadline = time.monotonic() + SHOP_TIME_LIMIT
    while True:
        remaining = None if game.unlimited_time else deadline - time.monotonic()
        choice_input = presenter.ask_timed(
            "shop_buy",
            "購入番号を入力（Enterで何も買わずに退出）",
            remaining,
        )
        if choice_input is None:
            audio.effect("shop_no.mp3")
            print("ショップの制限時間が終了しました。何も買わずに退出します。")
            return
        choice = choice_input.strip()
        if not choice:
            audio.effect("shop_no.mp3")
            print("ショップを退出しました")
            return
        if not choice.isdigit() or not 1 <= int(choice) <= len(offers):
            audio.effect("error.mp3")
            print("陳列されている番号を入力してください。")
            continue
        item = offers[int(choice) - 1]
        immediate_result: str | None = None
        try:
            immediate_result = game.buy(item)
        except InventoryFullError:
            print(f"インベントリは最大{game.inventory_limit}個です: {inventory_text(game)}")
            while True:
                remaining = None if game.unlimited_time else deadline - time.monotonic()
                replacement_input = presenter.ask_timed(
                    "shop_exchange",
                    "交換する所持品をa番号で入力（Enterで購入を諦める）",
                    remaining,
                )
                if replacement_input is None:
                    audio.effect("shop_no.mp3")
                    print("ショップの制限時間が終了しました。ポイントを消費せず退出します。")
                    return
                replacement = replacement_input.strip().lower()
                if not replacement:
                    audio.effect("shop_no.mp3")
                    print("購入を諦めました。ポイントは消費されません。")
                    return
                match = re.fullmatch(r"a?(\d+)", replacement)
                if match is None:
                    audio.effect("error.mp3")
                    print("表示中のa番号、またはEnterを入力してください。")
                    continue
                try:
                    immediate_result = game.buy(item, int(match.group(1)))
                except ValueError as exc:
                    audio.effect("error.mp3")
                    print(exc)
                    continue
                break
        except ValueError as exc:
            audio.effect("error.mp3")
            print(exc)
            continue
        tracker.shop_purchase(game, item.key)
        audio.effect("shop_buy.mp3")
        if game.last_discount is not None:
            listed, paid = game.last_discount
            left = game.vip_uses_left()
            print(f"VIP会員証を使いました: {listed}P → {paid}P"
                  + (f"（残り{left[0]}回）" if left else "（使い切りました）"))
        if immediate_result is None:
            print(f"「{item.name}」を入手しました！（{item.description}）")
        else:
            print(f"「{item.name}」を購入し、即時発動しました！（{item.description}）")
            print(immediate_result)
        wait = PURCHASE_MESSAGE_SECONDS if audio.shop_purchase_wait else 0
        for seconds in range(wait, 0, -1):
            presenter.shop_countdown(game, seconds)
            time.sleep(1)
        print()
        return


ART_AWARD_ROWS = (
    ("プリミティブ！", "+1P", "演算子を使わず、そのまま10と入力して10を作る"),
    ("演算たくさん！", "+1P", "演算子を3個以上使って10を作る（-も1個ずつ数える）"),
    ("四則混合演算！！", "+3P", "+、-、*、/をすべて1回以上使って10を作る"),
    ("○○収集家！", "+2P", "同じ演算子を3個以上使って10を作る（特殊演算子も対象）"),
    ("●愛好家！", "+2P", "同じ数字を4回以上使って10を作る（222は2を3回と数える）"),
    ("算数ではなく数学！", "+1P", "^、!、√（入力はr）、log、'のいずれかを使って10を作る"),
    ("在庫処理の鬼！", "+1P", "0の加減算・掛け算、1の掛け算・割り算を使って10を作る"),
    ("ダイナミック！", "+1P", "3桁以上の数字を使って10を作る"),
    ("コンボ！", "+1P〜", "前の10からドロー1回以内に次の10を作る（2連続目+1P、3連続目+2P…）"),
    ("All Clear！", "+2P", "10作成またはブレイカーの消去でスタックを空にする"),
)


def print_art_award_table() -> None:
    rows = [("芸術点項目", "ボーナスポイント", "達成条件"), *ART_AWARD_ROWS]
    name_width = max(display_width(row[0]) for row in rows)
    points_width = max(display_width(row[1]) for row in rows)
    for name, points, condition in rows:
        print(name + " " * (name_width - display_width(name)) + "  "
              + points + " " * (points_width - display_width(points)) + "  " + condition)


def print_item_notes() -> None:
    print("\n【パッシブアイテム】")
    print("説明が「パッシブ」で始まるアイテムは使用できず、持っているだけで効果を発揮します。")
    print(f"セーフティーネットは1回発動すると消費されます。VIP会員証は{VIP_USES}回使うとなくなります。")
    print("コンボのお守りは持っている限り効果が続き、複数持つとその数だけ途切れるまでのドロー数が増えます。")
    print("VIP会員証の最後の1回を使う買い物は、インベントリが満杯でも入れ替えなしでできます（会員証の枠が空くため）。")
    print("\n【ブレイカーの補足】")
    print("ブレイカー系アイテムは、消去対象が最低消去数より少ない場合、対象をすべて消去します。")
    print("ブレイカー系アイテムは、消去対象が0個の場合は使用できず、アイテムを消費しません。")
    print("数字ブレイカーはワイルド数字も、演算子ブレイカーはワイルド演算子も消去対象に含みます。")
    print("ブレイカーでスタックを全消去するとAll Clear！として基本2Pを獲得します。")
    print("\n【ポイント増幅器の補足】")
    print("ポイント増幅器は次に5回10を作るまで、すべての獲得ポイントを2倍にします。")
    print("ポイント増幅器の残り回数は10作成時だけ減り、ブレイカーのAll Clear！やビックリ箱の偶然報酬も効果中は2倍です。")
    print("\n【ビックリ箱の補足】")
    print("ビックリ箱からは、解き放たれた数字・解き放たれた演算子も、それぞれ0.1%の確率で出現します。")
    print("残り99.8%は、ビックリ箱自身を含む他のアイテムで均等に分けます。")
    print("ビックリ箱からビックリ箱が出ると「なんという偶然！」として1Pを獲得します。")
    print("ビックリ箱の偶然報酬は累計ポイントにも加算され、ポイント増幅器の効果中は2Pになります。")
    print("\n【近未来の懐中時計の補足】")
    print("次にドローするまで残り時間が止まります。ショップに入っても、アイテムを使っても止まったままです。")
    print("数字ドローボタンなどアイテムによるドローでは、止まった時間は動き出しません。")
    print("\n【打ち出の小槌の補足】")
    print(f"持ってから{MALLET_DRAWS}回ドローするごとに、ビックリ箱と同じ確率でアイテムを1個生成します（打ち出の小槌自身は出ません）。")
    print(f"1つの打ち出の小槌が生成するのは{MALLET_MAX}個までで、{MALLET_MAX}個目を生成すると消えます。")
    print(f"アイテム欄には、次の生成までのドロー回数と残りの数が「打ち出の小槌（3/{MALLET_DRAWS}・あと7個）」のように表示されます。")
    print("生成するときにアイテム欄が満杯だと、その回は生成されません（生成した数にも数えません）。"
          "数字ドローボタン・演算子ドローボタンによるドローは数えません。")
    print("複数持つと、それぞれが別々に数えて生成します。")


@dataclass(frozen=True)
class ManualPage:
    """One page of the 説明書: a title, a picture made of game parts, and a few lines of text.

    figure is a tuple of parts, drawn top to bottom (the terminal prints the ones it can as text):
      ("cards", symbols, picked, slots)  a row of stack cards; picked: indices drawn as chosen;
                                         slots: the stack size, so empty places show (0: none)
      ("formula", text)                  a formula in big type
      ("arrow",)                         a downward arrow
      ("note", text, tone)               a short caption; tone "", "good" or "bad"
      ("timer", fraction, text)          the main timer bar
      ("items", labels)                  inventory or shop buttons
    """
    title: str
    lines: tuple[str, ...]
    figure: tuple = ()
    window_lines: tuple[str, ...] = ()  # the text in the window version, when it differs
    link: tuple[str, str] | None = None  # (words in the text, achievement): clicking them in the window unlocks it

    def text(self, window: bool) -> tuple[str, ...]:
        return self.window_lines if window and self.window_lines else self.lines


@dataclass(frozen=True)
class ManualTab:
    key: str
    title: str
    pages: tuple[ManualPage, ...]


def _cards(symbols, picked=(), slots=0):
    return ("cards", tuple(symbols), tuple(picked), slots)


def _build_manual() -> tuple[ManualTab, ...]:
    hard = DIFFICULTY_BY_KEY["hard"]
    award_lines = tuple(f"・{name}（{points}）：{condition}" for name, points, condition in ART_AWARD_ROWS)
    difficulty_lines = tuple(
        f"・{d.name}：スタック{d.stack_limit}枚・開始{d.thinking_time}秒（上限{d.time_cap}秒）・"
        f"ドローで+{d.draw_bonus}秒・ショップ{round(d.shop_chance * 100)}%"
        for d in DIFFICULTIES)
    game_pages = (
        ManualPage(
            "ゲームの目的",
            ("手持ちのカード（スタック）を組み合わせて、計算結果が10になる式を作るゲームです。",
             "10を作ると、使ったカードはスタックから消えます。",
             "カードは1枚ずつ増えていきます。あふれる前に、どんどん10を作りましょう。"),
            (_cards("7+35*", picked=(0, 1, 2)), ("arrow",), ("formula", "7+3 = 10"),
             _cards("5*"), ("note", "残ったカードは、次の10に使えます", "good")),
        ),
        ManualPage(
            "ドローとスタック",
            ("何も入力せずにEnterを押すと、カードを1枚引きます。これを「ドロー」と呼びます。",
             "引いたカードはスタックに加わります。",
             f"スタックに置けるカードの数には上限があり（ハードは{hard.stack_limit}枚）、上限を超えるとゲームオーバーです。",
             "満杯のときにドローすると、そのままゲームオーバーになるので注意しましょう。"),
            (_cards("38+1-*7/62", slots=10), ("note", "満杯！ 次にドローすると上限を超えてゲームオーバー", "bad")),
            ("「次をドロー」ボタン（何も入力せずにEnterでも可）で、カードを1枚引きます。これを「ドロー」と呼びます。",
             "引いたカードはスタックに加わります。",
             f"スタックに置けるカードの数には上限があり（ハードは{hard.stack_limit}枚）、上限を超えるとゲームオーバーです。",
             "満杯になると「次をドロー」ボタンが赤くなります。そのままドローするとゲームオーバーなので注意しましょう。"),
        ),
        ManualPage(
            "式の入力",
            ("式はキーボードで入力し、Enterで提出します。",
             "掛け算は *、割り算は / で入力します。",
             "1回ドローする間に、10は何回でも作れます。",
             "式が間違っていても、失うのは時間だけです。失敗した直後は↑キーで直前の式を呼び戻せます。"),
            (_cards("3*2+4", picked=(0, 1, 2, 3, 4)), ("arrow",), ("formula", "3*2+4 = 10")),
            ("式は次のどの方法でも入力できます。混ぜて使っても構いません。",
             "・スタックのカードをクリックする（もう一度クリックで取り消し）",
             "・画面左下のキーを押す",
             "・キーボードで入力する（× は *、÷ は / で入力）",
             "式ができたら「決定」かEnterで提出します。1回ドローする間に、10は何回でも作れます。",
             "式が間違っていても、失うのは時間だけです。「↶ 復元」か↑キーで直前の式を呼び戻せます。"),
        ),
        ManualPage(
            "数字も演算子もカードから",
            ("式に使えるのは、スタックにあるカードだけです。+ や * などの演算子も、カードとして引く必要があります。",
             "数字だけ、演算子だけでは10を作れません。足りないカードはドローで集めましょう。",
             "丸括弧 ( ) だけは、カードがなくてもいくつでも使えます。",
             "カードの並び順は関係ありません。スタックを全部使い切る必要もありません。"),
            (_cards("55", slots=5), ("formula", "5+5"), ("note", "スタックに「+」が足りません", "bad")),
        ),
        ManualPage(
            "2桁以上の数と括弧",
            ("数字のカードを並べると、2桁以上の数として使えます。1 と 2 で 12、1・0・0 で 100 です。",
             "ただし、017 のように先頭に 0 を置くことはできません。",
             "* と / は、+ と - より先に計算します。",
             "計算の順番を変えたいときは、括弧を使いましょう。閉じ忘れた ( は、式の最後で自動的に閉じます。"),
            (_cards("12-2", picked=(0, 1, 2, 3)), ("formula", "12-2 = 10"),
             _cards("23+2*", picked=(0, 1, 2, 3, 4)), ("formula", "(2+3)*2 = 10")),
        ),
        ManualPage(
            "マイナスの数",
            ("マイナスの数も使えます。4-(-6) と 4--6 はどちらも10で、どちらも「-」のカードを2枚使います。",
             "- を2つ続けて書けるのは、4--6 のように数の直後だけです。"
             "それ以外の場所では、- 1つが負の符号になります（2*-3 は可、2*--3 は不可）。",
             "- を3つ以上続けて書くことはできません。",
             "-2^2 は -(2^2) = -4 と計算します。(-2)^2 は 4 です。"),
            (_cards("4--6", picked=(0, 1, 2, 3)), ("formula", "4--6 = 10"), ("note", "4-(-6) と同じ意味です", "")),
        ),
        ManualPage(
            "制限時間",
            ("残り時間が0秒になるとゲームオーバーです。",
             f"ドローすると時間が増え（ハードは+{hard.draw_bonus}秒）、10を作ると+{DRAW_TIME_BONUS}秒増えます。",
             f"時間には上限があり（ハードは{hard.time_cap}秒）、上限を超えた分は切り捨てられます。",
             "開始時の時間・増える量・上限は、難易度で変わります。",
             "ショップにいる間と、10が完成した演出の間は、時間が止まります。"),
            (("timer", 0.35, "21 秒"), ("note", "ドローで増え、10を作っても増える", "good")),
            ("画面左上のタイマーが0秒になるとゲームオーバーです。",
             f"ドローすると時間が増え（ハードは+{hard.draw_bonus}秒）、10を作ると+{DRAW_TIME_BONUS}秒増えます。",
             f"時間には上限があり（ハードは{hard.time_cap}秒）、上限を超えた分は切り捨てられます。",
             "開始時の時間・増える量・上限は、難易度で変わります。",
             "ショップにいる間と、10が完成した演出の間は、時間が止まります。",
             "残り10秒を切ったり、スタックが満杯に近づいたりすると、背景が赤く脈打ちます。"),
        ),
        ManualPage(
            "ゲームオーバー",
            ("次のどちらかになると、ゲームオーバーです。",
             "・スタックが上限を超える",
             "・残り時間が0秒になる",
             "q を入力すると、自分でゲームを終える（ギブアップする）こともできます。"),
            (_cards("38+1-*7/62", slots=10), ("arrow",), _cards("38+1-*7/62+", slots=10),
             ("note", "11枚目でゲームオーバー", "bad")),
            ("次のどちらかになると、ゲームオーバーです。",
             "・スタックが上限を超える",
             "・残り時間が0秒になる",
             "「ギブアップ」ボタン（または q）で、自分でゲームを終えることもできます。"),
        ),
        ManualPage(
            "リザルト",
            ("ゲームが終わると、リザルトが表示されます。",
             "・スコア：それまでにドローした回数",
             "・10を作った回数、ポイント、達成した芸術点",
             "・このゲームのハイライト：いちばん芸術的だった式",
             "「ちなみに...」では、残ったスタックで作れた10の式を教えてくれることがあります。",
             "リザルトでEnterを押すと、同じ難易度ですぐに次のゲームを始められます。"),
        ),
        ManualPage(
            "ポイントと芸術点",
            ("10を作ると1Pもらえます。ポイントはショップで使います。",
             "工夫した式を作ると「芸術点」として、ボーナスポイントが加算されます。",
             "1つの式で、いくつもの芸術点を同時にもらえます。どんな芸術点があるかは、次のページで紹介します。"),
            (_cards("2*3+8/2-05", picked=tuple(range(9))), ("formula", "2*3+8/2-0 = 10"),
             ("note", "四則混合演算！！ +3P　演算たくさん！ +1P　在庫処理の鬼！ +1P", "good")),
        ),
        ManualPage("芸術点の一覧", award_lines),
        ManualPage(
            "芸術点の補足",
            ("コンボ！：前に10を作ってからドロー1回以内に次の10を作ると、コンボになります。"
             "2連続目で+1P、3連続目で+2P…と増えていきます。",
             "10を作らずに2回ドローすると、コンボは途切れます。アイテムを使うだけでは途切れません。",
             "数字・演算子ドローボタンでのドローはドロー回数（スコア）に含みますが、コンボは途切れません。",
             "All Clear！：10を作ってスタックを空にすると+2Pです。ブレイカー系のアイテムで空にしても達成できます。",
             "在庫処理の鬼！：計算結果が0や1になる部分を使った式も対象です（例: 10+(3-3)、10/(2-1)）。"
             "*12 や /16 のように、多桁の数の先頭が1なだけの場合は対象外です。"),
        ),
        ManualPage(
            "ショップ",
            (f"ドローするとき、ときどきショップが開きます（ハードは{round(hard.shop_chance * 100)}%）。",
             f"ショップでは{SHOP_TIME_LIMIT}秒以内に、並んだ品から1つまで買えます。何も買わずに出ても構いません。",
             "ショップにいる間は、残り時間が減りません。",
             "並ぶ品は最初3つで、50回ドローするごとに1つ増えます。",
             "スタックが上限を超えたドローでも、ショップが開くことがあります。バッグを買って上限を増やせば、ゲームを続けられます。",
             "各アイテムの効果は、メインメニューの「アイテム一覧」で確認できます。"),
            (("items", ("砂時計　3P", "ワイルド数字　3P", "呼び鈴　2P")), ("note", "1回のショップで買えるのは1つまで", "")),
        ),
        ManualPage(
            "アイテムの使い方",
            ("買ったアイテムは所持品に入り、a1・a2 のように番号を入力すると使えます。",
             f"所持品は最初{MAX_INVENTORY}つまで持てます。満杯のときは、持っている品と入れ替えるか、購入をあきらめます。",
             "アイテムには3つの種類があります。",
             "・使うと効果が出るもの（使うとなくなります）",
             "・買った瞬間に効果が出るもの（所持品の枠を使いません）",
             "・パッシブ：持っているだけで効果が出るもの（使うことはできません）"),
            (("items", ("a1: ワイルド数字", "a2: 呼び鈴", "a3: セーフティーネット　◆常時")),),
            ("買ったアイテムは画面右下の所持品欄に入り、ボタンを押すと使えます。マウスを乗せると説明が出ます。",
             f"所持品は最初{MAX_INVENTORY}つまで持てます。満杯のときは、持っている品と入れ替えるか、購入をあきらめます。",
             "アイテムには3つの種類があります。",
             "・使うと効果が出るもの（使うとなくなります）",
             "・買った瞬間に効果が出るもの（所持品の枠を使いません）",
             "・パッシブ：持っているだけで効果が出るもの（使うことはできません。「◆常時」と表示）"),
        ),
        ManualPage(
            "ワイルド",
            ("ワイルドのカードは、好きな記号として使えます。ワイルド数字は0〜9のどれか、ワイルド演算子は演算子のどれかです。",
             "式を普通に入力すると、足りない記号にワイルドが自動で割り当てられます。",
             "ワイルドはショップで買えます。「幸運の数字」「幸運の演算子」を買うと、ドローでも出るようになります。"),
            (_cards((WILD_NUMBER, "+", "7")), ("formula", "3+7 = 10"),
             ("note", "数 ✦ を 3 として使用", "good")),
            ("金色のワイルドカードは、好きな記号として使えます。「数 ✦」は0〜9のどれか、「式 ✦」は演算子のどれかです。",
             "カードをクリックすると、何として使うかを選べます。キーボードで入力した場合は、足りない記号に自動で割り当てられます。",
             "ワイルドはショップで買えます。「幸運の数字」「幸運の演算子」を買うと、ドローでも出るようになります。"),
        ),
        ManualPage(
            "特殊演算子",
            ("ショップでは、特殊な演算子も手に入ります（難易度マスマティクスでは、ドローでも出ます）。",
             "・^ 累乗：2^3 = 8",
             "・! 階乗：3! = 6。続けると 5!! = 5×3×1 = 15",
             "・√ 平方根：入力は r。r9 = 3",
             "・log 対数：log底_真数 と入力。log2_8 = 3",
             "・' プライム：数のあとにつけると 0。7' = 0"),
            (_cards("3!+4", picked=(0, 1, 2, 3)), ("formula", "3!+4 = 10")),
        ),
        ManualPage(
            "難易度",
            ("ゲーム開始のあとに、難易度を選びます。",
             *difficulty_lines,
             "マスマティクスは、ハードをクリアすると解禁されます。特殊演算子もドローで出るようになります。",
             "はじめての人は、イージーがおすすめです。難易度選択の 0 から、チュートリアルも遊べます。"),
        ),
        ManualPage(
            "ゲームクリア",
            (f"ショップには、まれに「解き放たれた数字」と「解き放たれた演算子」が並びます（ハードは各{hard.unleashed_price}P）。",
             "両方を手に入れるとゲームクリアです！ それ以降、数字と演算子はすべてワイルドになります。",
             "クリアするとその時点の成績が確定し、そのまま自由にプレイを続けるか選べます（選んでいる間は時間が止まります）。",
             "自由プレイの分の成績は、リザルトに括弧で表示されます。"),
            (_cards((WILD_NUMBER, WILD_OPERATOR, WILD_NUMBER, WILD_OPERATOR, WILD_NUMBER)),
             ("note", "すべてがワイルドに！", "good")),
        ),
        ManualPage(
            "実績と記録",
            ("条件を満たすと、実績が解除されます。メインメニューの「実績」で確認できます。",
             "実績の中には、新しい難易度や一問一答の問題、裏コマンドが解禁されるものもあります。",
             "一部の実績は隠し実績となっており、達成条件の代わりにヒントが隠されています。",
             "ヒントを頼りに隠し実績の達成を目指してください。例えば、ここをクリックすると実績を獲得できます。",
             "裏コマンドはメインメニューで入力します。複数使うときは半角カンマで区切ります。",
             "メインメニューの「記録」では、これまでの成績や自己ベストを確認できます。"),
            link=("ここをクリックすると実績を獲得できます", "prepared"),  # 隠し実績「せっかく準備したんだから」
        ),
    )
    quiz_pages = (
        ManualPage(
            "一問一答とは",
            ("並んだカードを、すべて使って10を作るパズルです。",
             "1枚でも使わずに残すと、正解になりません。",
             "制限時間はありません。間違えても、何度でもやり直せます。",
             "式の書き方は、Make10モードと同じです。",
             "あきらめるときは q を入力します（ギブアップ）。"),
            (_cards("23+2*", picked=(0, 1, 2, 3, 4)), ("arrow",), ("formula", "(2+3)*2 = 10"),
             ("note", "すべてのカードを使えば正解", "good")),
            ("並んだカードを、すべて使って10を作るパズルです。",
             "1枚でも使わずに残すと、正解になりません。",
             "制限時間はありません。間違えても、何度でもやり直せます。",
             "式の書き方は、Make10モードと同じです。",
             "あきらめるときは「ギブアップ」ボタン（または q）です。"),
        ),
        ManualPage(
            "問題の解禁",
            ("問題は、それぞれ実績と結びついています。対応する実績を解除すると、その問題が遊べるようになります。",
             "問題は、レア度の低い順に並んでいます。正解した問題には ✓ が付きます。",
             "問題一覧でEnterだけを押すと、まだ解いていない最初の問題が始まります。",
             "ワイルドのカードや特殊演算子が出てくる問題もあります。"),
        ),
    )
    return (ManualTab("game", "Make10モード", game_pages), ManualTab("quiz", "一問一答", quiz_pages))


MANUAL = _build_manual()


def figure_text(figure) -> list[str]:
    """The terminal's version of a page picture."""
    lines = []
    for part in figure:
        kind = part[0]
        if kind == "cards":
            symbols, slots = part[1], part[3]
            row = format_stack(Item(index, symbol) for index, symbol in enumerate(symbols)) if symbols else "[ ]"
            if slots and not symbols:
                row += "  （スタックが空）"
            elif slots:
                row += f"  （{len(symbols)}/{slots}）"
            lines.append("  " + row)
        elif kind == "formula":
            lines.append("  " + part[1])
        elif kind == "arrow":
            lines.append("  ↓")
        elif kind == "note":
            lines.append("  " + part[1])
        elif kind == "items":
            lines.append("  " + " / ".join(part[1]))
    return lines


def manual_help() -> str:
    return "Enter/n: 次へ　p: 前へ　t: タブ切替　番号: そのページへ　q: 戻る > "


# What the window sends when the words of a page's link are clicked (nobody types this at a prompt).
MANUAL_LINK = "\x00manual-link"


def run_manual() -> bool:
    """Page through the 説明書. True back to the menu; False when input ends."""
    tab, page = 0, 0
    show = True
    while True:
        pages = MANUAL[tab].pages
        if show:
            presenter.manual(MANUAL, tab, page)
            show = False
        try:
            choice = presenter.ask("manual", manual_help()).strip().lower()
        except EOFError:
            return False
        if choice in ("q", "b", "back"):
            return True
        if choice == MANUAL_LINK:
            link = pages[page].link
            if link is not None:
                tracker.unlock_outside_game(link[1])
            continue
        if choice in ("", "n"):
            if page + 1 < len(pages):
                page, show = page + 1, True
            else:
                print("最後のページです。q でメニューへ戻ります（t で別のタブへ）。")
        elif choice == "p":
            if page > 0:
                page, show = page - 1, True
            else:
                print("最初のページです。")
        elif choice == "t":
            tab, page, show = (tab + 1) % len(MANUAL), 0, True
        elif re.fullmatch(r"t\d+", choice) and 1 <= int(choice[1:]) <= len(MANUAL):
            tab, page, show = int(choice[1:]) - 1, 0, True
        elif choice.isdigit() and 1 <= int(choice) <= len(pages):
            page, show = int(choice) - 1, True
        else:
            print(f"n・p・t・1〜{len(pages)}・q のどれかを入力してください。")


def print_rules(limit: int = 10) -> None:
    """The whole 説明書 at once, as text (every tab and page in order)."""
    presenter.banner(" CreaTEN  説明書")
    for tab in MANUAL:
        print(f"\n■■ {tab.title} ■■")
        for page in tab.pages:
            print(f"\n【{page.title}】")
            for line in figure_text(page.figure):
                print(line)
            for line in page.text(False):
                print(line)
    print()


def result_art_award_titles(*counts: dict[str, int]) -> list[str]:
    """Return fixed award titles followed by any expression-specific enthusiast titles."""
    titles = list(ART_AWARD_TITLES)
    dynamic_titles = sorted({
        title
        for award_counts in counts
        for title in award_counts
        if title.endswith(("収集家！", "愛好家！"))
    })
    titles.extend(title for title in dynamic_titles if title not in titles)
    return titles


@dataclass(frozen=True)
class ResultReport:
    """Everything a result screen shows, independent of how it is drawn."""
    headline: tuple[str, ...]
    cleared: bool
    stats: tuple[tuple[str, str], ...]
    awards: tuple[tuple[str, str], ...]
    free_play: bool
    highlight: Highlight | None
    highlight_suffix: str
    reward_notice: bool
    trivia: str | None
    achievements: tuple[str, ...] = ()  # unlocked during this game
    difficulty: str = ""                # its display name
    new_bests: tuple[str, ...] = ()      # personal bests beaten by this game


def print_result(report: ResultReport) -> None:
    print("\n" + "=" * 54)
    for line in report.headline:
        print(line)
    if report.difficulty:
        print(f"難易度: {report.difficulty}")
    for label, value in report.stats:
        print(f"{label}: {value}")
    print("芸術点項目と達成回数:")
    for title, count in report.awards:
        print(f"  {title}: {count}回")
    if report.free_play:
        print("（括弧内はクリア後の自由プレイ分です）")
    print("\nこのゲームのハイライト:")
    if report.highlight is None:
        print("  なし（10を作っていません）")
    else:
        highlight = report.highlight
        print(f"  {highlight.expression.replace('r', '√')} = 10{report.highlight_suffix}")
        print(f"  芸術点: {len(highlight.awards)}種類  消費スタック: {highlight.consumed_count}個")
        print("  達成項目: " + (" / ".join(highlight.awards) or "なし"))
    if report.new_bests:
        print("\n自己ベスト更新！ " + " / ".join(report.new_bests))
    if report.achievements:
        print("\nこのゲームで解除した実績: " + " / ".join(report.achievements))
    if report.trivia is not None:
        print(f"ちなみに... {report.trivia}")
    print("=" * 54)


class TerminalPresenter:
    """How the game is shown and asked in the terminal.

    A window front end replaces the module-level ``presenter`` with a subclass,
    so it receives game state as data instead of reading printed text back.
    Plain print() calls are free-form messages that any front end may log.
    """

    show_character = None  # None selects the text animation of show_ten_completion
    window = False  # True in the window version: the tutorial then talks about cards and keys

    def menu(self) -> None:
        print(f"\nCreaTEN（クリエイテン）　v{VERSION}\n1. ゲーム開始\n2. 一問一答\n3. ルール説明\n4. アイテム一覧\n5. 実績\n6. 記録\n7. 設定\n8. 終了")

    def page(self, name: str) -> None:
        """A text page starts: "rules", "items" or "config"."""

    def banner(self, title: str) -> None:
        print("=" * 54)
        print(title)
        print("=" * 54)

    def round(self, game: Make10Game, drawn: Item) -> None:
        print(f"\nドロー {game.score}: {drawn.symbol}")

    def status(self, game: Make10Game, *lines: str) -> None:
        for line in lines:
            print(line)

    def shop(self, game: Make10Game, offers: list[ShopItem]) -> None:
        print("\n" + "$" * 54)
        shop_limit = "" if game.unlimited_time else f"（制限時間{SHOP_TIME_LIMIT}秒）"
        print(f" ショップタイム！ 所持ポイント: {game.points}P{shop_limit}")
        print("$" * 54)
        if game.owns("vip_card"):
            print(f"VIP会員証：買い物が半額です（残り{game.vip_uses_left()[0]}回、表示は割引後の価格）。")
        print_item_table(offers, [game.price_of(item) for item in offers],
                         [game.item_status(item) for item in offers])

    def shop_countdown(self, game: Make10Game, seconds: int) -> None:
        print(f"\r残り {game.points}P。{seconds}秒後にゲームへ戻ります。", end="", flush=True)

    def item_result(self, game: Make10Game, key: str, result: str) -> None:
        print("アイテム発動: " + result)

    def difficulty_menu(self, difficulties, current: str, locked=frozenset(), tutorial_done: bool = False) -> None:
        print("\n──────── 難易度 ────────")
        print(" 0. チュートリアル" + ("　（クリア済み）" if tutorial_done else "　（はじめての方におすすめ）"))
        for number, d in enumerate(difficulties, 1):
            mark = "▶" if d.key == current else " "
            if d.key in locked:
                print(f"{mark}{number}. {d.name}　（ハードをクリアすると解禁）")
                continue
            print(f"{mark}{number}. {d.name}　スタック{d.stack_limit}・持ち時間{d.thinking_time}秒"
                  f"（上限{d.time_cap}秒）・ショップ{round(d.shop_chance * 100)}%"
                  f"・解き放たれた○○{d.unleashed_price}P")

    def record_list(self, summary) -> None:
        bests, history = summary["bests"], summary["history"]
        for kind, text in statistics_lines(summary):
            print(f"\n──────── {text} ────────" if kind == "section" else ("  " + text if kind != "line" else text))
        print("\n──────── 自己ベスト ────────")
        for difficulty in DIFFICULTIES:
            best = bests.get(difficulty.key)
            if best:
                print(f"{difficulty.name}: ドロー{best['score']}回・10作成{best['makes']}回・"
                      f"累計{best['total']}P" + ("　★クリア済み" if best.get("cleared") else ""))
            else:
                print(f"{difficulty.name}: まだ記録がありません")
        print(f"\n──────── 最近のプレイ（{len(history)}件） ────────")
        for entry in reversed(history[-20:]):
            print(format_record(entry))

    def quiz_menu(self, problems, solved, locked) -> None:
        print(f"\n──────── 一問一答（{len(solved)}/{len(problems)}問 正解） ────────")
        for number, problem in enumerate(problems, 1):
            if problem.key in locked:
                print(f"  {number:>2}. 【{problem.rarity}】？？？　（実績「{problem.title}」で解禁）")
            else:
                mark = "✓" if problem.key in solved else " "
                print(f"{mark} {number:>2}. 【{problem.rarity}】{problem.title}　" + " | ".join(problem.symbols))

    def quiz_start(self, problem, game) -> None:
        print(f"\n──────── 一問一答：{problem.title} ────────")
        print(f"カード: {format_stack(game.stack)}")
        print("すべてのカードを使って10を作ってください。制限時間はありません。")

    def quiz_result(self, problem, solved: bool) -> None:
        print(f"正解！ {problem.title}クリア！" if solved else f"{problem.title}をギブアップしました")

    def manual(self, tabs, tab: int, page: int) -> None:
        current = tabs[tab]
        names = "  ".join(f"［{t.title}］" if index == tab else t.title for index, t in enumerate(tabs))
        sheet = current.pages[page]
        print(f"\n──────── 説明書　{names} ────────")
        print(f"{page + 1}/{len(current.pages)}　{sheet.title}")
        figure = figure_text(sheet.figure)
        if figure:
            print()
            for line in figure:
                print(line)
        print()
        for line in sheet.text(self.window):
            print(line)

    def tutorial_step(self, number: int, total: int, step: "TutorialStep", game: Make10Game) -> None:
        print(f"\n──────── チュートリアル {number}/{total}：{step.title} ────────")
        for line in step.text(self.window):
            print(line)
        print(f"スタック: {format_stack(game.stack)}")

    def tutorial_draw(self, game: Make10Game, item: Item) -> None:
        print(f"ドロー: {item.symbol}")
        print(f"スタック: {format_stack(game.stack)}")

    def tutorial_done(self, game: Make10Game, expression: str, step: "TutorialStep") -> None:
        print(f"正解！ {expression.replace('r', '√')} = 10")
        for line in step.after:
            print(line)

    def achievement_unlocked(self, achievement) -> None:
        print(f"★ 実績解除！ 【{achievement.rarity}】{achievement.name}：{achievement.condition}")
        if achievement.reward:
            print(f"  報酬：{achievement.reward}")

    def achievement_list(self, rows, *, done=None, total=None, sort="default", show="all", tab="normal") -> None:
        done = sum(1 for _, when in rows if when) if done is None else done
        total = len(rows) if total is None else total
        title = "隠し実績" if tab == "hidden" else "実績"
        print(f"\n──────── {title} {done}/{total} ────────")
        if not rows:
            print("（該当する実績はありません）")
        for achievement, when in rows:
            mark = "★" if when else "・"
            print(f"{mark} 【{achievement.rarity}】{achievement.name}　{achievement.condition}")
            if achievement.reward:
                print(f"      報酬：{achievement.reward}")

    def safety_net(self, game: Make10Game) -> None:
        print("セーフティーネットが発動！ スタックをすべて消去して、ゲームを続けます。")

    def time_added(self, seconds: int, reason: str) -> None:
        """The main timer grew by this many whole seconds ("draw" or "make")."""

    def made_ten(self, game: Make10Game, positions: list[int], points_before: int) -> None:
        """A valid 10 consumed the stack tiles at these positions (before removal)."""

    def points_step(self, points: int) -> None:
        """Points revealed with a scoring sound during the completion animation."""

    def made_ten_summary(self, game: Make10Game, consumed: list[Item]) -> None:
        print("10を作りました！ 使用したアイテム: " + format_stack(consumed))
        print(f"10を作った回数: {game.make10_count}  "
              f"獲得: +{game.last_points_earned}P  ポイント: {game.points}P")
        print(f"残り時間+{DRAW_TIME_BONUS}秒")
        print()
        self.status(game, f"残り ({len(game.stack)}/{game.limit}): {format_stack(game.stack)}",
                    "所持品: " + inventory_text(game))

    def result(self, report: ResultReport, *, clear_offer: bool = False) -> None:
        print_result(report)

    def clear_finished(self) -> None:
        """The player ended the game at the clear screen: it is recorded, and the menu comes next."""
        print("クリアの記録を保存しました。メニューへ戻ります。")

    def away_seconds(self, since: float) -> float:
        """Seconds since `since` (time.monotonic()) when the game was not the active window.

        They are left out of the play time. The terminal cannot tell, so nothing is left out there.
        """
        return 0.0

    def ask(self, kind: str, prompt: str) -> str:
        return input(prompt)

    def ask_timed(self, kind: str, prompt: str, seconds: float | None, *recall: str,
                  held: float | None = None) -> str | None:
        """seconds: the time to answer in (None: no limit). held: the time left while 近未来の懐中時計
        holds it (shown, but it does not run out)."""
        return timed_input(prompt, seconds, *recall)


presenter = TerminalPresenter()
# Records achievements. main() replaces it with a real tracker that saves profile.json;
# until then (and in tests) nothing is recorded.
tracker = achievements.NullTracker()


def make_record(game: Make10Game, reason: str, options: SessionOptions | None,
                seconds: float = 0.0) -> dict:
    """One finished game, as stored in the play history."""
    commands = [name for name, on in (("time", options and options.unlimited_time),
                                      ("operator", options and options.wild_operators),
                                      ("number", options and options.wild_numbers)) if on]
    cleared = game.clear_result
    return {
        "time": datetime.now().isoformat(timespec="seconds"),
        "difficulty": game.difficulty.key,
        "commands": commands,
        "reason": reason,
        "cleared": cleared is not None,
        "score": game.score, "makes": game.make10_count,
        "points": game.points, "total": game.total_points_earned,
        "clear_score": cleared.score if cleared else None,
        "awards": {title: count for title, count in game.art_award_counts.items() if count},
        "highlight": game.highlight.expression.replace("r", "√") if game.highlight else None,
        "highlight_awards": list(game.highlight.awards) if game.highlight else [],
        "highlight_consumed": game.highlight.consumed_count if game.highlight else 0,
        "seconds": round(seconds, 1),
        "achievements": [achievement.name for achievement in tracker.this_game],
    }


REASON_TEXT = {"clear": "クリア", "timeout": "時間切れ", "zero": "0除算", "give_up": "ギブアップ", "stack": "スタック超過"}


def format_record(entry: dict) -> str:
    difficulty = DIFFICULTY_BY_KEY.get(entry.get("difficulty"), DIFFICULTY_BY_KEY["hard"]).name
    when = entry.get("time", "")[:16].replace("T", " ")
    end = "クリア" if entry.get("cleared") else REASON_TEXT.get(entry.get("reason"), "")
    if entry.get("cleared") and entry.get("clear_score") is not None:
        end = f"{entry['clear_score']}ドロー目でクリア"
    commands = f"［{','.join(entry['commands'])}］" if entry.get("commands") else ""
    return (f"{when}  {difficulty}{commands}  {end}  ドロー{entry.get('score', 0)}回・"
            f"10作成{entry.get('makes', 0)}回・累計{entry.get('total', 0)}P")


def record_summary() -> dict:
    """Everything the 記録 page shows."""
    if isinstance(tracker, achievements.AchievementTracker):
        profile = tracker.profile
        return {"bests": profile.bests, "history": profile.history, "stats": profile.stats,
                "plays": profile.plays, "items_used": profile.items_used}
    return {"bests": {}, "history": [], "stats": achievements.empty_stats(), "plays": 0, "items_used": {}}


def format_duration(seconds: float) -> str:
    minutes = int(seconds // 60)
    return f"{minutes // 60}時間{minutes % 60}分" if minutes >= 60 else f"{minutes}分{int(seconds % 60)}秒"


def statistics_lines(summary: dict) -> list[tuple[str, str]]:
    """The 記録 page as (kind, text) lines; kind is "section", "line" or "note"."""
    stats, lines = summary["stats"], []
    lines.append(("section", "統計"))
    lines.append(("line", f"合計プレイ回数 {summary['plays']}回　合計プレイ時間 {format_duration(stats['seconds'])}"))
    lines.append(("line", f"クリア {stats['clears']}回　10を作った回数 合計{stats['makes']}回　"
                          f"獲得ポイント 合計{stats['points']}P"))
    ends = [f"{REASON_TEXT[key]} {stats['reasons'].get(key, 0)}" for key in ("stack", "timeout", "zero", "give_up", "clear")]
    lines.append(("line", "終わり方　" + " / ".join(ends)))
    lines.append(("section", "難易度別"))
    for difficulty in DIFFICULTIES:
        per = stats["by_difficulty"].get(difficulty.key)
        if not per or not per["games"]:
            lines.append(("line", f"{difficulty.name}　まだ記録がありません"))
            continue
        lines.append(("line", f"{difficulty.name}　{per['games']}回・平均ドロー{per['draws'] / per['games']:.1f}回"
                              f"（最高{per['max_draws']}回）・平均10作成{per['makes'] / per['games']:.1f}回・"
                              f"クリア{per['clears']}回"))
    lines.append(("section", "芸術点の合計回数"))
    titles = result_art_award_titles(stats["awards"])
    lines.append(("line", "　".join(f"{title} {stats['awards'].get(title, 0)}" for title in titles)))
    lines.append(("section", "最も芸術的だった式"))
    best = stats["best_formula"]
    if best:
        name = DIFFICULTY_BY_KEY.get(best["difficulty"], DIFFICULTY_BY_KEY["hard"]).name
        lines.append(("formula", f"{best['expression']} = 10"))
        lines.append(("note", f"{' / '.join(best['awards']) or '芸術点なし'}（消費スタック{best['consumed']}個・"
                              f"{name}・{best['time'][:10]}）"))
    else:
        lines.append(("note", "まだ10を作っていません"))
    lines.append(("section", "よく使ったアイテム"))
    names = {item.key: item.name for item in SHOP_CATALOG}
    used = sorted(summary["items_used"].items(), key=lambda pair: -pair[1])[:5]
    lines.append(("line", "　".join(f"{names.get(key, key)} {count}回" for key, count in used) or "まだありません"))
    return lines


def achievement_rows():
    if isinstance(tracker, achievements.AchievementTracker):
        return tracker.rows()
    return [(achievement, None) for achievement in achievements.build_achievements(SHOP_CATALOG, DIFFICULTIES)]


def build_result_report(game: Make10Game, reason: str, free_play: bool,
                        trivia: str | None) -> ResultReport:
    """reason: how the game stopped (after a clear, how its free play ended)."""
    result = game.clear_result or game

    def result_value(base: int, current: int) -> str:
        return f"{base}（{current - base:+d}）" if free_play else str(base)

    headline = {
        "clear": ("GAME CLEAR！ クリア時のリザルト",),
        "timeout": ("ゲームオーバー！ メインタイマーの残り時間が0秒になりました。",),
        "zero": ("ゲームオーバー！ 0除算を行おうとしました。", "Guiltyyyyyy!!!!!!!"),
        "give_up": ("ゲームオーバー！ ギブアップしました。",),
        "stack": (f"ゲームオーバー！ スタックが上限の{game.limit}個を超えました。",),
    }[reason]
    if free_play:
        headline = (headline[0], "クリア済み：自由プレイが終わりました。")
    stats = (
        ("最終スコア（ドロー回数）", result_value(result.score, game.score)),
        ("10を作った回数", result_value(result.make10_count, game.make10_count)),
        ("最終ポイント", result_value(result.points, game.points) + "P"),
        ("累計ポイント（今回の総獲得）",
         result_value(result.total_points_earned, game.total_points_earned) + "P"),
    )
    awards = tuple(
        (title, result_value(result.art_award_counts.get(title, 0), game.art_award_counts.get(title, 0)))
        for title in result_art_award_titles(result.art_award_counts, game.art_award_counts)
    )
    suffix = "（クリア後）" if game.highlight is not None and game.highlight.after_clear else ""
    return ResultReport(headline, game.clear_result is not None and not free_play, stats, awards, free_play,
                        game.highlight, suffix, False, trivia)  # hidden commands are achievement rewards now


def percent_text(probability: float) -> str:
    return f"{probability * 100:.3g}" if probability * 100 >= 0.01 else f"{probability * 100:.2g}"


def digit_chance(difficulty: Difficulty) -> float:
    if difficulty.operator_share is not None:
        return 1 - difficulty.operator_share
    return sum(symbol.isdigit() for symbol in difficulty.pool) / len(difficulty.pool)


def result_trivia(game: Make10Game) -> str:
    first_draws = game.first_ten_draws
    digits = digit_chance(game.difficulty)
    if (len(first_draws) == 10 and all(symbol.isdigit() for symbol in first_draws)
            and not {"1", "0"}.issubset(first_draws)):
        return (f"最初の10回がすべて数字になる確率は、約{percent_text(digits ** 10)}%です。"
                "いやぁ、逆に幸運ですね！")
    if len(first_draws) == 10 and not any(symbol.isdigit() for symbol in first_draws):
        return (f"最初の10回がすべて演算子になる確率は、約{percent_text((1 - digits) ** 10)}%です。"
                "不運すぎて逆にすごい！")
    hint_stack = [item for item in game.stack if item.id != game.game_over_drawn_item_id]
    proven = getattr(tracker, "hopeless_ids", None)
    if proven is not None and proven == {item.id for item in hint_stack}:
        hint = None  # already proven while the game was running: no need to search again
    else:
        hint = find_ten_expression(hint_stack)
    if hint is not None:
        return f"スタックには10を作れる式が残っていました: {hint}"
    return "現在のスタックから作れる10は見つかりませんでした"


def extend_main_time(game: Make10Game, deadline: float, seconds: float, reason: str) -> float:
    """add_main_time, telling the presenter how much was really added after the cap."""
    extended = game.add_main_time(deadline, seconds)
    added = round(extended - max(deadline, time.monotonic()))
    if added > 0 and not game.unlimited_time:
        presenter.time_added(added, reason)
    return extended


def play_one_game(audio: GameAudio | None = None,
                  options: SessionOptions | None = None) -> bool:
    """Play a fresh run through its result screen.

    Returns False when the player ended the game at the clear screen: the clear was its result,
    so the menu comes next instead of the question about the next game.
    """
    difficulty = DIFFICULTY_BY_KEY.get(options.difficulty if options else "hard", DIFFICULTY_BY_KEY["hard"])
    game = Make10Game(limit=difficulty.stack_limit, difficulty=difficulty)
    audio = audio or GameAudio()
    game.show_shop_lock = audio.show_shop_lock is True
    game.unlimited_time = options.unlimited_time if options else False
    game.operators_unleashed = options.wild_operators if options else False
    game.numbers_unleashed = options.wild_numbers if options else False
    tracker.game_started(game)
    game.listener = lambda event, key: getattr(tracker, event)(game, key)
    started = time.monotonic()
    game.check_clear()
    intro, loop = game.difficulty.music
    if intro:
        audio.music_with_intro(intro, loop)
    else:
        audio.music(loop)

    timed_out = False
    divided_by_zero = False
    gave_up = False
    free_play = False
    finish_clear = False
    failed_expression = ""
    deadline = time.monotonic() + game.difficulty.thinking_time
    if game.clear_result is not None:
        pause_started = time.monotonic()
        free_play = offer_clear_reward(audio, game)
        deadline += time.monotonic() - pause_started
        finish_clear = not free_play
    frozen_since = time.monotonic()  # 近未来の懐中時計: from when the held time was last settled

    def settle_held(deadline: float) -> float:
        """While the watch holds the time, the deadline moves on with the clock."""
        nonlocal frozen_since
        now = time.monotonic()
        if game.time_frozen:
            deadline += now - frozen_since
        frozen_since = now
        return deadline

    while not game.game_over and not finish_clear:
        shop_held_this_round = False
        deadline = settle_held(deadline)  # the draw ends the watch's hold
        drawn = game.draw()
        audio.effect("draw_w.mp3" if drawn.symbol in (WILD_NUMBER, WILD_OPERATOR) else "draw.mp3")
        deadline = extend_main_time(game, deadline, game.draw_time_bonus, "draw")
        presenter.round(game, drawn)
        if game.safety_net_fired:
            game.safety_net_fired = False
            presenter.safety_net(game)
        presenter.status(game, f"スタック ({len(game.stack)}/{game.limit}): {format_stack(game.stack)}",
                         f"ポイント: {game.points}P  所持品: {inventory_text(game)}")
        if len(game.stack) == game.limit:
            print("満杯です。次のドローで上限を超えるとゲームオーバーです。")
        for notice in game.take_notices():  # 打ち出の小槌 made an item
            print(notice)
        for sound in game.take_notice_sounds():
            audio.effect(sound)
        if game.clear_result is not None and not free_play and not game.game_over:
            clear_started = time.monotonic()  # a 解き放たれた○○ from 打ち出の小槌 completed the clear
            free_play = offer_clear_reward(audio, game)
            deadline += time.monotonic() - clear_started
            if not free_play:
                finish_clear = True
                break

        if game.game_over:
            shop_held_this_round = True
            if not game.shop_locked and game.rng.random() < game.shop_chance:
                main_time_remaining = max(0.0, deadline - time.monotonic())
                run_shop(game, audio)
                deadline = time.monotonic() + main_time_remaining
                game._catch_overflow()  # a セーフティーネット bought in this very shop still saves the run
                if game.safety_net_fired:
                    game.safety_net_fired = False
                    presenter.safety_net(game)
                    presenter.status(game, f"スタック ({len(game.stack)}/{game.limit}): {format_stack(game.stack)}",
                                     f"ポイント: {game.points}P  所持品: {inventory_text(game)}")
                tracker.game_over_shop_closed(game)
                if game.clear_result is not None and not free_play:
                    clear_started = time.monotonic()
                    free_play = offer_clear_reward(audio, game)
                    deadline += time.monotonic() - clear_started
                    if not free_play:
                        finish_clear = True
            if finish_clear:
                break
            if game.game_over:
                break
            game.game_over_drawn_item_id = None

        round_ended = False
        while True:
            tracker.poll(game)  # results found in the background are announced while the player thinks
            deadline = settle_held(deadline)
            held = game.time_frozen and not game.unlimited_time
            remaining = None if game.unlimited_time or held else deadline - time.monotonic()
            prompt = "式/コマンドを入力（Enterで次へ、qでギブアップ"
            if held:
                prompt += f"、懐中時計で時間停止中：残り{math.ceil(deadline - time.monotonic())}秒"
            if game.show_shop_lock:
                lock_status = "ON" if game.shop_locked else "OFF"
                prompt += f"、shopでショップ縛り切替：{lock_status}"
            if failed_expression:
                prompt += "、↑で前の失敗式を復元"
            command_input = presenter.ask_timed(
                "play",
                prompt + "）",
                remaining,
                failed_expression,
                held=deadline - time.monotonic() if held else None,
            )
            deadline = settle_held(deadline)
            if command_input is None:
                timed_out = True
                break
            command = command_input.strip()
            if not command:
                round_ended = True
                break
            if command.lower() == "q":
                gave_up = True
                break
            if command.lower() == "shop" and game.show_shop_lock:
                game.shop_locked = not game.shop_locked
                if game.shop_locked:
                    tracker.shop_lock_on(game)  # セールスお断り
                continue
            typed_commands = mode_commands(command)
            if typed_commands is not None and tracker.command_typed(typed_commands):
                continue  # a found hidden command, typed in play: 任意コード実行？
            activation = re.fullmatch(r"a(\d+)((?:\s+\d+)*)", command.lower())
            if activation:
                score_before = game.score
                position = int(activation.group(1))
                targets = [int(number) for number in activation.group(2).split()]
                activated_key = (game.inventory[position - 1].key
                                 if 1 <= position <= len(game.inventory) else "")
                pause_for_search = activated_key == "cheat_sheet"
                activation_started = time.monotonic()
                try:
                    result = game.activate_item(position, targets)
                except ValueError as exc:
                    if pause_for_search:
                        deadline += time.monotonic() - activation_started
                    audio.effect("error.mp3")
                    print(exc)
                    continue
                if pause_for_search:
                    deadline += time.monotonic() - activation_started
                audio.effect("item.mp3")
                if game.item_all_clear:
                    game.item_all_clear = False
                    audio.effect(ALL_CLEAR_SOUND)
                if game.score > score_before:
                    drawn = next((item for item in game.stack if item.id == game.last_drawn_item_id), None)
                    if drawn is not None:  # None: セーフティーネット cleared the stack it landed on
                        audio.effect("draw_w.mp3" if drawn.symbol in (WILD_NUMBER, WILD_OPERATOR) else "draw.mp3")
                deadline = extend_main_time(
                    game, deadline,
                    (game.score - score_before) * game.draw_time_bonus, "draw",
                )
                presenter.item_result(game, activated_key, result)
                for notice in game.take_notices():  # an item's draws can wake 打ち出の小槌
                    print(notice)
                for sound in game.take_notice_sounds():
                    audio.effect(sound)
                frozen_since = time.monotonic()  # a watch just used holds the time from now
                if game.safety_net_fired:
                    game.safety_net_fired = False
                    presenter.safety_net(game)
                presenter.status(game, f"スタック ({len(game.stack)}/{game.limit}): {format_stack(game.stack)}",
                                 "インベントリ: " + inventory_text(game))
                if game.clear_result is not None and not free_play:
                    clear_started = time.monotonic()
                    free_play = offer_clear_reward(audio, game)
                    deadline += time.monotonic() - clear_started
                    if not free_play:
                        finish_clear = True
                        break
                if game.shop_requested:
                    game.shop_requested = False
                    main_time_remaining = max(0.0, deadline - time.monotonic())
                    run_shop(game, audio)
                    deadline = time.monotonic() + main_time_remaining
                    presenter.status(game, f"\nスタック ({len(game.stack)}/{game.limit}): {format_stack(game.stack)}",
                                     f"ポイント: {game.points}P  所持品: {inventory_text(game)}")
                    if game.clear_result is not None and not free_play:
                        clear_started = time.monotonic()
                        free_play = offer_clear_reward(audio, game)
                        deadline += time.monotonic() - clear_started
                        if not free_play:
                            finish_clear = True
                            break
                if game.game_over:
                    break
                continue
            stack_before = list(game.stack)
            if announcer is not None:
                announcer.hold()  # unlocks from this formula wait until its announcement ends
            try:
                _, consumed = game.submit(command)
            except FatalExpressionError as exc:
                if announcer is not None:
                    announcer.release()
                audio.effect("error.mp3")
                print(f"致命的なルール違反: {exc}")
                divided_by_zero = True
                break
            except ExpressionError as exc:
                if announcer is not None:
                    announcer.release()
                audio.effect("error.mp3")
                print(f"入力エラー: {exc}")
                failed_expression = command
                continue

            consumed_ids = {item.id for item in consumed}
            presenter.made_ten(
                game,
                [index for index, item in enumerate(stack_before) if item.id in consumed_ids],
                game.points - game.last_points_earned,
            )
            base_points = 1 + sum(points for _, points in game.last_art_awards)
            animation_started = time.monotonic()
            failed_expression = ""
            show_ten_completion(command, game.last_art_awards, audio,
                                show_character=presenter.show_character,
                                on_points=presenter.points_step,
                                multiplier=game.last_points_earned // base_points)
            deadline += time.monotonic() - animation_started
            deadline = extend_main_time(game, deadline, DRAW_TIME_BONUS, "make")
            presenter.made_ten_summary(game, consumed)
            if announcer is not None:
                announcer.release()

        if finish_clear:
            break
        if timed_out:
            break
        if divided_by_zero:
            break
        if gave_up:
            break
        if game.game_over:
            break
        if round_ended:
            game.finish_round()
            # With the stack full, the next draw goes over the limit and gets its own last-chance shop:
            # no shop before it as well, so two never come one after the other.
            if (not shop_held_this_round and len(game.stack) < game.limit and not game.shop_locked
                    and game.rng.random() < game.shop_chance):
                main_time_remaining = max(0.0, deadline - time.monotonic())
                run_shop(game, audio)
                deadline = time.monotonic() + main_time_remaining
                if game.clear_result is not None and not free_play:
                    clear_started = time.monotonic()
                    free_play = offer_clear_reward(audio, game)
                    deadline += time.monotonic() - clear_started
                    if not free_play:
                        finish_clear = True

    # A clear had its jingle at the moment of clearing; free play ends like any game.
    if not finish_clear:
        audio.music("gameover.mp3", loop=False)
    if timed_out:
        ended = "timeout"
    elif divided_by_zero:
        ended = "zero"
    elif gave_up:
        ended = "give_up"
    else:
        ended = "stack"
    reason = "clear" if game.clear_result is not None else ended  # a cleared game is kept as a clear
    tracker.game_ended(game, reason)
    record = make_record(game, reason, options, time.monotonic() - started - presenter.away_seconds(started))
    new_bests = tracker.record_result(record) or ()
    if finish_clear:
        presenter.clear_finished()
        return False
    trivia = None if game.clear_result is not None else result_trivia(game)
    report = build_result_report(game, ended, free_play, trivia)
    presenter.result(dataclasses.replace(
        report, achievements=tuple(achievement.name for achievement in tracker.this_game),
        difficulty=game.difficulty.name, new_bests=tuple(new_bests)))
    return True


def offer_clear_reward(audio: GameAudio, game: Make10Game) -> bool:
    """The clear comes first: its result and jingle, then 自由プレイ (True) or the end of the game (False)."""
    tracker.cleared(game)
    audio.commands_unlocked = True
    audio.cleared_this_session = True
    audio.music(first_present(*game.difficulty.clear_music) or "clear.mp3", loop=False)
    headline = ["GAME CLEAR！ 数字と演算子を解き放ちました！", "クリア時の成績を確定しました"]
    if not audio.save_config():
        headline.append("報酬を保存できませんでした。今回の起動中は記録されます。")
    result = game.clear_result
    report = ResultReport(
        tuple(headline), True,
        (("最終スコア（ドロー回数）", str(result.score)),
         ("10を作った回数", str(result.make10_count)),
         ("最終ポイント", f"{result.points}P"),
         ("累計ポイント（今回の総獲得）", f"{result.total_points_earned}P")),
        tuple((title, str(result.art_award_counts.get(title, 0)))
              for title in result_art_award_titles(result.art_award_counts)),
        False, game.highlight, "", False, None,
        achievements=tuple(achievement.name for achievement in tracker.this_game),
        difficulty=game.difficulty.name,
    )
    presenter.result(report, clear_offer=True)
    while True:
        try:
            choice = presenter.ask(
                "clear_continue",
                "このまま自由にプレイを続けますか？（Enter/y: はい、q/n: いいえ）> ",
            ).strip().lower()
        except EOFError:
            return False
        if choice in ("", "y", "yes"):
            intro, loop = game.difficulty.music  # the game's music again, after the jingle
            if intro:
                audio.music_with_intro(intro, loop)
            else:
                audio.music(loop)
            presenter.status(game, f"\nスタック ({len(game.stack)}/{game.limit}): {format_stack(game.stack)}",
                             f"ポイント: {game.points}P  所持品: {inventory_text(game)}")
            tracker.enter_free_play()  # nothing more is unlocked once the game is cleared
            return True
        if choice in ("q", "n", "no"):
            return False
        audio.effect("error.mp3")
        print("Enterまたはyで続行、qまたはnで終了してください。")


def run_config(audio: GameAudio) -> None:
    presenter.page("config")
    while True:
        print("\n──────── CONFIG ────────")
        print(f"1. BGM音量  {audio.bgm_volume}%")
        print(f"2. SE音量   {audio.se_volume}%")
        wait_status = "ON" if audio.shop_purchase_wait else "OFF"
        lock_status = "ON" if audio.show_shop_lock else "OFF"
        print("3. 戻る")
        print(f"4. ショップ購入後の5秒待ち  {wait_status}")
        print(f"5. ショップ縛りボタンの表示  {lock_status}")
        try:
            choice = presenter.ask("config_item", "項目を選択 > ").strip().lower()
            if choice in ("", "3", "q"):
                return
            if choice in ("4", "5"):
                if choice == "4":
                    audio.shop_purchase_wait = not audio.shop_purchase_wait
                else:
                    audio.show_shop_lock = not audio.show_shop_lock
                if not audio.save_config():
                    print("設定を保存できませんでした。今回の起動中は変更が適用されます。")
                continue
            if choice not in ("1", "2"):
                audio.effect("error.mp3")
                print("1〜5を入力してください。")
                continue
            raw = presenter.ask("config_volume", "音量を入力（0〜100、Enterでキャンセル）> ").strip()
            if not raw:
                continue
            try:
                volume = int(raw)
                audio.set_volume("bgm" if choice == "1" else "se", volume)
            except ValueError:
                audio.effect("error.mp3")
                print("音量は0〜100の整数で入力してください。")
                continue
            if choice == "2":
                audio.effect("item.mp3")
            if not audio.save_config():
                print("設定を保存できませんでした。今回の起動中は変更が適用されます。")
        except EOFError:
            return


MODE_COMMANDS = ("time", "operator", "number")


def mode_commands(choice: str) -> list[str] | None:
    """The hidden commands in `choice` (comma separated), or None if it is not only commands."""
    commands = [part.strip() for part in choice.strip().lower().split(",")]
    return commands if all(part in MODE_COMMANDS for part in commands) else None


def apply_mode_commands(choice: str, options: SessionOptions | None) -> bool:
    commands = mode_commands(choice)
    if options is None or commands is None:
        return False
    options.unlimited_time = "time" in commands
    options.wild_operators = "operator" in commands
    options.wild_numbers = "number" in commands
    return True


@dataclass(frozen=True)
class QuizProblem:
    """One 一問一答 problem: make 10 with every one of these cards (in this starting order)."""
    key: str
    title: str
    symbols: tuple[str, ...]
    unlock: str | None = None  # achievement that opens it; None = open from the start
    answer: str = ""           # one known solution (others are welcome); the tests check it
    rarity: str = ""           # the linked achievement's rarity; problems get harder with it


W = WILD_OPERATOR
_ACHIEVEMENTS = {a.key: a for a in achievements.build_achievements(SHOP_CATALOG, DIFFICULTIES)}


def _problem(achievement_key: str, cards: str | tuple, answer: str, key: str | None = None) -> QuizProblem:
    achievement = _ACHIEVEMENTS[achievement_key]
    return QuizProblem(key or f"q_{achievement_key}", achievement.name, tuple(cards), achievement_key,
                       answer, achievement.rarity)


QUIZ_PROBLEMS = tuple(sorted((
    _problem("math_user", ("2", "^", "'", "7", "!", "3", "+"), "(7')!+3^2"),
    _problem("super_dynamic", ("0", "1", "4", "4", "5", "6", "7", "8", "log"), "log4_1048576"),
    _problem("minor", ("4", "4", "4", "4", W, W, W, W, W), "4!/4+r(4*4)"),
    _problem("major", ("9", "9", "9", "9", W, W, W), "(9*9+9)/9"),
    _problem("even_bet", ("0", "2", "4", "6", "8", "+", "+", "-", "*"), "8+6-4+2*0"),
    _problem("odd_bet", ("1", "3", "5", "7", "9", "-", "-", "*", "/"), "(9-1)/(7-3)*5"),
    _problem("use_power_operator", ("2", "^", "^", "3", "9", "0", "+"), "3^2+9^0"),
    _problem("use_factorial_operator", ("!", "!", "2", "/", "4", "/", "5"), "5!/(4!/2)"),
    _problem("use_root_operator", ("5", "5", "√", "1", "+", "9", "*"), "r(5*19+5)"),
    _problem("use_log_operator", ("4", "4", "log", "2", "3", "/"), "4/log32_(4)"),  # log32_4 = 2/5
    _problem("use_prime_operator", ("1", "+", "9", "9", "9", "9", "9", "'", "0"), "10+(99999)'"),
    _problem("game_clear_easy", ("1", "1", "1", "2", "2", "*", "-"), "11*2-12"),
    _problem("game_clear_normal", ("1", "1", "5", "8", W, W, W), "8/(1-1/5)"),
    # The first draft problem keeps its old key, so a correct answer saved earlier still counts.
    _problem("game_clear_hard", ("2", "6", "log", "/", "2", "5", "1", "/"), "(5/log16_2)/2", key="q1"),
    # 5!!! = 5*2 = 10 and (3')! = 0! = 1: four marks, split three and one.
    _problem("game_clear_mathematics", ("3", "5", "!", "!", "!", "!", "^", "'"), "5!!!^(3')!"),
    _problem("operator_feast", "999^!'+!'√", "9^9'!+r9'!"),
    _problem("flower_colors", "123456789++-++--", "12+3+4-5+6+7-8-9"),
    _problem("fatal_error", "2*2+2*2+2/0", "2*2*2+2+0/2"),
), key=lambda problem: achievements.RARITIES.index(problem.rarity)))  # C first; same rank keeps this order
QUIZ_MUSIC = ("microbot_intro.mp3", "microbot_loop.mp3")
QUIZ_CLEAR_SOUNDS = ("quiz_clear.mp3",)  # played after a correct answer, if the file is present


def quiz_solved_keys() -> set:
    if isinstance(tracker, achievements.AchievementTracker):
        return set(tracker.profile.quiz_solved)
    return set()


def quiz_problem_open(problem: QuizProblem) -> bool:
    if problem.unlock is None or not isinstance(tracker, achievements.AchievementTracker):
        return True
    return tracker.is_unlocked(problem.unlock)


def quiz_menu(audio: "GameAudio") -> bool:
    """Pick a problem; after it, come back here. q returns to the main menu, EOF quits."""
    while True:
        solved = quiz_solved_keys()
        locked = {problem.key for problem in QUIZ_PROBLEMS if not quiz_problem_open(problem)}
        presenter.quiz_menu(QUIZ_PROBLEMS, solved, locked)
        try:
            choice = presenter.ask(
                "quiz_select", "問題を選択（番号、Enterで未解決の最初の問題、qで戻る）> ").strip().lower()
        except EOFError:
            return False
        if choice in ("q", "b", "back"):
            return True
        if choice == "":
            open_problems = [p for p in QUIZ_PROBLEMS if p.key not in locked]
            pending = [p for p in open_problems if p.key not in solved]
            problem = (pending or open_problems or [None])[0]
            if problem is None:
                print("解禁されている問題はまだありません。関連する実績を達成すると問題が増えます。")
        elif choice.isdigit() and 1 <= int(choice) <= len(QUIZ_PROBLEMS):
            problem = QUIZ_PROBLEMS[int(choice) - 1]
            if problem.key in locked:
                print(f"この問題は、実績「{problem.title}」を達成すると解禁されます。")
                continue
        else:
            print(f"1〜{len(QUIZ_PROBLEMS)}の番号を入力してください。")
            continue
        if problem is None:
            continue
        if not run_quiz(audio, problem):
            return False


def run_quiz(audio: "GameAudio", problem: QuizProblem) -> bool:
    """Make 10 with every card. No time limit; a wrong answer is simply tried again."""
    game = Make10Game(limit=len(problem.symbols))
    game.stack = [Item(index, symbol) for index, symbol in enumerate(problem.symbols, 1)]
    game._next_id = len(problem.symbols) + 1
    game.unlimited_time = True
    intro, loop = QUIZ_MUSIC
    audio.music_with_intro(intro, loop)
    presenter.quiz_start(problem, game)
    failed = ""
    while True:
        prompt = "すべてのカードを使って10を作る式を入力（qでギブアップ"
        prompt += "、↑で前の式を復元）" if failed else "）"
        answer = presenter.ask_timed("quiz", prompt, None, failed)
        if answer is None:
            continue
        answer = answer.strip()
        if answer.lower() == "q":
            audio.music("gameover.mp3", loop=False)
            presenter.quiz_result(problem, False)
            break
        if not answer:
            print("式を入力してください")
            continue
        stack_before = list(game.stack)
        try:
            game.submit(answer, require_all=True)
        except ExpressionError as exc:  # 0 division included: the quiz never ends by mistake
            audio.effect("error.mp3")
            print(f"不正解: {exc}")
            failed = answer
            continue
        presenter.made_ten(game, list(range(len(stack_before))), 0)
        show_ten_completion(answer, [], audio, show_character=presenter.show_character)
        presenter.status(game)  # every card is gone now
        audio.stop_music()
        clear_sound = first_present(*QUIZ_CLEAR_SOUNDS)
        if clear_sound:
            audio.effect(clear_sound)
        tracker.quiz_solved(problem.key)
        presenter.quiz_result(problem, True)
        break
    try:
        presenter.ask("back", "Enterで問題一覧へ戻る > ")
    except EOFError:
        return False
    return True


@dataclass(frozen=True)
class TutorialStep:
    """One tutorial step: make 10 from these cards. Unlike the quiz, cards may be left over."""
    title: str
    symbols: tuple[str, ...]
    lines: tuple[str, ...]              # what to do, as the terminal says it
    window_lines: tuple[str, ...] = ()  # the same in the window version (empty: as in the terminal)
    after: tuple[str, ...] = ()         # shown once the 10 is made
    draw: str | None = None             # the one card a draw hands out in this step (None: no draw)
    missing: tuple[str, ...] = ()       # advice when an operator the stack lacks is used (before the draw)
    window_missing: tuple[str, ...] = ()

    def text(self, window: bool) -> tuple[str, ...]:
        return self.window_lines if window and self.window_lines else self.lines

    def missing_text(self, window: bool) -> tuple[str, ...]:
        return self.window_missing if window and self.window_missing else self.missing


TUTORIAL_ACHIEVEMENT = "tutorial"
TUTORIAL_MUSIC = "createn.mp3"
TUTORIAL_CLEAR_MUSIC = "clear.mp3"  # played once, like the clear of a real game
_INTRO = "手持ちのカード（スタック）を組み合わせて、計算結果が10になる式を作るゲームです。"
_NOT_WITHOUT_OPERATORS = "+ や * などの演算子も、スタックにあるカードしか使えません。数字だけでは10を作れないのです。"
TUTORIAL_STEPS = (
    TutorialStep(
        "10を作ろう", ("7", "+", "3"),
        (_INTRO,
         "スタックの 7、+、3 を使って、3+7 と入力しEnterを押してみましょう。カードの並び順は関係ありません。",
         "掛け算は *、割り算は / で入力します。"),
        (_INTRO,
         "スタックの 7、+、3 を使って、3+7 を作ってみましょう。カードの並び順は関係ありません。",
         "",
         "式は次のどの方法でも入力できます。混ぜて使っても構いません。",
         "・スタックのカードをクリックする（もう一度クリックすると取り消し）",
         "・左下のキーを押す",
         "・キーボードで入力する（× は *、÷ は / で入力）",
         "",
         "式ができたら「決定」ボタンかEnterキーで提出します。"),
        ("10ができると、使ったカードはスタックから消えます。",),
    ),
    TutorialStep(
        "演算子もカードから", ("5", "5"),
        ("今度のスタックは 5 と 5 だけです。まずは 5+5 と入力してみましょう。",),
        after=("ドローするとスタックにカードが1枚増えます。",
               "数字と演算子がそろうまでドローして、10を作る。これがこのゲームの基本の流れです。"),
        draw="+",
        missing=(_NOT_WITHOUT_OPERATORS, "何も入力せずにEnterを押すと、カードを1枚ドローできます。ドローしてみましょう。"),
        window_missing=(_NOT_WITHOUT_OPERATORS, "「次をドロー」を押して、カードを1枚引いてみましょう。"),
    ),
    TutorialStep(
        "2桁以上の数", ("1", "2", "-", "2", "8", "*"),
        ("数字のカードを並べると、2桁以上の数として使えます。1 と 2 を並べれば 12 です。",
         "12-2 を作ってみましょう。"),
        after=("スタックにカードが残りましたが、それで大丈夫です。",
               "スタックを全部使い切る必要はありません。残ったカードは、次に10を作るときに使えます。"),
    ),
    TutorialStep(
        "括弧", ("2", "3", "+", "2", "*"),
        ("丸括弧 ( ) はカードを使わずに、いくつでも使えます。",
         "(2+3)*2 を作ってみましょう。",
         "* と / は + と - より先に計算するので、括弧がないと 2+3*2 = 8 になります。"),
        ("丸括弧 ( ) はカードを使わずに、いくつでも使えます。左下のキーかキーボードで入力します。",
         "(2+3)*2 を作ってみましょう。",
         "* と / は + と - より先に計算するので、括弧がないと 2+3*2 = 8 になります。"),
        ("計算の順番を変えたいときは、括弧を自由に使ってください。",
         "最後の ) は省略できます。2*(2+3 と入力しても、2*(2+3) として計算されます。"),
    ),
)


def tutorial_summary(window: bool) -> tuple[str, ...]:
    """The last page: what the steps did not show but every game needs."""
    recall = "「↶ 復元」ボタンか↑キー" if window else "↑キー"
    return (
        "これで基本の遊び方はばっちりです。本番の前に、次のことだけ覚えておいてください。",
        "",
        "【ゲームオーバーになるとき】",
        "・スタックが上限を超える（ドローのしすぎに注意）",
        "・制限時間が0秒になる",
        "",
        "【時間】",
        "・ドローすると時間が増え、10を作ると5秒増えます。",
        "・1回ドローする間に、10を何回作っても構いません。",
        "",
        "【間違えても大丈夫】",
        f"・式が間違っていても、失うのは時間だけです。{recall}で直前の式を呼び戻せます。",
        "",
        "【ポイントとショップ】",
        "・10を作るとポイントがもらえます。工夫した式ほどボーナスが増えます。",
        "・ときどきショップが開き、ポイントでアイテムを買えます。",
        "  ショップにいる間は時間が止まり、何も買わずに出ても構いません。",
        "",
        "はじめはイージーがおすすめです。",
    )


def tutorial_cleared_before() -> bool:
    return isinstance(tracker, achievements.AchievementTracker) and tracker.is_unlocked(TUTORIAL_ACHIEVEMENT)


def run_tutorial_step(audio: "GameAudio", step: TutorialStep, number: int) -> bool:
    """Play one step until its 10 is made. False when the player quits the tutorial."""
    window = presenter.window
    game = Make10Game(limit=10)
    game.stack = [Item(index, symbol) for index, symbol in enumerate(step.symbols, 1)]
    game._next_id = len(step.symbols) + 1
    game.unlimited_time = True
    presenter.tutorial_step(number, len(TUTORIAL_STEPS), step, game)
    drawn = False
    failed = ""
    while True:
        can_draw = step.draw is not None and not drawn
        prompt = "式を入力（" + ("何も入力せずEnterでドロー、" if can_draw else "")
        prompt += "qでチュートリアルをやめる" + ("、↑で前の式を復元）" if failed else "）")
        answer = presenter.ask_timed("tutorial_draw" if can_draw else "tutorial", prompt, None, failed)
        if answer is None:
            continue
        answer = answer.strip()
        if answer.lower() == "q":
            return False
        if not answer:
            if can_draw:
                drawn = True
                item = game._add_stack_item(step.draw)
                audio.effect("draw.mp3")
                presenter.tutorial_draw(game, item)
                print(f"{item.symbol} を引きました！ これで10が作れるはずです。")
            else:
                print("式を入力してください。このステップでは、もうドローは必要ありません。" if step.draw else "式を入力してください")
            continue
        stack_before = list(game.stack)
        try:
            _, consumed = game.submit(answer)
        except ExpressionError as exc:
            audio.effect("error.mp3")
            print(f"入力エラー: {exc}")
            missing = re.search(r"「(.+?)」が足りません", str(exc))
            if missing and not missing.group(1).isdigit() and step.draw is not None and not drawn:
                for line in step.missing_text(window):
                    print(line)
            failed = answer
            continue
        consumed_ids = {item.id for item in consumed}
        presenter.made_ten(game, [index for index, item in enumerate(stack_before) if item.id in consumed_ids], 0)
        show_ten_completion(answer, [], audio, show_character=presenter.show_character)
        presenter.tutorial_done(game, answer, step)
        presenter.ask("tutorial_next", "Enterで次へ > ")
        return True


def run_tutorial(audio: "GameAudio", back_to: str = "難易度選択") -> bool:
    """The tutorial: a few fixed stacks, no clock. True when done or quit; False when input ends."""
    audio.music(TUTORIAL_MUSIC)
    try:
        for number, step in enumerate(TUTORIAL_STEPS, 1):
            if not run_tutorial_step(audio, step, number):
                audio.stop_music()
                print(f"チュートリアルを中断しました。{back_to}からいつでも再開できます。")
                return True
        audio.music(TUTORIAL_CLEAR_MUSIC, loop=False)
        presenter.page("tutorial_end")
        presenter.banner(" チュートリアル完了！")
        for line in tutorial_summary(presenter.window):
            print(line)
        tracker.tutorial_cleared()
        presenter.ask("tutorial_end", f"Enterで{back_to}へ > ")
    except EOFError:
        audio.stop_music()
        return False
    return True


def tutorial_offer_due() -> bool:
    """On the first launch (no game played, tutorial not done) the tutorial is offered."""
    return (isinstance(tracker, achievements.AchievementTracker) and tracker.profile.plays == 0
            and not tracker.is_unlocked(TUTORIAL_ACHIEVEMENT))


def offer_tutorial(audio: "GameAudio") -> bool:
    """Ask once whether to play the tutorial. False when input ends."""
    presenter.page("welcome")
    print("CreaTEN（クリエイテン）へようこそ！")
    print("はじめてのプレイですね。実際に10を作りながら、最低限の遊び方を覚えられるチュートリアルがあります。")
    print("チュートリアルは、あとから「ゲーム開始」の難易度選択でもいつでも遊べます。")
    while True:
        try:
            choice = presenter.ask("tutorial_offer", "チュートリアルをはじめますか？（Enter/y: はい、n: いいえ）> ")
        except EOFError:
            return False
        choice = choice.strip().lower()
        if choice in ("", "y", "yes"):
            return run_tutorial(audio, back_to="メインメニュー")
        if choice in ("n", "no", "q"):
            return True
        audio.effect("error.mp3")
        print("Enterまたはyではじめる、nでスキップしてください。")


DIFFICULTY_REWARDS = {"mathematics": "game_clear_hard"}  # difficulty -> the achievement that opens it


def difficulty_unlocked(key: str) -> bool:
    """Mathematics opens with ゲームクリア_ハード. Without a saved profile nothing is locked."""
    needed = DIFFICULTY_REWARDS.get(key)
    if needed is None or not isinstance(tracker, achievements.AchievementTracker):
        return True
    return tracker.is_unlocked(needed)


def choose_difficulty(options: SessionOptions | None, audio: "GameAudio | None" = None) -> bool:
    """Ask for the difficulty after "start". Enter keeps the last one; q goes back to the menu.

    0 plays the tutorial and then asks again.
    """
    if options is None:
        return True
    locked = {d.key for d in DIFFICULTIES if not difficulty_unlocked(d.key)}
    if options.difficulty in locked or options.difficulty not in DIFFICULTY_BY_KEY:
        options.difficulty = "hard"
    current = DIFFICULTY_BY_KEY[options.difficulty]
    presenter.difficulty_menu(DIFFICULTIES, current.key, locked, tutorial_done=tutorial_cleared_before())
    while True:
        try:
            choice = presenter.ask(
                "difficulty",
                f"難易度を選択（1〜{len(DIFFICULTIES)}、0でチュートリアル、Enterで{current.name}、qで戻る）> "
            ).strip().lower()
        except EOFError:
            return False
        if choice == "":
            return True
        if choice == "0":
            if not run_tutorial(audio or GameAudio()):
                return False
            presenter.difficulty_menu(DIFFICULTIES, current.key, locked, tutorial_done=tutorial_cleared_before())
            continue
        if choice.isdigit() and 1 <= int(choice) <= len(DIFFICULTIES):
            picked = DIFFICULTIES[int(choice) - 1]
            if picked.key in locked:
                print(f"{picked.name}は、ハードをクリアすると解禁されます。")
                continue
            options.difficulty = picked.key
            return True
        if choice in ("q", "b", "back"):
            return False
        print(f"1〜{len(DIFFICULTIES)}の番号を入力してください。")


ACHIEVEMENT_SORTS = {"1": "default", "2": "rarity_up", "3": "rarity_down"}
ACHIEVEMENT_FILTERS = {"a": "all", "d": "done", "u": "todo"}
ACHIEVEMENT_TABS = {"n": "normal", "h": "hidden"}


def achievement_view(rows, sort: str = "default", show: str = "all", tab: str | None = None):
    """Sort by rarity (C→SS or SS→C, keeping the usual order within a rarity) and filter.

    tab "normal" or "hidden" keeps only that kind of achievement; None keeps both.
    """
    if tab is not None:
        rows = [row for row in rows if row[0].hidden == (tab == "hidden")]
    if show == "done":
        rows = [row for row in rows if row[1]]
    elif show == "todo":
        rows = [row for row in rows if not row[1]]
    if sort in ("rarity_up", "rarity_down"):
        rows = sorted(rows, key=lambda row: achievements.RARITIES.index(row[0].rarity),
                      reverse=sort == "rarity_down")
    return list(rows)


def browse_achievements() -> bool:
    """The 実績 page: n/h switch tabs, 1-3 change the order, a/d/u the filter, Enter goes back. False on EOF."""
    sort, show, tab = "default", "all", "normal"
    while True:
        rows = achievement_view(achievement_rows(), tab=tab)
        done = sum(1 for _, when in rows if when)
        presenter.page("achievements")
        presenter.achievement_list(achievement_view(rows, sort, show), done=done, total=len(rows),
                                   sort=sort, show=show, tab=tab)
        try:
            choice = presenter.ask(
                "achievements",
                "Enterで戻る（n:通常 h:隠し実績／並び 1:標準 2:レア度↑ 3:レア度↓／表示 a:すべて d:達成済み u:未達成）> "
            ).strip().lower()
        except EOFError:
            return False
        if choice == "":
            return True
        if choice in ACHIEVEMENT_SORTS:
            sort = ACHIEVEMENT_SORTS[choice]
        elif choice in ACHIEVEMENT_FILTERS:
            show = ACHIEVEMENT_FILTERS[choice]
        elif choice in ACHIEVEMENT_TABS:
            tab = ACHIEVEMENT_TABS[choice]
        else:
            print("n / h（タブ）、1〜3（並び）、a / d / u（表示）のどれかを入力してください。")


def start_menu(audio: GameAudio, options: SessionOptions | None = None) -> bool:
    while True:
        presenter.menu()
        try:
            choice = presenter.ask("menu", "選択 > ").strip().lower()
        except EOFError:
            return False
        if apply_mode_commands(choice, options):
            if choose_difficulty(options, audio):
                return True
            continue
        if choice in ("", "1"):
            if options is not None:
                options.unlimited_time = options.wild_operators = options.wild_numbers = False
            if choose_difficulty(options, audio):
                return True
            continue
        if choice == "2":
            if not quiz_menu(audio):
                return False
        elif choice == "3":
            if not run_manual():
                return False
        elif choice == "4":
            presenter.page("items")
            print_item_table(sorted(SHOP_CATALOG, key=lambda item: item.price))
            print_item_notes()
            try:
                presenter.ask("back", "Enterで開始メニューへ戻る > ")
            except EOFError:
                return False
        elif choice == "5":
            if not browse_achievements():
                return False
        elif choice == "6":
            presenter.page("records")
            presenter.record_list(record_summary())
            try:
                presenter.ask("back", "Enterで開始メニューへ戻る > ")
            except EOFError:
                return False
        elif choice in ("7", "config"):
            run_config(audio)
        elif choice in ("8", "q"):
            return False
        else:
            audio.effect("error.mp3")
            print("1〜8を入力してください。")


def ask_continue(audio: GameAudio | None = None,
                 options: SessionOptions | None = None) -> bool:
    """Ask on the result screen: True starts the next game now, False goes to the menu.

    The next game keeps the current mode; a hidden mode command switches to that mode.
    """
    audio = audio or GameAudio()
    while True:
        try:
            choice = presenter.ask(
                "continue",
                "続けてプレイしますか？（Enter/y: 次のゲーム、q/n: メニューへ、config: 設定）> ",
            ).strip().lower()
        except EOFError:
            return False
        if choice == "config":
            run_config(audio)
            continue
        if apply_mode_commands(choice, options):
            return True
        if choice in ("", "y", "yes"):
            return True
        if choice in ("q", "quit", "n", "no", "m", "menu", "メニュー"):
            return False
        audio.effect("error.mp3")
        print("Enterまたはyで次のゲーム、qまたはnでメニューへ戻ってください。")


HURRY_SOUND = "hurry.mp3"  # each of the last five seconds of the main time (the window plays it)
current_audio: "GameAudio | None" = None  # the running game's sounds, for the window's clock


def main(profile_path: Path | None = None) -> None:
    global tracker, announcer, current_audio
    previous_tracker = tracker
    audio = GameAudio()
    current_audio = audio
    announcer = AchievementAnnouncer(audio)
    tracker = achievements.AchievementTracker(
        achievements.Profile.load(profile_path), SHOP_CATALOG, DIFFICULTIES,
        notify=lambda achievement: announcer.announce(achievement),
        prover=lambda items, hurry: proves_no_ten(items, time_limit=FIRST_TEN_PROOF_SECONDS))
    options = SessionOptions()
    if tracker.profile.last_difficulty in DIFFICULTY_BY_KEY:
        options.difficulty = tracker.profile.last_difficulty  # the last choice is offered first
    play_count = 0
    try:
        keep_going = offer_tutorial(audio) if tutorial_offer_due() else True
        while keep_going and start_menu(audio, options):
            play_count += 1
            next_game = play_one_game(audio, options)
            # From the result screen the next game can start immediately (not after ending at the clear).
            while next_game and ask_continue(audio, options):
                play_count += 1
                next_game = play_one_game(audio, options)
        if play_count == 0:
            print("起動したなら遊んでくださいよ...")
        elif play_count == 1:
            print("触ってくれてありがとう！")
        else:
            print(f"{play_count}回もプレイしていただき，ありがとうございました！！")
        if audio.cleared_this_session is True:
            print("そして，クリアおめでとう！！", flush=True)
            time.sleep(CLEAR_EXIT_DELAY)
        else:
            time.sleep(NORMAL_EXIT_DELAY)
    finally:
        tracker = previous_tracker  # recording belongs to this run only
        announcer = None
        current_audio = None
        audio.close()


if __name__ == "__main__":
    main()
