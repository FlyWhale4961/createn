"""Window front end for CreaTEN (クリエイテン).

The game loop in createn.py runs unchanged on a worker thread. Instead of reading
printed text back, this window installs a presenter that receives game state as
data (stack, points, shop offers, result report...) and a typed prompt for every
question. Plain print() output is only shown as messages in the log.

Layout: one grid where every row keeps its natural height except the main area,
so nothing can be squeezed out of view. Scenes only switch which widgets are
shown, and that happens in one place (Board.set_scene).
"""
import math
import queue
import random
import re
import threading
import time
import tkinter as tk
import tkinter.font as tkfont
import traceback
from tkinter.scrolledtext import ScrolledText

import createn as game

INK, INK_SOFT, INK_LINE = "#192e38", "#29414a", "#38515a"
PAPER, PAPER_DIM, MINT, GOLD, DANGER = "#f6f3e8", "#8d9a94", "#a8ead2", "#ffc86a", "#ff7777"
HELD = "#8fd0ff"  # the clock while 近未来の懐中時計 holds the time
MUTED = "#4d5f66"
PASSIVE = "#e9dcc0"
# Achievement rarity colours, from common to legendary.
RARITY_COLOR = {"C": "#a9b8bc", "B": "#a8ead2", "A": "#8fd0ff", "S": "#ffc86a", "SS": "#ff8fd8"}
RARITY_INK = {"C": "#5d6b70", "B": "#2f8a6c", "A": "#2a78b5", "S": "#a86a00", "SS": "#b0368f"}  # inventory face of an item that works just by being owned
AMBER = "#c47f00"
IDLE_BG, IDLE_FG = "#34494f", "#6f8389"  # "not accepting input": grey, sunk into the background
WINE = "#5a1c2a"  # background colour at full danger
PICK = "#ff9f7a"  # a stack card that is part of the formula
SHOP_GUARD = 1.0  # seconds after entering the shop before anything can be bought

# Switch any effect off here if it feels like too much.
EFFECTS = {
    "backdrop": True,     # A: digits and operators drifting behind the board
    "danger_tint": True,  # B: background pulses red when the stack or the clock is nearly out
    "particles": True,    # C: bursts when a 10 is made
    "card_motion": True,  # E: cards fly in on a draw and fly to the formula when used
}
# Line breaking for Japanese text (kinsoku): these never start a line, these never end one.
NO_LINE_START = set("。、，．・）」』】〉》！？：；…ーぁぃぅぇぉっゃゅょァィゥェォッャュョ)]},.!?:;%")
NO_LINE_END = set("「『（【〈《([{")
COLUMNS = 55  # fine grid: 22+33 gives the 2:3 main split, 20+15+20 the 4:3:4 controls split


def wrap_japanese(line, font, width):
    """Break a line to fit width pixels, keeping kinsoku: no 。 or ） at a line start, no （ at an end.

    Runs of ASCII letters, digits and formula signs (log2_8, 4--6) stay together where they fit.
    """
    units = re.findall(r"[A-Za-z0-9_^*/+\-=.'!()]+|.", line)
    lines, current = [], ""
    for unit in units:
        if font.measure(current + unit) <= width or not current:
            current += unit
            continue
        if unit[0] in NO_LINE_START:  # hang it on this line rather than start the next with it
            current += unit[0]
            unit = unit[1:]
            if not unit:
                continue
        carry = ""
        while current and current[-1] in NO_LINE_END:  # an opening bracket moves down with its text
            carry, current = current[-1] + carry, current[:-1]
        lines.append(current)
        current = carry + unit
        while font.measure(current) > width and len(current) > 1:  # one long run: split it by characters
            cut = len(current) - 1
            while cut > 1 and font.measure(current[:cut]) > width:
                cut -= 1
            lines.append(current[:cut])
            current = current[cut:]
    lines.append(current)
    return lines


def mix(a, b, t):
    """Blend two #rrggbb colours; t=0 gives a, t=1 gives b."""
    t = max(0.0, min(1.0, t))
    pa, pb = (int(a[i:i + 2], 16) for i in (1, 3, 5)), (int(b[i:i + 2], 16) for i in (1, 3, 5))
    return "#" + "".join(f"{round(x + (y - x) * t):02x}" for x, y in zip(pa, pb))


def rounded(canvas, x0, y0, x1, y1, r, **options):
    r = max(0, min(r, (x1 - x0) / 2, (y1 - y0) / 2))
    points = [x0 + r, y0, x1 - r, y0, x1, y0, x1, y0 + r, x1, y1 - r, x1, y1,
              x1 - r, y1, x0 + r, y1, x0, y1, x0, y1 - r, x0, y0 + r, x0, y0]
    return canvas.create_polygon(points, smooth=True, **options)


class Card(tk.Canvas):
    """One stack slot drawn as a playing card; symbol=None is an empty slot."""

    def __init__(self, parent, board, symbol, size, on_click=None, flat=False):
        self.board, self.symbol, self.size, self.on_click, self.flat = board, symbol, size, on_click, flat
        self.enabled, self.hidden, self.hover, self.selected = True, False, False, False
        self.marked = False  # chosen to be removed by スクラッチ
        self.hinted = False
        self.font = board.card_font(size)
        self.corner_font = board.card_font(max(7, round(size * 0.48)))
        self.card_height = self.font.metrics("linespace") + round(size * 2.3)
        super().__init__(parent, width=1, height=self.card_height, bg=board.bg_color, highlightthickness=0)
        self.bind("<Configure>", lambda _: self.draw())
        if on_click is not None:
            self.bind("<Button-1>", self.click)
            self.bind("<Enter>", lambda _: self.set_hover(True))
            self.bind("<Leave>", lambda _: self.set_hover(False))

    def face(self):
        if self.symbol in WILD_TOKENS:
            return GOLD
        return PAPER if self.symbol.isdigit() else MINT

    def set_hover(self, hover):
        if hover != self.hover:
            self.hover = hover
            self.draw()

    def set_enabled(self, enabled):
        if enabled != self.enabled:
            self.enabled = enabled
            self.draw()

    def set_selected(self, selected):
        if selected != self.selected:
            self.selected = selected
            self.draw()

    def set_marked(self, marked):
        if marked != self.marked:
            self.marked = marked
            self.draw()

    def set_hinted(self, hinted):
        if hinted != self.hinted:
            self.hinted = hinted
            self.draw()

    def set_hidden(self, hidden):
        if hidden != self.hidden:
            self.hidden = hidden
            self.draw()

    def click(self, event):
        if self.enabled and not self.hidden and self.symbol is not None:
            self.on_click(self, event)

    def draw(self):
        self.delete("all")
        w, h = self.winfo_width(), self.card_height
        if w < 8:
            return
        if self.symbol is None or self.hidden:  # an empty place for a card
            rounded(self, 3, 4, w - 3, h - 4, 9, fill="", outline=mix(self.board.bg_color, PAPER, 0.22),
                    dash=(4, 4))
            return
        chosen = self.selected or self.marked
        face, ink = (DANGER if self.marked else PICK if self.selected else self.face()), INK
        if not self.enabled:
            face, ink = mix(face, self.board.bg_color, 0.38), mix(INK, face, 0.35)
        if self.flat:  # a card in flight: no margin, so no background shows at its corners
            self.create_rectangle(0, 0, w, h, fill=face, outline=mix(face, INK, 0.25))
            top, bottom = 0, h
        else:
            lift = 4 if chosen else 2 if self.hover and self.enabled else 0
            top, bottom = 5 - lift, h - 6 - lift
            rounded(self, 3, top + 4 + lift, w - 3, bottom + 4 + lift, 9, fill=mix(face, "#000000", 0.5),
                    outline="")
            rounded(self, 3, top, w - 3, bottom, 9, fill=face,
                    outline=INK if chosen else mix(face, INK, 0.18), width=2 if chosen else 1)
            if self.hinted and not chosen:
                # Cheat-sheet glow: a gold rim whose brightness the board's tick breathes.
                rounded(self, 1, top - 2, w - 1, bottom + 2, 11, fill="", outline=GOLD, width=4, tags="glow")
        wild = self.symbol in WILD_TOKENS
        text = WILD_TOKENS[self.symbol][0] if wild else self.symbol
        self.create_text(w / 2, (top + bottom) / 2, text=text, fill=ink, font=self.font)
        if not wild and w >= 78 and len(text) == 1:  # corner indices, like a playing card
            corner = text + "." if text in "69" else text  # upside down, a 6 would read as 9
            self.create_text(13, top + 13, text=corner, fill=mix(ink, face, 0.35), font=self.corner_font)
            self.create_text(w - 13, bottom - 13, text=corner, fill=mix(ink, face, 0.35),
                             font=self.corner_font, angle=180)


class Backdrop:
    """Faint digits and operators drifting upwards on the base canvas."""

    def __init__(self, canvas, count=30):
        self.canvas = canvas
        self.items = []
        for _ in range(count):
            size = random.choice((20, 26, 34, 44, 58, 76))
            item = canvas.create_text(0, 0, text=random.choice("0123456789+−×÷"), fill=INK,
                                      font=("Consolas", size, "bold"), angle=random.uniform(-25, 25))
            # Bigger symbols are "closer": they move faster and are a little brighter.
            self.items.append({"id": item, "x": random.random(), "y": random.random(),
                               "vy": 5 + size * 0.22, "vx": random.uniform(-5, 5),
                               "tone": 0.07 + size / 76 * 0.10})
        canvas.tag_lower("all")

    def step(self, dt, bg, kick):
        w, h = max(1, self.canvas.winfo_width()), max(1, self.canvas.winfo_height())
        speed = 1 + 4 * kick
        for it in self.items:
            it["y"] -= it["vy"] * speed * dt / h
            it["x"] += it["vx"] * dt / w
            if it["y"] < -0.08:
                it["y"], it["x"] = 1.08, random.random()
            self.canvas.coords(it["id"], it["x"] % 1 * w, it["y"] * h)

    def recolor(self, bg, kick):
        for it in self.items:
            self.canvas.itemconfigure(it["id"], fill=mix(mix(bg, PAPER, it["tone"]), GOLD, kick * 0.45))  # pulse colour that still reads on the paper background
POINT_SIZE = 28
WILD_TOKENS = {
    game.WILD_NUMBER: ("数 ✦", tuple("0123456789")),
    game.WILD_OPERATOR: ("式 ✦", ("+", "-", "*", "/", "^", "!", "r", "log", "'")),
}
TIMED_KINDS = ("play", "shop_buy", "shop_exchange")
TUTORIAL_KINDS = ("tutorial", "tutorial_draw")  # tutorial_draw: this question can also be answered by a draw
FORMULA_KINDS = ("play", "quiz") + TUTORIAL_KINDS  # questions answered with a formula built from the cards


def pick_font(root):
    families = set(tkfont.families(root))
    for name in ("Yu Gothic UI", "Meiryo UI", "Noto Sans CJK JP", "Noto Sans JP"):
        if name in families:
            return name
    return "TkDefaultFont"


class Prompt:
    def __init__(self, kind, message, seconds, recall):
        self.kind = kind
        self.message = message.rstrip().rstrip(">").rstrip()
        self.deadline = None if seconds is None else time.monotonic() + max(0, seconds)
        self.recall = recall
        self.shop_locked = None
        self.ready_at = 0.0  # input before this moment is ignored (shop guard)
        self.held = None  # seconds left while 近未来の懐中時計 holds the time (shown, never running out)
        self.answer = queue.Queue(maxsize=1)


def snapshot(g):
    """Copy what the window shows from a game, on the game thread."""
    return {
        "stack": [tile.symbol for tile in g.stack],
        "ids": [tile.id for tile in g.stack],
        "limit": g.limit,
        "points": g.points,
        "inventory": [game.item_label(g, index) for index in range(len(g.inventory))],  # VIP shows uses left
        "inventory_desc": [item.description for item in g.inventory],
        "inventory_keys": [item.key for item in g.inventory],
        "combo_window": g.combo_window,
        "combo": g.combo_count,
        "since": g.draws_since_make10,
        "double": g.double_point_makes_remaining,
        "hint": list(g.current_hint()),
        "inventory_limit": g.inventory_limit,
        "time_cap": g.main_time_cap,
    }


class AwayLog:
    """When the window was not the active one (another window in front, or minimized).

    The UI thread marks it; the game thread asks how much of it fell after a moment, so the play
    time of a game leaves out the time nobody was playing it.
    """

    def __init__(self):
        self.lock = threading.Lock()
        self.spans = []     # finished (start, end) spans, time.monotonic()
        self.since = None   # start of the current span, while away

    def mark(self, active, now):
        with self.lock:
            if not active and self.since is None:
                self.since = now
            elif active and self.since is not None:
                self.spans.append((self.since, now))
                self.since = None
                del self.spans[:-200]  # old spans are of no use

    def seconds_since(self, moment):
        now = time.monotonic()
        with self.lock:
            spans = list(self.spans) + ([(self.since, now)] if self.since is not None else [])
        return sum(max(0.0, end - max(start, moment)) for start, end in spans)


