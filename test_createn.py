import random
import io
import unittest
import time
import tempfile
import dataclasses
import json

import createn
import uuid
from pathlib import Path
from contextlib import redirect_stdout, contextmanager
from unittest.mock import Mock, patch

from createn import (
    BASE_DRAW_POOL,
    DRAW_POOL,
    HACKING_DRAW_POOL,
    MAX_INVENTORY,
    SHOP_CATALOG,
    WILD_NUMBER,
    WILD_OPERATOR,
    ExpressionError,
    FatalExpressionError,
    InventoryFullError,
    Item,
    Make10Game,
    ask_continue,
    find_ten_expression,
    inventory_text,
    play_one_game,
    run_shop,
    show_ten_completion,
    SessionOptions,
    timed_input,
    GameAudio,
    ExpressionParser,
    print_rules,
    run_config,
    start_menu,
    print_item_table,
    display_width,
    main,
)


@contextmanager
def temporary_config():
    path = Path(__file__).resolve().parent / f"test-config-{uuid.uuid4().hex}.json"
    try:
        yield path
    finally:
        path.unlink(missing_ok=True)
        path.with_suffix(".tmp").unlink(missing_ok=True)


class Make10GameTests(unittest.TestCase):
    def test_wild_draw_sounds_cover_regular_and_item_draws(self):
        for number_mode in (True, False):
            game = Make10Game()
            key = "digit_draw" if number_mode else "operator_draw"
            game.inventory.append(next(item for item in SHOP_CATALOG if item.key == key))
            options = SessionOptions(wild_numbers=number_mode, wild_operators=not number_mode)
            audio = Mock()
            with patch("createn.Make10Game", return_value=game), \
                 patch.object(game.rng, "choice", return_value="7" if number_mode else "+"), \
                 patch("createn.timed_input", side_effect=["a1", "q"]), \
                 patch("createn.find_ten_expression", return_value=None), \
                 redirect_stdout(io.StringIO()):
                play_one_game(audio, options)
            sounds = [call.args[0] for call in audio.effect.call_args_list]
            self.assertEqual(sounds, ["draw_w.mp3", "item.mp3", "draw_w.mp3"])

    def test_unleashed_lucky_items_stop_appearing_but_owned_items_are_consumable(self):
        for number_mode in (True, False):
            game = Make10Game()
            game.numbers_unleashed = number_mode
            game.operators_unleashed = not number_mode
            excluded = "lucky_number" if number_mode else "lucky_operator"
            attribute = "lucky_number_percent" if number_mode else "lucky_operator_percent"
            game.shop_slots = 100
            self.assertNotIn(excluded, [item.key for item in game.shop_offers()])
            lucky = next(item for item in SHOP_CATALOG if item.key == excluded)
            game.inventory.append(lucky)
            result = game.activate_item(1)
            self.assertIn("100%", result)
            self.assertEqual(getattr(game, attribute), 0)
            self.assertEqual(game.inventory, [])
            surprise = next(item for item in SHOP_CATALOG if item.key == "surprise")
            game.inventory.append(surprise)
            with patch.object(game.rng, "randrange", return_value=2), \
                 patch.object(game.rng, "choice", return_value=surprise) as choice:
                game.activate_item(1)
            self.assertNotIn(excluded, [item.key for item in choice.call_args.args[0]])

    def test_clear_confirmation_pauses_timer_and_no_ends_without_draw(self):
        for choice in ("y", "n"):
            game = Make10Game()
            now = [100.0]
            def answer(prompt):
                self.assertIn("自由にプレイを続けますか", prompt)
                now[0] += 1000
                return choice
            output = io.StringIO()
            with patch("createn.Make10Game", return_value=game), \
                 patch("createn.time.monotonic", side_effect=lambda: now[0]), \
                 patch("builtins.input", side_effect=answer), \
                 patch("createn.timed_input", return_value="q") as read, \
                 patch.object(game, "draw", wraps=game.draw) as draw, \
                 redirect_stdout(output):
                play_one_game(Mock(), SessionOptions(wild_numbers=True, wild_operators=True))
            if choice == "y":
                draw.assert_called_once()
                self.assertEqual(read.call_args.args[1], 25.0)
            else:
                draw.assert_not_called()
                read.assert_not_called()
            self.assertNotIn("裏コマンド", output.getvalue())  # the commands are achievement rewards now

    def test_surprise_bonus_doubles_until_fifth_make_ten_expires_effect(self):
        game = self.game_with("10")
        surprise = next(item for item in SHOP_CATALOG if item.key == "surprise")
        game.double_point_makes_remaining = 1
        game.inventory.append(surprise)
        with patch.object(game.rng, "randrange", return_value=2), \
             patch.object(game.rng, "choice", return_value=surprise):
            result = game.activate_item(1)
        self.assertIn("なんという偶然！ +2P", result)
        self.assertEqual(game.points, 2)
        self.assertEqual(game.total_points_earned, 2)
        self.assertEqual(game.double_point_makes_remaining, 1)
        game.submit("10")
        self.assertEqual(game.last_points_earned, 8)
        self.assertEqual(game.double_point_makes_remaining, 0)
        with patch.object(game.rng, "randrange", return_value=2), \
             patch.object(game.rng, "choice", return_value=surprise):
            result = game.activate_item(1)
        self.assertIn("なんという偶然！ +1P", result)
        self.assertEqual(game.total_points_earned, 11)

    def test_highlight_ranks_award_types_then_consumed_items_and_keeps_first_tie(self):
        game = Make10Game(limit=30)
        for expression, winner in [("7+3", "7+3"), ("10", "10"),
                                   ("10+0", "10+0"), ("10-0", "10+0"),
                                   ("10+0+0", "10+0+0")]:
            game.stack = []
            game.combo_count = 0
            for symbol in expression:
                game._add_stack_item(symbol)
            game.submit(expression)
            self.assertEqual(game.highlight.expression, winner)
        self.assertEqual(game.highlight.consumed_count, 6)
        saved = game.highlight
        with self.assertRaises(ExpressionError):
            game.submit("7+3")
        self.assertIs(game.highlight, saved)
        self.assertIsNone(Make10Game().highlight)

    def test_combo_is_excluded_from_highlight_judgment(self):
        game = self.game_with("6+49")
        game.submit("6+4")
        first_highlight = game.highlight
        for symbol in "7+3":
            game._add_stack_item(symbol)
        game.submit("7+3")
        self.assertIn(("コンボ！", 1), game.last_art_awards)
        self.assertIs(game.highlight, first_highlight)
        self.assertNotIn("コンボ！", game.highlight.awards)

    def test_highlight_is_displayed_after_clear(self):
        game = self.game_with("10")
        output = io.StringIO()
        with patch("createn.Make10Game", return_value=game), \
             patch("builtins.input", return_value="y"), \
             patch("createn.timed_input", side_effect=["10", "q"]), \
             patch("createn.time.sleep"), redirect_stdout(output):
            play_one_game(Mock(), SessionOptions(wild_operators=True, wild_numbers=True))
        self.assertTrue(game.highlight.after_clear)
        self.assertIn("このゲームのハイライト:", output.getvalue())
        self.assertIn("10 = 10（クリア後）", output.getvalue())
        self.assertIn("プリミティブ！", output.getvalue())

    def test_exit_message_depends_on_play_count_and_current_session_clear(self):
        for count, message in [(0, "起動したなら遊んでくださいよ..."),
                               (1, "触ってくれてありがとう！"),
                               (2, "2回もプレイしていただき，ありがとうございました！！")]:
            for cleared in (False, True):
                output = io.StringIO()
                with patch("createn.GameAudio") as audio, \
                     patch("createn.tutorial_offer_due", return_value=False), \
                     patch("createn.start_menu", side_effect=[True] * count + [False]), \
                     patch("createn.play_one_game", return_value=True), \
                     patch("createn.ask_continue", return_value=False), \
                     patch("createn.time.sleep") as sleep, redirect_stdout(output):
                    audio.return_value.cleared_this_session = cleared
                    main()
                self.assertIn(message, output.getvalue())
                if cleared:
                    self.assertIn("クリアおめでとう", output.getvalue())
                    self.assertNotIn("裏コマンド", output.getvalue())
                    sleep.assert_called_once_with(5)
                else:
                    self.assertNotIn("クリアおめでとう", output.getvalue())
                    sleep.assert_called_once_with(3)

    def test_inventory_award_uses_evaluated_operands(self):
        for expression, expected in [("8*7'+10", True), ("10+(3-3)", True),
                                     ("10/(2-1)", True), ("(7-7)*8+10", True),
                                     ("2*5", False), ("160/16", False),
                                     ("2*12-14", False), ("3+7", False)]:
            with self.subTest(expression=expression):
                game = self.game_with(expression.replace("(", "").replace(")", ""))
                game.submit(expression)
                self.assertEqual(("在庫処理の鬼！", 1) in game.last_art_awards, expected)

    def test_dynamic_award_requires_one_number_with_three_digits(self):
        for expression, expected in [("100/10", True), ("r256-6", True),
                                     ("99-89", False), ("7+3", False)]:
            game = self.game_with(expression.replace("r", "√"))
            game.submit(expression)
            self.assertEqual(("ダイナミック！", 1) in game.last_art_awards, expected)
        game = self.game_with("100/10+0")
        game.combo_count = 1
        game.submit("100/10+0")
        # Six simultaneous awards must not refer to a missing sixth sound file.
        output = io.StringIO()
        audio = Mock()
        with patch("createn.time.sleep"), redirect_stdout(output):
            show_ten_completion("100/10+0", [("award", 1)] * 6, audio)
        self.assertEqual(audio.effect.call_args_list[-1].args, ("10kansei_gei5.mp3",))

    def test_prime_zero_expression_is_inventory_award(self):
        game = self.game_with("8*7'+10")
        game.submit("8*7'+10")
        self.assertIn(("在庫処理の鬼！", 1), game.last_art_awards)
        self.assertIn(("算数ではなく数学！", 1), game.last_art_awards)

    def test_items_preserve_draw_count_and_draw_buttons_keep_the_combo(self):
        game = self.game_with("7+37+3")
        game.limit = 20
        game.submit("7+3")
        game.draw()
        game.inventory.append(next(item for item in SHOP_CATALOG if item.key == "time"))
        game.activate_item(1)
        self.assertEqual(game.combo_count, 1)
        self.assertEqual(game.draws_since_make10, 1)
        game.inventory.append(next(item for item in SHOP_CATALOG if item.key == "digit_draw"))
        game.activate_item(1)
        self.assertEqual(game.draws_since_make10, 1)  # an item draw does not use up the combo
        self.assertEqual(game.combo_count, 1)
        game.submit("7+3")
        self.assertIn("コンボ！", [title for title, _ in game.last_art_awards])

    def test_direct_item_additions_allow_combo_routes(self):
        game = self.game_with("10")
        game.submit("10")
        game.inventory = [next(item for item in SHOP_CATALOG if item.key == "wild_number")] * 2
        game.activate_item(1)
        game.activate_item(1)
        self.assertEqual(game.draws_since_make10, 0)
        game.submit("10")
        self.assertIn(("コンボ！", 1), game.last_art_awards)

    def test_combo_can_repeat_with_one_draw_between_each_success(self):
        game = self.game_with("7+37+37+3")
        game.limit = 20
        game.submit("7+3")
        for expected in (1, 2):
            game.draw()
            game.submit("7+3")
            self.assertIn(("コンボ！", expected), game.last_art_awards)
            self.assertEqual(game.draws_since_make10, 0)

    def test_item_use_preserves_combo(self):
        game = self.game_with("7+37+37+3")
        game.submit("7+3")
        with self.assertRaises(ValueError):
            game.activate_item(1)
        self.assertEqual(game.combo_count, 1)
        game.inventory.append(next(item for item in SHOP_CATALOG if item.key == "power_operator"))
        game.activate_item(1)
        self.assertEqual(game.combo_count, 1)
        game.submit("7+3")
        self.assertIn(("コンボ！", 1), game.last_art_awards)

    def test_item_that_fills_stack_is_excluded_from_result_search(self):
        for key in ("log_operator", "root_operator", "power_operator", "factorial_operator",
                    "prime_operator", "wild_number", "wild_operator", "digit_draw", "operator_draw"):
            with self.subTest(key=key):
                game = self.game_with("*74206023")
                game.inventory.append(next(item for item in SHOP_CATALOG if item.key == key))
                with patch("createn.Make10Game", return_value=game), \
                     patch.object(game.rng, "choice", return_value="4"), \
                     patch("createn.timed_input", return_value="a1"), \
                     patch("createn.find_ten_expression", return_value=None) as hint, \
                     redirect_stdout(io.StringIO()):
                    play_one_game(Mock())
                self.assertTrue(game.game_over)
                self.assertEqual(game.game_over_drawn_item_id, game.stack[-1].id)
                searched = hint.call_args.args[0]
                self.assertEqual(searched, game.stack[:-1])
                self.assertEqual(len(searched), 10)

    def test_nonfatal_item_addition_is_kept_in_timeout_search(self):
        game = self.game_with("7+3")
        game.inventory.append(next(item for item in SHOP_CATALOG if item.key == "log_operator"))
        with patch("createn.Make10Game", return_value=game), \
             patch("createn.timed_input", side_effect=["a1", None]), \
             patch("createn.find_ten_expression", return_value=None) as hint, \
             redirect_stdout(io.StringIO()):
            play_one_game(Mock())
        self.assertIsNone(game.game_over_drawn_item_id)
        self.assertEqual(hint.call_args.args[0], game.stack)
        self.assertIn("log", [item.symbol for item in hint.call_args.args[0]])

    def test_surprise_rare_rewards_each_use_one_of_thousand_outcomes(self):
        surprise = next(item for item in SHOP_CATALOG if item.key == "surprise")
        for roll, expected in [(0, "unleashed_number"), (1, "unleashed_operator")]:
            game = Make10Game()
            game.inventory.append(surprise)
            with patch.object(game.rng, "randrange", return_value=roll) as random_roll, \
                 patch.object(game.rng, "choice") as choice:
                game.activate_item(1)
            random_roll.assert_called_once_with(1000)
            choice.assert_not_called()
            self.assertEqual(game.inventory, [])
            self.assertTrue(game.numbers_unleashed if expected == "unleashed_number"
                            else game.operators_unleashed)
        for roll in (2, 999):
            game = Make10Game()
            game.inventory = [SHOP_CATALOG[0], surprise, SHOP_CATALOG[1]]
            with patch.object(game.rng, "randrange", return_value=roll), \
                 patch.object(game.rng, "choice", return_value=surprise) as choice:
                result = game.activate_item(2)
            candidates = choice.call_args.args[0]
            self.assertEqual(len(candidates), len(SHOP_CATALOG) - 2)
            self.assertIn(surprise, candidates)
            self.assertFalse(any(item.key.startswith("unleashed_") for item in candidates))
            self.assertEqual(len(game.inventory), 3)
            self.assertEqual(game.inventory[-1], surprise)
            self.assertEqual(game.points, 1)
            self.assertEqual(game.total_points_earned, 1)
            self.assertEqual(game.make10_count, 0)
            self.assertIn("なんという偶然！", result)

    def test_amplifier_doubles_only_next_five_successes(self):
        game = Make10Game()
        game.inventory.append(next(item for item in SHOP_CATALOG if item.key == "double"))
        game.activate_item(1)
        self.assertEqual(game.double_point_makes_remaining, 5)
        for index in range(6):
            game.stack = []
            game.combo_count = 0
            game._add_stack_item("1")
            game._add_stack_item("0")
            game.submit("10")
            self.assertEqual(game.last_points_earned, 8 if index < 5 else 4)

    def test_empty_breaker_targets_play_error_and_preserve_item(self):
        for key, symbols, message in [("breaker", "", "スタックが空です"),
                                      ("digit_breaker", "+", "消去対象の数字がありません"),
                                      ("operator_breaker", "1", "消去対象の演算子がありません")]:
            game = self.game_with(symbols)
            item = next(item for item in SHOP_CATALOG if item.key == key)
            game.inventory.append(item)
            audio = Mock()
            output = io.StringIO()
            with patch("createn.Make10Game", return_value=game), \
                 patch.object(game, "draw", return_value=Item(999, "7")), \
                 patch("createn.timed_input", side_effect=["a1", "q"]), \
                 patch("createn.find_ten_expression", return_value=None), redirect_stdout(output):
                play_one_game(audio)
            self.assertEqual(game.inventory, [item])
            self.assertIn(message, output.getvalue())
            self.assertEqual([call.args[0] for call in audio.effect.call_args_list],
                             ["draw.mp3", "error.mp3"])

    def test_item_list_is_sorted_by_price(self):
        with patch("builtins.input", side_effect=["4", "", "8"]), \
             patch("createn.print_item_table") as table, redirect_stdout(io.StringIO()):
            start_menu(Mock())
        items = table.call_args.args[0]
        self.assertEqual([item.price for item in items], sorted(item.price for item in SHOP_CATALOG))

    def test_lucky_items_stack_probability_and_only_affect_matching_draws(self):
        for key, attribute, drawn, wild in [
            ("lucky_number", "lucky_number_percent", "7", WILD_NUMBER),
            ("lucky_operator", "lucky_operator_percent", "+", WILD_OPERATOR),
        ]:
            game = Make10Game(limit=30)
            item = next(item for item in SHOP_CATALOG if item.key == key)
            self.assertEqual(item.price, 2)
            for _ in range(2):
                game.inventory.append(item)
                game.activate_item(1)
            self.assertEqual(getattr(game, attribute), 10)
            with patch.object(game.rng, "choice", return_value=drawn), \
                 patch.object(game.rng, "randrange", side_effect=[9, 10]):
                self.assertEqual(game.draw().symbol, wild)
                self.assertEqual(game.draw().symbol, drawn)
            opposite = "+" if drawn.isdigit() else "7"
            with patch.object(game.rng, "choice", return_value=opposite), \
                 patch.object(game.rng, "randrange") as roll:
                self.assertEqual(game.draw().symbol, opposite)
                roll.assert_not_called()
            self.assertEqual(game._add_stack_item(drawn).symbol, drawn)
            setattr(game, attribute, 100)
            game.inventory.append(item)
            game.activate_item(1)
            self.assertEqual(getattr(game, attribute), 100)
            with patch.object(game.rng, "choice", return_value=drawn):
                self.assertEqual(game.draw().symbol, wild)
            self.assertEqual(getattr(Make10Game(), attribute), 0)

    def test_completion_ui_uses_compact_time_and_shows_inventory(self):
        game = self.game_with("7+3")
        game.inventory.append(SHOP_CATALOG[0])
        output = io.StringIO()
        with patch("createn.Make10Game", return_value=game), \
             patch("createn.timed_input", side_effect=["7+3", "q"]), \
             patch("createn.find_ten_expression", return_value=None), \
             patch("createn.time.sleep"), redirect_stdout(output):
            play_one_game(Mock())
        self.assertNotIn("ボーナス込みポイント", output.getvalue())
        self.assertNotIn("残り時間に5秒追加しました", output.getvalue())
        self.assertIn("残り時間+5秒\n\n残り (", output.getvalue())
        self.assertIn("\n所持品: a1:砂時計", output.getvalue())

    def test_free_play_art_awards_are_shown_as_parenthesized_increments(self):
        game = self.game_with("10")
        game.total_points_earned = 210
        game.art_award_counts["プリミティブ！"] = 30
        output = io.StringIO()
        with patch("createn.Make10Game", return_value=game), \
             patch("builtins.input", return_value="y"), \
             patch("createn.timed_input", side_effect=["10", "q"]), \
             patch.object(game.rng, "choice", return_value="7"), \
             patch("createn.time.sleep"), redirect_stdout(output):
            play_one_game(Mock(), SessionOptions(wild_operators=True, wild_numbers=True))
        self.assertIn("累計ポイント（今回の総獲得）: 210（+2）P", output.getvalue())
        self.assertIn("プリミティブ！: 30（+1）回", output.getvalue())
        self.assertIn("演算たくさん！: 0（+0）回", output.getvalue())
        self.assertNotIn("自由プレイの追加獲得ポイント:", output.getvalue())
        self.assertEqual(game.clear_result.art_award_counts["プリミティブ！"], 30)

    def test_small_bag_adds_one_stack_slot(self):
        game = Make10Game()
        bag = next(item for item in SHOP_CATALOG if item.key == "small_stack")
        game.points = 3
        game.buy(bag)
        self.assertEqual(game.limit, 11)
        self.assertEqual(game.points, 0)
        self.assertEqual(game.inventory, [])

    def test_shop_expands_every_fifty_draws_with_shelf_bonus(self):
        game = Make10Game(limit=200)
        self.assertEqual(len(game.shop_offers()), 3)
        for _ in range(49):
            game.draw()
        self.assertEqual(game.shop_slots, 3)
        digit = next(item for item in SHOP_CATALOG if item.key == "digit_draw")
        game.inventory.append(digit)
        game.activate_item(1)
        self.assertEqual(game.score, 50)
        self.assertEqual(game.shop_slots, 4)
        shelf = next(item for item in SHOP_CATALOG if item.key == "shelf")
        game.inventory.append(shelf)
        game.activate_item(1)
        self.assertEqual(game.shop_slots, 6)  # +2 (陳列棚: +1 until 2026-12-22)
        for _ in range(49):
            game.draw()
        self.assertEqual(game.shop_slots, 6)
        game.draw()
        self.assertEqual(game.shop_slots, 7)
        self.assertEqual(len(game.shop_offers()), 7)
        game.shop_slots = 100
        self.assertEqual(len(game.shop_offers()), len(SHOP_CATALOG))
        self.assertEqual(Make10Game().shop_slots, 3)

    def test_typed_breakers_target_only_their_kind_and_handle_shortages(self):
        for key, symbols, wild, bounds in [
            ("digit_breaker", "123456789+", WILD_NUMBER, (4, 6)),
            ("operator_breaker", "+-*/^!'9", WILD_OPERATOR, (4, 6)),
        ]:
            for count in bounds:
                game = self.game_with(symbols)
                game._add_stack_item(wild)
                breaker = next(item for item in SHOP_CATALOG if item.key == key)
                self.assertEqual(breaker.price, 3)
                game.inventory.append(breaker)
                before = game.stack.copy()
                with patch.object(game.rng, "randint", return_value=count) as roll:
                    game.activate_item(1)
                roll.assert_called_once_with(*bounds)
                removed = [item for item in before if item not in game.stack]
                self.assertEqual(len(removed), count)
                if key == "digit_breaker":
                    self.assertTrue(all(item.symbol.isdigit() or item.symbol == WILD_NUMBER for item in removed))
                    self.assertIn("+", [item.symbol for item in game.stack])
                else:
                    self.assertTrue(all(not item.symbol.isdigit() for item in removed))
                    self.assertIn("9", [item.symbol for item in game.stack])
            small = self.game_with("12" if key == "digit_breaker" else "+-")
            small.inventory.append(breaker)
            small.activate_item(1)
            self.assertEqual(small.stack, [])
            self.assertEqual(small.points, 2)
            small.inventory.append(breaker)
            with self.assertRaises(ValueError):
                small.activate_item(1)
            self.assertEqual(small.inventory, [breaker])

    def test_shop_table_aligns_price_and_effect_columns(self):
        output = io.StringIO()
        items = [SHOP_CATALOG[0], SHOP_CATALOG[-1], SHOP_CATALOG[-3]]
        with redirect_stdout(output):
            print_item_table(items)
        rows = output.getvalue().splitlines()[1:]
        price_ends, effect_starts = [], []
        for row, item in zip(rows, items):
            price_end = row.index(f"{item.price}P") + len(f"{item.price}P")
            price_ends.append(display_width(row[:price_end]))
            effect_starts.append(display_width(row[:row.index(item.description)]))
        self.assertEqual(len(set(price_ends)), 1)
        self.assertEqual(len(set(effect_starts)), 1)

    def test_main_returns_to_menu_after_each_run(self):
        with patch("createn.GameAudio") as audio, \
             patch("createn.tutorial_offer_due", return_value=False), \
             patch("createn.start_menu", side_effect=[True, True, False]) as menu, \
             patch("createn.play_one_game", return_value=True) as play, \
             patch("createn.ask_continue", return_value=False) as result_choice, \
             redirect_stdout(io.StringIO()):
            main()
        self.assertEqual(menu.call_count, 3)
        self.assertEqual(play.call_count, 2)
        self.assertEqual(result_choice.call_count, 2)
        audio.return_value.close.assert_called_once()

    def test_item_list_is_available_from_main_menu(self):
        output = io.StringIO()
        with patch("builtins.input", side_effect=["4", "", "8"]), redirect_stdout(output):
            self.assertFalse(start_menu(Mock(), SessionOptions()))
        for item in SHOP_CATALOG:
            self.assertIn(item.name, output.getvalue())
            self.assertIn(item.description, output.getvalue())

    def test_unleashed_shop_exclusions_and_mode_assisted_clear(self):
        for operators, numbers in [(True, False), (False, True), (True, True)]:
            game = Make10Game()
            game.operators_unleashed = operators
            game.numbers_unleashed = numbers
            game.shop_slots = len(SHOP_CATALOG)
            keys = {item.key for item in game.shop_offers()}
            self.assertEqual("unleashed_operator" in keys, not operators)
            self.assertEqual("unleashed_number" in keys, not numbers)
            self.assertIn("shop_bell", keys)
        for mode_key, purchased_key in [("operator", "unleashed_number"),
                                        ("number", "unleashed_operator")]:
            game = Make10Game()
            game.operators_unleashed = mode_key == "operator"
            game.numbers_unleashed = mode_key == "number"
            game.inventory.append(next(item for item in SHOP_CATALOG if item.key == purchased_key))
            game.activate_item(1)
            self.assertIsNotNone(game.clear_result)

    def test_both_wild_modes_continue_playing_after_clear(self):
        game = Make10Game()
        with patch("createn.Make10Game", return_value=game), \
             patch("builtins.input", return_value=""), \
             patch.object(game, "draw", wraps=game.draw) as draw, \
             patch("createn.timed_input", return_value="q") as read, \
             redirect_stdout(io.StringIO()):
            play_one_game(Mock(), SessionOptions(wild_operators=True, wild_numbers=True))
        self.assertIsNotNone(game.clear_result)
        draw.assert_called_once()
        read.assert_called_once()

    def test_start_menu_accepts_hidden_combinations_and_has_rules_second(self):
        options = SessionOptions()
        audio = Mock()
        output = io.StringIO()
        with patch("builtins.input", side_effect=["time,operator", ""]), redirect_stdout(output):
            self.assertTrue(start_menu(audio, options))
        self.assertEqual((options.unlimited_time, options.wild_operators, options.wild_numbers),
                         (True, True, False))
        self.assertIn("1. ゲーム開始\n2. 一問一答\n3. ルール説明\n4. アイテム一覧\n5. 実績\n6. 記録\n7. 設定\n8. 終了", output.getvalue())
        self.assertNotIn("time", output.getvalue())
        audio.effect.assert_not_called()
        with patch("builtins.input", side_effect=["3", "8"]), \
             patch("createn.run_manual", return_value=True) as manual, redirect_stdout(io.StringIO()):
            self.assertFalse(start_menu(audio, options))
        manual.assert_called_once_with()

    def test_commands_work_before_clear_and_reward_notice_is_saved(self):
        with temporary_config() as path:
            audio = GameAudio(path)
            options = SessionOptions()
            with patch("builtins.input", return_value="time,operator"), \
                 patch.object(audio, "effect") as effect, redirect_stdout(io.StringIO()):
                self.assertTrue(ask_continue(audio, options))
            self.assertTrue(options.unlimited_time)
            self.assertTrue(options.wild_operators)
            effect.assert_not_called()
            game = self.game_with("7+3")
            game.inventory = [next(item for item in SHOP_CATALOG if item.key == key)
                              for key in ("unleashed_number", "unleashed_operator")]
            with patch("createn.Make10Game", return_value=game), \
                 patch("createn.timed_input", side_effect=["a1", "a1", "q"]), \
                 patch("builtins.input", return_value=""), \
                 patch.object(audio, "music"), patch.object(audio, "effect"), \
                 patch.object(audio, "_command"), redirect_stdout(io.StringIO()):
                play_one_game(audio)
            self.assertTrue(audio.commands_unlocked)
            self.assertTrue(GameAudio(path).commands_unlocked)

    def test_reward_command_combinations_set_only_selected_options(self):
        with temporary_config() as path:
            audio = GameAudio(path)
            audio.commands_unlocked = True
            options = SessionOptions()
            for command, expected in [("time,operator", (True, True, False)),
                                      ("number", (False, False, True)),
                                      ("operator, number,time", (True, True, True))]:
                with patch("builtins.input", return_value=command):
                    self.assertTrue(ask_continue(audio, options))
                self.assertEqual((options.unlimited_time, options.wild_operators,
                                  options.wild_numbers), expected)
            with patch("builtins.input", side_effect=["number,unknown", "n"]), \
                 patch.object(audio, "effect"), redirect_stdout(io.StringIO()):
                self.assertFalse(ask_continue(audio, options))
            self.assertEqual((options.unlimited_time, options.wild_operators, options.wild_numbers),
                             (True, True, True))

    def test_reward_mode_applies_wildcards_from_first_draw_without_clear(self):
        game = Make10Game()
        options = SessionOptions(wild_numbers=True)
        game.inventory = [next(item for item in SHOP_CATALOG if item.key == "time")]
        with patch("createn.Make10Game", return_value=game), \
             patch.object(game.rng, "choice", return_value="7"), \
             patch("createn.timed_input", side_effect=["a1", "q"]), \
             patch("createn.find_ten_expression", return_value=None), \
             redirect_stdout(io.StringIO()):
            play_one_game(Mock(), options)
        self.assertEqual(game.stack[0].symbol, WILD_NUMBER)
        self.assertIsNone(game.clear_result)

    def test_clear_requires_both_activations_and_preserves_result(self):
        for keys in [("unleashed_number", "unleashed_operator"),
                     ("unleashed_operator", "unleashed_number")]:
            game = self.game_with("7+3")
            game.inventory = [next(item for item in SHOP_CATALOG if item.key == key) for key in keys]
            self.assertIsNone(game.clear_result)
            game.activate_item(1)
            self.assertIsNone(game.clear_result)
            game.activate_item(1)
            snapshot = game.clear_result
            self.assertIsNotNone(snapshot)
            game.submit("7+3")
            self.assertEqual(snapshot.total_points_earned, 0)
            self.assertEqual(snapshot.art_award_counts, {})
            self.assertGreater(game.total_points_earned, 0)
            game.inventory.append(next(item for item in SHOP_CATALOG if item.key == keys[0]))
            game.activate_item(1)
            self.assertIs(game.clear_result, snapshot)
        self.assertIsNone(Make10Game().clear_result)

    def test_clear_result_and_optional_free_play_do_not_draw_on_activation(self):
        # The clear comes first, with its jingle; free play then ends like any game, with the game-over
        # sound and a result that adds the free play in brackets.
        for selection, commands in [("", ["a1", "a1", "q"]),
                                    ("y", ["a1", "a1", "7+3", "q"])]:
            with self.subTest(selection=selection):
                game = self.game_with("7+3")
                game.inventory = [next(item for item in SHOP_CATALOG if item.key == key)
                                  for key in ("unleashed_number", "unleashed_operator")]
                audio = Mock()
                output = io.StringIO()
                with patch("createn.Make10Game", return_value=game), \
                     patch("createn.timed_input", side_effect=commands), \
                     patch("builtins.input", return_value=selection), \
                     patch("createn.time.sleep"), \
                     patch.object(game, "draw", wraps=game.draw) as draw, \
                     patch("createn.find_ten_expression") as hint, \
                     redirect_stdout(output):
                    self.assertTrue(play_one_game(audio))
                draw.assert_called_once()
                hint.assert_not_called()
                text = output.getvalue()
                self.assertLess(text.index("GAME CLEAR！ 数字と演算子を解き放ちました！"),
                                text.index("ゲームオーバー！ ギブアップしました。"))
                self.assertIn("クリア済み：自由プレイが終わりました。", text)
                self.assertIn("累計ポイント（今回の総獲得）: 0（+", text)
                if selection == "y":
                    self.assertIn("累計ポイント（今回の総獲得）: 0（+1）P", text)
                    self.assertIn("10を作った回数: 0（+1）", text)
                    self.assertIn("プリミティブ！: 0（+0）回", text)
                    self.assertFalse(game.unlimited_time)
                self.assertEqual([call.args[0] for call in audio.music.call_args_list],
                                 ["createn.mp3", "clear.mp3", "createn.mp3", "gameover.mp3"])
                self.assertEqual(audio.music.call_args.kwargs, {"loop": False})

    def test_ending_at_the_clear_screen_goes_straight_back_to_the_menu(self):
        game = self.game_with("7+3")
        game.inventory = [next(item for item in SHOP_CATALOG if item.key == key)
                          for key in ("unleashed_number", "unleashed_operator")]
        audio = Mock()
        output = io.StringIO()
        with patch("createn.Make10Game", return_value=game), \
             patch("createn.timed_input", side_effect=["a1", "a1"]), \
             patch("builtins.input", return_value="n"), \
             patch("createn.time.sleep"), redirect_stdout(output):
            self.assertFalse(play_one_game(audio))
        text = output.getvalue()
        self.assertIn("GAME CLEAR！ 数字と演算子を解き放ちました！", text)
        self.assertIn("クリアの記録を保存しました。", text)
        self.assertNotIn("ゲームオーバー！", text)
        self.assertNotIn("クリア時のリザルト", text)
        self.assertEqual([call.args[0] for call in audio.music.call_args_list], ["createn.mp3", "clear.mp3"])

    def test_unleashed_effects_persist_for_draws_items_and_hacking(self):
        game = Make10Game(limit=30)
        for key in ("unleashed_number", "unleashed_operator"):
            game.inventory.append(next(item for item in SHOP_CATALOG if item.key == key))
            game.activate_item(1)
        with patch.object(game.rng, "choice", side_effect=["7", "+", "3", "-"]):
            self.assertEqual(game.draw().symbol, WILD_NUMBER)
            self.assertEqual(game.draw().symbol, WILD_OPERATOR)
            self.assertEqual(game.draw("digit").symbol, WILD_NUMBER)
            self.assertEqual(game.draw("operator").symbol, WILD_OPERATOR)
        self.assertEqual(game.first_ten_draws, ["7", "+", "3", "-"])
        for key in ("prime_operator", "root_operator", "log_operator"):
            game.inventory.append(next(item for item in SHOP_CATALOG if item.key == key))
            game.activate_item(1)
            self.assertEqual(game.stack[-1].symbol, WILD_OPERATOR)
        game._add_stack_item("8")
        self.assertEqual(game.stack[-1].symbol, WILD_NUMBER)
        ids = [item.id for item in game.stack]
        game.inventory.append(next(item for item in SHOP_CATALOG if item.key == "hacking"))
        with patch.object(game.rng, "choice", side_effect=["2", "!", "√", "log", "'", "^", "0", "/"]):
            game.activate_item(1)
        self.assertEqual([item.id for item in game.stack], ids)
        self.assertEqual([item.symbol for item in game.stack],
                         [WILD_NUMBER, WILD_OPERATOR, WILD_OPERATOR, WILD_OPERATOR,
                          WILD_OPERATOR, WILD_OPERATOR, WILD_NUMBER, WILD_OPERATOR])
        fresh = Make10Game()
        self.assertFalse(fresh.numbers_unleashed)
        self.assertFalse(fresh.operators_unleashed)

    def test_bell_opens_shop_without_an_extra_draw(self):
        game = Make10Game()
        bell = next(item for item in SHOP_CATALOG if item.key == "shop_bell")
        self.assertEqual(bell.price, 2)
        game.inventory.append(bell)
        audio = Mock()
        with patch("createn.Make10Game", return_value=game), \
             patch("createn.timed_input", side_effect=["a1", "", "q"]), \
             patch("createn.find_ten_expression", return_value=None), \
             patch.object(game, "draw", wraps=game.draw) as draw, \
             redirect_stdout(io.StringIO()):
            play_one_game(audio)
        draw.assert_called_once()
        self.assertEqual(game.score, 1)
        self.assertEqual(game.inventory, [])
        self.assertFalse(game.shop_requested)
        self.assertEqual([call.args[0] for call in audio.effect.call_args_list],
                         ["draw.mp3", "item.mp3", "shop_enter.mp3", "shop_no.mp3"])

    def test_unleashed_items_transform_current_stack_preserving_ids(self):
        for key, number_mode in [("unleashed_number", True), ("unleashed_operator", False)]:
            with self.subTest(key=key):
                game = self.game_with("12+-*/^!'")
                game.limit = 20
                game._add_stack_item("√")
                game._add_stack_item("log")
                original = game.stack.copy()
                item = next(item for item in SHOP_CATALOG if item.key == key)
                self.assertEqual(item.price, 100)
                game.points = 100
                game.buy(item)
                self.assertEqual(game.points, 0)
                self.assertEqual(game.inventory, [])
                self.assertEqual([entry.id for entry in game.stack], [entry.id for entry in original])
                for before, after in zip(original, game.stack):
                    expected = (WILD_NUMBER if before.symbol.isdigit() else before.symbol) if number_mode else (
                        before.symbol if before.symbol.isdigit() else WILD_OPERATOR)
                    self.assertEqual(after.symbol, expected)

    def test_multiplication_by_zero_awards_inventory_bonus(self):
        game = self.game_with("*4060-+8")
        game.submit("4+6-(8*0)")
        self.assertIn(("在庫処理の鬼！", 1), game.last_art_awards)
        self.assertEqual(game.last_points_earned, 3)
        game = self.game_with("2*10-10")
        game.submit("2*10-10")
        self.assertNotIn(("在庫処理の鬼！", 1), game.last_art_awards)

    def test_breaker_all_clear_is_doubled_without_consuming_amplifier_uses(self):
        game = self.game_with("123")
        breaker = next(item for item in SHOP_CATALOG if item.key == "breaker")
        game.inventory.append(breaker)
        game.double_point_makes_remaining = 5
        result = game.activate_item(1)
        self.assertEqual(game.points, 4)
        self.assertEqual(game.total_points_earned, 4)
        self.assertEqual(game.art_award_counts, {"All Clear！": 1})
        self.assertEqual(game.make10_count, 0)
        self.assertEqual(game.double_point_makes_remaining, 5)
        self.assertIn("All Clear！+4P", result)
        game.inventory.append(breaker)
        with self.assertRaises(ValueError):
            game.activate_item(1)
        self.assertEqual(game.points, 4)

    def test_audio_settings_save_reload_and_immediate_volume(self):
        with temporary_config() as path:
            audio = GameAudio(path)
            self.assertEqual((audio.bgm_volume, audio.se_volume), (50, 100))
            audio._effects = ["sample_effect"]
            with patch.object(audio, "_command") as command:
                audio.set_volume("bgm", 25)
                audio.set_volume("se", 0)
                self.assertEqual([call.args[0] for call in command.call_args_list],
                                 ["setaudio make10_bgm volume to 250",
                                  "setaudio sample_effect volume to 0"])
            self.assertTrue(audio.save_config())
            loaded = GameAudio(path)
            self.assertEqual((loaded.bgm_volume, loaded.se_volume), (25, 0))
            for invalid in (-1, 101, True, 1.5):
                with self.assertRaises(ValueError):
                    loaded.set_volume("se", invalid)
            path.write_text("broken", encoding="utf-8")
            fallback = GameAudio(path)
            self.assertEqual((fallback.bgm_volume, fallback.se_volume), (50, 100))

    def test_config_menu_validates_and_previews_se(self):
        with temporary_config() as path:
            audio = GameAudio(path)
            with patch("builtins.input", side_effect=["1", "101", "1", "30",
                                                      "2", "40", "3"]), \
                 patch.object(audio, "_command"), \
                 patch.object(audio, "effect") as effect, \
                 redirect_stdout(io.StringIO()):
                run_config(audio)
            self.assertEqual((audio.bgm_volume, audio.se_volume), (30, 40))
            self.assertEqual([call.args[0] for call in effect.call_args_list],
                             ["error.mp3", "item.mp3"])

    def test_config_entry_points_return_to_their_menu(self):
        audio = Mock()
        with patch("builtins.input", side_effect=["7", "1"]), \
             patch("createn.run_config") as config, redirect_stdout(io.StringIO()):
            self.assertTrue(start_menu(audio))
        config.assert_called_once_with(audio)
        with patch("builtins.input", side_effect=["config", "n"]), \
             patch("createn.run_config") as config:
            self.assertFalse(ask_continue(audio))
        config.assert_called_once_with(audio)

    def test_prime_evaluation_and_stack_consumption(self):
        for expression in ("14'", "7'", "(3+7)'", "7''"):
            self.assertEqual(Make10Game._evaluate(expression), 0)
        game = self.game_with("14'+10")
        _, consumed = game.submit("14'+10")
        self.assertEqual(len(consumed), 6)
        self.assertEqual(game.stack, [])
        self.assertIn(("算数ではなく数学！", 1), game.last_art_awards)
        missing = self.game_with("7+10")
        original = missing.stack.copy()
        with self.assertRaises(ExpressionError):
            missing.submit("7'+10")
        self.assertEqual(missing.stack, original)

    def test_prime_shop_activation_and_wild_operator(self):
        game = Make10Game()
        prime = next(item for item in SHOP_CATALOG if item.key == "prime_operator")
        self.assertEqual(prime.price, 0)
        game.buy(prime)
        game.activate_item(1)
        self.assertEqual(game.stack[-1].symbol, "'")
        self.assertEqual(game.points, 0)
        self.assertEqual(game.inventory, [])
        wild = self.game_with("7+10")
        wild._add_stack_item(WILD_OPERATOR)
        wild.submit("7'+10")
        self.assertEqual(wild.stack, [])

    def test_cheat_sheet_reveals_only_stack_subset_and_is_consumed(self):
        game = self.game_with("912-28")
        cheat_sheet = next(item for item in SHOP_CATALOG if item.key == "cheat_sheet")
        self.assertEqual(cheat_sheet.price, 1)
        game.inventory.append(cheat_sheet)
        with patch("createn.find_ten_expression", return_value="12-2"):
            result = game.activate_item(1)
        self.assertIn("\n\n[ 1 | 2 | - | 2 ]", result)
        self.assertTrue(result.endswith("\n"))
        self.assertNotIn("12-2", result)
        self.assertNotIn("並べ方や式は自分で考えてみましょう。", result)
        self.assertEqual(game.inventory, [])
        self.assertEqual([item.symbol for item in game.stack], list("912-28"))

    def test_cheat_sheet_is_retained_when_no_solution_exists(self):
        game = self.game_with("123")
        cheat_sheet = next(item for item in SHOP_CATALOG if item.key == "cheat_sheet")
        game.inventory.append(cheat_sheet)
        game.combo_count = 2
        with patch("createn.find_ten_expression", return_value=None):
            result = game.activate_item(1)
        self.assertIn("消費されません", result)
        self.assertEqual(game.inventory, [cheat_sheet])
        self.assertEqual(game.combo_count, 2)

    def test_hint_can_use_prime_to_make_ten(self):
        game = self.game_with("7'!+9")
        hint = find_ten_expression(game.stack)
        self.assertIsNotNone(hint)
        self.assertIn("'", hint)
        game.submit(hint)

    def test_hidden_time_command_enables_mode_without_advertising_it(self):
        options = SessionOptions()
        output = io.StringIO()
        audio = Mock()
        with patch("builtins.input", return_value="time") as input_mock, \
             redirect_stdout(output):
            self.assertTrue(ask_continue(audio, options))
        self.assertTrue(options.unlimited_time)
        self.assertNotIn("time", input_mock.call_args.args[0])
        self.assertEqual(output.getvalue(), "")
        audio.effect.assert_not_called()
        with patch("builtins.input", return_value="y"):
            self.assertTrue(ask_continue(audio, options))
        self.assertTrue(options.unlimited_time)

    def test_unlimited_game_and_shop_have_no_input_deadline(self):
        options = SessionOptions(unlimited_time=True)
        with patch("createn.timed_input", return_value="q") as read, \
             patch("createn.find_ten_expression", return_value=None), \
             redirect_stdout(io.StringIO()):
            play_one_game(Mock(), options)
        self.assertIsNone(read.call_args.args[1])
        game = Make10Game()
        game.unlimited_time = True
        with patch("createn.timed_input", return_value="") as read, \
             redirect_stdout(io.StringIO()):
            run_shop(game, Mock())
        self.assertIsNone(read.call_args.args[1])
        with patch("builtins.input", return_value="7+3"), \
             patch("createn._timed_input_windows") as windows_read:
            self.assertEqual(timed_input("式", None), "7+3")
        windows_read.assert_not_called()

    def test_hint_default_budget_is_five_seconds(self):
        import inspect
        self.assertEqual(inspect.signature(find_ten_expression).parameters["time_limit"].default, 5.0)

    def test_timed_input_passes_failed_expression_for_up_arrow_recall(self):
        with patch("createn.os.name", "nt"), \
             patch("createn.sys.stdin.isatty", return_value=True), \
             patch("createn._timed_input_windows", return_value="7+4") as windows_read:
            self.assertEqual(timed_input("式", 10, "7+4"), "7+4")
        windows_read.assert_called_once_with("式", 10, "7+4")

    def test_first_ten_operator_draws_replace_hint_even_with_shop(self):
        for symbols, special in [("+-*/+-*/++1", True), ("++++++++++0", True),
                                 ("+-*/1-*/++0", False), ("+-*/+-*/", False)]:
            with self.subTest(symbols=symbols):
                game = Make10Game()
                with patch.object(game.rng, "choice", side_effect=list(symbols)):
                    for index in range(len(symbols)):
                        if index == 4:
                            with patch("createn.timed_input", return_value=""), \
                                 redirect_stdout(io.StringIO()):
                                run_shop(game, Mock())
                        game.draw()
                output = io.StringIO()
                with patch("createn.Make10Game", return_value=game), \
                     patch("createn.timed_input", return_value="q"), \
                     patch.object(game.rng, "choice", return_value="1"), \
                     patch("createn.find_ten_expression", return_value=None) as hint, \
                     redirect_stdout(output):
                    play_one_game(Mock())
                message = ("ちなみに... 最初の10回がすべて演算子になる確率は、"
                           "約0.00036%です。不運すぎて逆にすごい！")
                self.assertEqual(message in output.getvalue(), special)
                self.assertEqual(hint.call_count, 0 if special else 1)

    def test_first_ten_numeric_draws_replace_result_hint(self):
        for symbols, special in [("2345678922+", True), ("1234567891+", True),
                                 ("0234567890+", True), ("1023456789+", False),
                                 ("234+678922+", False), ("23456789", False)]:
            with self.subTest(symbols=symbols):
                game = Make10Game()
                with patch.object(game.rng, "choice", side_effect=list(symbols)):
                    for index in range(len(symbols)):
                        if index == 4:
                            game.points = 10
                            game.shop_offers = lambda: [SHOP_CATALOG[0]]
                            with patch("createn.timed_input", return_value="1"), \
                                 patch("createn.time.sleep"), redirect_stdout(io.StringIO()):
                                run_shop(game, Mock())
                        game.draw()
                output = io.StringIO()
                with patch("createn.Make10Game", return_value=game), \
                     patch("createn.timed_input", return_value="q"), \
                     patch.object(game.rng, "choice", return_value="+"), \
                     patch("createn.find_ten_expression", return_value="10") as hint, \
                     redirect_stdout(output):
                    play_one_game(Mock())
                self.assertEqual("約3.46%" in output.getvalue(), special)
                if special:
                    hint.assert_not_called()
                else:
                    hint.assert_called_once()
                    self.assertIn("スタックには10を作れる式", output.getvalue())

    def test_result_totals_include_spending_and_double_points(self):
        game = self.game_with("10")
        game.double_point_makes_remaining = 2
        game.submit("10")
        self.assertEqual(game.total_points_earned, 8)
        game.buy(SHOP_CATALOG[0])
        self.assertEqual(game.points, 5)
        self.assertEqual(game.total_points_earned, 8)
        game._add_stack_item("1")
        game._add_stack_item("0")
        game.submit("10")
        self.assertEqual(game.total_points_earned, 18)
        self.assertEqual(game.points, 15)
        self.assertEqual(game.art_award_counts,
                         {"プリミティブ！": 2, "All Clear！": 2, "コンボ！": 1})
        with self.assertRaises(ExpressionError):
            game.submit("3+7")
        self.assertEqual(game.total_points_earned, 18)
        self.assertEqual(game.art_award_counts["プリミティブ！"], 2)
        fresh = Make10Game()
        self.assertEqual(fresh.total_points_earned, 0)
        self.assertEqual(fresh.art_award_counts, {})

    def test_result_prints_total_and_art_award_counts(self):
        game = self.game_with("10")
        game.submit("10")
        output = io.StringIO()
        with patch("createn.Make10Game", return_value=game), \
             patch("createn.timed_input", return_value="q"), \
             patch("createn.find_ten_expression", return_value=None), \
             redirect_stdout(output):
            play_one_game(Mock())
        self.assertIn("累計ポイント（今回の総獲得）: 4P", output.getvalue())
        self.assertIn("プリミティブ！: 1回", output.getvalue())
        self.assertIn("All Clear！: 1回", output.getvalue())
        for title in ("演算たくさん！", "算数ではなく数学！", "在庫処理の鬼！", "ダイナミック！", "コンボ！"):
            self.assertIn(f"{title}: 0回", output.getvalue())

    def test_invalid_game_inputs_play_error_sound(self):
        for command in ("3+7", "a1", "bad", "1/0"):
            with self.subTest(command=command):
                audio = Mock()
                with patch("createn.timed_input", side_effect=[command, "q"]), \
                     patch("createn.find_ten_expression", return_value=None), \
                     redirect_stdout(io.StringIO()):
                    play_one_game(audio)
                sounds = [call.args[0] for call in audio.effect.call_args_list]
                self.assertEqual(sounds.count("error.mp3"), 1)
                self.assertNotIn("item.mp3", sounds)

    def test_shop_invalid_input_and_insufficient_points_play_error_sound(self):
        game = Make10Game()
        game.shop_offers = lambda: [SHOP_CATALOG[0]]
        audio = Mock()
        with patch("createn.timed_input", side_effect=["bad", "2", "1", ""]), \
             redirect_stdout(io.StringIO()):
            run_shop(game, audio)
        self.assertEqual([call.args[0] for call in audio.effect.call_args_list],
                         ["shop_enter.mp3"] + ["error.mp3"] * 3 + ["shop_no.mp3"])

    def test_shop_sounds_for_purchase_exit_and_timeout(self):
        for choices, full, purchased in [
            (["1"], False, True), ([""], False, False),
            ([None], False, False), (["1", ""], True, False),
            (["1", None], True, False), (["1", "a1"], True, True),
        ]:
            with self.subTest(choices=choices, full=full):
                game = Make10Game()
                game.points = 99
                game.shop_offers = lambda: [SHOP_CATALOG[3]]
                if full:
                    game.inventory.extend(SHOP_CATALOG[:MAX_INVENTORY])
                audio = Mock()
                with patch("createn.timed_input", side_effect=choices), \
                     patch("createn.time.sleep"), redirect_stdout(io.StringIO()):
                    run_shop(game, audio)
                self.assertEqual(
                    [call.args[0] for call in audio.effect.call_args_list],
                    ["shop_enter.mp3", "shop_buy.mp3" if purchased else "shop_no.mp3"],
                )

    def test_completion_reveals_numbers_and_awards_with_matching_sounds(self):
        audio = Mock()
        output = io.StringIO()
        awards = [(f"award{i}", i) for i in range(1, 6)]
        with patch("createn.time.sleep") as sleep, redirect_stdout(output), \
             patch("createn.equal_sound", return_value="10kansei_equal.mp3"):
            show_ten_completion("17 - 7", awards, audio)
        self.assertEqual(output.getvalue().splitlines()[0], "[17][-][7][=][10]")
        self.assertEqual(
            [call.args[0] for call in audio.effect.call_args_list],
            ["10kansei_open.mp3"] * 3 + ["10kansei_equal.mp3", "10kansei_last.mp3"]
            + [f"10kansei_gei{i}.mp3" for i in range(1, 6)],
        )
        self.assertEqual([call.args[0] for call in sleep.call_args_list],
                         [0.2] * 4 + [0.5] * 5)

    def test_completion_preserves_special_operators_and_parentheses(self):
        output = io.StringIO()
        with patch("createn.time.sleep"), redirect_stdout(output):
            show_ten_completion("log3_9+r(4)^2!", [], Mock())
        self.assertEqual(output.getvalue().strip(),
                         "[log][3][_][9][+][√][(][4][)][^][2][!][=][10]")

    def game_with(self, symbols: str) -> Make10Game:
        game = Make10Game()
        game.stack = [Item(index, symbol) for index, symbol in enumerate(symbols, 1)]
        game._next_id = len(symbols) + 1
        return game

    def test_draw_uses_full_equal_probability_pool(self):
        self.assertEqual(DRAW_POOL, tuple("0123456789+-*/"))
        game = Make10Game(rng=random.Random(1))
        self.assertIn(game.draw().symbol, DRAW_POOL)
        self.assertEqual(game.score, 1)

    def test_special_operators_never_enter_normal_draw_pool(self):
        game = Make10Game()
        self.assertEqual(game.draw_pool, BASE_DRAW_POOL)
        game.make10_count = 15
        self.assertEqual(game.draw_pool, BASE_DRAW_POOL)

    def test_success_consumes_exactly_used_items(self):
        game = self.game_with("7+39")
        value, used = game.submit("7+3")
        self.assertEqual(value, 10)
        self.assertEqual([item.id for item in used], [1, 2, 3])
        self.assertEqual([item.symbol for item in game.stack], ["9"])

    def test_parentheses_and_fraction_are_supported(self):
        game = self.game_with("8-3*2")
        value, _ = game.submit("(8-3)*2")
        self.assertEqual(value, 10)

    def test_a_parenthesis_left_open_is_closed_at_the_end(self):
        game = self.game_with("7-1-4")
        value, used = game.submit("7-(1-4")
        self.assertEqual((value, len(used)), (10, 5))
        self.assertEqual(createn.close_parentheses("((2+3)*2"), "((2+3)*2)")
        self.assertEqual(createn.close_parentheses("3+7)("), "3+7)(")  # a ) too many: left to the parser
        game = self.game_with("7-1-4")
        with self.assertRaises(ExpressionError):
            game.submit("7-1-4)")

    def test_parenthesized_unary_minus(self):
        game = self.game_with("4--6")
        value, used = game.submit("4-(-6)")
        self.assertEqual(value, 10)
        self.assertEqual([item.symbol for item in used].count("-"), 2)

    def test_double_minus_shorthand(self):
        game = self.game_with("4--6")
        value, _ = game.submit("4--6")
        self.assertEqual(value, 10)

    def test_unary_minus_requires_an_operator(self):
        game = self.game_with("9-1")
        with self.assertRaisesRegex(ExpressionError, "足りません"):
            game.submit("9-(-1)")

    def test_hint_does_not_invent_free_unary_minus(self):
        game = self.game_with("-58632533")
        hint = find_ten_expression(game.stack)
        self.assertIsNotNone(hint)
        self.assertNotIn("--", hint)
        checker = self.game_with("-58632533")
        checker.submit(hint)

    def test_failed_expression_does_not_consume_items(self):
        game = self.game_with("2+3")
        with self.assertRaises(ExpressionError):
            game.submit("2+3")
        self.assertEqual(len(game.stack), 3)

    def test_missing_duplicate_item_is_rejected(self):
        game = self.game_with("5+")
        with self.assertRaises(ExpressionError):
            game.submit("5+5")

    def test_plain_one_and_zero_make_ten(self):
        game = self.game_with("10+")
        value, used = game.submit("10")
        self.assertEqual(value, 10)
        self.assertEqual([item.symbol for item in used], ["1", "0"])
        self.assertEqual([item.symbol for item in game.stack], ["+"])

    def test_digits_can_be_concatenated(self):
        game = self.game_with("174-7")
        value, used = game.submit("17-7")
        self.assertEqual(value, 10)
        self.assertEqual([item.symbol for item in used], ["1", "7", "-", "7"])
        self.assertEqual([item.symbol for item in game.stack], ["4"])

    def test_leading_zero_in_multidigit_number_is_rejected(self):
        game = self.game_with("017-7")
        with self.assertRaisesRegex(ExpressionError, "先頭を0"):
            game.submit("017-7")

    def test_hint_supports_concatenated_digits(self):
        game = self.game_with("17-7")
        hint = find_ten_expression(game.stack)
        self.assertIsNotNone(hint)
        checker = self.game_with("17-7")
        checker.submit(hint)

    def test_hint_finds_small_solution_in_twenty_eight_item_stack(self):
        symbols = [
            "1", "2", "9", "7", "-", "7", "*", "7", "4", "1", "9", "8",
            "-", "2", "*", "2", "9", "6", "1", "2", "*", "8", "7", "2",
            "-", "4", "/", "7",
        ]
        items = [Item(index, symbol) for index, symbol in enumerate(symbols, 1)]
        # As in the screenshot, the final game-over-causing draw is excluded.
        hint_items = items[:-1]
        hint = find_ten_expression(hint_items)
        self.assertIsNotNone(hint)
        checker = Make10Game(limit=28)
        checker.stack = hint_items.copy()
        checker.submit(hint)

    def test_power_operator(self):
        game = self.game_with("2^3+2")
        game.make10_count = 5
        value, _ = game.submit("2^3+2")
        self.assertEqual(value, 10)

    def test_fraction_exponents_when_the_answer_is_exact(self):
        def value(source):
            return createn.format_value(createn.ExpressionParser(source).parse())
        self.assertEqual(value("4^(3/2)+2"), "10")
        self.assertEqual(value("log(2^(1/2))_32"), "10")  # 2^(1/2) is √2
        self.assertEqual(value("(-8)^(1/3)+12"), "10")
        self.assertEqual(value("27^(-2/3)"), "1/9")
        for source, message in (("2^(1/3)", createn.ROOT_INEXACT_ERROR), ("(r2)^(r2)", createn.EXPONENT_ERROR),
                                ("2^(1/200)", createn.ROOT_DEGREE_ERROR), ("(-4)^(1/2)", "負の数の平方根は計算できません")):
            with self.assertRaises(createn.ExpressionError) as caught:
                value(source)
            self.assertEqual(str(caught.exception), message)

    def test_power_answers_are_held_to_100000_digits(self):
        """2026-12-27: powers of powers grew a hundredfold each; (((9^99)^99)^99)^99 took minutes."""
        def value(source):
            return createn.format_value(createn.ExpressionParser(source).parse())
        self.assertEqual(value("(9^99)^99"), "3394962760…（9353桁）")  # a big answer is shortened
        self.assertTrue(value("((99!)^99)^6").endswith("…（92647桁）"))  # 15442 digits x 6 = 92652: within the limit
        for source in ("((99!)^99)^7", "((9^99)^99)^99", "(((9^99)^99)^99)^99", "10+0*((9^99)^99)^99", "(9^99)^(-99)^99"):
            with self.assertRaises(createn.ExpressionError) as caught:
                value(source)
            self.assertIn(str(caught.exception), (createn.VALUE_BIG_ERROR, createn.POWER_BIG_ERROR), source)
        self.assertEqual(str(self._error("((99!)^99)^7")), createn.VALUE_BIG_ERROR)

    def test_factorial_answers_are_held_to_100000_digits(self):
        """2026-12-30: no longer the number to 100 (102!/100! could not be worked out)."""
        def value(source):
            return createn.format_value(createn.ExpressionParser(source).parse())
        self.assertEqual(value("102!/100!"), "10302")
        self.assertEqual(value("25205!/25204!"), "25205")
        self.assertEqual(str(self._error("25206!")), createn.FACTORIAL_BIG_ERROR)
        self.assertEqual(str(self._error("25206!*0+10")), createn.FACTORIAL_BIG_ERROR)
        self.assertIsNone(createn.bounded_multifactorial(10 ** 20))
        self.assertEqual(createn.bounded_multifactorial(7, 3), 28)

    def _error(self, source):
        try:
            createn.ExpressionParser(source).parse()
        except createn.ExpressionError as error:
            return error
        self.fail(f"{source} should not be computed")

    def test_big_numbers_in_messages_are_shortened(self):
        """Over 30 digits: the first 10 and how many (str() alone failed over 4,300 digits)."""
        self.assertEqual(createn.number_text(10 ** 30 - 1), "9" * 30)
        self.assertEqual(createn.number_text(10 ** 30), "1000000000…（31桁）")
        self.assertEqual(createn.number_text(-(2 ** 100)), "-1267650600…（31桁）")
        for n in (1, 9, 10, 99, 100, 10 ** 4300, 10 ** 4300 - 1, 7 ** 9999):
            self.assertEqual(createn.digit_count(n), len(str(abs(n))) if n < 10 ** 4000 else createn.digit_count(n))
        self.assertEqual(createn.digit_count(10 ** 4300), 4301)
        self.assertEqual(createn.digit_count(10 ** 4300 - 1), 4300)
        game = self.game_with("(9^99)^99")
        with self.assertRaisesRegex(createn.ExpressionError, r"計算結果は 3394962760…（9353桁） です"):
            game.submit("(9^99)^99")

    def test_factorial_operator(self):
        game = self.game_with("3!+4")
        game.make10_count = 10
        value, _ = game.submit("3!+4")
        self.assertEqual(value, 10)

    def test_square_root_operator(self):
        game = self.game_with("√9+7")
        game.make10_count = 15
        value, _ = game.submit("r9+7")
        self.assertEqual(value, 10)

    def test_square_root_can_contain_an_expression(self):
        game = self.game_with("√3+6+7")
        value, _ = game.submit("r(3+6)+7")
        self.assertEqual(value, 10)

    def test_log_operator_syntax_and_consumption(self):
        game = Make10Game()
        game.stack = [
            Item(1, "log"),
            Item(2, "3"),
            Item(3, "9"),
            Item(4, "+"),
            Item(5, "8"),
        ]
        value, used = game.submit("log3_9+8")
        self.assertEqual(value, 10)
        self.assertIn("log", [item.symbol for item in used])

    def test_log_argument_can_contain_an_expression(self):
        self.assertEqual(Make10Game._evaluate("log5_(5^7)"), 7)

    def test_wild_operator_can_be_log(self):
        game = self.game_with("39+8")
        game.stack.append(Item(5, WILD_OPERATOR))
        value, used = game.submit("log3_9+8")
        self.assertEqual(value, 10)
        self.assertIn(WILD_OPERATOR, [item.symbol for item in used])

    def test_hint_solver_supports_log(self):
        items = [
            Item(1, "log"),
            Item(2, "3"),
            Item(3, "9"),
            Item(4, "+"),
            Item(5, "8"),
        ]
        hint = find_ten_expression(items)
        self.assertIsNotNone(hint)
        checker = Make10Game()
        checker.stack = items.copy()
        checker.submit(hint)

    def test_continue_defaults_to_yes_on_enter(self):
        with patch("builtins.input", return_value=""):
            self.assertTrue(ask_continue())

    def test_continue_quits_on_q(self):
        with patch("builtins.input", return_value="q"):
            self.assertFalse(ask_continue())

    def test_in_game_q_uses_game_over_flow(self):
        output = io.StringIO()
        with (
            patch("createn.timed_input", return_value="q"),
            redirect_stdout(output),
        ):
            reached_game_over = play_one_game()
        self.assertTrue(reached_game_over)
        self.assertIn("ギブアップしました", output.getvalue())
        self.assertIn("ちなみに...", output.getvalue())

    def test_wild_items_substitute_for_symbols(self):
        game = self.game_with("3+2")
        game.stack.extend((Item(6, WILD_NUMBER), Item(7, WILD_OPERATOR)))
        value, used = game.submit("2^3+2")
        self.assertEqual(value, 10)
        self.assertIn(WILD_NUMBER, [item.symbol for item in used])
        self.assertIn(WILD_OPERATOR, [item.symbol for item in used])

    def test_points_and_double_point_effect(self):
        game = self.game_with("7+39")
        game.double_point_makes_remaining = 2
        game.submit("7+3")
        self.assertEqual(game.points, 2)
        game.finish_round()
        self.assertEqual(game.double_point_makes_remaining, 1)

    def test_hourglass_increases_time_cap_but_not_draw_bonus(self):
        game = Make10Game()
        self.assertEqual(game.draw_time_bonus, 5)
        hourglass = next(item for item in SHOP_CATALOG if item.key == "time")
        game.inventory.append(hourglass)
        game.activate_item(1)
        self.assertEqual(game.main_time_cap, 90)
        self.assertEqual(game.draw_time_bonus, 5)

    def test_main_time_cap_does_not_decrease_with_successes(self):
        game = Make10Game()
        self.assertEqual(game.main_time_cap, 60)
        game.make10_count = 100
        self.assertEqual(game.main_time_cap, 60)

    def test_time_overflow_is_discarded(self):
        game = Make10Game()
        deadline = game.add_main_time(158.0, 5, now=100.0)
        self.assertEqual(deadline, 160.0)
        self.assertEqual(game.points, 0)

    def test_point_multiplier_includes_art_bonuses(self):
        game = self.game_with("10")
        game.double_point_makes_remaining = 10
        game.submit("10")
        self.assertEqual(game.last_points_earned, 8)
        self.assertEqual(game.points, 8)
        self.assertEqual(game.double_point_makes_remaining, 9)

    def test_surprise_box_grants_another_random_item(self):
        game = Make10Game(rng=random.Random(1))
        surprise = next(item for item in SHOP_CATALOG if item.key == "surprise")
        self.assertEqual(surprise.price, 2)
        game.inventory.append(surprise)
        result = game.activate_item(1)
        self.assertEqual(len(game.inventory), 1)
        self.assertNotEqual(game.inventory[0].key, "surprise")
        self.assertIn(game.inventory[0].name, result)

    def test_hacking_refreshes_entire_stack_without_drawing(self):
        game = self.game_with("12+√")
        hacking = next(item for item in SHOP_CATALOG if item.key == "hacking")
        self.assertEqual(hacking.price, 3)
        game.inventory.append(hacking)
        old_ids = [item.id for item in game.stack]
        old_score = game.score
        game.activate_item(1)
        self.assertEqual([item.id for item in game.stack], old_ids)
        self.assertEqual(len(game.stack), 4)
        self.assertTrue(all(item.symbol in HACKING_DRAW_POOL for item in game.stack))
        self.assertEqual(game.score, old_score)

    def test_hacking_needs_a_stack(self):
        game = self.game_with("")
        hacking = next(item for item in SHOP_CATALOG if item.key == "hacking")
        game.inventory.append(hacking)
        with self.assertRaisesRegex(ValueError, "スタックが空です"):
            game.activate_item(1)
        self.assertEqual(game.inventory, [hacking])  # not used up

    def test_hacking_can_generate_every_special_operator(self):
        game = self.game_with("1234")
        game.rng = Mock()
        game.rng.choice.side_effect = ["^", "!", "√", "log"]
        hacking = next(item for item in SHOP_CATALOG if item.key == "hacking")
        game.inventory.append(hacking)
        game.activate_item(1)
        self.assertEqual([item.symbol for item in game.stack], ["^", "!", "√", "log"])

    def test_primitive_art_award(self):
        game = self.game_with("10+")
        game.submit("10")
        self.assertIn(("プリミティブ！", 1), game.last_art_awards)
        self.assertEqual(game.points, 2)

    def test_three_operator_art_award(self):
        game = self.game_with("1+2+3+4")
        game.submit("1+2+3+4")
        self.assertIn(("演算たくさん！", 1), game.last_art_awards)

    def test_same_operator_three_times_awards_enthusiast_bonus(self):
        game = self.game_with("4/14/7/5")
        game.submit("4/((14/7)/5)")
        self.assertIn(("/収集家！", 2), game.last_art_awards)
        self.assertEqual(game.points, 6)  # 基本1 + 演算たくさん1 + 収集家2 + All Clear 2

    def test_all_four_basic_operators_award_mixed_arithmetic_bonus(self):
        game = self.game_with("8*2-6+0/1")
        game.submit("8*2-6+0/1")
        self.assertIn(("四則混合演算！！", 3), game.last_art_awards)

    def test_special_operator_can_award_enthusiast_bonus(self):
        game = self.game_with("7'''+10")
        game.submit("7'''+10")
        self.assertIn(("'収集家！", 2), game.last_art_awards)

    def test_special_operator_art_award(self):
        game = self.game_with("3!+4")
        game.submit("3!+4")
        self.assertIn(("算数ではなく数学！", 1), game.last_art_awards)

    def test_inventory_disposal_art_award(self):
        game = self.game_with("5*1+5")
        game.submit("5*1+5")
        self.assertIn(("在庫処理の鬼！", 1), game.last_art_awards)

    def test_inventory_disposal_does_not_match_one_prefix_of_sixteen(self):
        game = self.game_with("96/16+41")
        game.submit("96/16+4")
        self.assertNotIn(
            "在庫処理の鬼！",
            [title for title, _ in game.last_art_awards],
        )

    def test_inventory_disposal_does_not_match_one_prefix_of_twelve(self):
        game = self.game_with("5*12-50")
        game.submit("5*12-50")
        self.assertNotIn(
            "在庫処理の鬼！",
            [title for title, _ in game.last_art_awards],
        )

    def test_combo_award_grows_without_draw_or_item(self):
        game = self.game_with("7+37+3")
        game.submit("7+3")
        self.assertNotIn("コンボ！", [title for title, _ in game.last_art_awards])
        game.submit("7+3")
        self.assertIn(("コンボ！", 1), game.last_art_awards)

    def test_two_draws_break_combo_but_one_draw_preserves_it(self):
        game = self.game_with("7+3")
        game.submit("7+3")
        self.assertEqual(game.combo_count, 1)
        game.draw()
        self.assertEqual(game.combo_count, 1)
        game.draw()
        self.assertEqual(game.combo_count, 0)

    def test_all_clear_only_occurs_after_success(self):
        game = self.game_with("10")
        self.assertEqual(game.points, 0)
        game.submit("10")
        self.assertIn(("All Clear！", 2), game.last_art_awards)
        self.assertEqual(game.points, 4)

    def test_shop_permanent_and_consumable_items(self):
        game = Make10Game()
        game.points = 20
        stack_item = next(item for item in SHOP_CATALOG if item.key == "stack")
        digit_item = next(item for item in SHOP_CATALOG if item.key == "digit_draw")
        game.buy(stack_item)
        game.buy(digit_item)
        self.assertEqual(game.limit, 13)
        self.assertEqual([item.name for item in game.inventory], [digit_item.name])
        result = game.activate_item(1)
        self.assertIn("数字をドロー", result)
        self.assertTrue(game.stack[-1].symbol.isdigit())
        self.assertEqual(game.inventory, [])

    def test_inventory_displays_activation_commands(self):
        game = Make10Game()
        game.inventory.extend(SHOP_CATALOG[:2])
        text = inventory_text(game)
        self.assertIn("a1:", text)
        self.assertIn("a2:", text)
        self.assertNotIn(" / 2:", text)

    def test_fourth_item_requires_replacement_before_spending_points(self):
        game = Make10Game()
        game.points = 20
        game.inventory.extend(SHOP_CATALOG[:MAX_INVENTORY])
        new_item = SHOP_CATALOG[MAX_INVENTORY]
        points_before = game.points
        with self.assertRaises(InventoryFullError):
            game.buy(new_item)
        self.assertEqual(game.points, points_before)
        self.assertEqual(len(game.inventory), MAX_INVENTORY)

        replaced = game.inventory[1]
        game.buy(new_item, 2)
        self.assertNotEqual(game.inventory[1], replaced)
        self.assertEqual(game.inventory[1], new_item)
        self.assertEqual(game.points, points_before - new_item.price)

    def test_shop_full_inventory_cancel_keeps_points_and_items(self):
        game = Make10Game()
        game.points = 20
        game.inventory.extend(SHOP_CATALOG[:MAX_INVENTORY])
        original_inventory = game.inventory.copy()
        offered = SHOP_CATALOG[MAX_INVENTORY]
        game.shop_offers = lambda: [offered]
        with patch("createn.timed_input", side_effect=["1", ""]):
            run_shop(game)
        self.assertEqual(game.points, 20)
        self.assertEqual(game.inventory, original_inventory)

    def test_surprise_box_replaces_itself_when_inventory_is_full(self):
        game = Make10Game(rng=random.Random(2))
        surprise = next(item for item in SHOP_CATALOG if item.key == "surprise")
        game.inventory = [SHOP_CATALOG[0], SHOP_CATALOG[1], surprise]
        game.activate_item(3)
        self.assertEqual(len(game.inventory), MAX_INVENTORY)
        self.assertNotIn(surprise, game.inventory)

    def test_organizer_expands_inventory_limit(self):
        game = Make10Game()
        organizer = next(item for item in SHOP_CATALOG if item.key == "organizer")
        self.assertEqual(organizer.price, 4)
        game.inventory = [SHOP_CATALOG[0], SHOP_CATALOG[1], organizer]
        game.activate_item(3)
        self.assertEqual(game.inventory_limit, 4)
        self.assertEqual(len(game.inventory), 2)
        game.points = 99
        consumables = [item for item in SHOP_CATALOG if item.key in ("wild_number", "wild_operator")]
        game.buy(consumables[0])
        game.buy(consumables[1])
        self.assertEqual(len(game.inventory), 4)

    def test_zero_point_special_operators_go_through_inventory(self):
        game = Make10Game()
        expected = {
            "power_operator": "^",
            "factorial_operator": "!",
            "root_operator": "√",
            "log_operator": "log",
        }
        for key, symbol in expected.items():
            shop_item = next(item for item in SHOP_CATALOG if item.key == key)
            self.assertEqual(shop_item.price, 0)
            game.buy(shop_item)
            self.assertEqual(game.inventory[-1], shop_item)
            game.activate_item(len(game.inventory))
            self.assertEqual(game.stack[-1].symbol, symbol)

    def test_activating_special_operator_over_ten_ends_game(self):
        game = self.game_with("1234567890")
        power = next(item for item in SHOP_CATALOG if item.key == "power_operator")
        game.inventory.append(power)
        game.activate_item(1)
        self.assertTrue(game.game_over)
        self.assertEqual(game.stack[-1].symbol, "^")

    def test_breaker_removes_between_six_and_eight(self):
        game = self.game_with("123456789")
        breaker = next(item for item in SHOP_CATALOG if item.key == "breaker")
        game.inventory.append(breaker)
        before = len(game.stack)
        game.activate_item(1)
        self.assertIn(before - len(game.stack), (6, 7, 8))
        self.assertEqual(game.inventory, [])

    def test_breaker_clears_all_when_fewer_than_six_exist(self):
        game = self.game_with("123")
        breaker = next(item for item in SHOP_CATALOG if item.key == "breaker")
        game.inventory.append(breaker)
        game.activate_item(1)
        self.assertEqual(game.stack, [])

    def test_division_by_zero_is_fatal(self):
        game = self.game_with("1/0")
        with self.assertRaises(FatalExpressionError):
            game.submit("1/0")

    def test_game_over_hint_finds_basic_expression(self):
        game = self.game_with("7+398")
        hint = find_ten_expression(game.stack)
        self.assertIsNotNone(hint)
        checker = self.game_with("7+398")
        checker.submit(hint)

    def test_game_over_hint_supports_special_ten(self):
        game = self.game_with("10+")
        self.assertEqual(find_ten_expression(game.stack), "10")

    def test_game_over_hint_returns_none_without_solution(self):
        game = self.game_with("123")
        self.assertIsNone(find_ten_expression(game.stack))

    def test_game_over_causing_draw_can_be_excluded_from_hint(self):
        game = self.game_with("7+3")
        game.game_over_drawn_item_id = 3
        hint_stack = [
            item for item in game.stack if item.id != game.game_over_drawn_item_id
        ]
        self.assertIsNone(find_ten_expression(hint_stack))

    def test_timeout_hint_keeps_the_last_drawn_item(self):
        game = self.game_with("-+6-03!")
        game.last_drawn_item_id = 6  # The 3 was usable before the timeout.
        self.assertIsNone(game.game_over_drawn_item_id)
        hint = find_ten_expression(game.stack)
        self.assertIsNotNone(hint)
        checker = self.game_with("-+6-03!")
        checker.submit(hint)

    def test_shop_exit_enter_is_consumed_only_once(self):
        game = Make10Game()
        with patch("createn.timed_input", return_value="") as mocked_input:
            run_shop(game)
        mocked_input.assert_called_once()
        self.assertEqual(game.inventory, [])

    def test_shop_timeout_exits_without_purchase(self):
        game = Make10Game()
        game.points = 99
        with patch("createn.timed_input", return_value=None) as mocked_input:
            run_shop(game)
        mocked_input.assert_called_once()
        self.assertEqual(game.points, 99)
        self.assertEqual(game.inventory, [])

    def test_shop_options_persist_and_purchase_wait_can_be_disabled(self):
        with temporary_config() as path:
            audio = GameAudio(path)
            with patch("builtins.input", side_effect=["4", "5", "3"]), redirect_stdout(io.StringIO()):
                run_config(audio)
            audio = GameAudio(path)
            self.assertFalse(audio.shop_purchase_wait)
            self.assertTrue(audio.show_shop_lock)
            game = Make10Game()
            game.shop_offers = lambda: [catalog("root_operator")]
            with patch("createn.timed_input", return_value="1"), patch("createn.time.sleep") as sleep, \
                 redirect_stdout(io.StringIO()):
                run_shop(game, audio)
            sleep.assert_not_called()
            self.assertEqual(game.inventory, [catalog("root_operator")])

    def test_shop_lock_blocks_shop_and_keeps_bell(self):
        game = Make10Game()
        bell = catalog("shop_bell")
        game.inventory = [bell]
        game.shop_locked = True
        with patch.object(game, "shop_offers") as offers:
            run_shop(game)
        offers.assert_not_called()
        with self.assertRaisesRegex(ValueError, "ショップ縛り"):
            game.activate_item(1)
        self.assertEqual(game.inventory, [bell])
        self.assertFalse(game.shop_requested)
        game.shop_locked = False
        game.activate_item(1)
        self.assertTrue(game.shop_requested)

    def test_shop_purchase_shows_description_and_waits_five_seconds(self):
        game = Make10Game()
        root = next(item for item in SHOP_CATALOG if item.key == "root_operator")
        game.shop_offers = lambda: [root]
        output = io.StringIO()
        with (
            patch("createn.timed_input", return_value="1"),
            patch("createn.time.sleep") as mocked_sleep,
            redirect_stdout(output),
        ):
            run_shop(game)
        self.assertIn("平方根演算子 √", output.getvalue())
        self.assertIn("r4", output.getvalue())
        self.assertIn("入手しました！", output.getvalue())
        self.assertEqual([call.args for call in mocked_sleep.call_args_list], [(1,)] * 5)
        countdown = [f"{seconds}秒後にゲームへ戻ります。" for seconds in range(5, 0, -1)]
        positions = [output.getvalue().index(message) for message in countdown]
        self.assertEqual(positions, sorted(positions))
        self.assertEqual(game.inventory, [root])

    def test_game_over_only_after_ten_items(self):
        game = Make10Game(rng=random.Random(0))
        for _ in range(10):
            game.draw()
        self.assertFalse(game.game_over)
        self.assertEqual(game.score, 10)
        self.assertIsNone(game.game_over_drawn_item_id)
        game.draw()
        self.assertTrue(game.game_over)
        self.assertEqual(game.score, 11)
        self.assertEqual(game.game_over_drawn_item_id, game.stack[-1].id)

    def test_full_ten_stack_can_still_make_ten(self):
        game = self.game_with("7+31234567")
        self.assertFalse(game.game_over)
        game.submit("7+3")
        self.assertEqual(len(game.stack), 7)
        self.assertFalse(game.game_over)

    def test_bag_capacity_can_be_used_in_full(self):
        for key, capacity in (("small_stack", 11), ("stack", 13)):
            with self.subTest(key=key):
                game = Make10Game()
                bag = next(item for item in SHOP_CATALOG if item.key == key)
                game.points = bag.price
                game.buy(bag)
                for _ in range(capacity):
                    game.draw()
                self.assertFalse(game.game_over)
                game.draw()
                self.assertTrue(game.game_over)

    def test_last_draw_shop_bag_can_rescue_full_stack(self):
        game = self.game_with("1234567890")
        game.points = 6
        bag = next(item for item in SHOP_CATALOG if item.key == "stack")
        game.rng = Mock()
        game.rng.choice.return_value = "0"
        game.rng.random.return_value = 0.0

        def buy_bag(current_game, _audio):
            current_game.buy(bag)

        with patch("createn.Make10Game", return_value=game), \
             patch("createn.run_shop", side_effect=buy_bag) as shop, \
             patch("createn.timed_input", return_value="q"), \
             patch("createn.find_ten_expression", return_value=None), \
             redirect_stdout(io.StringIO()):
            play_one_game(Mock())
        shop.assert_called_once()
        self.assertEqual(game.limit, 13)
        self.assertEqual(len(game.stack), 11)
        self.assertFalse(game.game_over)
        self.assertIsNone(game.game_over_drawn_item_id)

    def test_a_full_stack_gets_one_shop_not_two(self):
        # The stack fills on the first draw; drawing again goes over. The shop could open both after the
        # round and after the draw that goes over: only the last-chance one opens.
        game = self.game_with("123456789")
        game.rng = Mock()
        game.rng.choice.return_value = "0"
        game.rng.random.return_value = 0.0
        with patch("createn.Make10Game", return_value=game), \
             patch("createn.run_shop") as shop, \
             patch("createn.timed_input", return_value=""), \
             patch("createn.find_ten_expression", return_value=None), \
             redirect_stdout(io.StringIO()):
            play_one_game(Mock())
        shop.assert_called_once()
        self.assertTrue(game.game_over)

    def test_last_draw_shop_without_bag_still_ends_game(self):
        game = self.game_with("1234567890")
        game.rng = Mock()
        game.rng.choice.return_value = "0"
        game.rng.random.return_value = 0.0
        with patch("createn.Make10Game", return_value=game), \
             patch("createn.run_shop") as shop, \
             patch("createn.timed_input") as command_input, \
             patch("createn.find_ten_expression", return_value=None), \
             redirect_stdout(io.StringIO()):
            play_one_game(Mock())
        shop.assert_called_once()
        command_input.assert_not_called()
        self.assertTrue(game.game_over)

    def test_last_draw_shop_clear_is_offered_before_full_stack_ends_run(self):
        game = self.game_with("1234567890")
        game.points = 100
        game.numbers_unleashed = True
        unleashed = next(item for item in SHOP_CATALOG if item.key == "unleashed_operator")
        game.rng = Mock()
        game.rng.choice.return_value = "0"
        game.rng.random.return_value = 0.0

        def buy_unleashed(current_game, _audio):
            current_game.buy(unleashed)

        with patch("createn.Make10Game", return_value=game), \
             patch("createn.run_shop", side_effect=buy_unleashed), \
             patch("createn.offer_clear_reward", return_value=True) as clear_offer, \
             patch("createn.timed_input") as command_input, \
             patch("createn.find_ten_expression", return_value=None), \
             redirect_stdout(io.StringIO()):
            play_one_game(Mock(), SessionOptions(wild_numbers=True))
        clear_offer.assert_called_once()
        command_input.assert_not_called()
        self.assertIsNotNone(game.clear_result)
        self.assertTrue(game.game_over)
        with self.assertRaises(RuntimeError):
            game.draw()


