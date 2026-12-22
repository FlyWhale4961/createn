"""Play item scenarios with the Python version, for compare_items.test.js.

Reads JSON from stdin: {"scenarios": [...], "searches": [...]}.

A scenario sets up a game (difficulty, stack, points, inventory and a few counters), then runs
actions (draw, buy, activate, submit, offers, status) and records the game after each one.
Its random choices come from a fixed list of numbers, used through the same building blocks as
makeRng in web/js/game.js, so both versions make the same choices.

A search is a list of card symbols for find_ten_expression (カンニングペーパー).
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # the repository root holds createn.py

import achievements  # noqa: E402
import createn  # noqa: E402

# The cheat sheet's search gets enough time to finish, so the result never depends on speed.
_find = createn.find_ten_expression
createn.find_ten_expression = lambda items, time_limit=60.0, **options: _find(items, 60.0, **options)


class ScriptedRandom:
    def __init__(self, numbers):
        self.numbers = numbers
        self.index = 0

    def random(self):
        value = self.numbers[self.index % len(self.numbers)]
        self.index += 1
        return value

    def randrange(self, n):
        return int(self.random() * n)

    def randint(self, low, high):
        return low + int(self.random() * (high - low + 1))

    def choice(self, sequence):
        sequence = list(sequence)
        return sequence[int(self.random() * len(sequence))]

    def sample(self, population, count):
        pool = list(population)
        return [pool.pop(int(self.random() * len(pool))) for _ in range(count)]


CATALOG = {item.key: item for item in createn.SHOP_CATALOG}


def snapshot(game):
    return {
        "stack": [[item.id, item.symbol] for item in game.stack],
        "points": game.points, "total": game.total_points_earned, "score": game.score,
        "makes": game.make10_count, "limit": game.limit, "cap": game.main_time_cap,
        "inventory": [item.key for item in game.inventory],
        "labels": [createn.item_label(game, index) for index in range(len(game.inventory))],
        "vip": list(game.vip_charges), "slots": game.shop_slots, "inventoryLimit": game.inventory_limit,
        "luckyNumber": game.lucky_number_percent, "luckyOperator": game.lucky_operator_percent,
        "vipBonus": game.vip_bonus, "shopChance": round(game.shop_chance * 100, 1),  # (定期購入プラン goes by 2.5%)
        "double": game.double_point_makes_remaining, "hint": sorted(game.current_hint()),
        "combo": game.combo_count, "since": game.draws_since_make10, "window": game.combo_window,
        "net": game.safety_net_fired, "itemAllClear": game.item_all_clear,
        "cleared": game.clear_result is not None, "numbersUnleashed": game.numbers_unleashed,
        "operatorsUnleashed": game.operators_unleashed, "shopRequested": game.shop_requested,
        "awards": [list(award) for award in game.last_art_awards],
        "artCounts": game.art_award_counts, "discount": list(game.last_discount) if game.last_discount else None,
        "over": game.game_over,
    }


def tracker_snapshot(tracker):
    profile = tracker.profile
    return {"unlocked": list(profile.unlocked), "itemsUsed": profile.items_used, "plays": profile.plays,
            "thisGame": [achievement.name for achievement in tracker.this_game]}


def error_kind(error):
    if isinstance(error, createn.InventoryFullError):
        return "full"
    if isinstance(error, createn.ExpressionError):
        return "expression"
    if isinstance(error, ValueError):
        return "item"
    return "runtime"


def run(scenario):
    difficulty = createn.DIFFICULTY_BY_KEY[scenario["difficulty"]]
    game = createn.Make10Game(limit=difficulty.stack_limit, difficulty=difficulty,
                              rng=ScriptedRandom(scenario["numbers"]))
    setup = scenario["setup"]
    game.stack = [createn.Item(index, symbol) for index, symbol in enumerate(setup["stack"], 1)]
    game._next_id = len(setup["stack"]) + 1
    game.points = setup["points"]
    game.inventory = [CATALOG[key] for key in setup["inventory"]]
    game.lucky_number_percent = setup["luckyNumber"]
    game.lucky_operator_percent = setup["luckyOperator"]
    game.numbers_unleashed = setup["numbersUnleashed"]
    game.operators_unleashed = setup["operatorsUnleashed"]
    game.double_point_makes_remaining = setup["double"]
    game.combo_count = setup["combo"]
    game.draws_since_make10 = setup["since"]
    game.shop_locked = setup["shopLocked"]
    profile = achievements.Profile(None)
    profile.plays = setup.get("plays", 0)
    for key in setup.get("unlocked", []):
        profile.unlocked[key] = "2026-01-01T00:00:00"
    tracker = achievements.AchievementTracker(profile, createn.SHOP_CATALOG, createn.DIFFICULTIES)
    createn.tracker = tracker
    tracker.game_started(game)
    game.listener = lambda event, key: getattr(tracker, event)(game, key)
    steps = []
    for action in scenario["actions"]:
        game.safety_net_fired = False
        game.item_all_clear = False
        game.shop_requested = False
        step = {}
        try:
            name = action[0]
            if name == "draw":
                step["result"] = game.draw(action[1]).symbol
            elif name == "buy":
                step["result"] = game.buy(CATALOG[action[1]], action[2])
            elif name == "activate":
                step["result"] = game.activate_item(action[1], action[2])
            elif name == "submit":
                value, used = game.submit(action[1])
                step["result"] = [item.id for item in used]
            elif name == "offers":
                step["result"] = [item.key for item in game.shop_offers()]
            elif name == "status":
                item = CATALOG[action[1]]
                step["result"] = [game.item_status(item), game.price_of(item)]
            elif name == "shop":  # a shop opens and the player buys one of its offers (or none)
                offers = game.shop_offers()
                tracker.shop_opened(game, offers)
                step["result"] = [item.key for item in offers]
                if action[1] is not None and action[1] < len(offers):
                    item = offers[action[1]]
                    game.buy(item, action[2])
                    tracker.shop_purchase(game, item.key)
            elif name == "over_shop_closed":
                tracker.game_over_shop_closed(game)
            elif name == "cleared":
                tracker.cleared(game)
            elif name == "ended":
                tracker.game_ended(game, action[1])
        except Exception as error:  # noqa: BLE001 - every kind is reported and compared
            step["error"] = [error_kind(error), str(error)]
        step["game"] = snapshot(game)
        step["tracker"] = tracker_snapshot(tracker)
        steps.append(step)
    return steps


def achievement_list():
    return [[a.key, a.name, a.rarity, a.condition, a.reward, a.hint]
            for a in achievements.build_achievements(createn.SHOP_CATALOG, createn.DIFFICULTIES)]


def search(symbols):
    items = [createn.Item(index, symbol) for index, symbol in enumerate(symbols, 1)]
    return createn.find_ten_expression(items, 60.0)


request = json.load(sys.stdin)
print(json.dumps({
    "scenarios": [run(scenario) for scenario in request.get("scenarios", [])],
    "searches": [search(symbols) for symbols in request.get("searches", [])],
    "achievements": achievement_list() if request.get("achievements") else None,
}, ensure_ascii=False))