class WindowPresenter(game.TerminalPresenter):
    """Runs on the game thread and turns every presenter call into a UI event."""

    window = True  # the tutorial talks about cards, keys and buttons

    def __init__(self, events, away=None):
        self.events = events
        self.game = None
        self.shown_points = 0
        self.away = away  # AwayLog of the window: time spent in other windows

    def away_seconds(self, since):
        return self.away.seconds_since(since) if self.away is not None else 0.0

    def emit(self, kind, value=None):
        self.events.put((kind, value))

    def menu(self):
        self.game = None
        self.emit("menu")

    def page(self, name):
        self.emit("page", name)

    def banner(self, title):
        pass  # the page heading already names the page

    def round(self, g, drawn):
        self.game = g
        self.emit("round", (g.score, drawn.symbol, snapshot(g)))

    def status(self, g, *lines):
        self.game = g
        self.emit("state", snapshot(g))

    def shop(self, g, offers):
        self.game = g
        # listed: this difficulty's shelf price, so a cheaper 解き放たれた○○ on Easy is not shown as a discount
        self.emit("shop", (snapshot(g), [(item.name, g.price_of(item), item.description, g.list_price(item),
                                          g.item_status(item)) for item in offers], g.unlimited_time))

    def safety_net(self, g):
        self.emit("safety_net", None)

    def shop_countdown(self, g, seconds):
        self.emit("countdown", (g.points, seconds))

    def made_ten(self, g, positions, points_before):
        self.shown_points = points_before
        self.emit("made_ten", (positions, points_before, g.combo_count, not g.stack))

    def points_step(self, points):
        # show_ten_completion calls this as each scoring sound starts.
        self.shown_points += points
        self.emit("points", self.shown_points)

    def show_character(self, char, consumes):
        self.emit("character", (char, consumes))

    def time_added(self, seconds, reason):
        self.emit("time", (seconds, reason))

    def item_result(self, g, key, result):
        if key == "cheat_sheet" and g.current_hint():
            result = "光っているカードで10が作れます。"  # the cards themselves show which ones
        self.emit("text", "アイテム発動: " + result + "\n")

    def made_ten_summary(self, g, consumed):
        self.emit("summary", None)
        self.emit("state", snapshot(g))

    def result(self, report, *, clear_offer=False):
        self.emit("result", (report, clear_offer))

    def achievement_unlocked(self, achievement):
        self.emit("achievement", achievement)

    def achievement_list(self, rows, *, done=None, total=None, sort="default", show="all", tab="normal"):
        done = sum(1 for _, when in rows if when) if done is None else done
        self.emit("achievement_list", (rows, done, len(rows) if total is None else total, sort, show, tab))

    def quiz_menu(self, problems, solved, locked):
        self.game = None
        self.emit("quiz_menu", (problems, frozenset(solved), frozenset(locked)))

    def quiz_start(self, problem, g):
        self.game = g
        self.emit("quiz_start", (problem, snapshot(g)))

    def quiz_result(self, problem, solved):
        self.emit("text", (f"正解！ {problem.title}クリア！" if solved else f"{problem.title}をギブアップしました。") + "\n")

    def difficulty_menu(self, difficulties, current, locked=frozenset(), tutorial_done=False):
        self.emit("difficulty_menu", (difficulties, current, frozenset(locked), tutorial_done))

    def manual(self, tabs, tab, page):
        current = tabs[tab]
        self.emit("manual", (tuple(t.title for t in tabs), tab, page, len(current.pages), current.pages[page]))

    def tutorial_step(self, number, total, step, g):
        self.game = g
        self.emit("tutorial_step", (number, total, step.title, step.text(True), snapshot(g)))

    def tutorial_draw(self, g, item):
        self.emit("tutorial_draw", (item.symbol, snapshot(g)))

    def tutorial_done(self, g, expression, step):
        self.emit("tutorial_done", (expression, step.after, snapshot(g)))

    def record_list(self, summary):
        self.emit("record_list", summary)

    def ask(self, kind, prompt):
        return self._wait(Prompt(kind, prompt, None, ""))

    def ask_timed(self, kind, prompt, seconds, *recall, held=None):
        waiting = Prompt(kind, prompt, seconds, recall[0] if recall else "")
        waiting.held = held
        return self._wait(waiting)

    def _wait(self, prompt):
        if prompt.kind == "play" and self.game is not None and self.game.show_shop_lock:
            prompt.shop_locked = self.game.shop_locked
        if self.game is not None and prompt.kind in TIMED_KINDS:
            self.emit("state", snapshot(self.game))
        self.emit("prompt", prompt)
        try:
            wait = None if prompt.deadline is None else max(0, prompt.deadline - time.monotonic())
            return prompt.answer.get(timeout=wait)
        except queue.Empty:
            return None