class ReviewFixTests(unittest.TestCase):
    def game_with(self, symbols):
        game = Make10Game(rng=random.Random(0))
        game.stack = [Item(index, symbol) for index, symbol in enumerate(symbols, 1)]
        game._next_id = len(symbols) + 1
        return game

    def test_rules_include_art_award_table_and_notes(self):
        output = io.StringIO()
        with redirect_stdout(output):
            print_rules(10)
        for text in ("四則混合演算！！", "【芸術点の補足】", "【ゲームクリア】", "-2^2"):
            self.assertIn(text, output.getvalue())

    def test_zero_on_the_left_of_addition_is_inventory_award(self):
        game = self.game_with("0+10")
        game.submit("0+10")
        self.assertIn("在庫処理の鬼！", [title for title, _ in game.last_art_awards])

    def test_unary_minus_binds_looser_than_power(self):
        self.assertEqual(ExpressionParser("-2^2").parse(), -4)
        self.assertEqual(ExpressionParser("(-2)^2").parse(), 4)
        self.assertEqual(ExpressionParser("2^-1*20").parse(), 10)
        self.assertEqual(ExpressionParser("4--6").parse(), 10)

    def test_division_by_zero_outside_the_stack_is_only_an_input_error(self):
        game = self.game_with("1/")
        with self.assertRaises(ExpressionError) as caught:
            game.submit("1/0")
        self.assertNotIsInstance(caught.exception, FatalExpressionError)
        self.assertIn("0", str(caught.exception))
        self.assertEqual(len(game.stack), 2)

    def test_missing_root_is_reported_with_the_root_symbol(self):
        game = self.game_with("4")
        with self.assertRaisesRegex(ExpressionError, "√"):
            game.submit("r4")

    def test_result_screen_can_start_next_game_directly(self):
        with patch("createn.GameAudio"), \
             patch("createn.tutorial_offer_due", return_value=False), \
             patch("createn.start_menu", side_effect=[True, False]) as menu, \
             patch("createn.play_one_game", return_value=True) as play, \
             patch("createn.ask_continue", side_effect=[True, True, False]), \
             patch("createn.time.sleep"), redirect_stdout(io.StringIO()) as output:
            main()
        self.assertEqual(play.call_count, 3)
        self.assertEqual(menu.call_count, 2)
        self.assertIn("3回もプレイ", output.getvalue())

    def test_continue_keeps_the_current_mode(self):
        options = SessionOptions(unlimited_time=True, wild_numbers=True)
        with patch("builtins.input", return_value=""):
            self.assertTrue(ask_continue(Mock(), options))
        self.assertTrue(options.unlimited_time and options.wild_numbers)

    def test_points_are_revealed_with_scoring_sounds(self):
        timeline = []
        audio = Mock()
        audio.effect.side_effect = lambda name, **_: timeline.append(name)
        with patch("createn.time.sleep"), redirect_stdout(io.StringIO()):
            show_ten_completion("7+3", [("演算たくさん！", 1), ("コンボ！", 2)], audio,
                                show_character=lambda *_: None,
                                on_points=lambda points: timeline.append(points),
                                multiplier=2)
        scoring = timeline[timeline.index("10kansei_last.mp3"):]
        self.assertEqual(scoring, ["10kansei_last.mp3", 2, "10kansei_gei1.mp3", 2,
                                   "10kansei_gei2.mp3", 4])

    def test_text_completion_also_reports_points_in_sound_order(self):
        timeline = []
        audio = Mock()
        audio.effect.side_effect = lambda name, **_: timeline.append(name)
        with patch("createn.time.sleep"), redirect_stdout(io.StringIO()):
            show_ten_completion("10", [("プリミティブ！", 1)], audio,
                                on_points=lambda points: timeline.append(points))
        self.assertEqual(timeline[-4:], ["10kansei_last.mp3", 1, "10kansei_gei1.mp3", 1])

    def test_extend_main_time_reports_only_time_really_added(self):
        reports = []
        presenter = createn.TerminalPresenter()
        presenter.time_added = lambda seconds, reason: reports.append((seconds, reason))
        game = Make10Game(rng=random.Random(0))
        with patch("createn.presenter", presenter), patch("createn.time.monotonic", return_value=100.0):
            createn.extend_main_time(game, 130.0, 5, "make")            # 30s left -> 35s
            createn.extend_main_time(game, 100.0 + game.main_time_cap, 5, "draw")  # already at the cap
            game.unlimited_time = True
            createn.extend_main_time(game, 130.0, 5, "draw")            # no timer, nothing to show
        self.assertEqual(reports, [(5, "make")])

    def test_cheat_sheet_hint_lasts_until_one_of_its_cards_is_gone(self):
        game = Make10Game(rng=random.Random(0))
        game.stack = [Item(1, "5"), Item(2, "+"), Item(3, "5"), Item(4, "8")]
        game._next_id = 5
        game.inventory = [next(item for item in SHOP_CATALOG if item.key == "cheat_sheet")]
        game.activate_item(1)
        hint = game.current_hint()
        self.assertEqual(len(hint), 3)
        self.assertNotIn(4, hint)
        game.draw()
        self.assertEqual(game.current_hint(), hint)  # a draw does not touch the hinted cards
        game.stack = [entry for entry in game.stack if entry.id != 1]
        self.assertEqual(game.current_hint(), frozenset())  # one hinted card gone: hint dropped

    def test_three_or_more_minus_signs_in_a_row_are_rejected(self):
        game = Make10Game(rng=random.Random(0))
        game.stack = [Item(i, symbol) for i, symbol in enumerate("9---8--9", 1)]
        game._next_id = 20
        with self.assertRaisesRegex(ExpressionError, "3個以上"):
            game.submit("9---8--9")
        self.assertEqual(len(game.stack), 8)  # nothing consumed
        with self.assertRaisesRegex(ExpressionError, "3個以上"):
            game.submit("9 - - - 8")  # spaces do not hide the run
        with self.assertRaises(ExpressionError):
            ExpressionParser("1----9").parse()

    def test_two_minus_signs_still_mean_minus_a_negative(self):
        self.assertEqual(ExpressionParser("4--6").parse(), 10)
        self.assertEqual(ExpressionParser("9--1").parse(), 10)
        self.assertEqual(ExpressionParser("9-(-(-1))").parse(), 8)  # brackets make each minus explicit
        game = Make10Game(rng=random.Random(0))
        game.stack = [Item(1, "4"), Item(2, "-"), Item(3, "-"), Item(4, "6")]
        game._next_id = 5
        game.submit("4--6")
        self.assertEqual(game.stack, [])

    def test_solver_never_writes_three_minus_signs(self):
        for symbols in ("9-8-9--", "5--5-", "1-9---", "3-7-0--"):
            stack = [Item(i, symbol) for i, symbol in enumerate(symbols, 1)]
            expression = find_ten_expression(stack, time_limit=2.0)
            if expression is not None:
                self.assertNotIn("---", expression)
                self.assertEqual(ExpressionParser(expression).parse(), 10)

    def test_lucky_items_add_five_percent(self):
        game = Make10Game()
        lucky = next(item for item in SHOP_CATALOG if item.key == "lucky_number")
        self.assertEqual((lucky.price, "+5%" in lucky.description), (2, True))
        for _ in range(21):
            game.inventory.append(lucky)
            game.activate_item(1)
        self.assertEqual(game.lucky_number_percent, 100)  # 20 purchases reach the cap

    def test_same_digit_four_times_is_an_all_out_award(self):
        cases = [("2+2+2+2+2", "2愛好家！"), ("222/2-101", "2愛好家！")]
        for expression, title in cases:
            game = Make10Game(rng=random.Random(0))
            game.stack = [Item(i, symbol) for i, symbol in enumerate(expression, 1)]
            game._next_id = 100
            game.submit(expression)
            self.assertIn((title, 2), game.last_art_awards)
        game = Make10Game(rng=random.Random(0))
        game.stack = [Item(i, symbol) for i, symbol in enumerate("22-12", 1)]
        game._next_id = 100
        game.submit("22-12")  # three 2s only
        self.assertFalse(any(title[0].isdigit() and title.endswith("愛好家！") for title, _ in game.last_art_awards))

    def test_all_out_award_appears_in_rules_and_results(self):
        output = io.StringIO()
        with redirect_stdout(output):
            print_rules(10)
        self.assertIn("●愛好家！", output.getvalue())
        self.assertIn("7愛好家！", createn.result_art_award_titles({"7愛好家！": 1}))

    def test_subscription_plan_raises_shop_chance_up_to_its_cap(self):
        game = Make10Game()
        plan = next(item for item in SHOP_CATALOG if item.key == "subscription")
        self.assertEqual((plan.name, plan.price), ("定期購入プラン", 5))
        self.assertAlmostEqual(game.shop_chance, 0.05)
        game.inventory.append(plan)
        self.assertIn("7.5%", game.activate_item(1))  # +2.5% each (5% until 2026-12-22)
        for _ in range(10):
            game.inventory.append(plan)
            game.activate_item(1)
        self.assertAlmostEqual(game.shop_chance, 0.30)
        game.shop_slots = 100
        self.assertNotIn("subscription", [item.key for item in game.shop_offers()])  # capped: no longer sold

    def test_round_end_shop_uses_the_raised_chance(self):
        game = Make10Game()
        game.vip_bonus = 10
        with patch.object(game.rng, "random", return_value=0.12):
            self.assertTrue(game.rng.random() < game.shop_chance)  # 12% roll opens a 15% shop


