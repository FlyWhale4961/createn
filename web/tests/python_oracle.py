"""Answer formula cases with the Python version, for test_compare_python.js.

Reads a JSON list of cases from stdin: {"stack": [symbols], "formula": "..."} checks a submission
like Make10Game.submit does; {"evaluate": "..."} only calculates. Writes one result per case.
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # the repository root holds createn.py

import createn  # noqa: E402


def kind(error):
    if isinstance(error, createn.DivisionByZeroError):
        return "zero"
    if isinstance(error, createn.FatalExpressionError):
        return "fatal"
    return "error"


def answer(case):
    try:
        if "evaluate" in case:
            value = createn.ExpressionParser(case["evaluate"]).parse()
            return {"ok": True, "value": createn.format_fraction(value)}
        game = createn.Make10Game()
        game.stack = [createn.Item(index, symbol) for index, symbol in enumerate(case["stack"], 1)]
        value, used = game.submit(case["formula"])
        return {"ok": True, "value": createn.format_fraction(value),
                "used": sorted(item.id - 1 for item in used),
                "awards": [list(award) for award in game.last_art_awards]}
    except createn.ExpressionError as error:
        return {"ok": False, "message": str(error), "kind": kind(error)}


print(json.dumps([answer(case) for case in json.load(sys.stdin)], ensure_ascii=False))