class Board:
    def __init__(self, root):
        self.root = root
        self.font = pick_font(root)
        self.events = queue.Queue()
        self.away = AwayLog()  # time the window spent inactive (left out of the play time)
        self.hurry_at = None  # the last of the final five seconds that was warned of (hurry.mp3)
        self.pending = None
        self.scene = None
        self.symbols, self.capacity, self.tiles = [], 10, []
        self.combo, self.all_clear = 0, False
        self.picks, self.last_text, self.own_edit = {}, "", False  # stack position -> [start, end] in entry
        self.floats, self.pending_time = [], []
        self.clock_job, self.clock_flash = None, False
        self.combo_state = (0, 2, False)  # (chain length, draws since the last 10, amplifier on)
        self.inventory_desc, self.tip_job = [], None
        self.inventory_keys, self.combo_window = [], 2
        self.toasts = []  # achievement notices stacked at the top right
        self.profile_path = None  # None: the real profile in %LOCALAPPDATA%\\createn
        self.stack_ids = []        # tile ids in rack order, to restore picks by card identity
        self.hint_ids = set()      # cards the cheat sheet pointed at
        # スクラッチ used with no card picked: the next clicks choose the cards to remove.
        self.scratch_slot = None   # "a2" while choosing, else None
        self.scratch_marks = set()  # stack positions chosen
        self.scratch_confirm = None
        self.last_attempt = None   # {"text", "picks": {tile id: [start, end]}} for ↶ 復元
        self.rack_key = self.items_key = None
        self.rack_symbols = None
        self.reveal = iter(())
        self.time_cap = game.MAIN_TIME_CAP_START
        self.points = 0
        self.pulse_job, self.pulse_queue = None, 0
        self.offers, self.offer_buttons, self.shop_points = [], [], 0
        self.inventory_names, self.inventory_limit = [], game.MAX_INVENTORY

        root.title(f"CreaTEN  |  v{game.VERSION}")
        root.geometry(f"{min(1240, root.winfo_screenwidth() - 40)}x{min(880, root.winfo_screenheight() - 100)}")
        root.configure(bg=INK)
        self.bg_color = INK
        self.ink_widgets = []  # everything that shares the background colour (for the danger tint)
        self.fonts = {}
        # The base is a canvas, not a frame: wherever no widget sits, the drifting backdrop shows.
        panel = self.panel = tk.Canvas(root, bg=INK, highlightthickness=0)
        panel.pack(fill="both", expand=True)
        panel.columnconfigure(0, minsize=14)
        panel.columnconfigure(COLUMNS + 1, minsize=14)
        for column in range(1, COLUMNS + 1):
            panel.columnconfigure(column, weight=1, uniform="fine")
        panel.rowconfigure(0, minsize=8)
        panel.rowconfigure(7, minsize=8)
        # Only the main area (row 2) grows or shrinks; every other row keeps its natural height.
        panel.rowconfigure(2, weight=1)
        ink = self.ink

        # Row 1: title.
        title = self.title = ink(tk.Label(panel, text="CreaTEN", font=("Consolas", 28, "bold"), fg=GOLD, bg=INK))
        title.grid(row=1, column=1, columnspan=20, sticky="w")

        # Row 2: main area. Left 22 columns: board or menu. Right 33: the paper panel.
        board = self.board = ink(tk.Frame(panel, bg=INK))
        timer = ink(tk.Frame(board, bg=INK))
        timer.pack(fill="x")
        self.clock = ink(tk.Label(timer, width=5, anchor="w", font=self.f(28, "bold"), fg=MINT, bg=INK))
        self.clock.pack(side="left")
        self.track = tk.Canvas(timer, height=14, bg=INK_LINE, highlightthickness=0)
        self.track.pack(side="left", fill="x", expand=True)
        self.bar = self.track.create_rectangle(0, 0, 0, 14, fill=MINT, outline="")
        self.draw_info = ink(tk.Label(board, anchor="w", font=self.f(16, "bold"), fg=PAPER, bg=INK))
        self.draw_info.pack(fill="x", pady=(0, 2))
        self.rack = ink(tk.Frame(board, bg=INK))
        self.rack.pack(fill="x")
        # Confirm sits right under the stack, away from the draw button, while playing.
        # One row under the stack: confirm (wide) and two small helpers to its right.
        confirm_row = self.confirm_row = ink(tk.Frame(board, bg=INK))
        confirm_row.pack(fill="x", padx=2, pady=(10, 0))
        self.board_confirm = self.button(confirm_row, "決定 ↵", self.confirm_typed, MINT)
        self.board_confirm.configure(font=self.f(20, "bold"), pady=6)
        self.clear_button = self.button(confirm_row, "✕ 全解除", self.clear_formula, MINT)
        self.recall_button = self.button(confirm_row, "↶ 復元", self.recall_formula, MINT)
        for helper in (self.clear_button, self.recall_button):
            helper.configure(font=self.f(15, "bold"), pady=6, padx=10)
            helper.pack(side="right", fill="y", padx=(6, 0))
        self.board_confirm.pack(side="left", fill="x", expand=True)
        confirm_row.bind("<Configure>", self.fit_helper_labels)

        self.menu_frame = ink(tk.Frame(panel, bg=INK))
        for number, name in enumerate(("ゲーム開始", "一問一答", "ルール説明", "アイテム一覧", "実績", "記録", "設定", "終了"), 1):
            btn = self.button(self.menu_frame, f"{number}   {name}", lambda n=number: self.submit(str(n)),
                              GOLD if number == 1 else MINT)
            btn.configure(anchor="w", padx=18, pady=6)
            btn.pack(fill="x", pady=3)
        # Difficulty choice, shown in the same place as the menu right after "start".
        self.difficulty_frame = ink(tk.Frame(panel, bg=INK))
        # The problem list scrolls: a canvas holding a frame of buttons, asking for no height itself.
        self.quiz_frame = ink(tk.Frame(panel, bg=INK))
        self.quiz_canvas = tk.Canvas(self.quiz_frame, height=1, width=1, bg=INK, highlightthickness=0)
        self.ink_widgets.append(self.quiz_canvas)
        self.quiz_scroll = tk.Scrollbar(self.quiz_frame, orient="vertical", command=self.quiz_canvas.yview)
        self.quiz_list = ink(tk.Frame(self.quiz_canvas, bg=INK))
        self.quiz_window = self.quiz_canvas.create_window(0, 0, window=self.quiz_list, anchor="nw")
        self.quiz_canvas.configure(yscrollcommand=self.quiz_scroll.set)
        self.quiz_scroll.pack(side="right", fill="y")
        self.quiz_canvas.pack(side="left", fill="both", expand=True)
        self.quiz_list.bind("<Configure>", lambda _: self.quiz_canvas.configure(
            scrollregion=self.quiz_canvas.bbox("all")))
        self.quiz_canvas.bind("<Configure>", lambda e: self.quiz_canvas.itemconfigure(self.quiz_window, width=e.width))
        for widget in (self.quiz_canvas, self.quiz_list):
            widget.bind("<MouseWheel>", self.scroll_quiz)
            widget.bind("<Button-4>", lambda _: self.quiz_canvas.yview_scroll(-1, "units"))
            widget.bind("<Button-5>", lambda _: self.quiz_canvas.yview_scroll(1, "units"))

        self.paper = tk.Frame(panel, bg=PAPER)
        # Row 1 (y≈32): the points. Row 2 (y≈84): the combo badge, right under them.
        self.point_canvas = tk.Canvas(self.paper, height=110, bg=PAPER, highlightthickness=0)
        self.point_label = self.point_canvas.create_text(16, 34, anchor="w", text="ポイント",
                                                         fill=MUTED, font=self.f(15, "bold"))
        self.point_text = self.point_canvas.create_text(0, 32, anchor="w", text="", fill=INK,
                                                        font=self.f(POINT_SIZE, "bold"))
        self.point_canvas.coords(self.point_text, self.point_canvas.bbox(self.point_label)[2] + 12, 32)
        self.point_canvas.bind("<Configure>", lambda _: self.draw_combo())
        # height=1: the log never asks for space; it takes what the main row has left.
        self.log = ScrolledText(self.paper, width=1, height=1, bg=PAPER, fg=INK, relief="flat", padx=16,
                                pady=8, wrap="char", font=self.f(20), state="disabled")
        self.log.tag_configure("heading", font=self.f(22, "bold"), spacing3=8)
        self.log.tag_configure("formula", font=self.f(44))
        self.log.tag_configure("small", font=self.f(15), foreground=MUTED)
        self.log.tag_configure("body", font=self.f(15))
        for rarity, rarity_ink in RARITY_INK.items():
            self.log.tag_configure(f"rarity_{rarity}", font=self.f(15, "bold"), foreground=rarity_ink)
        self.log.tag_configure("ach_row", tabs=(48,))  # names line up whatever the rarity width
        self.log.tag_configure("ach_name", font=self.f(17, "bold"))
        self.log.tag_configure("ach_reward", font=self.f(13, "bold"), foreground="#a86a00",
                               lmargin1=48, lmargin2=48, spacing3=8)
        self.log.tag_configure("rec_section", font=self.f(17, "bold"), foreground="#a86a00",
                               spacing1=14, spacing3=4)
        self.log.tag_configure("rec_formula", font=("Consolas", 24, "bold"), spacing1=2)
        self.log.tag_configure("ach_locked", font=self.f(17, "bold"), foreground=PAPER_DIM)
        self.log.tag_configure("ach_cond", font=self.f(13), foreground=MUTED, lmargin1=48, lmargin2=48,
                               spacing3=8)
        self.log.frame.pack(fill="both", expand=True)
        # The stage covers the log while a 10 is celebrated; the log keeps the same text underneath.
        self.stage = tk.Canvas(self.paper, bg=PAPER, highlightthickness=0)
        self.formula_font = tkfont.Font(family=self.font, size=44)
        self.line_font = tkfont.Font(family=self.font, size=20)
        self.small_font = tkfont.Font(family=self.font, size=15)
        self.stage_phase = None  # None | "animating" | "done"
        self.stage_chars, self.stage_lines, self.particles, self.flights = [], [], [], []
        self.flash = self.kick = self.danger = self.phase = 0.0
        self.prev_ids = set()

        self.result_frame = ink(tk.Frame(panel, bg=INK))
        self.build_result_frame()
        self.build_manual_frame()

        # Rows 3-4: caption, entry and (outside play) confirm.
        self.caption = ink(tk.Label(panel, anchor="w", font=self.f(16), fg=MINT, bg=INK))
        self.caption.grid(row=3, column=1, columnspan=COLUMNS, sticky="w", pady=(8, 2))
        entry_row = ink(tk.Frame(panel, bg=INK))
        entry_row.grid(row=4, column=1, columnspan=COLUMNS, sticky="ew")
        self.entry_text = tk.StringVar()
        self.entry_text.trace_add("write", lambda *_: (self.track_picks(), self.update_confirm()))
        self.entry = tk.Entry(entry_row, textvariable=self.entry_text, bg=PAPER, fg=INK,
                              font=("Consolas", 21), exportselection=False,
                              disabledbackground=INK_SOFT, relief="flat")
        self.entry.pack(side="left", fill="x", expand=True, ipady=4)
        self.confirm = self.button(entry_row, "決定 ↵", self.submit, MINT)
        self.confirm.pack(side="left", padx=(8, 0))

        # Row 5: controls. Keypad 20 + draw 15 columns (or shop offers over both), inventory 20.
        self.keypad = ink(tk.Frame(panel, bg=INK))
        self.keypad_buttons = {}
        rows = [("(", ")", "_", "⌫", "^"), ("7", "8", "9", "÷", "!"),
                ("4", "5", "6", "×", "√"), ("1", "2", "3", "−", "log"), ("0", "+", "↵", "'")]
        for y, keys in enumerate(rows):
            col = 0
            for key in keys:
                span = 2 if key == "0" else 1
                token = {"⌫": "", "÷": "/", "×": "*", "−": "-", "√": "r"}.get(key, key)
                command = self.confirm_typed if key == "↵" else (lambda t=token: self.edit(t))
                btn = self.button(self.keypad, key, command, PAPER if key.isdigit() else MINT)
                btn.configure(width=2, padx=3, pady=0, font=self.f(16, "bold"))
                btn.grid(row=y, column=col, columnspan=span, sticky="ew", padx=2, pady=1)
                if key == "↵":
                    self.keypad_confirm = btn
                self.keypad_buttons[key] = btn
                self.keypad.columnconfigure(col, weight=1, uniform="key")
                col += span
        self.draw_button = self.button(panel, "次をドロー", self.draw_or_confirm, GOLD)
        self.draw_button.configure(font=self.f(20, "bold"))
        self.shop_offers_frame, self.shop_canvas, self.shop_area = self.scroll_panel()
        self.shop_inventory_frame, self.shop_inventory_canvas, self.shop_inventory = self.scroll_panel()
        self.play_inventory = ink(tk.Frame(panel, bg=INK))
        self.items = self.play_inventory

        # Row 6: actions for the current question.
        self.actions = ink(tk.Frame(panel, bg=INK))
        self.actions.grid(row=6, column=1, columnspan=COLUMNS, sticky="w", pady=(6, 0))

        self.tip = tk.Label(panel, bg="#0f2028", fg=PAPER, font=self.f(14), justify="left", wraplength=380,
                            padx=12, pady=8, highlightthickness=1, highlightbackground=MINT)
        self.backdrop = Backdrop(panel) if EFFECTS["backdrop"] else None
        self.last_tick = time.monotonic()
        root.after(33, self.tick)

        self.entry.bind("<Return>", lambda _: self.submit())
        self.entry.bind("<KeyPress>", self.menu_key)
        self.entry.bind("<Up>", lambda _: self.recall_formula())
        self.entry.bind("<Down>", lambda _: self.clear_formula())
        self.entry.bind("<Escape>", lambda _: self.clear_formula())
        self.lock()
        self.render_items()
        root.after(0, self.poll)

    # ---------- helpers ----------
    def f(self, size, *style):
        return (self.font, size, *style)

    def ink(self, widget):
        """Register a widget whose background follows the (possibly tinted) base colour."""
        self.ink_widgets.append(widget)
        return widget

    def card_font(self, size):
        if size not in self.fonts:
            self.fonts[size] = tkfont.Font(family=self.font, size=size, weight="bold")
        return self.fonts[size]

    def where(self, widget):
        """Position of a widget's top-left corner on the base canvas."""
        return (widget.winfo_rootx() - self.panel.winfo_rootx(),
                widget.winfo_rooty() - self.panel.winfo_rooty())

    def button(self, parent, title, action, color):
        return tk.Button(parent, text=title, command=action, bg=color, fg=INK, activebackground=color,
                         relief="flat", padx=9, pady=3, font=self.f(18, "bold"),
                         disabledforeground="#6b7b80")

    def write(self, text, *tags, clear=False):
        self.log.configure(state="normal")
        if clear:
            self.log.delete("1.0", "end")
        self.log.insert("end", text, tags)
        self.log.see("end")
        self.log.configure(state="disabled")

    def scroll_panel(self):
        frame = self.ink(tk.Frame(self.panel, bg=INK))
        canvas = self.ink(tk.Canvas(frame, width=1, height=100, bg=INK, highlightthickness=0))
        content = self.ink(tk.Frame(canvas, bg=INK))
        window = canvas.create_window(0, 0, window=content, anchor="nw")
        scrollbar = tk.Scrollbar(frame, orient="vertical", command=canvas.yview)
        canvas.configure(yscrollcommand=scrollbar.set)
        scrollbar.pack(side="right", fill="y")
        canvas.pack(side="left", fill="both", expand=True)
        content.bind("<Configure>", lambda _: canvas.configure(scrollregion=canvas.bbox(window)))
        canvas.bind("<Configure>", lambda event: canvas.itemconfigure(window, width=event.width))
        for widget in (canvas, content):
            self.bind_scroll(widget, canvas)
        return frame, canvas, content

    @staticmethod
    def bind_scroll(widget, canvas):
        widget.bind("<MouseWheel>", lambda event: canvas.yview_scroll(
            -(event.delta // 120) if abs(event.delta) >= 120 else (-1 if event.delta > 0 else 1), "units"))
        widget.bind("<Button-4>", lambda _: canvas.yview_scroll(-1, "units"))
        widget.bind("<Button-5>", lambda _: canvas.yview_scroll(1, "units"))

    def fit_window(self):
        """Grow the window if the fixed rows plus the stack no longer fit."""
        self.root.update_idletasks()
        need = self.panel.winfo_reqheight()
        self.root.minsize(760, need)
        if self.root.winfo_height() < need:
            self.root.geometry(f"{self.root.winfo_width()}x{need}")

    # ---------- scenes ----------
    def set_scene(self, scene):
        """The one place that decides which widgets each scene shows."""
        if scene == self.scene:
            return
        self.scene = scene
        self.hide_stage()
        self.hide_tip()
        if scene not in ("play", "shop"):
            self.clear_floats()
        for widget in (self.board, self.menu_frame, self.difficulty_frame, self.quiz_frame, self.paper, self.result_frame,
                       self.manual_frame,
                       self.keypad, self.draw_button, self.shop_offers_frame, self.shop_inventory_frame,
                       self.play_inventory):
            widget.grid_remove()
        playing = scene in ("play", "shop")
        in_shop = scene == "shop"
        self.panel.rowconfigure(2, weight=0 if in_shop else 1)
        self.panel.rowconfigure(5, weight=1 if in_shop else 0)
        inventory = self.shop_inventory if in_shop else self.play_inventory
        if self.items is not inventory:
            self.items = inventory
            self.items_key = None
        left = dict(row=2, column=1, columnspan=22, sticky="new", padx=(0, 12), pady=(4, 0))
        right = dict(row=2, column=23, columnspan=33, sticky="nsew", pady=(4, 0))
        wide = dict(row=2, column=1, columnspan=COLUMNS, sticky="nsew", pady=(4, 0))
        if scene == "menu":
            self.menu_frame.grid(**left)
            self.paper.grid(**right)
        elif scene == "difficulty":
            self.difficulty_frame.grid(**left)
            self.paper.grid(**right)
        elif scene == "quiz_menu":
            self.quiz_frame.grid(**{**left, "sticky": "nsew"})  # fills the height; the list scrolls inside
            self.paper.grid(**right)
        elif scene == "quiz":  # the play screen without draws, items, points or a clock
            self.board.grid(**left)
            self.paper.grid(**right)
            self.keypad.grid(row=5, column=1, columnspan=20, sticky="new", pady=(8, 0))
        elif scene == "tutorial":  # the quiz screen plus the draw button (used in one step)
            self.board.grid(**left)
            self.paper.grid(**right)
            self.keypad.grid(row=5, column=1, columnspan=20, sticky="new", pady=(8, 0))
            self.draw_button.grid(row=5, column=21, columnspan=15, sticky="nsew", padx=10, pady=(10, 2))
        elif playing:
            self.board.grid(**left)
            self.paper.grid(**right)
        elif scene == "result":
            self.result_frame.grid(**wide)
        elif scene == "manual":
            self.manual_frame.grid(**wide)
        else:  # rules, items, config: text pages use the full width
            self.paper.grid(**wide)
        if scene == "manual":  # the page buttons say it all; the sheet gets the room
            self.caption.grid_remove()
        else:
            self.caption.grid()
        if playing:
            if scene == "play":
                self.play_inventory.grid(row=5, column=36, columnspan=20, sticky="new", pady=(8, 0))
                self.keypad.grid(row=5, column=1, columnspan=20, sticky="new", pady=(8, 0))
                self.draw_button.grid(row=5, column=21, columnspan=15, sticky="nsew", padx=10, pady=(10, 2))
            else:
                self.shop_offers_frame.grid(row=5, column=1, columnspan=35, sticky="nsew", padx=(0, 10), pady=(8, 0))
                self.shop_inventory_frame.grid(row=5, column=36, columnspan=20, sticky="nsew", pady=(8, 0))
            self.point_canvas.pack(side="bottom", fill="x", before=self.log.frame)
            self.root.after_idle(self.draw_combo)
            self.point_canvas.itemconfigure(self.point_text, text=f"{self.points}P")
            self.confirm.pack_forget()
        else:
            self.point_canvas.pack_forget()
            if scene in ("quiz", "tutorial"):  # confirm lives under the cards, as while playing
                self.confirm.pack_forget()
            else:
                self.confirm.pack(side="left", padx=(8, 0))
        self.fit_window()

    # ---------- stack rack ----------
    def rack_shape(self):
        count = max(len(self.symbols), self.capacity)
        # Never more than three rows: a bigger bag widens the rack instead of deepening it.
        columns = max(5, math.ceil(count / 3))
        size = 20 if columns <= 5 else max(11, round(20 * 5 / columns))
        return count, columns, size

    def render_stack(self, force=False):
        count, columns, size = self.rack_shape()
        active = self.pending is not None and self.pending.kind in FORMULA_KINDS
        key = (tuple(self.symbols), self.capacity, active)
        if key == self.rack_key and not force:
            return  # unchanged: keep the existing cards instead of rebuilding them
        self.rack_key = key
        if key[0] != self.rack_symbols:  # a different stack: old picks point at the wrong cards
            self.picks.clear()
            self.rack_symbols = key[0]
        for widget in self.rack.winfo_children():
            widget.destroy()
        self.tiles = []
        for column in range(max(columns, 12)):
            used = column < columns
            self.rack.columnconfigure(column, weight=1 if used else 0, uniform="tile" if used else "")
        for i in range(count):
            symbol = self.symbols[i] if i < len(self.symbols) else None
            tile = Card(self.rack, self, symbol, size, on_click=self.card_clicked)
            tile.set_enabled(active)
            tile.set_selected(i in self.picks)
            tile.set_marked(i in self.scratch_marks)
            tile.set_hinted(i < len(self.stack_ids) and self.stack_ids[i] in self.hint_ids)
            tile.grid(row=i // columns, column=i % columns, sticky="ew", padx=1, pady=0)
            self.tiles.append(tile)
        full = len(self.symbols) >= self.capacity
        self.refresh_draw_button()
        self.draw_combo()
        self.fit_window()

    # ---------- picking stack cards into the formula ----------
    def card_clicked(self, card, event):
        index = self.tiles.index(card)
        if self.scratch_slot is not None:  # choosing cards for スクラッチ, not building a formula
            self.toggle_scratch_mark(index)
            return
        if index in self.picks:  # second click: the card goes back and its symbol leaves the formula
            self.unpick(index)
        elif card.symbol in WILD_TOKENS:  # a wild card asks which symbol it stands for
            menu = tk.Menu(card, tearoff=False, font=self.f(16))
            for token in WILD_TOKENS[card.symbol][1]:
                menu.add_command(label=token, command=lambda t=token: self.pick(index, t))
            menu.tk_popup(event.x_root, event.y_root)
        else:
            self.pick(index, "r" if card.symbol == "√" else card.symbol)

    def pick(self, index, token):
        if not self.pending or index in self.picks:
            return
        field = self.entry
        if field.selection_present():
            field.delete("sel.first", "sel.last")
        at = field.index("insert")
        for start, end in self.picks.values():  # never split another card's symbol
            if start < at < end:
                at = end
        self.own_edit = True
        field.insert(at, token)
        self.own_edit = False
        for span in self.picks.values():
            if span[0] >= at:
                span[0] += len(token)
                span[1] += len(token)
        self.picks[index] = [at, at + len(token)]
        self.last_text = field.get()
        field.icursor(at + len(token))
        field.focus_set()
        self.refresh_picks()

    def unpick(self, index):
        start, end = self.picks.pop(index)
        self.own_edit = True
        self.entry.delete(start, end)
        self.own_edit = False
        for span in self.picks.values():
            if span[0] >= end:
                span[0] -= end - start
                span[1] -= end - start
        self.last_text = self.entry.get()
        self.entry.icursor(start)
        self.entry.focus_set()
        self.refresh_picks()

    def track_picks(self):
        """Keep picked cards in step with typing: a symbol edited away un-picks its card."""
        new, old = self.entry.get(), self.last_text
        self.last_text = new
        if self.own_edit or new == old:
            return
        prefix = 0
        while prefix < min(len(old), len(new)) and old[prefix] == new[prefix]:
            prefix += 1
        suffix = 0
        while (suffix < min(len(old), len(new)) - prefix
               and old[len(old) - 1 - suffix] == new[len(new) - 1 - suffix]):
            suffix += 1
        old_end, delta = len(old) - suffix, len(new) - len(old)
        for index, span in list(self.picks.items()):
            if span[1] <= prefix:
                continue  # before the change
            if span[0] >= old_end:
                span[0] += delta  # after the change: shift
                span[1] += delta
            else:
                del self.picks[index]  # the change touched this symbol
        self.refresh_picks()

    def remember_attempt(self):
        """Keep the formula and which cards made it, so ↶ 復元 can bring both back."""
        text = self.entry.get()
        picks = {self.stack_ids[pos]: list(span) for pos, span in self.picks.items()
                 if pos < len(self.stack_ids)}
        self.last_attempt = {"text": text, "picks": picks}

    def recall_text(self):
        if self.last_attempt and self.last_attempt["text"]:
            return self.last_attempt["text"]
        return self.pending.recall if self.pending else ""

    def recall_formula(self):
        """↶ / ↑: bring back the last failed (or cleared) formula, with its cards picked again."""
        if not self.pending or self.pending.kind not in FORMULA_KINDS or not self.recall_text():
            return "break"
        text = self.recall_text()
        self.picks.clear()  # the restored formula brings its own picks
        self.replace(text)
        if self.last_attempt and self.last_attempt["text"] == text:
            for tile_id, (start, end) in self.last_attempt["picks"].items():
                if tile_id in self.stack_ids and end <= len(text):
                    self.picks[self.stack_ids.index(tile_id)] = [start, end]
        self.last_text = self.entry.get()
        self.entry.icursor("end")
        self.entry.focus_set()
        self.refresh_picks()
        self.update_confirm()
        return "break"

    def clear_formula(self):
        """✕ / Esc: empty the formula and put every picked card back. ↶ can undo it.

        While cards are being chosen for スクラッチ, Esc stops that instead.
        """
        if self.scratch_slot is not None:
            self.end_scratch()
            return "break"
        if not self.pending or not self.entry.get():
            return "break"
        if self.pending.kind in FORMULA_KINDS:
            self.remember_attempt()
        self.replace("")
        self.entry.focus_set()
        return "break"

    def fit_helper_labels(self, event):
        """Short labels when the column is narrow, so 決定 always keeps most of the row."""
        narrow = event.width < 430
        self.clear_button.configure(text="✕" if narrow else "✕ 全解除")
        self.recall_button.configure(text="↶" if narrow else "↶ 復元")

    def refresh_picks(self):
        for index, tile in enumerate(self.tiles):
            tile.set_selected(index in self.picks)
            tile.set_hinted(index < len(self.stack_ids) and self.stack_ids[index] in self.hint_ids)

    # ---------- card flights ----------
    def fly(self, symbol, size, start, end, box, on_arrival=None, duration=0.22):
        """Move a card across the window; it is a real widget, so it passes over everything."""
        if not EFFECTS["card_motion"]:
            if on_arrival:
                on_arrival()
            return
        ghost = Card(self.panel, self, symbol, size, flat=True)
        ghost.place(x=start[0], y=start[1], width=box[0], height=box[1])
        tk.Misc.tkraise(ghost)  # Canvas.lift would raise canvas items, not the widget
        self.flights.append({"card": ghost, "start": start, "end": end, "age": 0.0,
                             "duration": duration, "done": on_arrival})

    def fly_in(self, indices, source):
        """New cards travel from where they came from (the deck button or an item) to their slot."""
        self.root.update_idletasks()
        sx, sy = self.where(source)
        for index in indices:
            if index >= len(self.tiles):
                continue
            tile = self.tiles[index]
            box = (tile.winfo_width(), tile.card_height)
            start = (sx + source.winfo_width() / 2 - box[0] / 2, sy + source.winfo_height() / 2 - box[1] / 2)
            tile.set_hidden(True)
            self.fly(tile.symbol, tile.size, start, self.where(tile), box, duration=0.28,
                     on_arrival=lambda t=tile: t.winfo_exists() and t.set_hidden(False))

    # ---------- points ----------
    def set_points(self, value, pulse=False):
        if pulse and value > self.points and self.scene in ("play", "shop"):
            self.float_points(value - self.points)
        self.points = value
        if self.scene in ("play", "shop"):
            self.point_canvas.itemconfigure(self.point_text, text=f"{value}P")
            self.draw_combo()  # a longer number pushes the badge's free space
        if pulse:
            self.pulse_queue += 1
            if self.pulse_job is None:
                self.animate_points(0)

    def animate_points(self, frame):
        sizes = (POINT_SIZE, POINT_SIZE + 5, POINT_SIZE + 9, POINT_SIZE + 6, POINT_SIZE + 3, POINT_SIZE)
        if frame == len(sizes):
            self.pulse_job = None
            self.pulse_queue -= 1
            if self.pulse_queue:
                self.animate_points(0)
            return
        self.point_canvas.itemconfigure(self.point_text, font=self.f(sizes[frame], "bold"),
                                        fill=AMBER if frame in (1, 2, 3) else INK)
        self.pulse_job = self.root.after(30, self.animate_points, frame + 1)

    def apply_state(self, state, source=None):
        ids = state["ids"]
        fresh = [index for index, tile_id in enumerate(ids) if tile_id not in self.prev_ids]
        self.stack_ids = list(ids)
        self.prev_ids = set(ids)
        self.symbols, self.capacity = state["stack"], state["limit"]
        self.time_cap = state["time_cap"]
        self.inventory_names, self.inventory_limit = state["inventory"], state["inventory_limit"]
        self.inventory_desc = state["inventory_desc"]
        self.inventory_keys = state["inventory_keys"]
        self.combo_window = state["combo_window"]
        self.combo_state = (state["combo"], state["since"], state["double"])
        self.hint_ids = set(state["hint"])
        # Points that rise outside the 10 animation (breaker All Clear, surprise box) pulse here.
        self.set_points(state["points"], pulse=state["points"] > self.points)
        self.render_stack()
        self.refresh_picks()  # hints can change without the stack changing (a cheat sheet was used)
        self.render_items()
        self.draw_combo()
        # One or two new cards are a draw or an item; a whole new stack just appears.
        if fresh and len(fresh) <= 2 and self.scene in ("play", "tutorial"):
            self.fly_in(fresh, source or self.items)

    # ---------- floating "+1P" / "+5秒" ----------
    def float_label(self, text, x, y, color, on_paper):
        """A small label that rises from (x, y) on the base canvas and fades into what is behind it."""
        label = tk.Label(self.panel, text=text, font=self.f(19, "bold"), fg=color,
                         bg=PAPER if on_paper else self.bg_color, bd=0, padx=2, pady=0)
        # Two at the same spot within a moment start a little apart, so both stay readable.
        recent = sum(1 for f in self.floats if f["x"] == x and f["age"] < 0.35)
        label.place(x=x + recent * 16, y=y, anchor="sw")
        tk.Misc.tkraise(label)
        self.floats.append({"label": label, "x": x, "y": y, "dx": recent * 16, "age": 0.0, "life": 1.4,
                            "rise": 64, "color": color, "paper": on_paper})

    def float_points(self, amount):
        self.root.update_idletasks()
        px, py = self.where(self.point_canvas)
        x1 = self.point_canvas.bbox(self.point_text)[2]
        self.float_label(f"+{amount}P", px + x1 + 10, py + 46, AMBER, on_paper=True)

    def float_time(self, seconds, pulse):
        """"+5秒" rises from the end of the timer bar, where the added time just landed."""
        self.root.update_idletasks()
        tx, ty = self.where(self.track)
        fill_end = tx + self.track.coords(self.bar)[2]
        title_x, _ = self.where(self.title)
        clear_of_title = title_x + self.title.winfo_width() + 24
        x = min(max(fill_end - 30, clear_of_title), tx + self.track.winfo_width() - 70)
        self.float_label(f"+{seconds}秒", x, ty - 2, GOLD, on_paper=False)
        if pulse:
            self.pulse_clock(0)

    def pulse_clock(self, frame):
        sizes = (28, 33, 37, 34, 31, 28)
        if frame == 0 and self.clock_job is not None:
            self.root.after_cancel(self.clock_job)
        if frame == len(sizes):
            self.clock_job, self.clock_flash = None, False
            self.clock.configure(font=self.f(28, "bold"))
            return
        self.clock_flash = frame in (1, 2, 3, 4)
        self.clock.configure(font=self.f(sizes[frame], "bold"), fg=GOLD if self.clock_flash else MINT)
        self.clock_job = self.root.after(40, self.pulse_clock, frame + 1)

    def clear_floats(self):
        for f in self.floats:
            f["label"].destroy()
        self.floats = []

    # ---------- achievements ----------
    def show_toast(self, achievement):
        """A notice at the top right that slides down a little, waits, then fades away."""
        color = RARITY_COLOR.get(achievement.rarity, PAPER)
        box = tk.Frame(self.panel, bg="#0f2028", highlightthickness=2, highlightbackground=color)
        tk.Label(box, text=f"★ 実績解除　{achievement.rarity}", bg="#0f2028", fg=color,
                 font=self.f(13, "bold")).pack(anchor="w", padx=14, pady=(8, 0))
        tk.Label(box, text=achievement.name, bg="#0f2028", fg=PAPER,
                 font=self.f(19, "bold")).pack(anchor="w", padx=14)
        tk.Label(box, text=achievement.condition, bg="#0f2028", fg=PAPER_DIM, font=self.f(12),
                 wraplength=360, justify="left").pack(anchor="w", padx=14, pady=(0, 4 if achievement.reward else 10))
        if achievement.reward:
            tk.Label(box, text="報酬：" + achievement.reward, bg="#0f2028", fg=GOLD, font=self.f(13, "bold"),
                     wraplength=360, justify="left").pack(anchor="w", padx=14, pady=(0, 10))
        self.toasts.append({"box": box, "age": 0.0, "color": color})
        self.layout_toasts()

    def layout_toasts(self):
        y = 12
        width = self.panel.winfo_width()
        for toast in self.toasts:
            t = toast["age"]
            slide = min(1.0, t / 0.25)
            toast["box"].place(x=width - 18, y=y - 30 * (1 - slide), anchor="ne")
            tk.Misc.tkraise(toast["box"])
            toast["box"].update_idletasks()
            y += toast["box"].winfo_reqheight() + 10

    def tick_toasts(self, dt):
        if not self.toasts:
            return
        for toast in self.toasts[:]:
            toast["age"] += dt
            if toast["age"] > 4.0:
                toast["box"].destroy()
                self.toasts.remove(toast)
            elif toast["age"] > 3.4:  # fade the border and text into the dark box
                fade = (toast["age"] - 3.4) / 0.6
                toast["box"].configure(highlightbackground=mix(toast["color"], "#0f2028", fade))
                for label in toast["box"].winfo_children():
                    label.configure(fg=mix(label.cget("fg"), "#0f2028", fade * 0.5))
        self.layout_toasts()

    def add_achievement_controls(self):
        """Tab, order and filter buttons for the 実績 page; the current choice of each is lit."""
        sort, show, tab = getattr(self, "ach_view", ("default", "all", "normal"))
        groups = ((("通常", "n", "normal"), ("隠し実績", "h", "hidden")),
                  (("標準", "1", "default"), ("レア度↑", "2", "rarity_up"), ("レア度↓", "3", "rarity_down")),
                  (("すべて", "a", "all"), ("達成済み", "d", "done"), ("未達成", "u", "todo")))
        for group, current in zip(groups, (tab, sort, show)):
            for label, value, mode in group:
                btn = self.button(self.actions, label, lambda v=value: self.submit(v),
                                  GOLD if mode == current else MINT)
                btn.configure(font=self.f(14, "bold"))
                btn.pack(side="left", padx=(0, 3))
            tk.Frame(self.actions, width=14, bg=self.bg_color).pack(side="left")

    def scroll_quiz(self, event):
        self.quiz_canvas.yview_scroll(-1 if event.delta > 0 else 1, "units")

    def show_quiz_menu(self, problems, solved, locked):
        self.set_scene("quiz_menu")
        for widget in self.quiz_list.winfo_children():
            widget.destroy()
        for number, problem in enumerate(problems, 1):
            if problem.key in locked:
                btn = self.button(self.quiz_list, f"{number:>2}  【{problem.rarity}】？？？", None, IDLE_BG)
                btn.configure(state="disabled", disabledforeground=IDLE_FG)
            else:
                done = problem.key in solved
                btn = self.button(self.quiz_list, f"{number:>2}  【{problem.rarity}】{problem.title}" + ("　✓" if done else ""),
                                  lambda n=number: self.submit(str(n)), MINT if done else GOLD)
            btn.configure(anchor="w", padx=14, pady=4, font=self.f(16, "bold"), width=1)
            btn.pack(fill="x", pady=2)
            for event in ("<MouseWheel>",):
                btn.bind(event, self.scroll_quiz)
            btn.bind("<Button-4>", lambda _: self.quiz_canvas.yview_scroll(-1, "units"))
            btn.bind("<Button-5>", lambda _: self.quiz_canvas.yview_scroll(1, "units"))
        self.quiz_canvas.yview_moveto(0)
        opened = len(problems) - len(locked)
        self.write("一問一答\n", "heading", clear=True)
        self.write(f"{len(solved)} / {len(problems)} 問 正解（解禁 {opened} 問）\n"
                   "番号を入力してEnter、またはボタンで選びます。Enterだけなら未解決の最初の問題です。\n\n", "small")
        for problem in problems:
            self.write(f"{problem.rarity}", f"rarity_{problem.rarity}", "ach_row")
            if problem.key in locked:
                self.write("\t？？？\n", "ach_locked", "ach_row")
                self.write(f"実績「{problem.title}」を達成すると解禁\n", "ach_cond")
                continue
            self.write("\t" + problem.title + ("　✓" if problem.key in solved else "") + "\n", "ach_name", "ach_row")
            self.write("[ " + " | ".join(problem.symbols) + " ]\n", "ach_cond")
        self.log.yview_moveto(0)

    # ---------- 説明書 ----------
    def build_manual_frame(self):
        """Tabs on top; below, one sheet of paper: title, picture, text, and the page buttons."""
        self.manual_frame = self.ink(tk.Frame(self.panel, bg=INK))
        self.manual_tabs = self.ink(tk.Frame(self.manual_frame, bg=INK))
        self.manual_tabs.pack(fill="x")
        sheet = tk.Frame(self.manual_frame, bg=PAPER)
        sheet.pack(fill="both", expand=True, pady=(6, 0))
        head = tk.Frame(sheet, bg=PAPER)
        head.pack(fill="x", padx=20, pady=(12, 2))
        self.manual_title = tk.Label(head, bg=PAPER, fg=INK, font=self.f(24, "bold"), anchor="w")
        self.manual_title.pack(side="left")
        self.manual_count = tk.Label(head, bg=PAPER, fg=MUTED, font=self.f(15))
        self.manual_count.pack(side="right")
        nav = tk.Frame(sheet, bg=PAPER)
        nav.pack(side="bottom", fill="x", padx=20, pady=(4, 12))
        self.manual_prev = self.button(nav, "◀ 前へ", lambda: self.submit("p"), MINT)
        self.manual_prev.pack(side="left")
        self.manual_next = self.button(nav, "次へ ▶", lambda: self.submit("n"), GOLD)
        self.manual_next.pack(side="right")
        # The picture sits on a dark panel, like the board it shows.
        self.manual_figure = tk.Frame(sheet, bg=INK)
        # Lines are broken here, not by Tk, so that 。 or ） never begins a line (see wrap_japanese).
        self.manual_font = tkfont.Font(family=self.font, size=17)
        self.manual_text = tk.Text(sheet, bg=PAPER, fg=INK, relief="flat", wrap="none", font=self.manual_font,
                                   padx=20, pady=6, height=1, width=1, cursor="arrow", spacing1=3, spacing3=3)
        self.manual_bullet = self.manual_font.measure("・")
        self.manual_text.tag_configure("bullet", lmargin1=8)
        self.manual_text.tag_configure("bullet_more", lmargin1=8 + self.manual_bullet)
        # A page's link (a hidden achievement) looks like the rest of the text; only the pointer gives it away.
        self.manual_text.tag_bind("link", "<Button-1>", lambda _: self.submit(game.MANUAL_LINK))
        self.manual_text.tag_bind("link", "<Enter>", lambda _: self.manual_text.configure(cursor="hand2"))
        self.manual_text.tag_bind("link", "<Leave>", lambda _: self.manual_text.configure(cursor="arrow"))
        self.manual_text.pack(fill="both", expand=True)
        self.manual_text.configure(state="disabled")
        self.manual_sheet, self.manual_width = None, 0
        self.manual_text.bind("<Configure>", lambda _: self.fill_manual_text())

    def show_manual(self, tab_titles, tab, page, count, sheet):
        self.set_scene("manual")
        for widget in self.manual_tabs.winfo_children():
            widget.destroy()
        for index, title in enumerate(tab_titles):
            btn = self.button(self.manual_tabs, title, lambda n=index + 1: self.submit(f"t{n}"),
                              GOLD if index == tab else MINT)
            btn.configure(padx=22, pady=4, font=self.f(17, "bold"))
            btn.pack(side="left", padx=(0, 6))
        self.manual_title.configure(text=sheet.title)
        self.manual_count.configure(text=f"{page + 1} / {count}")
        for widget in self.manual_figure.winfo_children():
            widget.destroy()
        if sheet.figure:
            self.manual_figure.pack(fill="x", padx=20, pady=(6, 4), before=self.manual_text)
            inner = tk.Frame(self.manual_figure, bg=INK)
            inner.pack(pady=12)
            self.draw_figure(inner, sheet.figure)
        else:
            self.manual_figure.pack_forget()
        self.manual_sheet, self.manual_width = sheet, 0
        self.fill_manual_text()
        for button, enabled, color in ((self.manual_prev, page > 0, MINT), (self.manual_next, page + 1 < count, GOLD)):
            if enabled:
                button.configure(state="normal", bg=color, activebackground=color)
            else:
                button.configure(state="disabled", bg=IDLE_BG, disabledforeground=IDLE_FG)
        self.fit_window()

    def fill_manual_text(self):
        """Write the page text, broken to the current width (again whenever the width changes)."""
        text, sheet = self.manual_text, self.manual_sheet
        width = text.winfo_width() - 2 * 20 - 8 - 6  # padding, bullet margin and a little air
        if sheet is None or width < 100 or width == self.manual_width:
            return
        self.manual_width = width
        text.configure(state="normal")
        text.delete("1.0", "end")
        for line in sheet.text(True):
            bullet = line.startswith("・")
            # Where the link's words sit in this line; they may be broken over two screen lines.
            start = line.find(sheet.link[0]) if sheet.link else -1
            span = (start, start + len(sheet.link[0])) if start >= 0 else None
            offset = 0
            for index, part in enumerate(wrap_japanese(line, self.manual_font,
                                                       width - (self.manual_bullet if bullet else 0))):
                tags = (("bullet" if index == 0 else "bullet_more"),) if bullet else ()
                if span and offset < span[1] and offset + len(part) > span[0]:
                    a, b = max(span[0] - offset, 0), min(span[1] - offset, len(part))
                    text.insert("end", part[:a], tags)
                    text.insert("end", part[a:b], tags + ("link",))
                    text.insert("end", part[b:] + "\n", tags)
                else:
                    text.insert("end", part + "\n", tags)
                offset += len(part)
        text.configure(state="disabled")
        text.yview_moveto(0)

    def draw_figure(self, parent, figure):
        """Build a page picture from the game's own parts (see createn.ManualPage)."""
        for part in figure:
            kind = part[0]
            if kind == "cards":
                symbols, picked, slots = part[1], part[2], part[3]
                row = tk.Frame(parent, bg=INK)
                row.pack(pady=3)
                count = max(len(symbols), slots, 1)
                for index in range(count):
                    symbol = symbols[index] if index < len(symbols) else None
                    row.columnconfigure(index, minsize=60 if count <= 10 else 52)
                    card = Card(row, self, symbol, 17)
                    # Picked cards look chosen; a card beyond the stack size shows the same warning colour.
                    card.set_selected(symbol is not None and (index in picked or bool(slots) and index >= slots))
                    card.grid(row=0, column=index, sticky="ew", padx=1)
            elif kind == "formula":
                tk.Label(parent, text=part[1], bg=INK, fg=PAPER, font=("Consolas", 26, "bold")).pack(pady=2)
            elif kind == "arrow":
                tk.Label(parent, text="↓", bg=INK, fg=MINT, font=self.f(20, "bold")).pack()
            elif kind == "note":
                tone = {"good": GOLD, "bad": DANGER}.get(part[2], MINT)
                tk.Label(parent, text=part[1], bg=INK, fg=tone, font=self.f(15, "bold")).pack(pady=(4, 0))
            elif kind == "timer":
                fraction, label = part[1], part[2]
                row = tk.Frame(parent, bg=INK)
                row.pack(pady=4)
                tk.Label(row, text=label, bg=INK, fg=MINT, font=self.f(26, "bold"), width=5, anchor="w").pack(side="left")
                bar = tk.Canvas(row, width=380, height=14, bg=INK_LINE, highlightthickness=0)
                bar.pack(side="left")
                bar.create_rectangle(0, 0, 380 * fraction, 14, fill=MINT, outline="")
            elif kind == "items":
                row = tk.Frame(parent, bg=INK)
                row.pack(pady=4)
                for label in part[1]:
                    tk.Label(row, text=label, bg=PASSIVE if "◆" in label else PAPER, fg=INK,
                             font=self.f(15, "bold"), padx=14, pady=6).pack(side="left", padx=4)

    def show_difficulty_menu(self, difficulties, current, locked=frozenset(), tutorial_done=False):
        """Big buttons for the four difficulties; the last one played is lit and chosen by Enter.

        The tutorial sits above them, as 0, for whoever has never played.
        """
        self.set_scene("difficulty")
        for widget in self.difficulty_frame.winfo_children():
            widget.destroy()
        label = "0   チュートリアル" + ("　✓" if tutorial_done else "　はじめての方へ")
        btn = self.button(self.difficulty_frame, label, lambda: self.submit("0"), MINT if tutorial_done else PICK)
        btn.configure(anchor="w", padx=18, pady=6, font=self.f(17, "bold"), width=1)
        btn.pack(fill="x", pady=(4, 14))
        for number, d in enumerate(difficulties, 1):
            chosen = d.key == current
            if d.key in locked:  # a reward not earned yet: visible, but closed
                btn = self.button(self.difficulty_frame, f"{number}   {d.name}（未解禁）", None, IDLE_BG)
                # width=1: the button never asks for room, so a long label cannot widen the column.
                btn.configure(anchor="w", padx=18, pady=8, font=self.f(20, "bold"), state="disabled",
                              disabledforeground=IDLE_FG, width=1)
                btn.pack(fill="x", pady=4)
                continue
            btn = self.button(self.difficulty_frame, f"{number}   {d.name}" + ("　◀ 前回" if chosen else ""),
                              lambda n=number: self.submit(str(n)), GOLD if chosen else MINT)
            btn.configure(anchor="w", padx=18, pady=8, font=self.f(20, "bold"), width=1)
            btn.pack(fill="x", pady=4)
        self.write("難易度を選んでください\n", "heading", clear=True)
        self.write("Enterで前回の難易度、1〜4のキーでも選べます。0でチュートリアルです。\n\n", "small")
        self.write("チュートリアル" + ("　✓" if tutorial_done else "") + "\n", "ach_name")
        self.write("実際に10を作りながら、最低限の遊び方を覚えます。制限時間はありません。\n", "ach_cond")
        for d in difficulties:
            if d.key in locked:
                self.write(d.name + "\n", "ach_locked")
                self.write("ハードをクリアすると解禁されます（ゲームクリア_ハードの報酬）\n", "ach_cond")
                continue
            extra = "\n特殊演算子もドローされ、算数ではなく数学！は+3P" if d.key == "mathematics" else ""
            self.write(d.name + "\n", "ach_name")
            self.write(f"スタック{d.stack_limit}・開始{d.thinking_time}秒（上限{d.time_cap}秒）・ドローごとに+{d.draw_bonus}秒"
                       f"\nショップ{round(d.shop_chance * 100)}%・解き放たれた○○{d.unleashed_price}P{extra}\n", "ach_cond")
        self.log.yview_moveto(0)

    def show_record_list(self, summary):
        bests, history = summary["bests"], summary["history"]
        tags = {"section": "rec_section", "line": "body", "formula": "rec_formula", "note": "small"}
        for kind, text in game.statistics_lines(summary):
            self.write(text + "\n", tags[kind])
        self.write("自己ベスト\n", "rec_section")
        for d in game.DIFFICULTIES:
            best = bests.get(d.key)
            if best:
                line = (f"{d.name}　ドロー{best.get('score', 0)}回・10作成{best.get('makes', 0)}回・"
                        f"累計{best.get('total', 0)}P" + ("　★クリア済み" if best.get("cleared") else ""))
            else:
                line = f"{d.name}　まだ記録がありません"
            self.write(line + "\n", "body")
        self.write(f"最近のプレイ（全{len(history)}件のうち最新20件）\n", "rec_section")
        if not history:
            self.write("まだ記録がありません\n", "small")
        for entry in reversed(history[-20:]):
            self.write(game.format_record(entry) + "\n", "body")
        self.log.yview_moveto(0)

    def show_achievement_list(self, rows, done=None, total=None, sort="default", show="all", tab="normal"):
        self.ach_view = (sort, show, tab)
        done = sum(1 for _, when in rows if when) if done is None else done
        total = len(rows) if total is None else total
        if tab == "hidden":
            self.write("隠し実績　", "rec_section")
            self.write("達成するまで条件は秘密。ヒントを頼りに探してください。\n", "small")
        self.write(f"{done} / {total} 達成\n\n", "small")
        if not rows:
            self.write("該当する実績はありません\n", "small")
        for achievement, when in rows:
            self.write(achievement.rarity, f"rarity_{achievement.rarity}", "ach_row")
            self.write("\t" + ("★ " if when else "") + achievement.name + "\n",
                       "ach_name" if when else "ach_locked", "ach_row")
            self.write(achievement.condition + ("" if not when else f"　（{when[:10]}）") + "\n", "ach_cond")
            if achievement.reward:
                self.write(f"報酬：{achievement.reward}\n", "ach_reward")

    # ---------- combo badge ----------
    def draw_combo(self):
        """Badges right under the points: the combo, then the point amplifier.

        Combo: what the next 10 is worth and a two-step gauge; each draw without a 10 empties
        a step, and with one step left the badge turns red (the next draw ends the combo).
        Amplifier: how many more 10s are doubled, as a five-step gauge emptied by each 10.
        """
        c = self.point_canvas
        c.delete("badge")
        combo, since, double = self.combo_state
        if self.scene not in ("play", "shop"):
            return
        badges = []
        window = self.combo_window  # 3 while コンボのお守り is owned
        if combo > 0 and since < window:
            last = since == window - 1
            bonus = combo * (2 if double else 1)  # the next 10 adds コンボ！ +combo, doubled by the amplifier
            badges.append({
                "ink": "#9a2a2a" if last else INK,
                "fill": "#ffe1da" if last else mix(MINT, PAPER, 0.35),
                "edge": DANGER if last else mix(MINT, INK, 0.3),
                "full": (f"コンボ ×{combo}", "次のドローで終了" if last else f"次の10で +{bonus}P"),
                "compact": (f"コンボ×{combo}", "次で終了" if last else f"+{bonus}P"),
                "tiny": (f"コンボ×{combo}", "次で終了" if last else f"+{bonus}P"),
                "steps": window, "lit": window - since, "blink": last, "big": True,
            })
        if double > 0:
            badges.append({
                "ink": INK, "fill": mix(GOLD, PAPER, 0.45), "edge": mix(GOLD, INK, 0.35),
                "full": ("ポイント×2", f"あと{double}回"),
                "compact": ("2倍", f"あと{double}回"),
                "tiny": ("2倍", ""),
                "steps": 5, "lit": min(double, 5), "blink": False,
            })
        if not badges:
            return
        y, limit = 84, c.winfo_width() - 12
        # Narrower windows get shorter badges, the combo badge shortening first.
        # The combo's words are kept longest: they change what the player should do next.
        plans = [("full", "full"), ("compact", "full"), ("compact", "compact"),
                 ("compact", "tiny"), ("compact", "gauge"), ("gauge", "gauge")]
        for plan in plans:
            c.delete("badge")
            x = 30
            for badge, level in zip(badges, plan):
                x = self.draw_badge(c, x, y, badge, level) + 30
            if c.bbox("badge")[2] + 12 <= limit:
                return
        c.delete("badge")
        if self.draw_badge(c, 30, y, badges[0], "gauge") + 12 > limit:  # keep at least the first gauge
            c.delete("badge")

    def draw_badge(self, c, x, y, badge, level):
        """Draw one badge starting at x; returns its right edge."""
        tag = f"badge{x}"
        ink = badge["ink"]
        if level != "gauge":
            head, note = badge[level]
            c.create_text(x, y, anchor="w", text=head, fill=ink, font=self.f(15, "bold"), tags=("badge", tag))
            x = c.bbox(tag)[2] + 12
            if note:
                c.create_text(x, y, anchor="w", text=note, fill=ink, font=self.f(15), tags=("badge", tag))
                x = c.bbox(tag)[2] + 14
        big = badge.get("big", False)  # the combo gauge stays large however many charms add steps
        size = 20 if big else 13
        for step in range(badge["steps"]):
            lit = step < badge["lit"]
            blink = lit and badge["blink"] and step == badge["lit"] - 1
            c.create_rectangle(x, y - 8, x + size, y + 8, fill=ink if lit else "", outline=ink, width=2,
                               tags=("badge", tag, "combo_last") if blink else ("badge", tag))
            x += size + (6 if big else 4)
        x0, _, x1, _ = c.bbox(tag)
        pill = rounded(c, x0 - 14, y - 20, x1 + 10, y + 20, 14, fill=badge["fill"], outline=badge["edge"],
                       width=2, tags=("badge", tag))
        c.tag_lower(pill, tag)
        return x1 + 10

    # ---------- item tooltips ----------
    def show_tip(self, button, text):
        self.tip_job = None
        if not button.winfo_exists():
            return
        self.tip.configure(text=text)
        bx, by = self.where(button)
        self.tip.place(x=bx + button.winfo_width(), y=by - 6, anchor="se")
        tk.Misc.tkraise(self.tip)

    def schedule_tip(self, button, text):
        self.hide_tip()
        self.tip_job = self.root.after(300, self.show_tip, button, text)

    def hide_tip(self, *_):
        if self.tip_job is not None:
            self.root.after_cancel(self.tip_job)
            self.tip_job = None
        self.tip.place_forget()

    # ---------- celebration stage ----------
    def show_stage(self):
        self.stage.delete("all")
        self.stage_chars, self.stage_lines, self.particles = [], [], []
        self.formula_font.configure(size=44)
        self.stage_phase = "animating"
        self.stage.place(in_=self.log.frame, x=0, y=0, relwidth=1, relheight=1)
        tk.Misc.tkraise(self.stage)

    def hide_stage(self):
        if self.stage_phase is not None:
            self.stage_phase = None
            self.particles = []
            self.stage.place_forget()

    def stage_add_char(self, char):
        """Add one formula character; returns where it landed, in stage coordinates."""
        item = self.stage.create_text(0, 0, anchor="w", text=char, fill=INK, font=self.formula_font)
        self.stage_chars.append((item, char))
        text = "".join(c for _, c in self.stage_chars)
        room = max(120, self.stage.winfo_width() - 40)
        size = self.formula_font.cget("size")
        while size > 18 and self.formula_font.measure(text) > room:  # long formulas shrink to fit
            size -= 2
            self.formula_font.configure(size=size)
        x, y = 16, 14 + self.formula_font.metrics("linespace") / 2
        for other, c in self.stage_chars:
            self.stage.coords(other, x, y)
            x += self.formula_font.measure(c)
        return x - self.formula_font.measure(char) / 2, y

    def stage_add_line(self, text, font=None, color=INK):
        font = font or self.line_font
        y = 20 + self.formula_font.metrics("linespace")
        for _, line_font in self.stage_lines:
            y += line_font.metrics("linespace") + 2
        item = self.stage.create_text(18, y, anchor="nw", text=text, fill=color, font=font)
        self.stage_lines.append((item, font))
        return 18 + font.measure(text) + 14, y + font.metrics("linespace") / 2

    def burst(self, x, y, count, power=1.0):
        if not EFFECTS["particles"]:
            return
        for _ in range(count):
            angle, speed = random.uniform(0, math.tau), random.uniform(90, 380) * power
            size = random.uniform(5, 13)
            make = self.stage.create_oval if random.random() < 0.5 else self.stage.create_rectangle
            color = random.choice((GOLD, AMBER, MINT, "#ff9f7a", "#6fc7ae", INK))
            self.particles.append({"id": make(x, y, x + size, y + size, fill=color, outline=""),
                                   "x": x, "y": y, "vx": math.cos(angle) * speed,
                                   "vy": math.sin(angle) * speed - 120 * power, "size": size,
                                   "age": 0.0, "life": random.uniform(0.6, 1.1), "color": color})

    # ---------- animation loop ----------
    def danger_target(self):
        """0 = calm, 1 = the stack is full or the clock is about to run out."""
        if not EFFECTS["danger_tint"] or self.scene not in ("play", "shop"):
            return 0.0
        left = self.capacity - len(self.symbols)
        level = 1.0 if left <= 0 else 0.4 if left == 1 else 0.0
        prompt = self.pending
        if prompt is not None and prompt.kind == "play" and prompt.deadline is not None:
            remaining = prompt.deadline - time.monotonic()
            if remaining <= 10:
                level = max(level, 0.5 + 0.5 * (10 - max(0, remaining)) / 10)
        return level

    def set_background(self, color):
        if color == self.bg_color:
            return
        self.bg_color = color
        self.panel.configure(bg=color)
        for widget in self.ink_widgets + self.tiles:
            widget.configure(bg=color)

    def tick(self):
        now = time.monotonic()
        dt, self.last_tick = min(0.1, now - self.last_tick), now
        # B: the background breathes towards wine red, faster as danger grows.
        self.danger += (self.danger_target() - self.danger) * min(1.0, dt * 3)
        self.phase += dt * math.tau / (1.9 - 1.1 * self.danger)
        pulse = 0.5 + 0.5 * math.sin(self.phase)
        self.set_background(mix(INK, WINE, self.danger * (0.4 + 0.6 * pulse)) if self.danger > 0.01 else INK)
        # A: drifting symbols; a made 10 gives them a push and a golden glint.
        if self.backdrop is not None:
            self.backdrop.step(dt, self.bg_color, self.kick)
            self.backdrop.recolor(self.bg_color, self.kick)
        self.kick = max(0.0, self.kick - dt * 1.4)
        # Rising "+1P" / "+5秒": ease out upwards and fade into the background.
        for f in self.floats[:]:
            f["age"] += dt
            t = min(1.0, f["age"] / f["life"])
            if t >= 1.0:
                self.floats.remove(f)
                f["label"].destroy()
                continue
            behind = PAPER if f["paper"] else self.bg_color
            f["label"].place(x=f["x"] + f["dx"], y=f["y"] - f["rise"] * (1 - (1 - t) ** 3))
            f["label"].configure(fg=mix(f["color"], behind, max(0.0, t - 0.35) / 0.65), bg=behind)
        # Cheat-sheet glow breathes between a dim and a bright gold rim.
        if self.hint_ids:
            glow = mix(mix(self.bg_color, GOLD, 0.55), "#ffe6a8", 0.5 + 0.5 * math.sin(now * math.tau / 1.5))
            for tile in self.tiles:
                if tile.hinted and not tile.selected:
                    tile.itemconfigure("glow", outline=glow)
        # The last gauge step blinks: one more draw without a 10 ends the combo.
        if self.point_canvas.find_withtag("combo_last"):
            on = math.sin(now * 9) > -0.2
            self.point_canvas.itemconfigure("combo_last", fill="#9a2a2a" if on else "")
        self.tick_toasts(dt)
        # E: cards in flight (ease-out).
        for flight in self.flights[:]:
            flight["age"] += dt
            t = min(1.0, flight["age"] / flight["duration"])
            eased = 1 - (1 - t) ** 3
            (x0, y0), (x1, y1) = flight["start"], flight["end"]
            flight["card"].place(x=x0 + (x1 - x0) * eased, y=y0 + (y1 - y0) * eased)
            if t >= 1.0:
                self.flights.remove(flight)
                flight["card"].destroy()
                if flight["done"]:
                    flight["done"]()
        # C: particles fall, shrink and fade into the paper.
        for particle in self.particles[:]:
            particle["age"] += dt
            t = particle["age"] / particle["life"]
            if t >= 1.0:
                self.particles.remove(particle)
                self.stage.delete(particle["id"])
                continue
            particle["vy"] += 620 * dt
            particle["x"] += particle["vx"] * dt
            particle["y"] += particle["vy"] * dt
            size = particle["size"] * (1 - 0.6 * t)
            self.stage.coords(particle["id"], particle["x"], particle["y"],
                              particle["x"] + size, particle["y"] + size)
            self.stage.itemconfigure(particle["id"], fill=mix(particle["color"], PAPER, t * t))
        if self.flash > 0:  # All Clear: the whole paper flashes gold
            self.flash = max(0.0, self.flash - dt * 2.2)
            self.stage.configure(bg=mix(PAPER, GOLD, self.flash * 0.7))
        self.root.after(33, self.tick)

    # ---------- inventory and shop ----------
    def render_items(self):
        kind = self.pending.kind if self.pending else ""
        key = (tuple(self.inventory_names), self.inventory_limit, kind)
        if key != self.items_key:
            self.hide_tip()
        if key == self.items_key:
            return
        self.items_key = key
        for widget in self.items.winfo_children():
            widget.destroy()
        for i in range(self.inventory_limit):
            key = f"a{i + 1}"
            owned = i < len(self.inventory_names)
            name = self.inventory_names[i] if owned else "空"
            item_key = self.inventory_keys[i] if owned and i < len(self.inventory_keys) else ""
            passive = item_key in game.PASSIVE_ITEM_KEYS
            label = f"{key}: {name}" + ("　◆常時" if passive else "")
            btn = self.button(self.items, label, lambda k=key, ik=item_key: self.use_item(k, ik), PAPER)
            # Passive items cannot be used, but they can still be swapped out in the shop.
            usable = owned and (kind == "shop_exchange" or (kind == "play" and not passive))
            face = GOLD if usable and kind == "shop_exchange" else PASSIVE if passive else PAPER
            btn.configure(anchor="w", font=self.f(16, "bold"), state="normal" if usable else "disabled",
                          bg=face, disabledforeground=INK if passive else "#6b7b80")
            btn.pack(fill="x", pady=1)
            if self.items is self.shop_inventory:
                self.bind_scroll(btn, self.shop_inventory_canvas)
            if owned and i < len(self.inventory_desc):
                text = f"{name}\n{self.inventory_desc[i]}"
                btn.bind("<Enter>", lambda _, b=btn, t=text: self.schedule_tip(b, t))
                btn.bind("<Leave>", self.hide_tip)

    def use_item(self, slot, item_key):
        """Inventory button. スクラッチ takes the picked cards with it.

        With no card picked, スクラッチ starts choosing: the next clicks mark the cards to remove,
        and pressing it again (or 選んだカードを消す) removes them.
        """
        if item_key == "scratch" and self.pending and self.pending.kind == "play":
            if self.scratch_slot is not None:  # second press: remove what was chosen
                self.finish_scratch()
                return
            if self.picks:
                if len(self.picks) > 3:
                    self.write("スクラッチで消せるのは3枚までです。\n")
                    return
                numbers = " ".join(str(position + 1) for position in sorted(self.picks))
                self.submit(f"{slot} {numbers}")
                return
            self.start_scratch(slot)
            return
        if self.scratch_slot is not None:  # another item: stop choosing first
            self.end_scratch()
        self.submit(slot)

    # ---------- choosing cards for スクラッチ ----------
    def scratch_limit(self):
        return min(3, len(self.symbols))

    def start_scratch(self, slot):
        if not self.symbols:
            self.write("消せるカードがありません。\n")
            return
        self.scratch_slot, self.scratch_marks = slot, set()
        self.scratch_confirm = self.button(self.actions, "選んだカードを消す", self.finish_scratch, DANGER)
        self.scratch_confirm.pack(side="left", padx=(12, 6))
        cancel = self.button(self.actions, "やめる", self.end_scratch, MINT)
        cancel.pack(side="left")
        self.scratch_buttons = [self.scratch_confirm, cancel]
        self.refresh_scratch()

    def toggle_scratch_mark(self, index):
        if index in self.scratch_marks:
            self.scratch_marks.discard(index)
        elif len(self.scratch_marks) < self.scratch_limit():
            self.scratch_marks.add(index)
        self.refresh_scratch()

    def refresh_scratch(self):
        for index, tile in enumerate(self.tiles):
            tile.set_marked(index in self.scratch_marks)
        if self.scratch_slot is None:
            return
        count, limit = len(self.scratch_marks), self.scratch_limit()
        self.caption.configure(text=f"スクラッチ：消すカードをクリック（{count}/{limit}枚）。"
                                    "もう一度スクラッチを押すか「選んだカードを消す」で確定、Escでやめる", fg=DANGER)
        if count:
            self.scratch_confirm.configure(state="normal", bg=DANGER, activebackground=DANGER)
        else:
            self.scratch_confirm.configure(state="disabled", bg=IDLE_BG, disabledforeground=IDLE_FG)

    def finish_scratch(self):
        if self.scratch_slot is None or not self.scratch_marks:
            return  # nothing chosen yet: keep choosing
        command = self.scratch_slot + " " + " ".join(str(index + 1) for index in sorted(self.scratch_marks))
        self.end_scratch()
        self.submit(command)

    def end_scratch(self):
        """Stop choosing (after removing, on やめる/Esc, or when the question changes)."""
        if self.scratch_slot is None:
            return
        self.scratch_slot, self.scratch_marks = None, set()
        for button in getattr(self, "scratch_buttons", []):
            if button.winfo_exists():
                button.destroy()
        self.scratch_buttons, self.scratch_confirm = [], None
        self.refresh_scratch()
        self.caption.configure(text=self.pending.message if self.pending else "", fg=MINT)

    def render_shop(self):
        for widget in self.shop_area.winfo_children():
            widget.destroy()
        self.offer_buttons = []
        columns = 3 if len(self.offers) <= 6 else 4
        for column in range(4):
            self.shop_area.columnconfigure(column, weight=1 if column < columns else 0,
                                           uniform="offer" if column < columns else "")
        prompt = self.pending
        buying = (prompt is not None and prompt.kind == "shop_buy"
                  and time.monotonic() >= prompt.ready_at)
        for index, (name, price, description, listed, status) in enumerate(self.offers):
            affordable = price <= self.shop_points
            tag = f"{listed}P→{price}P" if price != listed else f"{price}P"  # VIP会員証 halves it
            # Where a permanent upgrade stands now; the card's description already names it.
            status = f"\n▶ 今 {status.split(' ', 1)[-1]}" if status else ""
            btn = self.button(self.shop_area, f"{index + 1}. {name}\n{tag}\n{description}{status}",
                              lambda n=index + 1: self.submit(str(n)), PAPER)
            btn.configure(anchor="nw", justify="left", width=1, wraplength=140,
                          font=self.f(13), state="normal" if buying and affordable else "disabled",
                          disabledforeground=DANGER if not affordable else "#6b7b80")
            btn.grid(row=index // columns, column=index % columns, sticky="nsew", padx=2, pady=2)
            btn.bind("<Configure>", lambda event: event.widget.configure(
                wraplength=max(1, event.width - 24)))
            self.bind_scroll(btn, self.shop_canvas)
            self.offer_buttons.append(btn)
        self.fit_window()

    # ---------- result ----------
    def build_result_frame(self):
        frame = self.result_frame
        frame.columnconfigure(0, weight=3, uniform="result")
        frame.columnconfigure(1, weight=2, uniform="result")
        frame.rowconfigure(0, weight=1)
        self.summary = ScrolledText(frame, width=1, height=1, bg=PAPER, fg=INK, relief="flat", padx=22,
                                    pady=14, wrap="word", font=self.f(16), state="disabled")
        self.summary.frame.grid(row=0, column=0, sticky="nsew", padx=(0, 10))
        self.awards = ScrolledText(frame, width=1, height=1, bg=INK_SOFT, fg=PAPER, relief="flat", padx=20,
                                   pady=14, wrap="none", font=self.f(16), state="disabled")
        self.awards.frame.grid(row=0, column=1, sticky="nsew")
        s, a = self.summary, self.awards
        s.tag_configure("title", font=self.f(26, "bold"), spacing3=2)
        s.tag_configure("over", foreground="#b03a3a")
        s.tag_configure("clear", foreground="#a86a00")
        s.tag_configure("note", font=self.f(15), foreground=MUTED, spacing3=4)
        s.tag_configure("section", font=self.f(17, "bold"), spacing1=16, spacing3=4)
        s.tag_configure("label", font=self.f(13), foreground=MUTED, spacing1=10)
        s.tag_configure("value", font=self.f(28, "bold"))
        s.tag_configure("formula", font=("Consolas", 26, "bold"), spacing3=2)
        a.tag_configure("section", font=self.f(17, "bold"), foreground=GOLD, spacing3=8)
        a.tag_configure("hit", font=self.f(16, "bold"), foreground=PAPER, spacing3=3)
        a.tag_configure("miss", font=self.f(16), foreground=PAPER_DIM, spacing3=3)
        a.tag_configure("note", font=self.f(13), foreground=PAPER_DIM)

    def show_result(self, report, clear_offer):
        if not clear_offer:
            self.prev_ids = set()  # the next game deals from an empty table
            self.last_attempt = None
        self.set_scene("result")
        self.root.update_idletasks()
        s = self.summary
        s.configure(state="normal")
        s.delete("1.0", "end")
        s.insert("end", report.headline[0] + "\n", ("title", "clear" if report.cleared else "over"))
        for line in report.headline[1:]:
            s.insert("end", line + "\n", "note")
        if report.difficulty:
            s.insert("end", f"難易度：{report.difficulty}\n", "note")
        # The four stats form a 2×2 grid; a tab stop at mid-width aligns the second column.
        s.configure(tabs=(max(220, s.winfo_width() // 2 - 20),))
        stats = list(report.stats)
        for left, right in (stats[0:2], stats[2:4]):
            s.insert("end", f"{left[0]}\t{right[0]}\n", "label")
            s.insert("end", f"{left[1]}\t{right[1]}\n", "value")
        if report.free_play:
            s.insert("end", "括弧内はクリア後の自由プレイ分です。\n", "note")
        s.insert("end", "このゲームのハイライト\n", "section")
        if report.highlight is None:
            s.insert("end", "なし（10を作っていません）\n", "note")
        else:
            h = report.highlight
            s.insert("end", f"{h.expression.replace('r', '√')} = 10{report.highlight_suffix}\n", "formula")
            awards = " / ".join(h.awards) or "芸術点なし"
            s.insert("end", f"{awards}　消費スタック {h.consumed_count}個\n", "note")
        if report.reward_notice:
            s.insert("end", "クリア報酬：裏コマンド\n", "section")
            s.insert("end", "time で時間無制限、operator で演算子ワイルド、number で数字ワイルド。\n"
                            "メニューやリザルトで入力するとそのモードで始まります。例：time,operator\n")
        if report.new_bests:
            s.insert("end", "自己ベスト更新！\n", "section")
            s.insert("end", "　".join("▲ " + label for label in report.new_bests) + "\n")
        if report.achievements:
            s.insert("end", "解除した実績\n", "section")
            s.insert("end", "　".join("★ " + name for name in report.achievements) + "\n")
        if report.trivia:
            s.insert("end", "ちなみに…\n", "section")
            s.insert("end", report.trivia + "\n")
        s.configure(state="disabled")
        s.yview_moveto(0)

        a = self.awards
        a.configure(state="normal")
        a.delete("1.0", "end")
        a.configure(tabs=(max(160, a.winfo_width() - 60), "right"))
        a.insert("end", "芸術点と達成回数\n", "section")
        for title, count in report.awards:
            hit = any(int(n) > 0 for n in re.findall(r"\d+", count))
            a.insert("end", f"{title}\t{count}回\n", "hit" if hit else "miss")
        a.configure(state="disabled")
        a.yview_moveto(0)

    # ---------- input ----------
    def confirm_typed(self):
        """決定 buttons only send what was typed; an empty field never means "draw"."""
        if self.entry.get().strip():
            self.submit()

    def draw_or_confirm(self):
        """The big button: with a formula typed it confirms it (like Enter); empty, it draws."""
        if self.entry.get().strip():
            self.confirm_typed()
        else:
            self.submit("")

    def refresh_draw_button(self):
        """Show what the big button will do: 決定 while a formula is typed, else the draw."""
        kind = self.pending.kind if self.pending is not None else ""
        typed = bool(self.entry.get().strip())
        if kind in ("play",) + TUTORIAL_KINDS and typed:
            self.draw_button.configure(text="決定 ↵", bg=MINT, activebackground=MINT)
            if kind in TUTORIAL_KINDS:
                self.draw_button.configure(state="normal")
        elif kind in TUTORIAL_KINDS or self.scene == "tutorial":  # only the drawing step can draw
            if kind == "tutorial_draw":
                self.draw_button.configure(text="次をドロー", bg=GOLD, activebackground=GOLD, state="normal")
            else:
                self.draw_button.configure(text="次をドロー", state="disabled", bg=IDLE_BG,
                                           disabledforeground=IDLE_FG)
        else:
            full = len(self.symbols) >= self.capacity
            color = DANGER if full else GOLD
            self.draw_button.configure(text="次をドロー", bg=color, activebackground=color)

    def update_confirm(self):
        """Grey out the confirm buttons until something is typed, then light them up."""
        self.refresh_draw_button()
        ready = self.pending is not None and bool(self.entry.get().strip())
        playing = self.pending is not None and self.pending.kind in FORMULA_KINDS
        text = self.entry.get()
        helpers = ((self.clear_button, playing and bool(text)),
                   (self.recall_button, playing and bool(self.recall_text()) and text != self.recall_text()))
        for button, enabled in helpers:
            if enabled:
                button.configure(state="normal", bg=MINT, activebackground=MINT)
            else:
                button.configure(state="disabled", bg=IDLE_BG, activebackground=IDLE_BG, disabledforeground=IDLE_FG)
        for button, color in ((self.board_confirm, MINT), (self.keypad_confirm, MINT)):
            if ready:
                button.configure(state="normal", bg=color, activebackground=color, cursor="hand2")
            else:
                button.configure(state="disabled", bg=IDLE_BG, activebackground=IDLE_BG,
                                 disabledforeground=IDLE_FG, cursor="")

    def replace(self, value):
        self.entry.delete(0, "end")
        self.entry.insert(0, value)

    def edit(self, value):
        if not self.pending:
            return
        field = self.entry
        index = field.index("insert")
        if field.selection_present():
            index = field.index("sel.first")
            field.delete("sel.first", "sel.last")
        elif not value and index:
            index -= 1
            field.delete(index)
        field.insert(index, value)
        field.icursor(index + len(value))
        field.focus_set()

    def menu_key(self, event):
        if self.pending is not None and self.pending.kind == "manual" and not self.entry.get():
            move = {"Left": "p", "Right": "n", "Prior": "p", "Next": "n"}.get(event.keysym)
            if move:
                self.submit(move)
                return "break"
        # Problem numbers reach two digits, so the quiz list waits for Enter instead.
        keys = {"menu": "12345678", "difficulty": "01234"}.get(self.pending.kind if self.pending else "", "")
        if event.char and event.char in keys and not self.entry.get():
            self.submit(event.char)
            return "break"

    def submit(self, value=None):
        prompt = self.pending
        if not prompt or (prompt.deadline is not None and time.monotonic() >= prompt.deadline):
            return
        if time.monotonic() < prompt.ready_at:
            return  # e.g. the shop just opened under a mouse that was still clicking "draw"
        typed = self.entry.get().strip() if value is None else value.strip()
        if prompt.kind in FORMULA_KINDS and typed and typed.lower() not in ("q", "shop") and not re.match(r"a\d+", typed.lower()):
            self.remember_attempt()
        value = self.entry.get() if value is None else value
        self.replace("")
        self.lock()
        prompt.answer.put_nowait(value)

    def shop_ready(self, prompt):
        """The shop guard is over: offers and the skip button light up."""
        if self.pending is not prompt:
            return
        self.render_shop()
        for index, btn in enumerate(self.actions.winfo_children()):
            color = GOLD if index == 0 else MINT
            btn.configure(state="normal", bg=color, activebackground=color)

    def lock(self):
        self.end_scratch()  # a new question (or the clock running out) ends any choosing
        self.pending = None
        self.entry.configure(state="disabled")
        self.confirm.configure(state="disabled")
        self.update_confirm()
        self.draw_button.configure(state="disabled")
        for widget in self.offer_buttons + list(self.items.winfo_children()):
            widget.configure(state="disabled")
        for tile in self.tiles:
            tile.set_enabled(False)
        if self.rack_key is not None:
            self.rack_key = self.rack_key[:2] + (False,)
        if self.items_key is not None:
            self.items_key = self.items_key[:2] + ("",)
        self.clock.configure(text="—", fg=MINT)
        self.track.coords(self.bar, 0, 0, 0, 14)
        self.caption.configure(text="")
        for widget in self.actions.winfo_children():
            widget.destroy()

    def show_prompt(self, prompt):
        self.lock()
        self.pending = prompt
        kind = prompt.kind
        if kind == "play":
            self.set_scene("play")
        elif kind == "quiz":
            self.set_scene("quiz")
        elif kind in TUTORIAL_KINDS:
            self.set_scene("tutorial")
        elif kind == "menu":
            self.set_scene("menu")
        self.entry.configure(state="normal")
        self.confirm.configure(state="normal")
        self.update_confirm()
        self.replace("")
        self.entry.focus_set()
        self.draw_button.configure(state="normal" if kind in ("play", "tutorial_draw") else "disabled")
        captions = {
            "menu": "番号を選ぶか、コマンドを入力",
            "shop_exchange": "入れ替えるアイテムを右から選ぶ（Enterで購入を諦める）",
            "continue": "Enterで次のゲーム（同じモード）",
            "tutorial_offer": "Enterでチュートリアルをはじめる",
            "manual": "← → キーやボタンでページをめくれます（Enterで次へ）",
        }
        self.caption.configure(text=captions.get(kind, prompt.message))
        actions = {
            "play": [("ギブアップ", "q")],
            "shop_buy": [("購入を見送る", "")],
            "shop_exchange": [("購入を諦める", "")],
            "back": [("メニューへ戻る", "")],
            "difficulty": [("メニューへ戻る", "q")],
            "quiz": [("ギブアップ", "q")],
            "tutorial": [("チュートリアルをやめる", "q")],
            "tutorial_draw": [("チュートリアルをやめる", "q")],
            "tutorial_next": [("次へ", "")],
            "manual": [("メニューへ戻る", "q")],
            "tutorial_end": [("戻る", "")],
            "tutorial_offer": [("チュートリアルをはじめる", "y"), ("スキップ", "n")],
            "quiz_select": [("メニューへ戻る", "q")],
            "achievements": [("メニューへ戻る", "")],
            "config_item": [("BGM音量", "1"), ("SE音量", "2"), ("ショップ待ち切替", "4"),
                            ("縛りボタン表示切替", "5"), ("戻る", "3")],
            "config_volume": [("キャンセル", "")],
            "continue": [("次のゲーム", ""), ("メニューへ", "q"), ("設定", "config")],
            "clear_continue": [("自由プレイを続ける", ""), ("ここで終える", "n")],
        }.get(kind, [])
        if kind == "play" and prompt.shop_locked is not None:
            status = "ON" if prompt.shop_locked else "OFF"
            actions.append((f"ショップ縛り：{status}", "shop"))
        if kind == "shop_buy":
            prompt.ready_at = time.monotonic() + SHOP_GUARD
            self.root.after(int(SHOP_GUARD * 1000) + 20, self.shop_ready, prompt)
        for index, (label, value) in enumerate(actions):
            btn = self.button(self.actions, label, lambda v=value: self.submit(v), GOLD if index == 0 else MINT)
            if kind == "shop_buy":
                btn.configure(state="disabled", bg=IDLE_BG, disabledforeground=IDLE_FG)
            btn.pack(side="left", padx=(0, 6))
        if kind == "achievements":
            tk.Frame(self.actions, width=10, bg=self.bg_color).pack(side="left")
            self.add_achievement_controls()
        if kind == "play":  # time added since the last question rises from the clock
            for seconds, reason in self.pending_time:
                self.root.after(60, self.float_time, seconds, reason == "make")
            self.pending_time = []
        if kind in ("back", "tutorial_end"):
            self.log.yview_moveto(0)  # long pages (rules, item list) open at their first line
        self.render_stack()
        self.render_items()
        if self.scene == "shop":
            self.render_shop()

    # ---------- event loop ----------
    def handle(self, kind, value):
        if kind == "menu":
            self.prev_ids = set()
            self.set_scene("menu")
            self.write("CreaTEN\n", "heading", clear=True)
            self.write(f"クリエイテン　v{game.VERSION}\n\n", "small")
            self.write("スタックの数字と演算子で10を作るゲームです。\n"
                       "左のボタンか 1〜8 のキーで選んでください。\n", "body")
        elif kind == "page":
            self.set_scene(value)
            title = {"rules": "遊び方", "items": "アイテム一覧", "config": "設定", "achievements": "実績",
                     "records": "記録", "welcome": "ようこそ", "tutorial_end": "チュートリアル完了！"}[value]
            self.write(title + "\n", "heading", clear=True)
        elif kind == "round":
            number, symbol, state = value
            self.set_scene("play")
            self.draw_info.configure(text=f"ドロー {number}:  {symbol}")
            self.hide_stage()
            self.write("", clear=True)
            self.apply_state(state, source=self.draw_button)  # the draw button is the deck
        elif kind == "state":
            self.apply_state(value)
        elif kind == "shop":
            state, self.offers, unlimited = value
            self.hide_stage()
            self.set_scene("shop")
            self.shop_points = state["points"]
            self.apply_state(state)
            limit = "" if unlimited else f"（{game.SHOP_TIME_LIMIT}秒）"
            self.write(f"ショップ{limit}\n", "heading", clear=True)
            self.write("商品は一覧をスクロールして選べます。赤字はポイント不足です。\n", "small")
            self.render_shop()
            self.shop_canvas.yview_moveto(0)
            self.shop_inventory_canvas.yview_moveto(0)
        elif kind == "countdown":
            points, seconds = value
            self.set_points(points)
            self.caption.configure(text=f"残り {points}P　{seconds}秒後にゲームへ戻ります")
            self.show_time(seconds, game.PURCHASE_MESSAGE_SECONDS)
        elif kind == "made_ten":
            positions, points_before, self.combo, self.all_clear = value
            self.last_attempt = None  # the formula worked; its cards are gone
            self.reveal = iter(positions)
            self.rack_key = None
            self.set_points(points_before)
            self.write("", clear=True)
            self.show_stage()
        elif kind == "character":
            char, consumes = value
            self.write(char, "formula")
            x, y = self.stage_add_char(char)
            if not consumes and char in self.keypad_buttons and self.scene in ("play", "tutorial"):
                # "(", ")" and "_" are not stack cards: they fly in from their keypad key.
                key = self.keypad_buttons[char]
                box = (key.winfo_width(), key.winfo_height())
                sx, sy = self.where(self.stage)
                self.fly(char, self.rack_shape()[2], self.where(key),
                         (sx + x - box[0] / 2, sy + y - box[1] / 2), box, duration=0.16)
            if consumes:
                position = next(self.reveal, None)
                if position is not None and position < len(self.tiles):
                    # The used card leaves its slot and flies into the formula.
                    tile = self.tiles[position]
                    box = (tile.winfo_width(), tile.card_height)
                    sx, sy = self.where(self.stage)
                    start = self.where(tile)
                    tile.set_hidden(True)
                    self.fly(tile.symbol, tile.size, start, (sx + x - box[0] / 2, sy + y - box[1] / 2),
                             box, duration=0.16)
        elif kind == "points":
            self.set_points(value, pulse=True)
            if self.stage_phase == "animating":
                if not self.stage_lines:  # the base point: "=10" has just landed
                    x = 16 + self.formula_font.measure("".join(c for _, c in self.stage_chars))
                    y = 14 + self.formula_font.metrics("linespace") / 2
                    self.burst(x - 30, y, 26 + 8 * min(self.combo, 5), 1.0 + 0.12 * min(self.combo, 5))
                    self.kick = min(1.6, 0.7 + 0.2 * self.combo)
                else:  # an art award: a smaller burst beside its line
                    item, font = self.stage_lines[-1]
                    x0, y0, x1, y1 = self.stage.bbox(item)
                    if self.stage.itemcget(item, "text").startswith(game.ALL_CLEAR):
                        # All Clear closes the list with its own sound: the paper flashes gold with it.
                        self.burst(x1 + 12, (y0 + y1) / 2, 34, 1.1)
                        if EFFECTS["particles"]:
                            self.flash = 1.0
                    else:
                        self.burst(x1 + 12, (y0 + y1) / 2, 12, 0.6)
        elif kind == "summary":
            # Points and time are shown by pulses and rising "+1P / +5秒", not by a line of text.
            if self.stage_phase == "animating":
                self.stage_phase = "done"
        elif kind == "achievement":
            self.show_toast(value)
        elif kind == "achievement_list":
            self.show_achievement_list(*value)
        elif kind == "difficulty_menu":
            self.show_difficulty_menu(*value)
        elif kind == "quiz_menu":
            self.show_quiz_menu(*value)
        elif kind == "quiz_start":
            problem, state = value
            self.prev_ids = set()
            self.set_scene("quiz")
            self.hide_stage()
            self.draw_info.configure(text=f"一問一答：{problem.title}")
            self.write(f"{problem.title}\n", "heading", clear=True)
            self.write("すべてのカードを使って10を作ってください。\n制限時間はありません。間違えても何度でもやり直せます。\n", "body")
            self.apply_state(state)
        elif kind == "manual":
            self.show_manual(*value)
        elif kind == "tutorial_step":
            number, total, title, lines, state = value
            self.prev_ids = set()  # a new stack just appears
            self.last_attempt = None
            self.set_scene("tutorial")
            self.hide_stage()
            self.draw_info.configure(text=f"チュートリアル {number}/{total}：{title}")
            self.write(f"チュートリアル {number}/{total}\n", "small", clear=True)
            self.write(f"{title}\n", "heading")
            self.write("\n".join(lines) + "\n\n", "body")
            self.log.yview_moveto(0)  # the instructions are read from the top
            self.apply_state(state)
        elif kind == "tutorial_draw":
            symbol, state = value
            self.draw_info.configure(text=f"ドロー：{symbol}")
            self.apply_state(state, source=self.draw_button)  # the draw button is the deck
        elif kind == "tutorial_done":
            expression, after, state = value
            self.hide_stage()
            self.write("正解！\n", "heading", clear=True)
            self.write(expression.replace("r", "√") + " = 10\n", "formula")
            self.write("\n".join(after) + "\n", "body")
            self.apply_state(state)
        elif kind == "record_list":
            self.show_record_list(value)
        elif kind == "safety_net":
            self.write("セーフティーネットが発動！ スタックをすべて消去しました。\n")
            self.kick = 1.6  # the backdrop surges, like a narrow escape
        elif kind == "time":
            self.pending_time.append(value)  # shown when the clock is live again
        elif kind == "result":
            self.show_result(*value)
        elif kind == "text":
            if self.scene == "result":
                if value.strip():  # e.g. an invalid answer on the result screen
                    self.caption.configure(text=value.strip())
                return
            self.write(value, () if self.scene == "play" else "body")
            if self.stage_phase == "animating":
                if value.strip():  # award lines are announced while the stage is animating
                    self.stage_add_line(value.strip())
            elif self.stage_phase == "done":
                self.hide_stage()  # a new message: back to the log, which holds everything
        elif kind == "prompt":
            self.show_prompt(value)
        elif kind == "crash":
            self.set_scene("rules")
            self.write("エラーで停止しました\n", "heading", clear=True)
            self.write(value, "body")

    def show_time(self, seconds, limit, held=False):
        number = math.ceil(max(0, seconds))
        color = HELD if held else GOLD if self.clock_flash else DANGER if number <= 10 else MINT
        self.clock.configure(text=f"{number} 秒", fg=color)
        width = self.track.winfo_width() * min(1, max(0, seconds / max(limit, 1)))
        self.track.coords(self.bar, 0, 0, width, 14)

    def hurry(self, remaining):
        """The last five seconds of the main time: a warning at 5, 4, 3, 2 and 1."""
        second = math.ceil(remaining)
        if second > 5:
            self.hurry_at = None
        elif second >= 1 and (self.hurry_at is None or second < self.hurry_at):
            self.hurry_at = second
            if game.current_audio is not None:
                threading.Thread(target=game.current_audio.effect, args=(game.HURRY_SOUND,), daemon=True).start()

    def window_active(self):
        try:
            return self.root.state() != "iconic" and self.root.focus_get() is not None
        except (KeyError, tk.TclError):
            return True

    def poll(self):
        self.away.mark(self.window_active(), time.monotonic())
        while not self.events.empty():
            kind, value = self.events.get_nowait()
            if kind == "done":
                self.root.destroy()
                return
            self.handle(kind, value)
        prompt = self.pending
        if prompt is not None and prompt.kind in ("quiz",) + TUTORIAL_KINDS:
            self.clock.configure(text="∞", fg=MINT)
        if prompt is not None and prompt.kind in TIMED_KINDS:
            if prompt.deadline is None and prompt.held is not None:
                self.show_time(prompt.held, self.time_cap, held=True)  # 近未来の懐中時計: standing still
            elif prompt.deadline is None:
                self.clock.configure(text="∞", fg=MINT)
            else:
                remaining = prompt.deadline - time.monotonic()
                if remaining <= 0:
                    self.lock()
                else:
                    limit = self.time_cap if prompt.kind == "play" else game.SHOP_TIME_LIMIT
                    self.show_time(remaining, limit)
                    if prompt.kind == "play":
                        self.hurry(remaining)
        self.root.after(20, self.poll)

    # ---------- game thread ----------
    def run(self):
        game.presenter = WindowPresenter(self.events, self.away)
        game.print = lambda *parts, sep=" ", end="\n", **_: self.events.put(
            ("text", sep.join(map(str, parts)) + end))
        try:
            game.main(profile_path=self.profile_path)
        except Exception:
            self.events.put(("crash", traceback.format_exc()))
            return
        self.events.put(("done", None))


if __name__ == "__main__":
    window = tk.Tk()
    board = Board(window)
    threading.Thread(target=board.run, daemon=True).start()
    window.mainloop()