def catalog(key):
    return next(item for item in SHOP_CATALOG if item.key == key)


class PassiveItemTests(unittest.TestCase):
    def game_with(self, symbols, limit=10):
        game = Make10Game(limit=limit, rng=random.Random(0))
        game.stack = [Item(i, symbol) for i, symbol in enumerate(symbols, 1)]
        game._next_id = 100
        return game

    def test_passive_items_cannot_be_used_and_stay(self):
        for key in ("safety_net", "vip_card", "combo_charm"):
            game = Make10Game()
            game.inventory.append(catalog(key))
            with self.assertRaisesRegex(ValueError, "持っているだけ"):
                game.activate_item(1)
            self.assertEqual(len(game.inventory), 1)
            self.assertTrue(catalog(key).description.startswith("パッシブ"))

    def test_safety_net_clears_the_stack_instead_of_game_over_once(self):
        game = self.game_with("1234567890", limit=10)
        game.inventory.append(catalog("safety_net"))
        game.draw()
        self.assertFalse(game.game_over)
        self.assertEqual((game.stack, game.inventory, game.safety_net_fired), ([], [], True))
        game.stack = [Item(200 + i, "1") for i in range(10)]
        game.draw()  # no net left: this one ends the game
        self.assertTrue(game.game_over)

    def test_safety_net_also_covers_items_that_add_a_card(self):
        game = self.game_with("1234567890", limit=10)
        game.inventory = [catalog("power_operator"), catalog("safety_net")]
        game.activate_item(1)
        self.assertFalse(game.game_over)
        self.assertEqual(game.stack, [])

    def test_safety_net_is_announced_in_the_terminal(self):
        game = self.game_with("123456789", limit=10)
        game.inventory.append(catalog("safety_net"))
        output = io.StringIO()
        with patch("createn.Make10Game", return_value=game), \
             patch("createn.timed_input", side_effect=["", "q"]), \
             patch("createn.SHOP_CHANCE", 0.0), patch("createn.time.sleep"), \
             patch("createn.find_ten_expression", return_value=None), redirect_stdout(output):
            play_one_game(Mock(), SessionOptions())
        self.assertIn("セーフティーネットが発動", output.getvalue())

    def test_vip_card_halves_prices_five_times(self):
        game = Make10Game()
        game.points = 50
        game.inventory.append(catalog("vip_card"))
        hourglass = catalog("time")  # 3P
        self.assertEqual(game.price_of(hourglass), 1)
        game.buy(hourglass)
        self.assertEqual((game.points, game.last_discount, game.vip_uses_left()), (49, (3, 1), [4]))
        self.assertTrue(game.owns("vip_card"))  # still there
        for _ in range(4):
            game.buy(hourglass)
        self.assertEqual((game.points, game.vip_uses_left()), (45, []))
        self.assertFalse(game.owns("vip_card"))  # used up after five
        self.assertEqual(game.price_of(hourglass), 3)

    def test_each_vip_card_counts_its_own_uses(self):
        game = Make10Game()
        game.points = 50
        game.inventory = [catalog("vip_card")]
        game.buy(catalog("time"))
        game.buy(catalog("vip_card"))  # bought at half price with the first card: 4 -> 3 uses left
        self.assertEqual(game.vip_uses_left(), [3, 5])
        self.assertIn("VIP会員証（残り3回）", createn.inventory_text(game))

    def test_vip_card_is_kept_for_free_items_and_unleashed_items(self):
        game = Make10Game()
        game.points = 200
        game.inventory.append(catalog("vip_card"))
        game.buy(catalog("power_operator"))  # 0P
        self.assertTrue(game.owns("vip_card"))
        unleashed = catalog("unleashed_number")
        self.assertEqual(game.price_of(unleashed), 100)
        game.buy(unleashed)
        self.assertEqual(game.points, 100)
        self.assertTrue(game.owns("vip_card"))

    def test_only_the_last_use_frees_the_vip_slot(self):
        game = Make10Game()
        game.points = 50
        game.inventory = [catalog("vip_card"), catalog("digit_draw"), catalog("operator_draw")]
        with self.assertRaises(createn.InventoryFullError):
            game.buy(catalog("breaker"))  # the card stays, so the bag is still full
        self.assertEqual((game.points, game.vip_uses_left()), (50, [5]))  # nothing was spent
        game.vip_charges = [1]
        game.buy(catalog("breaker"))  # its last use: the card leaves and the breaker takes the slot
        self.assertEqual([item.key for item in game.inventory], ["digit_draw", "operator_draw", "breaker"])
        self.assertEqual(game.points, 48)

    def test_exchange_with_the_vip_card_still_in_hand(self):
        game = Make10Game()
        game.points = 50
        game.inventory = [catalog("vip_card"), catalog("digit_draw"), catalog("operator_draw")]
        game.buy(catalog("breaker"), replace_position=2)
        self.assertEqual([item.key for item in game.inventory], ["vip_card", "breaker", "operator_draw"])
        self.assertEqual((game.points, game.vip_uses_left()), (48, [4]))

    def test_vip_card_discounted_price_is_shown_in_the_shop(self):
        game = Make10Game()
        game.inventory.append(catalog("vip_card"))
        output = io.StringIO()
        with redirect_stdout(output):
            createn.TerminalPresenter().shop(game, [catalog("breaker")])
        self.assertIn("半額", output.getvalue())
        self.assertIn(" 2P", output.getvalue())  # 4P breaker shown at 2P

    def test_scratch_removes_the_two_chosen_cards(self):
        game = self.game_with("5+5*2")
        game.inventory.append(catalog("scratch"))
        result = game.activate_item(1, [4, 2])
        self.assertEqual([entry.symbol for entry in game.stack], ["5", "5", "2"])
        self.assertIn("+", result)
        self.assertEqual(game.inventory, [])

    def test_scratch_accepts_one_to_three_distinct_cards(self):
        game = self.game_with("5+51")
        game.inventory.append(catalog("scratch"))
        for targets in ([], [1, 1], [1, 9], [1, 2, 3, 4]):
            with self.assertRaisesRegex(ValueError, "1〜3枚"):
                game.activate_item(1, targets)
        self.assertEqual(len(game.inventory), 1)
        game.activate_item(1, [1])
        self.assertEqual(len(game.stack), 3)
        game.inventory.append(catalog("scratch"))
        game.activate_item(1, [1, 2, 3])
        self.assertEqual(game.stack, [])

    def test_only_scratch_takes_card_numbers(self):
        game = self.game_with("12")
        game.inventory.append(catalog("digit_draw"))
        with self.assertRaisesRegex(ValueError, "スクラッチだけ"):
            game.activate_item(1, [1])

    def test_scratch_command_in_the_play_loop(self):
        game = self.game_with("5+5*")
        game.inventory.append(catalog("scratch"))
        with patch("createn.Make10Game", return_value=game), \
             patch("createn.timed_input", side_effect=["a1 2 4", "q"]), \
             patch("createn.SHOP_CHANCE", 0.0), patch("createn.time.sleep"), \
             patch("createn.find_ten_expression", return_value=None), redirect_stdout(io.StringIO()):
            play_one_game(Mock(), SessionOptions())
        self.assertNotIn("*", [entry.symbol for entry in game.stack])
        self.assertNotIn("+", [entry.symbol for entry in game.stack])

    def test_combo_charm_keeps_a_combo_through_two_draws(self):
        for owned, expected in ((False, None), (True, ("コンボ！", 1))):
            game = self.game_with("73")
            if owned:
                game.inventory.append(catalog("combo_charm"))
            game.stack = [Item(1, "7"), Item(2, "+"), Item(3, "3")]
            game.submit("7+3")
            game.draw()
            game.draw()
            game.stack = [Item(50, "9"), Item(51, "+"), Item(52, "1")]
            game.submit("9+1")
            combo = next((award for award in game.last_art_awards if award[0] == "コンボ！"), None)
            self.assertEqual(combo, expected)
        self.assertEqual(Make10Game().combo_window, 2)

    def test_equal_sound_is_used_for_the_window_reveal_and_falls_back_without_the_file(self):
        audio = Mock()
        with patch("createn.time.sleep"), redirect_stdout(io.StringIO()), \
             patch("createn.equal_sound", return_value="10kansei_equal.mp3"):
            show_ten_completion("7+3", [], audio, show_character=lambda *_: None)
        names = [call.args[0] for call in audio.effect.call_args_list]
        self.assertEqual(names[-2:], ["10kansei_equal.mp3", "10kansei_last.mp3"])
        self.assertEqual(audio.effect.call_args_list[-2].kwargs, {"wait": True})
        with patch("createn.Path.exists", return_value=False):
            self.assertEqual(createn.equal_sound(), "10kansei_open.mp3")
        with patch("createn.Path.exists", return_value=True):
            self.assertEqual(createn.equal_sound(), "10kansei_equal.mp3")

    def test_all_clear_is_announced_last_with_its_own_sound(self):
        game = Make10Game(rng=random.Random(0))
        game.stack = [Item(1, "7"), Item(2, "+"), Item(3, "3")]
        game.combo_count = 1  # also earns コンボ！
        game.submit("7+3")
        titles = [title for title, _ in game.last_art_awards]
        self.assertEqual(titles[-1], "All Clear！")
        self.assertIn("コンボ！", titles)
        audio = Mock()
        with patch("createn.time.sleep"), redirect_stdout(io.StringIO()):
            show_ten_completion("7+3", game.last_art_awards, audio, show_character=lambda *_: None)
        names = [call.args[0] for call in audio.effect.call_args_list]
        self.assertEqual(names[-1], "Allclear.mp3")
        self.assertNotIn("Allclear.mp3", names[:-1])
        self.assertEqual(names[-1 - len(titles) + 1:-1],
                         [f"10kansei_gei{i}.mp3" for i in range(1, len(titles))])

    def test_all_clear_is_last_even_if_another_award_is_added_after_it(self):
        game = Make10Game(rng=random.Random(0))
        game.stack = [Item(i, symbol) for i, symbol in enumerate("2+2+2+2+2", 1)]
        game.submit("2+2+2+2+2")  # 演算たくさん, +収集家, 2愛好家, All Clear
        self.assertEqual(game.last_art_awards[-1][0], "All Clear！")

    def test_breaker_all_clear_plays_the_all_clear_sound(self):
        game = Make10Game(rng=random.Random(0))
        game.stack = [Item(1, "4"), Item(2, "+"), Item(3, "7")]
        game._next_id = 10
        game.inventory.append(next(item for item in SHOP_CATALOG if item.key == "breaker"))
        audio = Mock()
        with patch("createn.Make10Game", return_value=game), \
             patch("createn.timed_input", side_effect=["a1", "q"]), \
             patch("createn.SHOP_CHANCE", 0.0), patch("createn.time.sleep"), \
             patch("createn.find_ten_expression", return_value=None), redirect_stdout(io.StringIO()):
            play_one_game(audio, SessionOptions())
        names = [call.args[0] for call in audio.effect.call_args_list]
        self.assertIn("Allclear.mp3", names)
        self.assertEqual(names[names.index("item.mp3") + 1], "Allclear.mp3")


class AchievementTests(unittest.TestCase):
    def setUp(self):
        import tempfile
        import achievements
        self.achievements = achievements
        self.folder = tempfile.TemporaryDirectory()
        self.path = Path(self.folder.name) / "profile.json"
        self.unlocked = []
        self.tracker = achievements.AchievementTracker(
            achievements.Profile.load(self.path), SHOP_CATALOG, createn.DIFFICULTIES,
            notify=self.unlocked.append)

    def tearDown(self):
        self.folder.cleanup()

    def keys(self):
        return [achievement.key for achievement in self.unlocked]

    def wired_game(self, symbols="", limit=10):
        game = Make10Game(limit=limit, rng=random.Random(0))
        game.stack = [Item(i, symbol) for i, symbol in enumerate(symbols, 1)]
        game._next_id = 500
        self.tracker.game_started(game)
        game.listener = lambda event, key: getattr(self.tracker, event)(game, key)
        return game

    def test_louvre_needs_five_kinds_of_award_at_once_and_no_wild_card(self):
        game = self.wired_game("2*3+8/2-0")
        game.submit("2*3+8/2-0")  # four kinds
        self.assertNotIn("louvre", self.keys())
        game = self.wired_game("100/2/2/5+5*1-0")
        game.submit("100/2/2/5+5*1-0")  # six kinds
        self.assertIn("louvre", self.keys())
        louvre = self.tracker.by_key["louvre"]
        self.assertEqual((louvre.name, louvre.rarity), ("アンヴィタシオン・オ・ルーヴル", "SS"))

    def test_louvre_is_not_for_formulas_with_a_wild_card(self):
        symbols = list("100/2/2/5+5*1-0")
        symbols[1] = WILD_NUMBER
        game = self.wired_game(symbols)
        game.submit("100/2/2/5+5*1-0")
        self.assertGreaterEqual(len(game.last_art_awards), 5)
        self.assertNotIn("louvre", self.keys())

    def test_louvre_counts_every_award_title(self):
        # Five award titles at once (the fifth award sound), whatever they are.
        game = self.wired_game("1*1+2*2+2+2+1")
        game.submit("1*1+2*2+2+2+1")
        titles = [title for title, _ in game.last_art_awards]
        self.assertEqual(len(titles), 5, titles)
        self.assertIn("louvre", self.keys())

    def test_nothing_there_is_one_cheat_sheet_pressed_ten_times_for_nothing(self):
        game = self.wired_game("11")
        game.inventory = [catalog("cheat_sheet"), catalog("cheat_sheet")]
        for _ in range(9):
            game.activate_item(1)
        game.activate_item(2)  # the other sheet breaks the run
        self.assertNotIn("nothing_there", self.keys())
        for _ in range(9):
            game.activate_item(1)
        self.assertNotIn("nothing_there", self.keys())
        game.activate_item(1)
        self.assertIn("nothing_there", self.keys())
        self.assertEqual(len(game.inventory), 2)  # never used up
        self.assertNotIn("use_cheat_sheet", self.keys())

    def test_nothing_there_starts_over_when_the_sheet_finds_a_ten(self):
        game = self.wired_game("11")
        game.inventory = [catalog("cheat_sheet")] * 3
        for _ in range(9):
            game.activate_item(1)
        game.stack = [Item(1, "7"), Item(2, "+"), Item(3, "3")]
        game.activate_item(1)  # found: used up
        game.stack = [Item(4, "1")]
        game.activate_item(1)
        self.assertNotIn("nothing_there", self.keys())

    def test_grand_release_is_the_two_unleashed_items_bought_one_after_the_other(self):
        game = self.wired_game()
        game.listener("purchased_item", "unleashed_number")
        game.listener("purchased_item", "unleashed_operator")
        self.assertIn("grand_release", self.keys())

    def test_grand_release_fails_when_something_is_bought_between(self):
        game = self.wired_game()
        for key in ("unleashed_number", "hourglass", "unleashed_operator"):
            game.listener("purchased_item", key)
        self.assertNotIn("grand_release", self.keys())

    def test_no_sales_comes_when_the_shop_lock_is_turned_on_in_play(self):
        game = Make10Game(rng=random.Random(0))
        game.show_shop_lock = True
        with patch("createn.Make10Game", return_value=game), patch("createn.tracker", self.tracker), \
             patch("createn.timed_input", side_effect=["shop", "shop", "q"]), \
             patch("createn.SHOP_CHANCE", 0.0), patch("createn.time.sleep"), \
             patch("createn.find_ten_expression", return_value=None), redirect_stdout(io.StringIO()):
            game.show_shop_lock = True
            play_one_game(Mock(show_shop_lock=True), SessionOptions())
        self.assertIn("no_sales", self.keys())
        self.assertEqual(self.keys().count("no_sales"), 1)

    def test_every_item_has_a_use_achievement_and_rarities_are_valid(self):
        keys = {achievement.key for achievement in self.tracker.achievements}
        for item in SHOP_CATALOG:
            self.assertIn(f"use_{item.key}", keys)
        self.assertTrue(all(a.rarity in self.achievements.RARITIES for a in self.tracker.achievements))

    def test_profile_is_saved_at_once_and_survives_a_restart(self):
        game = self.wired_game("12")
        game.inventory.append(catalog("digit_draw"))
        game.activate_item(1)
        self.assertEqual(self.keys(), ["use_digit_draw"])
        data = json.loads(self.path.read_text(encoding="utf-8"))
        self.assertEqual((data["version"], data["items_used"]), (1, {"digit_draw": 1}))
        again = self.achievements.Profile.load(self.path)
        self.assertIn("use_digit_draw", again.unlocked)

    def test_an_unreadable_profile_starts_fresh(self):
        self.path.write_text("{broken", encoding="utf-8")
        profile = self.achievements.Profile.load(self.path)
        self.assertEqual((profile.plays, profile.unlocked), (0, {}))

    def test_unlocking_happens_only_once(self):
        for _ in range(2):
            game = self.wired_game("12")
            game.inventory.append(catalog("digit_draw"))
            game.activate_item(1)
        self.assertEqual(self.keys(), ["use_digit_draw"])
        self.assertEqual(self.tracker.profile.items_used["digit_draw"], 2)

    def test_play_count_milestones(self):
        game = self.wired_game()
        for _ in range(20):
            self.tracker.game_ended(game, "give_up")
        self.assertEqual(self.keys(), ["plays_10", "plays_20"])
        self.assertEqual(self.tracker.profile.plays, 20)

    def overflow_game(self, symbols):
        game = self.wired_game(symbols)
        game.game_over_drawn_item_id = game.stack[-1].id
        return game

    def test_stack_full_of_digits_or_operators_at_game_over(self):
        self.tracker.game_ended(self.overflow_game("1234567890" + "+"), "stack")
        self.assertIn("all_digits", self.keys())
        self.tracker.game_ended(self.overflow_game("+-*/+-*/+-" + "7"), "stack")
        self.assertIn("all_operators", self.keys())

    def test_mixed_stack_or_other_game_overs_unlock_nothing(self):
        self.tracker.game_ended(self.overflow_game("123456789+" + "1"), "stack")
        self.tracker.game_ended(self.overflow_game("1234567890" + "1"), "timeout")
        self.assertFalse({"all_digits", "all_operators"} & set(self.keys()))

    def test_wild_digits_count_as_digits(self):
        game = self.overflow_game("1234567890" + "7")
        game.stack[0] = Item(1, WILD_NUMBER)
        self.tracker.game_ended(game, "stack")
        self.assertIn("all_digits", self.keys())

    def test_game_clear_after_buying_both_unleashed_items(self):
        game = self.wired_game()
        game.points = 500
        game.buy(catalog("unleashed_number"))
        game.buy(catalog("unleashed_operator"))
        self.assertIsNotNone(game.clear_result)
        self.tracker.cleared(game)
        self.assertIn("game_clear_hard", self.keys())
        self.assertNotIn("game_master", self.keys())

    def test_any_other_purchase_denies_game_master_even_a_free_one(self):
        game = self.wired_game("10")
        game.total_points_earned = 49
        game.buy(catalog("power_operator"))  # 0P still counts as a purchase
        game.submit("10")
        self.assertGreaterEqual(game.total_points_earned, 50)
        self.assertNotIn("game_master", self.keys())

    def test_unleashing_by_command_is_not_a_purchase(self):
        game = self.wired_game()
        game.numbers_unleashed = True
        game.points = 500
        game.buy(catalog("unleashed_operator"))
        self.assertIsNotNone(game.clear_result)  # cleared...
        self.tracker.cleared(game)
        self.assertNotIn("game_clear_hard", self.keys())  # ...but only one of the two was bought

    def test_full_wild_rates_do_not_clear_but_unlock_fake_clear(self):
        game = self.wired_game()
        game.points = 500
        for _ in range(20):
            game.buy(catalog("lucky_number"))
            game.buy(catalog("lucky_operator"))
        self.assertEqual((game.lucky_number_percent, game.lucky_operator_percent), (100, 100))
        self.assertIsNone(game.clear_result)
        self.assertIn("fake_clear", self.keys())

    def test_fake_clear_needs_no_unleashed_purchase(self):
        game = self.wired_game()
        game.points = 500
        game.buy(catalog("unleashed_number"))
        game.lucky_number_percent = game.lucky_operator_percent = 95
        game.buy(catalog("lucky_operator"))
        game.lucky_number_percent = 100
        self.tracker.check_wild_rates(game)
        self.assertNotIn("fake_clear", self.keys())

    def test_passive_items_count_as_used_when_they_work(self):
        game = self.wired_game("1234567890")
        game.inventory = [catalog("safety_net"), catalog("vip_card")]
        game.draw()
        game.points = 10
        game.buy(catalog("time"))
        self.assertIn("use_safety_net", self.keys())
        self.assertIn("use_vip_card", self.keys())
        self.assertIn("use_time", self.keys())  # immediate items count when they take effect

    def test_combo_charm_counts_only_when_it_saves_the_combo(self):
        game = self.wired_game()
        game.inventory.append(catalog("combo_charm"))
        game.stack = [Item(1, "7"), Item(2, "+"), Item(3, "3")]
        game.submit("7+3")
        game.draw()
        game.stack = [Item(10, "9"), Item(11, "+"), Item(12, "1")]
        game.submit("9+1")  # one draw: a normal combo
        self.assertNotIn("use_combo_charm", self.keys())
        game.draw()
        game.draw()
        game.stack = [Item(20, "5"), Item(21, "+"), Item(22, "5")]
        game.submit("5+5")  # two draws: only the charm kept it
        self.assertIn("use_combo_charm", self.keys())

    def test_cheat_sheet_that_finds_nothing_is_not_used(self):
        game = self.wired_game("11")
        game.inventory.append(catalog("cheat_sheet"))
        game.activate_item(1)
        self.assertNotIn("use_cheat_sheet", self.keys())

    def play_overflow_shop(self, buy_key, inventory=()):
        game = self.wired_game("1234567890")
        game.inventory = list(inventory)
        game.points = 20
        output = io.StringIO()
        with patch("createn.Make10Game", return_value=game), patch("createn.tracker", self.tracker), \
             patch.object(game, "shop_offers", return_value=[catalog(buy_key)]), \
             patch.object(Make10Game, "check_clear"), \
             patch("createn.timed_input", side_effect=["1", "q"]), \
             patch("createn.SHOP_CHANCE", 1.0), patch("createn.time.sleep"), \
             patch("createn.find_ten_expression", return_value=None), redirect_stdout(output):
            game.listener = None
            play_one_game(Mock(), SessionOptions())
        return game, output.getvalue()

    def test_narrow_escape_with_a_bag_or_a_safety_net(self):
        for key in ("small_stack", "stack", "safety_net"):
            self.unlocked.clear()
            self.tracker.profile.unlocked.clear()
            game, output = self.play_overflow_shop(key)
            self.assertIn("narrow_escape", self.keys(), key)
        self.assertIn("セーフティーネットが発動", output)

    def test_no_escape_when_the_purchase_does_not_save_the_run(self):
        game, _ = self.play_overflow_shop("digit_draw")
        self.assertNotIn("narrow_escape", self.keys())

    def test_result_lists_achievements_of_this_game(self):
        game = self.overflow_game("1234567890" + "+")
        output = io.StringIO()
        with patch("createn.tracker", self.tracker), redirect_stdout(output):
            self.tracker.game_ended(game, "stack")
            report = createn.build_result_report(game, "stack", False, None)
            createn.print_result(dataclasses.replace(
                report, achievements=tuple(a.name for a in self.tracker.this_game)))
        self.assertIn("このゲームで解除した実績: 計算できない", output.getvalue())

    def test_achievement_list_from_the_menu(self):
        output = io.StringIO()
        with patch("createn.tracker", self.tracker), \
             patch("builtins.input", side_effect=["5", "", "8"]), redirect_stdout(output):
            start_menu(Mock(), SessionOptions())
        self.assertIn("実績 0/", output.getvalue())
        self.assertIn("首の皮一枚", output.getvalue())

    def test_tests_and_direct_play_record_nothing(self):
        self.assertIsInstance(createn.tracker, self.achievements.NullTracker)

    def test_main_records_into_the_given_profile_and_then_stops_recording(self):
        with patch("createn.GameAudio"), patch("createn.start_menu", return_value=False), \
             patch("createn.tutorial_offer_due", return_value=False), \
             patch("createn.time.sleep"), redirect_stdout(io.StringIO()):
            createn.main(profile_path=self.path)
        self.assertIsInstance(createn.tracker, self.achievements.NullTracker)

    def test_unleashed_item_from_a_surprise_box_counts_as_bought(self):
        game = self.wired_game()
        game.points = 500
        game.buy(catalog("unleashed_operator"))
        game.buy(catalog("surprise"))
        with patch.object(game.rng, "randrange", return_value=0):  # the rare unleashed_number roll
            game.activate_item(1)
        self.assertTrue(game.numbers_unleashed)
        self.tracker.cleared(game)
        self.assertIn("game_clear_hard", self.keys())
        self.assertNotIn("game_master", self.keys())  # the box itself was a purchase

    def test_surprise_from_a_surprise_box(self):
        game = self.wired_game()
        game.inventory.append(catalog("surprise"))
        with patch.object(game.rng, "randrange", return_value=500), \
             patch.object(game.rng, "choice", return_value=catalog("surprise")):
            game.activate_item(1)
        self.assertIn("coincidence", self.keys())
        self.assertEqual(self.tracker.by_key["coincidence"].name, "なんという偶然！")

    def draw_first_ten(self, game, symbols):
        with patch.object(game.rng, "choice", side_effect=list(symbols)), \
             patch.object(game.rng, "randrange", return_value=99):
            for _ in symbols:
                game.draw()

    def test_hopeless_when_a_bigger_stack_fills_up(self):
        self.tracker.prover = lambda items, hurry: createn.proves_no_ten(items)
        game = self.wired_game(limit=14)
        self.draw_first_ten(game, "2345678992")
        self.tracker.poll(game, wait=True)
        self.assertNotIn("hopeless", self.keys())  # ten cards, but room for four more
        self.draw_first_ten(game, "2299")
        self.tracker.poll(game, wait=True)
        self.assertIn("hopeless", self.keys())
        self.assertEqual(self.tracker.by_key["hopeless"].condition,
                         "10を作れる組み合わせが一つもないまま、スタックが満杯になる")

    def test_hopeless_first_ten_draws(self):
        self.tracker.prover = lambda items, hurry: createn.proves_no_ten(items)
        game = self.wired_game()
        self.draw_first_ten(game, "2345678992")
        self.tracker.poll(game, wait=True)
        self.assertIn("hopeless", self.keys())

    def test_not_hopeless_when_a_ten_was_possible(self):
        self.tracker.prover = lambda items, hurry: createn.proves_no_ten(items)
        game = self.wired_game()
        self.draw_first_ten(game, "2345678+92")
        self.tracker.poll(game, wait=True)
        self.assertNotIn("hopeless", self.keys())

    def test_hopeless_waits_for_a_slow_proof_at_game_end(self):
        import threading
        release = threading.Event()
        self.tracker.prover = lambda items, hurry: hurry.wait(2) and release.wait(2) or True
        game = self.wired_game()
        self.draw_first_ten(game, "2222222222")
        self.tracker.poll(game)  # still running: nothing yet
        self.assertNotIn("hopeless", self.keys())
        release.set()
        self.tracker.game_ended(game, "give_up")
        self.assertIn("hopeless", self.keys())

    def test_a_stack_that_never_fills_is_never_checked(self):
        calls = []
        self.tracker.prover = lambda items, hurry: calls.append(items) or True
        game = self.wired_game()
        self.draw_first_ten(game, "73")
        game.stack = [Item(1, "7"), Item(2, "+"), Item(3, "3")]
        game.submit("7+3")
        self.draw_first_ten(game, "22222222")
        self.tracker.game_ended(game, "give_up")
        self.assertEqual(calls, [])

    def test_proven_first_ten_skip_the_result_search(self):
        self.tracker.prover = lambda items, hurry: True
        game = self.wired_game()
        self.draw_first_ten(game, "2222+22222")
        game.stack.append(Item(999, "3"))
        game.game_over_drawn_item_id = 999
        self.tracker.game_ended(game, "stack")
        with patch("createn.tracker", self.tracker), patch("createn.find_ten_expression") as search:
            text = createn.result_trivia(game)
        search.assert_not_called()
        self.assertIn("見つかりませんでした", text)


class NoTenProofTests(unittest.TestCase):
    def stack(self, symbols):
        return [Item(i, symbol) for i, symbol in enumerate(symbols, 1)]

    def test_digits_only_need_a_one_and_a_zero_on_two_cards(self):
        self.assertTrue(createn.proves_no_ten(self.stack("2345678999")))
        self.assertFalse(createn.proves_no_ten(self.stack("2345678910")))
        self.assertTrue(createn.proves_no_ten([Item(1, WILD_NUMBER), Item(2, "5")]))
        self.assertFalse(createn.proves_no_ten([Item(1, WILD_NUMBER), Item(2, WILD_NUMBER)]))
        self.assertFalse(createn.proves_no_ten([Item(1, WILD_NUMBER), Item(2, "0")]))

    def test_mixed_stacks_use_the_search(self):
        self.assertFalse(createn.proves_no_ten(self.stack("9+1")))
        self.assertTrue(createn.proves_no_ten(self.stack("9999999+99")))

    def test_a_search_that_runs_out_of_time_proves_nothing(self):
        with patch("createn.find_ten_expression", side_effect=TimeoutError):
            self.assertFalse(createn.proves_no_ten(self.stack("38449/46*7")))

    def test_faster_search_keeps_finding_long_concatenations(self):
        self.assertEqual(ExpressionParser(find_ten_expression(self.stack("22-12"))).parse(), 10)
        self.assertIsNotNone(find_ten_expression(self.stack("1000000/100000")))


class FakeMci:
    """Stands in for mciSendStringW: records who sent what; sounds play for a few status checks."""

    def __init__(self, plays_for=3):
        import threading
        self.calls = []
        self.plays_for = plays_for
        self.checks = {}
        self.lock = threading.Lock()

    def __call__(self, command, buffer, size, callback):
        import threading
        with self.lock:
            self.calls.append((command, threading.current_thread().name))
            if command.startswith("status "):
                alias = command.split()[1]
                self.checks[alias] = self.checks.get(alias, 0) + 1
                buffer.value = "playing" if self.checks[alias] <= self.plays_for else "stopped"
        return 0


class AudioThreadTests(unittest.TestCase):
    def audio(self, plays_for=3):
        self.config = tempfile.TemporaryDirectory()
        audio = GameAudio(Path(self.config.name) / "config.json")
        audio._send = FakeMci(plays_for)
        audio._start_worker()
        return audio

    def tearDown(self):
        if hasattr(self, "config"):
            self.config.cleanup()

    def test_every_mci_call_comes_from_the_audio_thread(self):
        import threading
        audio = self.audio()
        threads = [threading.Thread(target=audio.effect, args=("draw.mp3",)) for _ in range(5)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        audio.music("createn.mp3")
        audio.set_volume("se", 40)
        audio.close()
        senders = {sender for _, sender in audio._send.calls}
        self.assertEqual(senders, {audio._worker.name})
        plays = [command for command, _ in audio._send.calls if command.startswith("play make10_effect_")]
        self.assertEqual(len(plays), 5)

    def test_wait_lasts_until_the_sound_stops_without_blocking_other_sounds(self):
        audio = self.audio(plays_for=4)
        with patch("createn.time.sleep"):
            audio.effect("10kansei_equal.mp3", wait=True)
        first = next(c for c, _ in audio._send.calls if c.startswith("play "))
        self.assertNotIn("wait", first)  # the audio thread itself never blocks
        alias = first.split()[1]
        self.assertEqual(audio._send.checks[alias], 5)  # polled until it reported "stopped"

    def test_without_windows_nothing_is_started(self):
        with temporary_config() as path, patch("createn.sys.platform", "darwin"):
            audio = GameAudio(path)
            self.assertIsNone(audio._worker)
            self.assertIsNone(audio._send)
            audio.music("createn.mp3")
            audio.effect("draw.mp3")
            audio.close()

    def test_intro_plays_once_then_the_loop_repeats(self):
        audio = self.audio(plays_for=3)
        audio.music_with_intro("Vision_intro.mp3", "Vision_loop.mp3")
        for _ in range(200):
            if any(c == "play make10_bgm repeat" for c, _ in audio._send.calls):
                break
            time.sleep(0.01)
        commands = [c for c, _ in audio._send.calls if not c.startswith("status")]
        self.assertTrue(commands.index('play make10_bgm_intro') < commands.index("play make10_bgm repeat"))
        self.assertIn("Vision_loop.mp3", next(c for c in commands if c.startswith("open") and "alias make10_bgm " in c + " "))
        self.assertIn("close make10_bgm_intro", commands[commands.index("play make10_bgm repeat"):])
        self.assertEqual({sender for _, sender in audio._send.calls}, {audio._worker.name})

    def test_new_music_during_the_intro_cancels_the_loop(self):
        audio = self.audio(plays_for=10 ** 6)  # the intro never ends by itself
        audio.music_with_intro("Vision_intro.mp3", "Vision_loop.mp3")
        time.sleep(0.05)
        audio.music("gameover.mp3", loop=False)
        audio._send.plays_for = 0  # now the old intro would look finished
        time.sleep(0.1)
        commands = [c for c, _ in audio._send.calls]
        self.assertNotIn("play make10_bgm repeat", commands)

    def test_bgm_volume_reaches_the_intro_while_it_plays(self):
        audio = self.audio(plays_for=10 ** 6)
        audio.music_with_intro("Vision_intro.mp3", "Vision_loop.mp3")
        audio.set_volume("bgm", 30)
        commands = [c for c, _ in audio._send.calls]
        self.assertIn("setaudio make10_bgm_intro volume to 300", commands)
        audio.close()


class AnnouncerTests(unittest.TestCase):
    def setUp(self):
        import achievements
        self.made = achievements.Achievement
        self.audio = Mock()
        self.shown = []
        self.presenter = createn.TerminalPresenter()
        self.presenter.achievement_unlocked = self.shown.append
        self.patch = patch("createn.presenter", self.presenter)
        self.patch.start()
        self.announcer = createn.AchievementAnnouncer(self.audio)

    def tearDown(self):
        self.patch.stop()

    def achievement(self, rarity="C", name="x"):
        return self.made(name, name, rarity, "")

    def sounds(self):
        return [call.args[0] for call in self.audio.effect.call_args_list]

    def test_one_unlock_shows_a_notice_and_plays_the_sound(self):
        with patch("createn.Path.exists", return_value=False):
            self.announcer.announce(self.achievement())
        self.assertEqual(len(self.shown), 1)
        self.assertEqual(self.sounds(), ["achieve.mp3"])

    def test_unlocks_close_together_play_the_sound_once(self):
        with patch("createn.Path.exists", return_value=False):
            for name in "abc":
                self.announcer.announce(self.achievement(name=name))
        self.assertEqual(len(self.shown), 3)
        self.assertEqual(self.sounds(), ["achieve.mp3"])

    def test_notices_wait_while_a_ten_is_announced(self):
        self.announcer.hold()
        self.announcer.announce(self.achievement("B", "b"))
        self.announcer.announce(self.achievement("SS", "ss"))
        self.assertEqual((self.shown, self.sounds()), ([], []))
        with patch("createn.Path.exists", side_effect=lambda: True):
            self.announcer.release()
        self.assertEqual([a.name for a in self.shown], ["b", "ss"])
        self.assertEqual(self.sounds(), ["achieve_SS.mp3"])  # the rarest one's sound, if present

    def test_rarity_specific_file_is_optional(self):
        with patch("createn.Path.exists", return_value=False):
            self.assertEqual(createn.achievement_sound("S"), "achieve.mp3")

    def test_play_loop_holds_notices_during_the_ten(self):
        game = Make10Game(rng=random.Random(0))
        game.stack = [Item(1, "7"), Item(2, "+"), Item(3, "3")]
        order = []
        self.announcer.hold = lambda: order.append("hold")
        self.announcer.release = lambda: order.append("release")
        with patch("createn.announcer", self.announcer), patch("createn.Make10Game", return_value=game), \
             patch("createn.timed_input", side_effect=["7+3", "q"]), \
             patch("createn.SHOP_CHANCE", 0.0), patch("createn.time.sleep"), \
             patch("createn.show_ten_completion", side_effect=lambda *a, **k: order.append("announce")), \
             patch("createn.find_ten_expression", return_value=None), redirect_stdout(io.StringIO()):
            play_one_game(Mock(), SessionOptions())
        self.assertEqual(order, ["hold", "announce", "release"])


def difficulty(key):
    return createn.DIFFICULTY_BY_KEY[key]


class DifficultyTests(unittest.TestCase):
    def test_hard_is_the_original_game(self):
        hard = difficulty("hard")
        self.assertEqual((hard.stack_limit, hard.thinking_time, hard.time_cap, hard.draw_bonus),
                         (10, createn.THINKING_TIME, createn.MAIN_TIME_CAP_START, createn.DRAW_TIME_BONUS))
        self.assertEqual((hard.shop_chance, hard.unleashed_price), (0.05, 100))
        self.assertEqual(Make10Game().difficulty.key, "hard")

    def test_dividing_by_zero_ends_the_game_on_every_difficulty(self):
        for d in createn.DIFFICULTIES:
            game = Make10Game(difficulty=d)
            game.stack = [Item(index, symbol) for index, symbol in enumerate("3/0+7", 1)]
            events = []
            game.listener = lambda event, data: events.append(event)
            with self.assertRaises(createn.DivisionByZeroError, msg=d.key):
                game.submit("3/0+7")
            self.assertIn("divided_by_zero", events, d.key)  # so fatal error unlocks on Easy too

    def test_fatal_error_unlocks_on_easy(self):
        import achievements
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        tracker = achievements.AchievementTracker(
            achievements.Profile.load(Path(folder.name) / "profile.json"), SHOP_CATALOG, createn.DIFFICULTIES)
        game = Make10Game(difficulty=difficulty("easy"))
        tracker.game_started(game)
        game.listener = lambda event, data: getattr(tracker, event)(game, data)
        game.stack = [Item(index, symbol) for index, symbol in enumerate("3/0+7", 1)]
        with self.assertRaises(FatalExpressionError):
            game.submit("3/0+7")
        self.assertTrue(tracker.is_unlocked("fatal_error"))

    def test_the_table_gets_harder_step_by_step(self):
        keys = [d.key for d in createn.DIFFICULTIES]
        self.assertEqual(keys, ["easy", "normal", "hard", "mathematics"])
        for easier, harder in zip(createn.DIFFICULTIES, createn.DIFFICULTIES[1:]):
            self.assertGreater(easier.stack_limit, harder.stack_limit)
            self.assertGreater(easier.thinking_time, harder.thinking_time)
            self.assertGreater(easier.time_cap, harder.time_cap)
            self.assertGreaterEqual(easier.shop_chance, harder.shop_chance)
            self.assertLessEqual(easier.unleashed_price, harder.unleashed_price)

    def test_a_game_is_set_up_from_its_difficulty(self):
        made = []
        real = createn.Make10Game

        def factory(*args, **kwargs):
            made.append(real(*args, **kwargs))
            return made[-1]
        with patch("createn.Make10Game", side_effect=factory), \
             patch("createn.timed_input", return_value="q") as ask, patch("createn.time.sleep"), \
             patch("createn.find_ten_expression", return_value=None), redirect_stdout(io.StringIO()):
            play_one_game(Mock(), SessionOptions(difficulty="easy"))
        game = made[0]
        self.assertEqual((game.limit, game.main_time_cap, game.draw_time_bonus), (14, 120, 8))
        first_wait = ask.call_args_list[0].args[1]
        self.assertGreater(first_wait, 40)  # 40 s to start with, plus the first draw's 8 s
        self.assertLessEqual(first_wait, 48.5)

    def test_operator_share_on_easy_and_normal(self):
        for key, share in (("easy", 0.33), ("normal", 0.33)):
            game = Make10Game(limit=10 ** 6, rng=random.Random(5), difficulty=difficulty(key))
            for _ in range(6000):
                game.draw()
            operators = sum(not item.symbol.isdigit() for item in game.stack) / len(game.stack)
            self.assertAlmostEqual(operators, share, delta=0.02)

    def test_mathematics_draws_special_operators(self):  # (算数ではなく数学！: +1P, as elsewhere, since 2026-12-21)
        game = Make10Game(limit=10 ** 6, rng=random.Random(2), difficulty=difficulty("mathematics"))
        for _ in range(400):
            game.draw()
        self.assertTrue({"^", "!", "√", "log", "'"} & {item.symbol for item in game.stack})
        game.stack = [Item(1, "3"), Item(2, "!"), Item(3, "+"), Item(4, "4")]
        game.submit("3!+4")
        self.assertIn(("算数ではなく数学！", 1), game.last_art_awards)

    def test_unleashed_items_cost_less_on_easier_difficulties(self):
        for key, price in (("easy", 50), ("normal", 75), ("hard", 100), ("mathematics", 100)):
            game = Make10Game(difficulty=difficulty(key))
            self.assertEqual(game.price_of(catalog("unleashed_number")), price)
        game = Make10Game(difficulty=difficulty("easy"))
        game.points = 50
        game.buy(catalog("unleashed_number"))
        self.assertEqual(game.points, 0)

    def test_shop_chance_and_the_subscription_cap_follow_the_difficulty(self):
        game = Make10Game(difficulty=difficulty("easy"))
        self.assertAlmostEqual(game.shop_chance, 0.10)
        self.assertAlmostEqual(Make10Game(difficulty=difficulty("normal")).shop_chance, 0.08)
        for _ in range(10):
            game.inventory.append(catalog("subscription"))
            game.activate_item(1)
        self.assertAlmostEqual(game.shop_chance, 0.30)

    def test_trivia_odds_are_worked_out_for_each_difficulty(self):
        game = Make10Game(difficulty=difficulty("easy"))
        game.first_ten_draws = list("2345678922")
        self.assertIn("約1.82%", createn.result_trivia(game))  # 0.67^10 on easy
        game = Make10Game()
        game.first_ten_draws = list("2345678922")
        self.assertIn("約3.46%", createn.result_trivia(game))

    def test_difficulty_is_chosen_after_start(self):
        options = SessionOptions()
        with patch("builtins.input", side_effect=["1", "1"]), redirect_stdout(io.StringIO()) as out:
            self.assertTrue(start_menu(Mock(), options))
        self.assertEqual(options.difficulty, "easy")
        self.assertIn("マスマティクス", out.getvalue())
        with patch("builtins.input", side_effect=["1", ""]), redirect_stdout(io.StringIO()):
            self.assertTrue(start_menu(Mock(), options))
        self.assertEqual(options.difficulty, "easy")  # Enter keeps the last choice
        with patch("builtins.input", side_effect=["1", "x", "q", "8"]), redirect_stdout(io.StringIO()):
            self.assertFalse(start_menu(Mock(), options))  # q goes back to the menu, 7 quits

    def test_hidden_commands_work_on_every_difficulty(self):
        options = SessionOptions()
        with patch("builtins.input", side_effect=["time", "4"]), redirect_stdout(io.StringIO()):
            self.assertTrue(start_menu(Mock(), options))
        self.assertEqual((options.unlimited_time, options.difficulty), (True, "mathematics"))

    def test_next_game_keeps_the_difficulty(self):
        options = SessionOptions(difficulty="normal")
        with patch("builtins.input", return_value=""):
            self.assertTrue(ask_continue(Mock(), options))
        self.assertEqual(options.difficulty, "normal")

    def test_result_names_the_difficulty(self):
        output = io.StringIO()
        with patch("createn.Make10Game", return_value=Make10Game(difficulty=difficulty("normal"))), \
             patch("createn.timed_input", return_value="q"), patch("createn.time.sleep"), \
             patch("createn.find_ten_expression", return_value=None), redirect_stdout(output):
            play_one_game(Mock(), SessionOptions(difficulty="normal"))
        self.assertIn("難易度: ノーマル", output.getvalue())

    def test_mathematics_plays_its_own_music_with_an_intro(self):
        audio = Mock()
        with patch("createn.Make10Game", return_value=Make10Game(difficulty=difficulty("mathematics"))), \
             patch("createn.timed_input", return_value="q"), patch("createn.time.sleep"), \
             patch("createn.find_ten_expression", return_value=None), redirect_stdout(io.StringIO()):
            play_one_game(audio, SessionOptions(difficulty="mathematics"))
        audio.music_with_intro.assert_called_once_with("Vision_intro.mp3", "Vision_loop.mp3")
        self.assertNotIn(("createn.mp3",), [call.args for call in audio.music.call_args_list])

    def test_other_difficulties_keep_the_usual_music(self):
        audio = Mock()
        with patch("createn.timed_input", return_value="q"), patch("createn.time.sleep"), \
             patch("createn.find_ten_expression", return_value=None), redirect_stdout(io.StringIO()):
            play_one_game(audio, SessionOptions(difficulty="easy"))
        audio.music.assert_any_call("createn.mp3")
        audio.music_with_intro.assert_not_called()


class RecordTests(unittest.TestCase):
    def setUp(self):
        import achievements
        self.achievements = achievements
        self.folder = tempfile.TemporaryDirectory()
        self.path = Path(self.folder.name) / "profile.json"
        self.unlocked = []
        self.tracker = achievements.AchievementTracker(
            achievements.Profile.load(self.path), SHOP_CATALOG, createn.DIFFICULTIES,
            notify=self.unlocked.append)

    def tearDown(self):
        self.folder.cleanup()

    def record(self, **values):
        base = {"time": "2026-11-20T10:00:00", "difficulty": "hard", "commands": [], "reason": "stack",
                "cleared": False, "score": 10, "makes": 2, "points": 3, "total": 5}
        base.update(values)
        return base

    def test_a_game_is_recorded_with_date_difficulty_and_result(self):
        game = Make10Game(difficulty=difficulty("normal"))
        game.score, game.make10_count, game.points, game.total_points_earned = 33, 7, 4, 12
        game.art_award_counts = {"コンボ！": 2, "プリミティブ！": 0}
        with patch("createn.tracker", self.tracker):
            entry = createn.make_record(game, "timeout", SessionOptions(unlimited_time=True))
        self.assertEqual((entry["difficulty"], entry["reason"], entry["score"], entry["makes"], entry["total"]),
                         ("normal", "timeout", 33, 7, 12))
        self.assertEqual((entry["commands"], entry["awards"]), (["time"], {"コンボ！": 2}))
        self.assertRegex(entry["time"], r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$")

    def test_personal_bests_per_difficulty_and_what_was_beaten(self):
        self.assertEqual(self.tracker.record_result(self.record(score=10)), [])  # the first one sets them
        self.assertEqual(self.tracker.record_result(self.record(score=20, makes=1)), ["ドロー回数"])
        self.assertEqual(self.tracker.profile.bests["hard"]["score"], 20)
        self.assertEqual(self.tracker.record_result(self.record(difficulty="easy", score=5)), [])
        self.assertEqual(set(self.tracker.profile.bests), {"hard", "easy"})

    def test_runs_with_hidden_commands_are_kept_but_never_bests(self):
        self.tracker.record_result(self.record(score=999, commands=["time"]))
        self.assertEqual(len(self.tracker.profile.history), 1)
        self.assertNotIn("hard", self.tracker.profile.bests)

    def test_history_keeps_the_latest_200_and_survives_a_restart(self):
        for score in range(205):
            self.tracker.record_result(self.record(score=score))
        again = self.achievements.Profile.load(self.path)
        self.assertEqual(len(again.history), 200)
        self.assertEqual(again.history[-1]["score"], 204)
        self.assertEqual(again.bests["hard"]["score"], 204)

    def test_record_page_from_the_menu(self):
        self.tracker.record_result(self.record(score=42, cleared=True, reason="clear"))
        output = io.StringIO()
        with patch("createn.tracker", self.tracker), \
             patch("builtins.input", side_effect=["6", "", "8"]), redirect_stdout(output):
            start_menu(Mock(), SessionOptions())
        text = output.getvalue()
        self.assertIn("自己ベスト", text)
        self.assertIn("ハード: ドロー42回", text)
        self.assertIn("2026-11-20 10:00  ハード  クリア", text)

    def test_new_best_is_shown_on_the_result(self):
        self.tracker.record_result(self.record(score=1, makes=0, total=0))
        game = Make10Game()
        output = io.StringIO()
        with patch("createn.tracker", self.tracker), patch("createn.Make10Game", return_value=game), \
             patch("createn.timed_input", side_effect=["", "q"]), patch("createn.time.sleep"), \
             patch("createn.SHOP_CHANCE", 0.0), \
             patch("createn.find_ten_expression", return_value=None), redirect_stdout(output):
            play_one_game(Mock(), SessionOptions())
        self.assertIn("自己ベスト更新！ ドロー回数", output.getvalue())

    def test_clear_achievements_per_difficulty(self):
        rarity = {a.key: a.rarity for a in self.tracker.achievements}
        self.assertEqual([rarity[f"game_clear_{k}"] for k in ("easy", "normal", "hard", "mathematics")],
                         ["B", "A", "S", "SS"])
        names = {a.key: a.name for a in self.tracker.achievements}
        self.assertEqual(names["game_clear_easy"], "ゲームクリア_イージー")
        for key in ("easy", "normal", "hard", "mathematics"):
            self.unlocked.clear()
            self.tracker.profile.unlocked.clear()
            game = Make10Game(difficulty=difficulty(key))
            self.tracker.game_started(game)
            self.tracker.purchased = ["unleashed_number", "unleashed_operator"]
            self.tracker.cleared(game)
            keys = [a.key for a in self.unlocked]
            self.assertIn(f"game_clear_{key}", keys)
            self.assertNotIn("game_master", keys)

    def test_minimalist_unlocks_at_fifty_points_on_hard_or_above(self):
        for key in ("easy", "normal", "hard", "mathematics"):
            with self.subTest(difficulty=key):
                self.tracker.profile.unlocked.clear()
                game = Make10Game(difficulty=difficulty(key))
                self.tracker.game_started(game)
                game.listener = lambda event, data: getattr(self.tracker, event)(game, data)
                game._add_stack_item("1")
                game._add_stack_item("0")
                game.total_points_earned = 45
                game.submit("10")
                self.assertLess(game.total_points_earned, 50)
                self.assertNotIn("game_master", self.tracker.profile.unlocked)
                game._add_stack_item("1")
                game._add_stack_item("0")
                game.submit("10")
                self.assertGreaterEqual(game.total_points_earned, 50)
                self.assertEqual("game_master" in self.tracker.profile.unlocked,
                                 key in ("hard", "mathematics"))

    def test_an_old_clear_becomes_the_hard_clear(self):
        self.path.write_text(json.dumps({"version": 1, "unlocked": {"game_clear": "2026-11-01T12:00:00"}}),
                             encoding="utf-8")
        profile = self.achievements.Profile.load(self.path)
        self.assertEqual(profile.unlocked, {"game_clear_hard": "2026-11-01T12:00:00"})

    def test_last_difficulty_is_remembered_between_launches(self):
        self.tracker.game_started(Make10Game(difficulty=difficulty("mathematics")))
        options_seen = []
        with patch("createn.GameAudio"), patch("createn.time.sleep"), \
             patch("createn.tutorial_offer_due", return_value=False), \
             patch("createn.start_menu", side_effect=lambda audio, options: options_seen.append(options.difficulty)
                   or False), redirect_stdout(io.StringIO()):
            createn.main(profile_path=self.path)
        self.assertEqual(options_seen, ["mathematics"])

    def test_statistics_add_up_over_every_game(self):
        self.tracker.record_result(self.record(score=10, makes=2, total=5, seconds=60,
                                               awards={"コンボ！": 2}, highlight="7+3",
                                               highlight_awards=["プリミティブ！"], highlight_consumed=3))
        self.tracker.record_result(self.record(score=30, makes=4, total=9, seconds=90, reason="timeout",
                                               awards={"コンボ！": 1, "ダイナミック！": 1}, highlight="(1+1)*5",
                                               highlight_awards=["演算たくさん！", "コンボ！"], highlight_consumed=5))
        stats = self.tracker.profile.stats
        self.assertEqual((stats["games"], stats["draws"], stats["makes"], stats["points"]), (2, 40, 6, 14))
        self.assertEqual(stats["awards"], {"コンボ！": 3, "ダイナミック！": 1})
        self.assertEqual(stats["reasons"], {"stack": 1, "timeout": 1})
        self.assertEqual(stats["by_difficulty"]["hard"]["max_draws"], 30)
        self.assertEqual(stats["best_formula"]["expression"], "(1+1)*5")
        self.assertEqual(stats["seconds"], 150)

    def test_statistics_survive_the_history_limit(self):
        for _ in range(250):
            self.tracker.record_result(self.record(score=2))
        again = self.achievements.Profile.load(self.path)
        self.assertEqual(len(again.history), 200)
        self.assertEqual(again.stats["games"], 250)
        self.assertEqual(again.stats["draws"], 500)

    def test_hidden_command_runs_count_in_totals_but_not_in_averages(self):
        self.tracker.record_result(self.record(score=99, commands=["time"], highlight="10",
                                               highlight_awards=["プリミティブ！"]))
        stats = self.tracker.profile.stats
        self.assertEqual(stats["draws"], 99)
        self.assertEqual(stats["by_difficulty"], {})
        self.assertIsNone(stats["best_formula"])

    def test_old_profiles_get_statistics_from_their_history(self):
        self.path.write_text(json.dumps({"version": 1, "history": [self.record(score=7), self.record(score=9)]}),
                             encoding="utf-8")
        profile = self.achievements.Profile.load(self.path)
        self.assertEqual((profile.stats["games"], profile.stats["draws"]), (2, 16))

    def test_old_art_award_titles_are_renamed_on_loading(self):
        old = self.record(awards={"+愛好家！": 2, "7，総出動！": 1, "コンボ！": 3},
                          highlight="7+7+7-7-7+3", highlight_awards=["+愛好家！", "7，総出動！"])
        stats = {**self.achievements.empty_stats(), "awards": {"+愛好家！": 2, "+収集家！": 1, "7，総出動！": 1},
                 "best_formula": {"expression": "x", "awards": ["√愛好家！", "3，総出動！"], "consumed": 1}}
        self.path.write_text(json.dumps({"version": 1, "history": [old], "stats": stats}), encoding="utf-8")
        profile = self.achievements.Profile.load(self.path)
        entry = profile.history[0]
        self.assertEqual(entry["awards"], {"+収集家！": 2, "7愛好家！": 1, "コンボ！": 3})
        self.assertEqual(entry["highlight_awards"], ["+収集家！", "7愛好家！"])
        self.assertEqual(profile.stats["awards"], {"+収集家！": 3, "7愛好家！": 1})
        self.assertEqual(profile.stats["best_formula"]["awards"], ["√収集家！", "3愛好家！"])
        # Loading again changes nothing: a digit's 愛好家！ is the new name.
        self.assertEqual(self.achievements.renamed_award("7愛好家！"), "7愛好家！")
        self.assertEqual(self.achievements.renamed_award("+収集家！"), "+収集家！")

    def test_record_page_shows_the_statistics(self):
        self.tracker.profile.plays = 3
        self.tracker.profile.items_used = {"breaker": 4, "time": 1}
        self.tracker.record_result(self.record(score=12, makes=3, seconds=125, awards={"コンボ！": 2},
                                               highlight="2*5", highlight_awards=["プリミティブ！", "コンボ！"],
                                               highlight_consumed=3))
        output = io.StringIO()
        with patch("createn.tracker", self.tracker), \
             patch("builtins.input", side_effect=["6", "", "8"]), redirect_stdout(output):
            start_menu(Mock(), SessionOptions())
        text = output.getvalue()
        for expected in ("合計プレイ回数 3回", "合計プレイ時間 2分5秒", "平均ドロー12.0回", "コンボ！ 2",
                         "2*5 = 10", "ブレイカー 4回", "終わり方"):
            self.assertIn(expected, text)



class RewardAndNewAchievementTests(unittest.TestCase):
    def setUp(self):
        import achievements
        self.achievements = achievements
        self.folder = tempfile.TemporaryDirectory()
        self.path = Path(self.folder.name) / "profile.json"
        self.unlocked = []
        self.tracker = achievements.AchievementTracker(
            achievements.Profile.load(self.path), SHOP_CATALOG, createn.DIFFICULTIES,
            notify=self.unlocked.append)

    def tearDown(self):
        self.folder.cleanup()

    def keys(self):
        return [a.key for a in self.unlocked]

    def wired(self, symbols="", key="hard"):
        game = Make10Game(limit=10 ** 4, rng=random.Random(0), difficulty=difficulty(key))
        game.stack = [Item(i, symbol) for i, symbol in enumerate(symbols, 1)]
        game._next_id = 900
        self.tracker.game_started(game)
        game.listener = lambda event, data: getattr(self.tracker, event)(game, data)
        return game

    def make(self, expression, symbols=None):
        game = self.wired(symbols or expression)
        game.submit(expression)
        return game

    def test_five_with_three_bangs(self):
        self.make("5!!!*1", "5!!!*1")  # 5!!! inside a longer formula does not count
        self.assertNotIn("surprise_ten", self.keys())
        self.make("5!!!")
        self.assertIn("surprise_ten", self.keys())
        entry = self.tracker.by_key["surprise_ten"]
        self.assertEqual((entry.name, entry.rarity, entry.hidden), ("びっくりするほど5", "A", True))

    def test_zero_to_the_zero(self):
        for formula in ("10^0*10", "0^0!+10", "10^0+9"):  # 10^0, and 0^(0!) = 0^1, are not 0^0
            self.make(formula)
        self.assertNotIn("zero_power_zero", self.keys())
        self.make("(0)^(0)+9")
        self.assertIn("zero_power_zero", self.keys())
        entry = self.tracker.by_key["zero_power_zero"]
        self.assertEqual((entry.name, entry.rarity, entry.hidden), ("そうさせてもらってます", "A", False))

    def test_new_formula_achievements(self):
        problem = next(p for p in createn.QUIZ_PROBLEMS if p.unlock == "flower_colors")
        self.make(problem.answer, problem.symbols)
        self.assertTrue({"operator_feast", "flower_colors", "stock_sweep"} <= set(self.keys()))
        game = self.wired("101010")
        game.make10_count = 97
        for _ in range(3):
            game.submit("10")
        self.assertTrue({"literal_ten", "copy_paste", "make100"} <= set(self.keys()))

    def test_three_all_clears_can_include_a_breaker(self):
        game = self.wired("10")
        game.submit("10")
        game._add_stack_item("3")
        game.inventory = [catalog("breaker")]
        game.activate_item(1)
        self.assertNotIn("triple_parfait", self.keys())
        game._add_stack_item("1")
        game._add_stack_item("0")
        game.submit("10")
        self.assertIn("triple_parfait", self.keys())

    def test_shop_reentry_with_at_most_one_draw(self):
        game = self.wired()
        self.tracker.shop_opened(game, [])
        game.score += 2
        self.tracker.shop_opened(game, [])
        self.assertNotIn("forgot_purchase", self.keys())
        game.score += 1
        self.tracker.shop_opened(game, [])
        self.assertIn("forgot_purchase", self.keys())

    def test_negative_power_of_zero_is_a_division_by_zero_too(self):
        game = self.wired("0^-1")
        with self.assertRaises(createn.DivisionByZeroError):
            game.submit("0^-1")
        self.assertIn("fatal_error", self.keys())
        game = self.wired("2/3-3", key="easy")
        with self.assertRaises(createn.ExpressionError):
            game.submit("2/(3-3)")
        self.assertIn("fatal_error", self.keys())

    def test_exchange_tracks_discarded_item_and_preserves_other_vip_charges(self):
        game = self.wired()
        game.inventory = [catalog(k) for k in ("vip_card", "safety_net", "vip_card")]
        game.vip_charges = [1, 2]
        game.buy(catalog("power_operator"), 1)
        self.assertEqual(game.vip_uses_left(), [2])
        game.buy(catalog("factorial_operator"), 2)
        self.assertTrue({"early_cancel", "no_responsibility"} <= set(self.keys()))

    def test_item_overflow_only_unlocks_if_safety_net_does_not_save_run(self):
        game = self.wired("12")
        game.limit = 2
        game.inventory = [catalog("safety_net"), catalog("power_operator")]
        game.activate_item(2)
        self.assertEqual(game.inventory, [])
        self.assertNotIn("pushed_out", self.keys())
        game = self.wired("12")
        game.limit = 2
        game.inventory = [catalog("power_operator")]
        game.activate_item(1)
        self.assertIn("pushed_out", self.keys())

    def test_clear_history_shows_clear_draw_separately_from_final_draws(self):
        text = createn.format_record({"cleared": True, "clear_score": 99, "score": 120})
        self.assertIn("99ドロー目でクリア", text)
        self.assertIn("ドロー120回", text)

    def test_minimalist_is_the_new_name(self):
        names = {a.key: a.name for a in self.tracker.achievements}
        self.assertEqual(names["game_master"], "ミニマリスト")

    def test_formula_achievements(self):
        cases = [("3!+4", "math_user", False), ("3!+r16", "math_user", True),
                 ("4!!+2", "math_user", False),          # two marks, but only one kind
                 ("10000/1000", "super_dynamic", True), ("1000/100", "super_dynamic", False),
                 ("1+2+3+4", "minor", True), ("1+2+3+4+0", "minor", True), ("1+2+3+4*5/5", "minor", False),
                 ("6-9+6+7", "major", True), ("5+5+5-5", "major", True),
                 ("2+4+(6-2)", "even_bet", True), ("2+4+4+0", "even_bet", True),
                 ("1+3+5+1", "odd_bet", True), ("7+3", "odd_bet", False)]
        for expression, key, expected in cases:
            self.unlocked.clear()
            self.tracker.profile.unlocked.clear()
            self.make(expression, expression.replace("r", "√"))
            self.assertEqual(key in self.keys(), expected, expression)

    def test_five_combos(self):
        game = self.wired()
        for _ in range(5):
            game.stack = [Item(game._next_id, "7"), Item(game._next_id + 1, "+"), Item(game._next_id + 2, "3")]
            game._next_id += 3
            game.submit("7+3")
        self.assertEqual(game.combo_count, 5)
        self.assertIn("fighter", self.keys())

    def test_discarding_an_item_to_buy(self):
        game = self.wired()
        game.points = 10
        game.inventory = [catalog("digit_draw"), catalog("operator_draw"), catalog("breaker")]
        game.buy(catalog("time_draw") if any(i.key == "time_draw" for i in SHOP_CATALOG) else catalog("scratch"),
                 replace_position=2)
        self.assertIn("heartbreak", self.keys())

    def test_amplifier_overdose(self):
        game = self.wired()
        game.inventory = [catalog("double"), catalog("double")]
        game.activate_item(1)
        self.assertNotIn("overdose", self.keys())
        game.activate_item(1)
        self.assertIn("overdose", self.keys())

    def test_inflation_when_nothing_is_affordable(self):
        game = self.wired()
        game.points = 1
        self.tracker.shop_opened(game, [catalog("breaker"), catalog("vip_card")])
        self.assertIn("inflation", self.keys())
        self.unlocked.clear()
        self.tracker.profile.unlocked.clear()
        self.tracker.shop_opened(game, [catalog("breaker"), catalog("power_operator")])  # 0P is affordable
        self.assertNotIn("inflation", self.keys())

    def test_the_shop_reports_its_offers(self):
        game = Make10Game()
        with patch("createn.tracker") as tracker, patch("createn.timed_input", return_value=""), \
             redirect_stdout(io.StringIO()):
            createn.run_shop(game, Mock())
        tracker.shop_opened.assert_called_once()

    def clear(self, key="hard", score=100, extra_purchases=0):
        game = self.wired(key=key)
        game.points = 10 ** 4
        for _ in range(extra_purchases):
            game.buy(catalog("power_operator"))
            game.inventory.clear()
        game.score = score
        game.buy(catalog("unleashed_number"))
        game.buy(catalog("unleashed_operator"))
        self.tracker.cleared(game)
        return game

    def test_speed_clear_on_hard_or_above(self):
        self.clear("hard", score=300)
        self.assertIn("speed_clear", self.keys())
        self.unlocked.clear()
        self.tracker.profile.unlocked.clear()
        self.clear("normal", score=50)
        self.assertNotIn("speed_clear", self.keys())
        self.clear("mathematics", score=301)
        self.assertNotIn("speed_clear", self.keys())

    def test_maximalist(self):
        self.clear(extra_purchases=47)  # 47 + the two unleashed = 49
        self.assertNotIn("maximalist", self.keys())
        self.clear(extra_purchases=48)
        self.assertIn("maximalist", self.keys())

    def test_mathematics_opens_with_the_hard_clear(self):
        options = SessionOptions()
        with patch("createn.tracker", self.tracker), \
             patch("builtins.input", side_effect=["1", "4", "q", "8"]), redirect_stdout(io.StringIO()) as out:
            self.assertFalse(start_menu(Mock(), options))
        self.assertIn("ハードをクリアすると解禁", out.getvalue())
        self.assertNotEqual(options.difficulty, "mathematics")
        self.clear("hard")
        self.assertIn("game_clear_hard", self.keys())
        self.assertEqual(next(a for a in self.unlocked if a.key == "game_clear_hard").reward,
                         f"{self.achievements.MATHEMATICS_REWARD}／{self.achievements.QUIZ_REWARD}")
        with patch("createn.tracker", self.tracker), \
             patch("builtins.input", side_effect=["1", "4"]), redirect_stdout(io.StringIO()):
            self.assertTrue(start_menu(Mock(), options))
        self.assertEqual(options.difficulty, "mathematics")

    def test_a_locked_last_difficulty_falls_back_to_hard(self):
        options = SessionOptions(difficulty="mathematics")
        with patch("createn.tracker", self.tracker), \
             patch("builtins.input", side_effect=["1", ""]), redirect_stdout(io.StringIO()):
            self.assertTrue(start_menu(Mock(), options))
        self.assertEqual(options.difficulty, "hard")

    def test_rewards_are_shown_in_the_list_and_on_unlocking(self):
        output = io.StringIO()
        with redirect_stdout(output):
            createn.TerminalPresenter().achievement_unlocked(self.tracker.by_key["game_clear_hard"])
        self.assertIn("報酬：難易度「マスマティクス」が解禁される", output.getvalue())

    def test_hidden_achievements_show_a_hint_until_unlocked(self):
        hidden = [a for a in self.tracker.achievements if a.hidden]
        self.assertEqual([a.key for a in hidden], ["prepared", "arbitrary_code", "surprise_ten"])
        prepared = self.tracker.by_key["prepared"]
        self.assertEqual((prepared.name, prepared.rarity), ("せっかく準備したんだから", "B"))
        shown = dict((a.key, a) for a, _ in self.tracker.rows())["prepared"]
        self.assertEqual(shown.condition, "ヒント：ルール説明をよく読んでください")
        unlocked = []
        self.tracker.notify = unlocked.append
        self.tracker.unlock("prepared")
        self.assertIn("ここをクリックすると実績を獲得できます", unlocked[0].condition)  # the notice tells all
        shown = dict((a.key, a) for a, _ in self.tracker.rows())["prepared"]
        self.assertEqual(shown.condition, prepared.condition)

    def test_hidden_achievements_have_their_own_tab(self):
        rows = self.tracker.rows()
        normal = createn.achievement_view(rows, tab="normal")
        hidden = createn.achievement_view(rows, tab="hidden")
        self.assertEqual(len(normal) + len(hidden), len(rows))
        self.assertTrue(all(a.hidden for a, _ in hidden) and not any(a.hidden for a, _ in normal))
        output = io.StringIO()
        with patch("createn.tracker", self.tracker), patch("builtins.input", side_effect=["h", "n", ""]), \
             redirect_stdout(output):
            self.assertTrue(createn.browse_achievements())
        text = output.getvalue()
        self.assertIn(f"──────── 隠し実績 0/{len(hidden)} ────────", text)
        self.assertIn("せっかく準備したんだから　ヒント：ルール説明をよく読んでください", text)
        self.assertIn(f"──────── 実績 0/{len(normal)} ────────", text)
        self.assertNotIn("「ここをクリック", text)  # the condition stays secret

    def test_menus_unlock_even_after_a_hidden_command_game(self):
        self.tracker.suppressed = True  # the last game used a hidden command
        self.tracker.unlock_outside_game("prepared")
        self.assertTrue(self.tracker.is_unlocked("prepared"))
        self.assertTrue(self.tracker.suppressed)  # still in force for that game's own unlocks

    def test_sorting_and_filtering_the_list(self):
        self.tracker.unlock("inflation")
        rows = self.tracker.rows()
        up = createn.achievement_view(rows, "rarity_up")
        down = createn.achievement_view(rows, "rarity_down")
        order = self.achievements.RARITIES
        self.assertEqual([order.index(a.rarity) for a, _ in up], sorted(order.index(a.rarity) for a, _ in rows))
        self.assertEqual(down[0][0].rarity, "SS")
        self.assertEqual([a.key for a, _ in createn.achievement_view(rows, show="done")], ["inflation"])
        self.assertNotIn("inflation", [a.key for a, _ in createn.achievement_view(rows, show="todo")])

    def test_browsing_the_list_from_the_menu(self):
        self.tracker.unlock("inflation")
        output = io.StringIO()
        with patch("createn.tracker", self.tracker), \
             patch("builtins.input", side_effect=["5", "3", "d", "zz", "", "8"]), redirect_stdout(output):
            start_menu(Mock(), SessionOptions())
        pages = output.getvalue().split("──────── 実績")
        self.assertIn("【SS】", pages[2].splitlines()[1])          # after 3: rarest first
        self.assertEqual(pages[3].count("★ 【"), 1)                # after d: only the unlocked one
        self.assertIn("n / h（タブ）、1〜3（並び）、a / d / u（表示）", output.getvalue())


class MultifactorialTests(unittest.TestCase):
    def test_marks_in_a_row_make_a_multifactorial(self):
        cases = {"3!": 6, "3!!": 3, "5!!": 15, "6!!": 48, "7!!!": 28, "0!!": 1, "1!!!": 1, "9!!!!": 45,
                 "(3!)!": 720, "4!!+2": 10, "5!!-5": 10}
        for expression, value in cases.items():
            self.assertEqual(ExpressionParser(expression).parse(), value, expression)

    def test_each_mark_is_a_card(self):
        game = Make10Game(rng=random.Random(0))
        game.stack = [Item(1, "4"), Item(2, "!"), Item(3, "!"), Item(4, "+"), Item(5, "2")]
        game.submit("4!!+2")
        self.assertEqual(game.stack, [])
        game.stack = [Item(6, "4"), Item(7, "!"), Item(8, "+"), Item(9, "2")]
        with self.assertRaisesRegex(ExpressionError, "足りません"):
            game.submit("4!!+2")

    def test_the_solver_brackets_repeated_factorials(self):
        expression = find_ten_expression([Item(1, "3"), Item(2, "!"), Item(3, "!"), Item(4, "/"),
                                          Item(5, "7"), Item(6, "2")], time_limit=3)
        if expression is not None:
            self.assertNotIn("!!", expression)
            self.assertEqual(ExpressionParser(expression).parse(), 10)



class QuizTests(unittest.TestCase):
    def setUp(self):
        import achievements
        self.achievements = achievements
        self.folder = tempfile.TemporaryDirectory()
        self.tracker = achievements.AchievementTracker(
            achievements.Profile.load(Path(self.folder.name) / "profile.json"), SHOP_CATALOG, createn.DIFFICULTIES)
        self.audio = Mock()

    def tearDown(self):
        self.folder.cleanup()

    def play(self, answers, problem=None):
        problem = problem or next(p for p in createn.QUIZ_PROBLEMS if p.key == "q1")
        output = io.StringIO()
        with patch("createn.tracker", self.tracker), patch("createn.time.sleep"), \
             patch("createn.timed_input", side_effect=answers), patch("builtins.input", return_value=""), \
             redirect_stdout(output):
            createn.run_quiz(self.audio, problem)
        return output.getvalue()

    def test_every_problem_is_solved_by_its_answer_with_all_its_cards(self):
        for problem in createn.QUIZ_PROBLEMS:
            game = Make10Game(limit=99)
            game.stack = [Item(i, s) for i, s in enumerate(problem.symbols, 1)]
            game._next_id = 100
            value, used = game.submit(problem.answer, require_all=True)
            self.assertEqual((value, len(used)), (10, len(problem.symbols)), problem.title)

    def test_problems_are_linked_to_achievements_and_ordered_by_rank(self):
        order = self.achievements.RARITIES
        ranks = [order.index(p.rarity) for p in createn.QUIZ_PROBLEMS]
        self.assertEqual(ranks, sorted(ranks))
        keys = {a.key for a in self.tracker.achievements}
        for problem in createn.QUIZ_PROBLEMS:
            self.assertIn(problem.unlock, keys)
            self.assertEqual(problem.title, self.tracker.by_key[problem.unlock].name)
        self.assertEqual(len({p.key for p in createn.QUIZ_PROBLEMS}), len(createn.QUIZ_PROBLEMS))

    def test_the_draft_problem_now_waits_for_the_hard_clear(self):
        draft = next(p for p in createn.QUIZ_PROBLEMS if p.key == "q1")
        self.assertEqual((draft.symbols, draft.unlock), (("2", "6", "log", "/", "2", "5", "1", "/"), "game_clear_hard"))
        with patch("createn.tracker", self.tracker):
            self.assertFalse(createn.quiz_problem_open(draft))
            self.tracker.unlock("game_clear_hard")
            self.assertTrue(createn.quiz_problem_open(draft))

    def test_problems_with_wild_operators_accept_any_operator_choice(self):
        minor = next(p for p in createn.QUIZ_PROBLEMS if p.unlock == "minor")
        game = Make10Game(limit=99)
        game.stack = [Item(i, s) for i, s in enumerate(minor.symbols, 1)]
        game.submit("4!/4+r(4*4)", require_all=True)
        self.assertEqual(game.stack, [])

    def test_wrong_answers_are_retried_and_the_right_one_clears(self):
        with patch("createn.first_present", side_effect=lambda *names: names[0]):
            text = self.play(["5/(1/2)", "log2_16/5/2", "(2/log6_1)/25", "(5/log16_2)/2"])
        self.assertIn("すべてのカードを使ってください（あと3枚）", text)   # 5/(1/2) leaves 2, 6 and log
        self.assertIn("計算結果は 2/5", text)                            # every card, but not 10
        self.assertIn("正解！ ゲームクリア_ハードクリア！", text)
        self.assertIn("q1", self.tracker.profile.quiz_solved)
        sounds = [call.args[0] for call in self.audio.effect.call_args_list]
        self.assertEqual(sounds.count("error.mp3"), 3)
        self.assertEqual(sounds[-1], "quiz_clear.mp3")
        self.audio.music_with_intro.assert_called_once_with("microbot_intro.mp3", "microbot_loop.mp3")
        self.audio.stop_music.assert_called_once()

    def test_dividing_by_zero_is_just_a_wrong_answer(self):
        text = self.play(["(2/log6_1)/25", "q"])  # log6_1 = 0
        self.assertIn("不正解: 0で割ろうとしました", text)
        self.audio.music.assert_called_with("gameover.mp3", loop=False)  # only the give-up ended it

    def test_give_up_ends_with_the_usual_game_over_music(self):
        text = self.play(["q"])
        self.assertIn("ギブアップ", text)
        self.audio.music.assert_called_with("gameover.mp3", loop=False)
        self.assertEqual(self.tracker.profile.quiz_solved, {})

    def test_no_clear_sound_file_means_no_sound(self):
        with patch("createn.first_present", return_value=None):
            self.play(["(5/log16_2)/2"])
        self.assertNotIn("quiz_clear.mp3", {call.args[0] for call in self.audio.effect.call_args_list})

    def test_the_failed_formula_can_be_recalled(self):
        with patch("createn.tracker", self.tracker), patch("createn.time.sleep"), \
             patch("createn.timed_input", side_effect=["5/(1/2)", "q"]) as ask, patch("builtins.input", return_value=""), \
             redirect_stdout(io.StringIO()):
            createn.run_quiz(self.audio, next(p for p in createn.QUIZ_PROBLEMS if p.key == "q1"))
        self.assertEqual(ask.call_args_list[1].args[2], "5/(1/2)")
        self.assertIsNone(ask.call_args_list[1].args[1])  # no time limit

    def test_quiz_list_from_the_main_menu(self):
        total = len(createn.QUIZ_PROBLEMS)
        output = io.StringIO()
        with patch("createn.tracker", self.tracker), patch("createn.time.sleep"), \
             patch("builtins.input", side_effect=["2", "", "q", "8"]), redirect_stdout(output):
            self.assertFalse(start_menu(self.audio, SessionOptions()))
        self.assertIn("解禁されている問題はまだありません", output.getvalue())
        self.assertIn("？？？　（実績「累乗演算子 ^を使おう！」で解禁）", output.getvalue())
        self.tracker.unlock("use_power_operator")
        output = io.StringIO()
        with patch("createn.tracker", self.tracker), patch("createn.time.sleep"), \
             patch("builtins.input", side_effect=["2", "", "", "q", "8"]), \
             patch("createn.timed_input", side_effect=["3^2+9^0"]), redirect_stdout(output):
            self.assertFalse(start_menu(self.audio, SessionOptions()))
        text = output.getvalue()
        self.assertIn(f"一問一答（0/{total}問 正解）", text)
        self.assertIn(f"一問一答（1/{total}問 正解）", text)   # back on the list, now solved
        self.assertIn("✓  1. 【C】累乗演算子 ^を使おう！", text)

    def test_locked_problems_wait_for_their_achievement(self):
        locked = createn.QuizProblem("qx", "テスト問題", ("7", "+", "3"), unlock="inflation")
        with patch("createn.QUIZ_PROBLEMS", (createn.QUIZ_PROBLEMS[0], locked)), patch("createn.tracker", self.tracker):
            self.assertFalse(createn.quiz_problem_open(locked))
            self.tracker.unlock("inflation")
            self.assertTrue(createn.quiz_problem_open(locked))

    def test_quiz_progress_is_saved(self):
        self.tracker.quiz_solved("q1")
        again = self.achievements.Profile.load(self.tracker.profile.path)
        self.assertIn("q1", again.quiz_solved)


class ClearSoundTests(unittest.TestCase):
    def test_first_present_picks_the_first_existing_file(self):
        with tempfile.TemporaryDirectory() as folder:
            Path(folder, "audio").mkdir()
            Path(folder, "audio", "b.mp3").write_text("")
            with patch("createn.__file__", str(Path(folder) / "createn.py")):
                self.assertEqual(createn.first_present("a.mp3", "b.mp3", "c.mp3"), "b.mp3")
                self.assertIsNone(createn.first_present("a.mp3"))

    def test_the_quiz_clear_sound(self):
        self.assertEqual(createn.QUIZ_CLEAR_SOUNDS, ("quiz_clear.mp3",))

    def clear_music_for(self, key, present):
        """Clear at once (both unleashed from the start) and end there; return the music played."""
        audio = Mock()
        with patch("builtins.input", return_value="n"), patch("createn.time.sleep"), \
             patch("createn.first_present", side_effect=lambda *names: next((n for n in names if n in present), None)), \
             redirect_stdout(io.StringIO()):
            createn.play_one_game(audio, SessionOptions(difficulty=key, wild_numbers=True, wild_operators=True))
        return [call.args[0] for call in audio.music.call_args_list]

    def test_mathematics_clears_to_its_own_music(self):
        played = self.clear_music_for("mathematics", {"clear_mathmatics.mp3", "clear.mp3"})
        self.assertEqual(played[-1], "clear_mathmatics.mp3")
        played = self.clear_music_for("mathematics", {"clear_mathematics.mp3", "clear.mp3"})
        self.assertEqual(played[-1], "clear_mathematics.mp3")
        played = self.clear_music_for("mathematics", {"clear.mp3"})
        self.assertEqual(played[-1], "clear.mp3")

    def test_other_difficulties_keep_clear_mp3(self):
        played = self.clear_music_for("hard", {"clear_mathmatics.mp3", "clear.mp3"})
        self.assertEqual(played[-1], "clear.mp3")


class MathematicsProblemTests(unittest.TestCase):
    def test_the_mathematics_problem(self):
        problem = next(p for p in createn.QUIZ_PROBLEMS if p.unlock == "game_clear_mathematics")
        self.assertEqual(problem.symbols, ("3", "5", "!", "!", "!", "!", "^", "'"))
        self.assertEqual((problem.rarity, problem.answer), ("SS", "5!!!^(3')!"))
        self.assertIs(createn.QUIZ_PROBLEMS[-1], problem)  # the last and hardest

    def test_spending_every_mark_on_the_five_does_not_work(self):
        cards = ("3", "5", "!", "!", "!", "!", "^", "'")
        for wrong in ("5!!!!^(3')", "5^((3')!!!!)", "5!!^(3'!!)"):
            game = Make10Game(limit=99)
            game.stack = [Item(i, s) for i, s in enumerate(cards, 1)]
            try:
                value, _ = game.submit(wrong, require_all=True)
            except ExpressionError:
                continue
            self.fail(f"{wrong} should not make 10")

    def test_the_answer_also_works_without_brackets(self):
        game = Make10Game(limit=99)
        game.stack = [Item(i, s) for i, s in enumerate(("3", "5", "!", "!", "!", "!", "^", "'"), 1)]
        self.assertEqual(game.submit("5!!!^3'!", require_all=True)[0], 10)  # 3'! is (3')!



class BalanceChangeTests(unittest.TestCase):
    def setUp(self):
        import achievements
        self.folder = tempfile.TemporaryDirectory()
        self.unlocked = []
        self.tracker = achievements.AchievementTracker(
            achievements.Profile.load(Path(self.folder.name) / "profile.json"), SHOP_CATALOG, createn.DIFFICULTIES,
            notify=self.unlocked.append)

    def tearDown(self):
        self.folder.cleanup()

    def wired(self):
        game = Make10Game(rng=random.Random(0))
        self.tracker.game_started(game)
        game.listener = lambda event, data: getattr(self.tracker, event)(game, data)
        return game

    def test_prices(self):
        prices = {item.key: item.price for item in SHOP_CATALOG}
        self.assertEqual((prices["double"], prices["safety_net"], prices["scratch"], prices["subscription"]),
                         (6, 7, 2, 5))
        self.assertEqual((prices["small_stack"], prices["stack"]), (3, 6))  # the small bag stays dear on purpose

    def test_every_combo_charm_adds_a_draw(self):
        game = Make10Game()
        self.assertEqual(game.combo_window, 2)
        game.inventory = [catalog("combo_charm")]
        self.assertEqual(game.combo_window, 3)
        game.inventory = [catalog("combo_charm"), catalog("combo_charm")]
        self.assertEqual(game.combo_window, 4)

    def test_two_charms_keep_a_combo_through_three_draws(self):
        game = self.wired()
        game.inventory = [catalog("combo_charm"), catalog("combo_charm")]
        game.stack = [Item(1, "7"), Item(2, "+"), Item(3, "3")]
        game.submit("7+3")
        for _ in range(3):
            game.draw()
        game.stack = [Item(50, "9"), Item(51, "+"), Item(52, "1")]
        game.submit("9+1")
        self.assertIn(("コンボ！", 1), game.last_art_awards)
        self.assertIn("use_combo_charm", [a.key for a in self.unlocked])

    def test_the_badge_counts_every_charm(self):
        game = Make10Game()
        game.inventory = [catalog("combo_charm")] * 3
        self.assertEqual(game.combo_window, 5)

    def test_achievement_names_and_ranks(self):
        by_key = {a.key: a for a in self.tracker.achievements}
        self.assertEqual((by_key["fighter"].rarity,), ("S",))
        self.assertEqual((by_key["maximalist"].name, by_key["maximalist"].rarity), ("備えあれば患いなし", "S"))
        self.assertEqual((by_key["passive_full"].name, by_key["passive_full"].rarity), ("マキシマリスト", "B"))

    def test_maximalist_fills_every_slot_with_passive_items(self):
        game = self.wired()
        game.points = 100
        game.buy(catalog("combo_charm"))
        game.buy(catalog("safety_net"))
        self.assertNotIn("passive_full", [a.key for a in self.unlocked])
        game.buy(catalog("vip_card"))  # the third slot: full, all passive
        self.assertIn("passive_full", [a.key for a in self.unlocked])

    def test_one_usable_item_spoils_it(self):
        game = self.wired()
        game.points = 100
        for key in ("combo_charm", "safety_net", "breaker"):
            game.buy(catalog(key))
        self.assertNotIn("passive_full", [a.key for a in self.unlocked])

    def test_vip_card_is_a_passive_item(self):
        self.assertIn("vip_card", createn.PASSIVE_ITEM_KEYS)
        self.assertTrue(catalog("vip_card").description.startswith("パッシブ"))


class MinusRuleTests(unittest.TestCase):
    def test_two_minus_signs_only_right_after_a_number(self):
        for expression in ("2+8*--1", "--5+15", "(--3)+7", "2*--5"):
            with self.assertRaisesRegex(ExpressionError, "数の直後だけ"):
                ExpressionParser(expression).parse()

    def test_what_stays_allowed(self):
        cases = {"4--6": 10, "9--1": 10, "2*-3": -6, "-5+15": 10, "2+8*-(-1)": 10, "-(-3)*-(-3)+1": 10,
                 "(4)--6": 10, "3!--4": 10}
        for expression, value in cases.items():
            self.assertEqual(ExpressionParser(expression).parse(), value, expression)

    def test_the_game_rejects_the_example_without_using_cards(self):
        game = Make10Game(rng=random.Random(0))
        game.stack = [Item(i, s) for i, s in enumerate("2+8*--1", 1)]
        with self.assertRaises(ExpressionError):
            game.submit("2+8*--1")
        self.assertEqual(len(game.stack), 7)

    def test_the_solver_still_writes_valid_formulas(self):
        for symbols in ("8-2-", "5--5", "9-1-+", "3-7--"):
            expression = find_ten_expression([Item(i, s) for i, s in enumerate(symbols)], time_limit=3)
            if expression is not None:
                self.assertEqual(ExpressionParser(expression).parse(), 10, expression)

    def test_rules_explain_it(self):
        output = io.StringIO()
        with redirect_stdout(output):
            print_rules(10)
        self.assertIn("2*--3 は不可", output.getvalue())


class MusicGainTests(unittest.TestCase):
    def audio(self, bgm):
        self.folder = tempfile.TemporaryDirectory()
        audio = GameAudio(Path(self.folder.name) / "config.json")
        audio.bgm_volume = bgm
        audio._send = FakeMci(plays_for=10 ** 6)
        audio._start_worker()
        return audio

    def tearDown(self):
        if hasattr(self, "folder"):
            self.folder.cleanup()

    def volumes(self, audio):
        return [c for c, _ in audio._send.calls if c.startswith("setaudio make10_bgm")]

    def test_createn_plays_at_60_percent_of_the_setting(self):
        audio = self.audio(50)
        audio.music("createn.mp3")
        self.assertEqual(self.volumes(audio)[-1], "setaudio make10_bgm volume to 300")
        audio.set_volume("bgm", 100)
        self.assertEqual(self.volumes(audio)[-1], "setaudio make10_bgm volume to 600")
        audio.close()

    def test_other_music_follows_the_setting_as_it_is(self):
        audio = self.audio(50)
        audio.music("gameover.mp3", loop=False)
        self.assertEqual(self.volumes(audio)[-1], "setaudio make10_bgm volume to 500")
        audio.music_with_intro("microbot_intro.mp3", "microbot_loop.mp3")  # no longer boosted
        self.assertEqual(set(self.volumes(audio)[-2:]), {"setaudio make10_bgm volume to 500",
                                                         "setaudio make10_bgm_intro volume to 500"})
        audio.close()

    def test_the_gain_table(self):
        self.assertEqual(createn.MUSIC_GAIN, {"createn.mp3": 0.6})


class NewItemTests(unittest.TestCase):
    """近未来の懐中時計, 打ち出の小槌 and what comes with them."""

    def setUp(self):
        import achievements
        self.achievements = achievements
        self.folder = tempfile.TemporaryDirectory()
        self.unlocked = []
        self.tracker = achievements.AchievementTracker(
            achievements.Profile.load(Path(self.folder.name) / "profile.json"), SHOP_CATALOG, createn.DIFFICULTIES,
            notify=self.unlocked.append)

    def tearDown(self):
        self.folder.cleanup()

    def keys(self):
        return [a.key for a in self.unlocked]

    def wired(self):
        game = Make10Game(limit=30, rng=random.Random(4))
        game.points = 100
        self.tracker.game_started(game)
        game.listener = lambda event, data: getattr(self.tracker, event)(game, data)
        return game

    def test_the_items_and_their_use_achievements_come_last(self):
        self.assertEqual([item.key for item in SHOP_CATALOG[-2:]], ["pocket_watch", "magic_mallet"])
        self.assertEqual((catalog("pocket_watch").price, catalog("magic_mallet").price), (4, 15))
        uses = [a.key for a in self.tracker.achievements if a.key.startswith("use_")]
        self.assertEqual(uses[-2:], ["use_pocket_watch", "use_magic_mallet"])
        hidden_start = next(i for i, a in enumerate(self.tracker.achievements) if a.hidden)
        self.assertEqual(self.tracker.achievements[hidden_start - 1].key, "use_magic_mallet")
        self.assertIn("magic_mallet", createn.PASSIVE_ITEM_KEYS)

    def test_the_watch_holds_the_time_until_the_next_draw(self):
        game = self.wired()
        game.inventory.append(catalog("pocket_watch"))
        game.activate_item(1)
        self.assertTrue(game.time_frozen)
        game.inventory.append(catalog("digit_draw"))
        game.activate_item(1)
        self.assertTrue(game.time_frozen)  # a draw by an item does not end the hold
        game.draw()
        self.assertFalse(game.time_frozen)
        self.assertIn("use_pocket_watch", self.keys())

    def test_the_watch_in_the_play_loop_keeps_the_clock_still(self):
        game = Make10Game(rng=random.Random(0))
        game.inventory.append(catalog("pocket_watch"))
        clock = [100.0]
        seen = []

        def ask(prompt, seconds, *recall):
            seen.append(seconds)
            clock[0] += 10  # a think of ten seconds
            return ["a1", "", "q"][len(seen) - 1]

        with patch("createn.Make10Game", return_value=game), patch("createn.timed_input", side_effect=ask), \
             patch("createn.time.monotonic", side_effect=lambda: clock[0]), patch("createn.SHOP_CHANCE", 0.0), \
             patch("createn.time.sleep"), patch("createn.find_ten_expression", return_value=None), \
             redirect_stdout(io.StringIO()):
            play_one_game(Mock(), SessionOptions())
        # 20 s at the start and 5 s for the first draw; the think before the watch costs 10 s,
        # the think while it holds the time costs nothing; the next draw adds 5 s.
        self.assertEqual(seen[0], 25)
        self.assertIsNone(seen[1])
        self.assertEqual(seen[2], 25 - 10 + 5)

    def test_a_mallet_makes_an_item_every_twenty_draws(self):
        game = self.wired()
        game.buy(catalog("magic_mallet"))
        self.assertEqual(createn.MALLET_DRAWS, 20)
        self.assertEqual(createn.item_label(game, 0), "打ち出の小槌（0/20・あと10個）")
        for _ in range(19):
            game.draw()
        self.assertEqual(createn.item_label(game, 0), "打ち出の小槌（19/20・あと10個）")
        self.assertEqual(len(game.inventory), 1)
        with patch.object(game.rng, "randrange", return_value=500), \
             patch.object(game.rng, "choice", side_effect=lambda options: options[0] if isinstance(options[0], createn.ShopItem)
                          else random.Random(1).choice(options)):
            game.draw()
        self.assertEqual(createn.item_label(game, 0), "打ち出の小槌（0/20・あと9個）")
        notices = game.take_notices()
        self.assertEqual(len(notices), 1)
        self.assertIn("打ち出の小槌から", notices[0])
        kept = game.last_reward_key not in createn.IMMEDIATE_ITEM_KEYS
        self.assertEqual(game.take_notice_sounds(), ["shop_buy.mp3" if kept else "item.mp3"])
        self.assertIn("use_magic_mallet", self.keys())

    def test_a_mallet_never_makes_a_mallet(self):
        game = self.wired()
        offered = []
        game.buy(catalog("magic_mallet"))
        with patch.object(game.rng, "randrange", return_value=500), \
             patch.object(game.rng, "choice", side_effect=lambda options: offered.append(options) or options[-1]
                          if isinstance(options[0], createn.ShopItem) else options[0]):
            for _ in range(createn.MALLET_DRAWS):
                game.draw()
        self.assertTrue(offered)
        self.assertNotIn("magic_mallet", [item.key for item in offered[0]])
        self.assertIn("surprise", [item.key for item in offered[0]])

    def test_a_full_inventory_gets_nothing_and_the_count_starts_again(self):
        game = self.wired()
        game.inventory = [catalog("magic_mallet"), catalog("hourglass") if any(i.key == "hourglass" for i in SHOP_CATALOG)
                          else catalog("breaker"), catalog("breaker")]
        for _ in range(createn.MALLET_DRAWS):
            game.draw()
        self.assertEqual(len(game.inventory), 3)
        self.assertIn("満杯", game.take_notices()[0])
        self.assertEqual(game.take_notice_sounds(), [])  # nothing came: no sound
        self.assertEqual(game.mallet_counts_held(), [0])
        self.assertEqual(game.mallet_made_held(), [0])  # nothing made: not counted towards its ten
        self.assertNotIn("use_magic_mallet", self.keys())
        self.assertIn("full_belly", self.keys())  # お腹いっぱい

    def test_a_mallet_makes_ten_items_and_is_gone(self):
        game = self.wired()
        game.inventory = [catalog("breaker"), catalog("magic_mallet")]
        game.inventory_limit = 20
        game.mallet_made = [9]  # (synced: one mallet held)
        game.mallet_counts = [createn.MALLET_DRAWS - 1]
        with patch.object(game.rng, "randrange", return_value=500), \
             patch.object(game.rng, "choice", side_effect=lambda options: catalog("scratch")
                          if isinstance(options[0], createn.ShopItem) else options[0]):
            game.draw()
        self.assertEqual([item.key for item in game.inventory], ["breaker", "scratch"])  # its tenth, and it is gone
        self.assertIn("消えました", game.take_notices()[-1])
        self.assertEqual((game.mallet_counts_held(), game.mallet_made_held()), ([], []))

    def test_two_mallets_count_on_their_own(self):
        game = self.wired()
        game.points = 50
        game.buy(catalog("magic_mallet"))
        for _ in range(4):
            game.draw()
        game.buy(catalog("magic_mallet"))
        self.assertIn("mallet_hoarder", self.keys())
        self.assertEqual(self.tracker.by_key["mallet_hoarder"].name, "止まらない物欲")
        self.assertEqual(game.mallet_counts_held(), [4, 0])

    def test_a_surprise_box_can_give_a_mallet(self):
        game = self.wired()
        game.inventory.append(catalog("surprise"))
        with patch.object(game.rng, "randrange", return_value=500), \
             patch.object(game.rng, "choice", return_value=catalog("magic_mallet")):
            game.activate_item(1)
        self.assertEqual([item.key for item in game.inventory], ["magic_mallet"])

    def test_quiz_rewards_name_every_problem_achievement(self):
        keys = {problem.unlock for problem in createn.QUIZ_PROBLEMS}
        self.assertEqual(keys, set(self.achievements.QUIZ_REWARD_KEYS))
        for achievement in self.tracker.achievements:
            self.assertEqual(self.achievements.QUIZ_REWARD in achievement.reward, achievement.key in keys)


class SquareRootTests(unittest.TestCase):
    """√ of a non-square stays exact: log(√2)_32 and (√2)^20 are worked out, not refused."""

    def value(self, source):
        return createn.ExpressionParser(source).parse()

    def test_roots_that_make_ten(self):
        for source in ("log(r2)_32", "r2*r2+8", "r8-r2-r2+10", "1/(r2-1)-r2+9", "r(r2)^4*5",
                       "(r2+r3)^2-2*r6+5", "log(r(r2))_2+6", "r99999^2/99999*10", "4/(r2+r3+r5)*0+10"):
            self.assertEqual(self.value(source), 10, source)

    def test_roots_are_exact_numbers(self):
        self.assertEqual(self.value("(r2)^20"), 1024)
        self.assertEqual(self.value("log4_(r2)"), createn.Fraction(1, 4))
        self.assertEqual(self.value("r12"), self.value("2*r3"))
        self.assertEqual(self.value("r(2/3)"), self.value("r6/3"))
        self.assertNotEqual(self.value("r2+r3"), self.value("r5"))
        self.assertFalse(self.value("r2").is_rational())

    def test_what_is_still_refused(self):
        for source, message in (("r(3+2*r2)", "平方根は計算できません"), ("2/(r(r2)+1)", "割る計算"),
                                ("(r2)^(r2)", "指数は整数"), ("log(1+r2)_2", "logの底と真数"),
                                ("r(-2)", "負の数の平方根"), ("(r2)!", "階乗")):
            with self.assertRaisesRegex(createn.ExpressionError, message):
                self.value(source)

    def test_a_root_that_is_not_ten_is_shown_roughly(self):
        game = Make10Game()
        game.stack = [Item(1, "√"), Item(2, "2")]
        with self.assertRaisesRegex(createn.ExpressionError, "計算結果は 約1.41421 です"):
            game.submit("r2")

    def test_the_formula_from_the_report(self):
        game = Make10Game()
        game.stack = [Item(i, s) for i, s in enumerate(["log", "√", "2", "3", "2"], 1)]
        value, used = game.submit("log(r2)_32")
        self.assertEqual(value, 10)
        self.assertEqual(game.stack, [])


class HiddenCommandRewardTests(unittest.TestCase):
    def setUp(self):
        import achievements
        self.achievements = achievements
        self.folder = tempfile.TemporaryDirectory()
        self.unlocked = []
        self.tracker = achievements.AchievementTracker(
            achievements.Profile.load(Path(self.folder.name) / "profile.json"), SHOP_CATALOG, createn.DIFFICULTIES,
            notify=self.unlocked.append)

    def tearDown(self):
        self.folder.cleanup()

    def keys(self):
        return [a.key for a in self.unlocked]

    def rewards(self):
        return {a.key: a.reward for a, _ in self.tracker.rows()}

    def test_speed_scores_come_with_the_end_of_a_play(self):
        self.tracker.speed_finished(99)
        self.assertEqual(self.keys(), [])
        self.tracker.speed_finished(150)
        self.assertEqual(self.keys(), ["speed_100", "speed_150"])
        self.tracker.speed_finished(200)
        self.assertEqual(self.keys(), ["speed_100", "speed_150", "speed_200"])
        self.tracker.speed_finished(99, ten_cards=True)  # 今から本気出す needs both
        self.assertNotIn("serious_now", self.keys())
        self.tracker.speed_finished(100, ten_cards=True)
        self.assertEqual(self.keys()[-1], "serious_now")

    def test_flawless_needs_no_pass_200_points_and_five_kinds_ten_times(self):
        # The play of the screenshot: 209P, no pass, six kinds and ten in all besides コンボ！.
        counts = {"コンボ！": 30, "演算たくさん！": 2, "1愛好家！": 1, "算数ではなく数学！": 2,
                  "在庫処理の鬼！": 2, "-収集家！": 1, "All Clear！": 2}
        self.tracker.speed_finished(209, passes=1, award_counts=counts)
        self.tracker.speed_finished(199, award_counts=counts)
        self.tracker.speed_finished(209, award_counts={**counts, "All Clear！": 1})  # nine in all
        self.tracker.speed_finished(209, award_counts={"コンボ！": 30, "演算たくさん！": 6, "在庫処理の鬼！": 6})
        no_all_clear = {**counts, "All Clear！": 0, "演算たくさん！": 4}  # still 5 kinds, 10 in all
        self.tracker.speed_finished(209, award_counts=no_all_clear)
        self.assertNotIn("flawless", self.keys())
        self.tracker.speed_finished(209, award_counts=counts)
        self.assertIn("flawless", self.keys())
        self.assertEqual(self.tracker.by_key["flawless"].rarity, "SS")

    def test_neuron_burst_needs_fifty_tens_in_a_play(self):
        self.tracker.speed_finished(120, makes=49)
        self.assertNotIn("neuron_burst", self.keys())
        self.tracker.speed_finished(120, makes=50)
        self.assertIn("neuron_burst", self.keys())
        self.assertEqual(self.tracker.by_key["neuron_burst"].rarity, "SS")

    def wired(self, key="hard"):
        game = Make10Game(difficulty=difficulty(key))
        self.tracker.game_started(game)
        game.listener = lambda event, data: getattr(self.tracker, event)(game, data)
        return game

    def play_typing(self, *typed):
        """Play a game where `typed` is entered into the formula, then give up."""
        game = Make10Game(difficulty=difficulty("hard"), rng=random.Random(0))
        output = io.StringIO()
        with patch("createn.Make10Game", return_value=game), patch("createn.tracker", self.tracker), \
             patch("createn.timed_input", side_effect=[*typed, "q"]), \
             patch("createn.SHOP_CHANCE", 0.0), patch("createn.time.sleep"), \
             patch("createn.find_ten_expression", return_value=None), redirect_stdout(output):
            play_one_game(Mock(), SessionOptions())
        return output.getvalue()

    def test_typing_a_found_command_in_play_is_arbitrary_code(self):
        self.tracker.unlock("time_free")  # time is found
        output = self.play_typing(" Time ")
        self.assertIn("arbitrary_code", self.keys())
        self.assertNotIn("入力エラー", output)  # taken as a command, not as a formula
        achievement = self.tracker.by_key["arbitrary_code"]
        self.assertEqual((achievement.name, achievement.rarity, achievement.hidden), ("任意コード実行？", "S", True))

    def test_commands_not_found_yet_are_only_wrong_formulas(self):
        self.tracker.unlock("time_free")  # only time is found
        for typed in ("number", "time,number", "operator", "time,", "times"):
            output = self.play_typing(typed)
            self.assertNotIn("arbitrary_code", self.keys(), typed)
            self.assertIn("入力エラー", output, typed)
        self.tracker.unlock("speed_clear")
        self.play_typing("time,number")
        self.assertIn("arbitrary_code", self.keys())

    def test_arbitrary_code_counts_in_hidden_command_games_but_not_in_free_play(self):
        self.tracker.unlock("all_operators")
        self.tracker.enter_free_play()  # after a clear the commands are as good as on
        self.assertFalse(self.tracker.command_typed(["operator"]))
        self.assertNotIn("arbitrary_code", self.keys())
        game = Make10Game(difficulty=difficulty("hard"))
        game.operators_unleashed = True  # a hidden-command game
        self.tracker.game_started(game)
        self.assertTrue(self.tracker.suppressed)
        self.assertTrue(self.tracker.command_typed(["operator"]))
        self.assertIn("arbitrary_code", self.keys())
        self.assertFalse(self.tracker.command_typed(["number"]))

    def test_mode_commands_are_read_like_the_menu_reads_them(self):
        self.assertEqual(createn.mode_commands("time, Number"), ["time", "number"])
        for text in ("", "time,", "time number", "q", "7+3"):
            self.assertIsNone(createn.mode_commands(text), text)

    def test_locked_command_rewards_name_nothing(self):
        for key in ("all_operators", "speed_clear", "time_free"):
            reward = self.rewards()[key]
            self.assertEqual(reward, "裏コマンドがひとつ判明する")
            for command in ("operator", "number", "time"):
                self.assertNotIn(command, reward)

    def test_the_first_command_comes_alone(self):
        self.tracker.unlock("speed_clear")
        shown = self.unlocked[-1].reward
        self.assertIn("「number」", shown)
        self.assertNotIn("operator", shown)
        self.assertNotIn("time", shown)
        self.assertNotIn("組み合わせ", shown)

    def test_the_second_only_shows_its_own_command(self):
        self.tracker.unlock("speed_clear")
        self.tracker.unlock("all_operators")
        shown = self.unlocked[-1].reward
        self.assertIn("「operator」", shown)
        self.assertNotIn("number", shown)
        self.assertNotIn("time", shown)
        rewards = self.rewards()
        self.assertNotIn("operator", rewards["speed_clear"])   # the first line stays as it was
        self.assertEqual(rewards["time_free"], "裏コマンドがひとつ判明する")

    def test_the_third_only_shows_its_own_command(self):
        for key in ("time_free", "speed_clear", "all_operators"):
            self.tracker.unlock(key)
        self.assertEqual(self.unlocked[-1].reward, "裏コマンド「operator」が判明：メニューで入力すると、演算子がすべてワイルドになる")

    def test_individual_rewards_survive_a_restart(self):
        self.tracker.unlock("all_operators")
        self.tracker.unlock("time_free")
        again = self.achievements.AchievementTracker(
            self.achievements.Profile.load(self.tracker.profile.path), SHOP_CATALOG, createn.DIFFICULTIES)
        rewards = {a.key: a.reward for a, _ in again.rows()}
        self.assertEqual(rewards["time_free"], "裏コマンド「time」が判明：メニューで入力すると、制限時間がなくなる")
        self.assertNotIn("time", rewards["all_operators"])

    def test_the_time_achievement(self):
        time_free = self.tracker.by_key["time_free"]
        self.assertEqual((time_free.name, time_free.rarity, time_free.condition),
                         ("時間なんて関係ない", "S", "同じプレイ内で砂時計を10個購入する（ビックリ箱から出た分も数える）"))

    def test_ten_hourglasses_in_one_play_on_any_difficulty(self):
        game = self.wired("easy")
        game.points = 100
        for _ in range(9):
            game.buy(catalog("time"))
        self.assertNotIn("time_free", self.keys())
        game.buy(catalog("time"))
        self.assertIn("time_free", self.keys())

    def open_surprises(self, game, count):
        game.inventory = [catalog("surprise")] * count
        with patch.object(game.rng, "randrange", return_value=500), \
             patch.object(game.rng, "choice", return_value=catalog("time")):
            for _ in range(count):
                game.activate_item(1)

    def test_hourglasses_from_surprise_boxes_count_too(self):
        game = self.wired("hard")
        game.points = 100
        for _ in range(7):
            game.buy(catalog("time"))
        self.open_surprises(game, 2)
        self.assertEqual(game.main_time_cap, 60 + 30 * 9)
        self.assertNotIn("time_free", self.keys())
        self.open_surprises(game, 1)  # the tenth hourglass, out of a box
        self.assertIn("time_free", self.keys())

    def test_surprise_hourglasses_are_not_purchases(self):
        game = self.wired("hard")
        self.open_surprises(game, 3)
        self.assertNotIn("time", self.tracker.purchased)  # 備えあれば患いなし / ミニマリスト stay as they were

    def test_hourglasses_do_not_carry_over_to_the_next_play(self):
        game = self.wired("hard")
        game.points = 100
        for _ in range(6):
            game.buy(catalog("time"))
        game = self.wired("hard")
        game.points = 100
        for _ in range(6):
            game.buy(catalog("time"))
        self.assertNotIn("time_free", self.keys())

    def test_nothing_unlocks_in_a_game_with_a_hidden_command(self):
        for count, flag in enumerate(("unlimited_time", "operators_unleashed", "numbers_unleashed"), 1):
            self.unlocked.clear()
            game = Make10Game()
            setattr(game, flag, True)
            self.tracker.game_started(game)
            game.listener = lambda event, data, g=game: getattr(self.tracker, event)(g, data)
            game.inventory = [catalog("digit_draw")]
            game.activate_item(1)
            self.assertEqual(self.keys(), [], flag)
            self.assertEqual(self.tracker.profile.items_used["digit_draw"], count)  # still counted

    def test_counts_go_on_and_a_missed_milestone_unlocks_next_normal_game(self):
        self.tracker.profile.plays = 9
        game = Make10Game()
        game.unlimited_time = True
        self.tracker.game_started(game)
        self.tracker.game_ended(game, "give_up")
        self.assertEqual((self.tracker.profile.plays, self.keys()), (10, []))
        normal = Make10Game()
        self.tracker.game_started(normal)
        self.tracker.game_ended(normal, "give_up")
        self.assertIn("plays_10", self.keys())

    def test_free_play_after_a_clear_unlocks_nothing_but_the_clear_itself_counts(self):
        game = self.wired("hard")
        game.points = 500
        game.buy(catalog("unleashed_number"))
        game.buy(catalog("unleashed_operator"))
        output = io.StringIO()
        with patch("createn.tracker", self.tracker), patch("builtins.input", return_value="y"), \
             redirect_stdout(output):
            self.assertTrue(createn.offer_clear_reward(Mock(), game))
        self.assertIn("game_clear_hard", self.keys())
        before = list(self.keys())
        game.inventory = [catalog("digit_draw")]
        game.activate_item(1)
        self.assertEqual(self.keys(), before)  # use_digit_draw did not unlock in free play

    def test_a_whole_game_with_a_command_records_but_unlocks_nothing(self):
        output = io.StringIO()
        with patch("createn.tracker", self.tracker), patch("createn.timed_input", return_value="q"), \
             patch("createn.time.sleep"), patch("createn.find_ten_expression", return_value=None), \
             redirect_stdout(output):
            play_one_game(Mock(), SessionOptions(unlimited_time=True))
        self.assertEqual(self.keys(), [])
        self.assertEqual(self.tracker.profile.history[-1]["commands"], ["time"])



class ItemDrawComboTests(unittest.TestCase):
    def test_draw_items_never_break_a_combo(self):
        game = Make10Game(limit=99, rng=random.Random(0))
        game.stack = [Item(1, "7"), Item(2, "+"), Item(3, "3")]
        game._next_id = 10
        game.submit("7+3")
        game.inventory = [catalog("digit_draw"), catalog("operator_draw")] * 3
        score = game.score
        for _ in range(6):
            game.activate_item(1)
        self.assertEqual((game.combo_count, game.draws_since_make10), (1, 0))  # untouched
        self.assertEqual(game.score, score + 6)  # but they still count as draws for the score
        game.draw()
        self.assertEqual(game.draws_since_make10, 1)  # a normal draw does use it

    def test_rules_say_so(self):
        output = io.StringIO()
        with redirect_stdout(output):
            print_rules(10)
        self.assertIn("ドローボタンでのドローはドロー回数（スコア）に含みますが、コンボは途切れません", output.getvalue())



class MathematicsOddsTests(unittest.TestCase):
    def test_operators_are_30_percent_and_specials_15_percent_of_them(self):
        game = Make10Game(limit=10 ** 6, rng=random.Random(9), difficulty=difficulty("mathematics"))
        for _ in range(20000):
            game.draw()
        symbols = [item.symbol for item in game.stack]
        operators = [s for s in symbols if not s.isdigit()]
        specials = [s for s in operators if s not in ("+", "-", "*", "/")]
        self.assertAlmostEqual(len(operators) / len(symbols), 0.30, delta=0.015)
        self.assertAlmostEqual(len(specials) / len(operators), 0.15, delta=0.02)
        self.assertEqual(set(specials), {"^", "!", "√", "log", "'"})

    def test_the_operator_draw_button_uses_the_same_special_share(self):
        game = Make10Game(limit=10 ** 6, rng=random.Random(4), difficulty=difficulty("mathematics"))
        for _ in range(6000):
            game.draw("operator")
        specials = [i for i in game.stack if i.symbol not in ("+", "-", "*", "/")]
        self.assertTrue(all(not i.symbol.isdigit() for i in game.stack))
        self.assertAlmostEqual(len(specials) / len(game.stack), 0.15, delta=0.02)

    def test_other_difficulties_draw_as_before(self):
        for key in ("easy", "normal", "hard"):
            self.assertIsNone(difficulty(key).special_share)



class ShopStatusTests(unittest.TestCase):
    def test_permanent_upgrades_show_now_and_after(self):
        game = Make10Game()
        game.lucky_number_percent, game.lucky_operator_percent = 25, 100
        cases = {
            "lucky_number": "数字のワイルド化率 25% → 30%",
            "lucky_operator": "演算子のワイルド化率 100% → 100%",
            "subscription": "ショップ出現率 5% → 7.5%",
            "stack": "スタック上限 10 → 13",
            "small_stack": "スタック上限 10 → 11",
            "time": "時間の上限 60秒 → 90秒",
            "organizer": "所持品の上限 3 → 4",
            "shelf": "陳列数 3 → 5",
        }
        for key, text in cases.items():
            self.assertEqual(game.item_status(catalog(key)), text, key)
        self.assertEqual(game.item_status(catalog("breaker")), "")

    def test_subscription_stops_at_its_cap(self):
        game = Make10Game(difficulty=difficulty("easy"))  # 10% to start
        game.vip_bonus = 17.5
        self.assertEqual(game.item_status(catalog("subscription")), "ショップ出現率 27.5% → 30%")

    def test_the_terminal_shop_prints_the_status_line(self):
        game = Make10Game()
        game.lucky_number_percent = 40
        output = io.StringIO()
        with redirect_stdout(output):
            createn.TerminalPresenter().shop(game, [catalog("lucky_number"), catalog("breaker")])
        self.assertIn("（数字のワイルド化率 40% → 45%）", output.getvalue())


class ManualTests(unittest.TestCase):
    def pages(self):
        return [page for tab in createn.MANUAL for page in tab.pages]

    def browse(self, answers):
        output = io.StringIO()
        with patch("builtins.input", side_effect=answers), redirect_stdout(output):
            result = createn.run_manual()
        return result, output.getvalue()

    def test_there_is_a_tab_for_the_game_and_one_for_the_quiz(self):
        self.assertEqual([tab.title for tab in createn.MANUAL], ["Make10モード", "一問一答"])
        for tab in createn.MANUAL:
            titles = [page.title for page in tab.pages]
            self.assertEqual(len(titles), len(set(titles)), tab.title)

    def test_every_pictured_formula_can_be_made_from_the_cards_above_it(self):
        checked = 0
        for page in self.pages():
            cards = None
            for part in page.figure:
                if part[0] == "cards":
                    cards = part[1]
                elif part[0] == "formula" and cards is not None:
                    game = Make10Game()
                    game.stack = [Item(index, symbol) for index, symbol in enumerate(cards, 1)]
                    formula = part[1].replace(" ", "")
                    if formula.endswith("=10"):
                        value, _ = game.submit(formula[:-3])
                        self.assertEqual(value, 10, page.title)
                        checked += 1
                    else:  # a picture of a formula that does not work
                        with self.assertRaises(ExpressionError):
                            game.submit(formula)
        self.assertGreaterEqual(checked, 8)

    def test_the_art_award_example_earns_what_its_note_says(self):
        page = next(page for page in self.pages() if page.title == "ポイントと芸術点")
        cards = next(part[1] for part in page.figure if part[0] == "cards")
        note = next(part[1] for part in page.figure if part[0] == "note")
        game = Make10Game()
        game.stack = [Item(index, symbol) for index, symbol in enumerate(cards, 1)]
        game.submit("2*3+8/2-0")
        for title, points in game.last_art_awards:
            self.assertIn(f"{title} +{points}P", note)

    def test_dividing_by_zero_is_left_to_curiosity(self):
        text = io.StringIO()
        with redirect_stdout(text):
            createn.print_rules()
        written = text.getvalue() + "\n".join("\n".join(page.text(True)) for page in self.pages())
        for word in ("0で割", "0除算", "ゼロで"):
            self.assertNotIn(word, written)

    def test_pages_turn_and_tabs_switch_in_the_terminal(self):
        done, text = self.browse(["", "p", "3", "t", "n", "n", "t1", "q"])
        self.assertTrue(done)
        titles = [page.title for page in createn.MANUAL[0].pages]
        self.assertIn(f"2/{len(titles)}　{titles[1]}", text)
        self.assertIn(f"3/{len(titles)}　{titles[2]}", text)
        self.assertIn("［一問一答］", text)
        self.assertIn("最後のページです", text)  # the quiz tab has only two pages
        self.assertIn("最初のページです", self.browse(["p", "q"])[1])
        self.assertIn("のどれかを入力してください", self.browse(["x", "q"])[1])

    def test_the_rules_page_link_unlocks_the_hidden_achievement(self):
        import achievements
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        tracker = achievements.AchievementTracker(
            achievements.Profile.load(Path(folder.name) / "profile.json"), SHOP_CATALOG, createn.DIFFICULTIES)
        pages = createn.MANUAL[0].pages
        linked = [index for index, page in enumerate(pages, 1) if page.link]
        self.assertEqual(len(linked), 1)
        page = pages[linked[0] - 1]
        self.assertEqual(page.title, "実績と記録")
        self.assertIn(page.link[0], "".join(page.text(True)))
        self.assertIn(page.link[0], "".join(page.text(False)))
        with patch("createn.tracker", tracker):
            self.browse(["1", createn.MANUAL_LINK, "q"])  # a page without a link: nothing happens
            self.assertFalse(tracker.is_unlocked("prepared"))
            _, text = self.browse([str(linked[0]), createn.MANUAL_LINK, "q"])
        self.assertTrue(tracker.is_unlocked("prepared"))
        self.assertIn("ヒントを頼りに隠し実績の達成を目指してください。例えば、ここをクリックすると実績を獲得できます。", text)

    def test_end_of_input_leaves_the_manual(self):
        with patch("builtins.input", side_effect=EOFError), redirect_stdout(io.StringIO()):
            self.assertFalse(createn.run_manual())

    def test_the_terminal_shows_pictures_as_text_and_no_window_words(self):
        _, text = self.browse(["q"])
        self.assertIn("[ 7 | + | 3 | 5 | * ]", text)
        self.assertIn("7+3 = 10", text)
        _, text = self.browse(["3", "q"])
        self.assertNotIn("左下のキー", text)
        self.assertIn("キーボードで入力し", text)

    def test_every_page_has_text_for_both_front_ends(self):
        for page in self.pages():
            self.assertTrue(page.text(False), page.title)
            self.assertTrue(page.text(True), page.title)

    def test_window_line_breaking_keeps_kinsoku(self):
        import importlib.machinery
        import importlib.util
        try:
            import tkinter  # noqa: F401
        except ImportError:
            self.skipTest("tkinter is not installed")
        path = Path(__file__).resolve().parent / "createn_ui.pyw"
        loader = importlib.machinery.SourceFileLoader("createn_ui_for_test", str(path))
        spec = importlib.util.spec_from_loader(loader.name, loader)
        ui = importlib.util.module_from_spec(spec)
        loader.exec_module(ui)

        class Font:  # every character is 10 pixels wide
            @staticmethod
            def measure(text):
                return 10 * len(text)

        for page in self.pages():
            for line in page.text(True):
                for width in (120, 230, 400):
                    parts = ui.wrap_japanese(line, Font, width)
                    self.assertEqual("".join(parts), line)
                    for part in parts[1:]:
                        self.assertNotIn(part[:1], ui.NO_LINE_START, (line, width))
                    for part in parts[:-1]:
                        self.assertNotIn(part[-1:], ui.NO_LINE_END, (line, width))


class WindowScratchTests(unittest.TestCase):
    """スクラッチ in the window: cards picked first are removed at once; otherwise the button starts choosing."""

    def setUp(self):
        import importlib.machinery
        import importlib.util
        try:
            import tkinter
            self.root = tkinter.Tk()
        except Exception as exc:  # no tkinter, or no display
            self.skipTest(f"the window cannot be opened here: {exc}")
        self.root.withdraw()
        self.addCleanup(self.root.destroy)
        path = Path(__file__).resolve().parent / "createn_ui.pyw"
        loader = importlib.machinery.SourceFileLoader("createn_ui_for_scratch", str(path))
        spec = importlib.util.spec_from_loader(loader.name, loader)
        self.ui = importlib.util.module_from_spec(spec)
        loader.exec_module(self.ui)
        self.board = self.ui.Board(self.root)
        game = Make10Game()
        game.stack = [Item(index, symbol) for index, symbol in enumerate("38+1-", 1)]
        game.inventory = [catalog("scratch")]
        self.board.apply_state(self.ui.snapshot(game))
        self.prompt = self.ui.Prompt("play", "式を入力", None, "")
        self.board.show_prompt(self.prompt)

    def answer(self):
        return self.prompt.answer.get_nowait()

    def click(self, index):
        self.board.card_clicked(self.board.tiles[index], None)

    def test_cards_picked_first_are_removed_at_once(self):
        self.board.pick(0, "3")
        self.board.pick(2, "+")
        self.board.use_item("a1", "scratch")
        self.assertEqual(self.answer(), "a1 1 3")

    def test_the_button_first_then_the_cards(self):
        self.board.use_item("a1", "scratch")
        self.assertEqual(self.board.scratch_slot, "a1")
        self.assertTrue(self.prompt.answer.empty())  # nothing is sent yet
        self.click(4)
        self.click(1)
        self.assertTrue(self.board.tiles[4].marked)
        self.assertEqual(self.board.entry.get(), "")  # chosen cards do not go into the formula
        self.board.use_item("a1", "scratch")  # pressing it again removes them
        self.assertEqual(self.answer(), "a1 2 5")
        self.assertIsNone(self.board.scratch_slot)

    def test_the_remove_button_and_at_most_three(self):
        self.board.use_item("a1", "scratch")
        for index in (0, 1, 2, 3):  # the fourth click is ignored
            self.click(index)
        self.assertEqual(self.board.scratch_marks, {0, 1, 2})
        self.click(1)  # a second click puts a card back
        self.assertEqual(self.board.scratch_marks, {0, 2})
        self.board.finish_scratch()
        self.assertEqual(self.answer(), "a1 1 3")

    def test_nothing_chosen_keeps_choosing_and_escape_stops(self):
        self.board.use_item("a1", "scratch")
        self.board.finish_scratch()
        self.assertTrue(self.prompt.answer.empty())
        self.assertEqual(self.board.scratch_slot, "a1")
        self.click(0)
        self.board.clear_formula()  # Esc
        self.assertIsNone(self.board.scratch_slot)
        self.assertFalse(self.board.tiles[0].marked)
        self.click(0)  # back to building the formula
        self.assertEqual(self.board.entry.get(), "3")

    def test_a_new_question_ends_the_choosing(self):
        self.board.use_item("a1", "scratch")
        self.click(0)
        self.board.lock()  # e.g. the clock ran out
        self.assertIsNone(self.board.scratch_slot)
        self.assertFalse(self.board.tiles[0].marked)


class DataFolderTests(unittest.TestCase):
    """Saves live in %LOCALAPPDATA%\\createn; those from the MAKE 10 days are copied over once."""

    def setUp(self):
        import achievements
        self.achievements = achievements
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.base = Path(folder.name)
        patcher = patch.dict("os.environ", {"LOCALAPPDATA": str(self.base)})
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_the_old_saves_are_copied_and_kept(self):
        old = self.base / "Make10"
        old.mkdir()
        (old / "profile.json").write_text('{"plays": 7}', encoding="utf-8")
        (old / "config.json").write_text('{"bgm_volume": 30}', encoding="utf-8")
        folder = self.achievements.data_folder()
        self.assertEqual(folder, self.base / "createn")
        self.assertEqual(self.achievements.Profile.load().plays, 7)
        self.assertEqual(GameAudio().bgm_volume, 30)
        self.assertTrue((old / "profile.json").exists())  # copied, never moved

    def test_the_new_folder_is_never_overwritten(self):
        (self.base / "Make10").mkdir()
        (self.base / "Make10" / "profile.json").write_text('{"plays": 7}', encoding="utf-8")
        (self.base / "createn").mkdir()
        (self.base / "createn" / "profile.json").write_text('{"plays": 2}', encoding="utf-8")
        self.assertEqual(self.achievements.Profile.load().plays, 2)

    def test_a_first_launch_starts_empty(self):
        self.assertEqual(self.achievements.default_profile_path(), self.base / "createn" / "profile.json")
        self.assertEqual(self.achievements.Profile.load().plays, 0)


class TutorialTests(unittest.TestCase):
    # One known way through every step (the second step draws once with "").
    ANSWERS = ["3+7", "", "5+5", "", "", "5+5", "", "12-2", "", "(2+3)*2", "", ""]

    def setUp(self):
        import achievements
        self.achievements = achievements
        self.folder = tempfile.TemporaryDirectory()
        self.tracker = achievements.AchievementTracker(
            achievements.Profile.load(Path(self.folder.name) / "profile.json"), SHOP_CATALOG, createn.DIFFICULTIES)
        self.audio = Mock()

    def tearDown(self):
        self.folder.cleanup()

    def run_with(self, answers, function=None):
        output = io.StringIO()
        with patch("createn.tracker", self.tracker), patch("createn.time.sleep"), \
             patch("builtins.input", side_effect=answers), redirect_stdout(output):
            result = (function or (lambda: createn.run_tutorial(self.audio)))()
        return result, output.getvalue()

    def test_every_step_can_be_cleared_and_unlocks_the_achievement(self):
        done, text = self.run_with(self.ANSWERS)
        self.assertTrue(done)
        for number, step in enumerate(createn.TUTORIAL_STEPS, 1):
            self.assertIn(f"チュートリアル {number}/{len(createn.TUTORIAL_STEPS)}：{step.title}", text)
        self.assertIn("チュートリアル完了！", text)
        self.assertIn("【ゲームオーバーになるとき】", text)
        self.assertTrue(self.tracker.is_unlocked("tutorial"))
        self.assertEqual(self.tracker.profile.plays, 0)  # the tutorial is not a game

    def test_numbers_alone_cannot_make_ten_until_the_operator_is_drawn(self):
        _, text = self.run_with(self.ANSWERS)
        self.assertIn("スタックに「+」が足りません", text)
        self.assertIn("数字だけでは10を作れない", text)
        self.assertIn("ドロー: +", text)
        self.assertIn("もうドローは必要ありません", text)  # the second empty line does not draw again
        self.audio.effect.assert_any_call("draw.mp3")

    def test_cards_may_be_left_over(self):
        step = createn.TUTORIAL_STEPS[2]
        game = Make10Game()
        game.stack = [Item(index, symbol) for index, symbol in enumerate(step.symbols, 1)]
        game.submit("12-2")
        self.assertEqual([item.symbol for item in game.stack], ["8", "*"])

    def test_dividing_by_zero_is_never_mentioned(self):
        # Finding out what 0 division does is left to curiosity (and the fatal error achievement).
        _, text = self.run_with(self.ANSWERS)
        written = [text] + ["\n".join(createn.tutorial_summary(window)) for window in (False, True)]
        for step in createn.TUTORIAL_STEPS:
            written += [*step.text(False), *step.text(True), *step.after, *step.missing_text(False),
                        *step.missing_text(True)]
        for line in written:
            for word in ("0で割", "0除算", "ゼロ"):
                self.assertNotIn(word, line)
        self.assertFalse(any("/" in symbol or "0" == symbol for step in createn.TUTORIAL_STEPS
                             for symbol in step.symbols + ((step.draw,) if step.draw else ())))

    def test_a_dividing_formula_is_only_an_input_error_in_the_tutorial(self):
        step = createn.TutorialStep("試し", ("3", "/", "0", "+", "7"), ("3+7 を作ってみましょう。",))
        with patch("createn.TUTORIAL_STEPS", (step,)):
            done, text = self.run_with(["3/0+7", "3+7", "", ""])
        self.assertTrue(done)
        self.assertIn("正解！ 3+7 = 10", text)

    def test_clearing_plays_the_clear_music(self):
        self.run_with(self.ANSWERS)
        self.audio.music.assert_called_with("clear.mp3", loop=False)
        self.assertNotIn(unittest.mock.call("quiz_clear.mp3"), self.audio.effect.call_args_list)

    def test_quitting_returns_without_the_achievement(self):
        done, text = self.run_with(["q"])
        self.assertTrue(done)
        self.assertIn("チュートリアルを中断しました", text)
        self.assertFalse(self.tracker.is_unlocked("tutorial"))
        self.audio.stop_music.assert_called()

    def test_the_terminal_skips_the_card_and_keypad_explanation(self):
        _, text = self.run_with(self.ANSWERS)
        self.assertNotIn("左下のキー", text)
        window_text = "\n".join(createn.TUTORIAL_STEPS[0].text(True))
        self.assertIn("左下のキー", window_text)
        self.assertIn("カードをクリック", window_text)

    def test_difficulty_choice_zero_runs_the_tutorial_and_asks_again(self):
        options = SessionOptions()
        with patch("createn.run_tutorial", return_value=True) as tutorial:
            chosen, text = self.run_with(["0", "1"], lambda: createn.choose_difficulty(options, self.audio))
        self.assertTrue(chosen)
        tutorial.assert_called_once_with(self.audio)
        self.assertEqual(options.difficulty, "easy")
        self.assertEqual(text.count("0. チュートリアル"), 2)  # shown again after the tutorial
        self.assertIn("はじめての方におすすめ", text)

    def test_difficulty_menu_marks_a_cleared_tutorial(self):
        self.run_with(self.ANSWERS)
        with patch("createn.run_tutorial", return_value=True):
            _, text = self.run_with(["1"], lambda: createn.choose_difficulty(SessionOptions(), self.audio))
        self.assertIn("0. チュートリアル　（クリア済み）", text)

    def test_first_launch_offers_the_tutorial_once(self):
        with patch("createn.tracker", self.tracker):
            self.assertTrue(createn.tutorial_offer_due())
            self.tracker.profile.plays = 1
            self.assertFalse(createn.tutorial_offer_due())
            self.tracker.profile.plays = 0
            self.tracker.tutorial_cleared()
            self.assertFalse(createn.tutorial_offer_due())
        self.assertFalse(createn.tutorial_offer_due())  # tests and direct play record nothing

    def test_the_offer_can_be_skipped_or_accepted(self):
        with patch("createn.run_tutorial", return_value=True) as tutorial:
            kept, text = self.run_with(["n"], lambda: createn.offer_tutorial(self.audio))
            self.assertTrue(kept)
            tutorial.assert_not_called()
            kept, _ = self.run_with([""], lambda: createn.offer_tutorial(self.audio))
            self.assertTrue(kept)
            tutorial.assert_called_once_with(self.audio, back_to="メインメニュー")
        self.assertIn("ようこそ", text)

    def test_main_offers_the_tutorial_on_the_first_launch_only(self):
        path = Path(self.folder.name) / "launch.json"
        with patch("createn.GameAudio"), patch("createn.time.sleep"), \
             patch("createn.offer_tutorial", return_value=True) as offer, \
             patch("createn.start_menu", return_value=False), redirect_stdout(io.StringIO()):
            createn.main(profile_path=path)
            offer.assert_called_once()
            self.achievements.Profile.load(path)  # nothing saved yet: still a first launch
            profile = self.achievements.Profile.load(path)
            profile.plays = 3
            profile.save()
            createn.main(profile_path=path)
            offer.assert_called_once()

    def test_the_tutorial_achievement_is_listed_first(self):
        listed = self.achievements.build_achievements(SHOP_CATALOG, createn.DIFFICULTIES)
        self.assertEqual(listed[0].key, "tutorial")
        self.assertEqual(listed[0].rarity, "C")

    def test_the_tutorial_unlocks_even_after_a_hidden_command_game(self):
        self.tracker.game_started(Make10Game())
        self.tracker.suppressed = True
        self.tracker.tutorial_cleared()
        self.assertTrue(self.tracker.is_unlocked("tutorial"))


if __name__ == "__main__":
    unittest.main()
