"""Write web/js/content.js: the texts the page shares with the Python version.

The 説明書 (MANUAL), the tutorial (TUTORIAL_STEPS and its last page), the 一問一答 problems
(without their answers) and the notes of the アイテム一覧 come from createn.py, so that both
versions say the same. Run from anywhere:  python web/tools/export_content.py
tests/content.test.js fails when content.js and createn.py disagree.
"""
import contextlib
import io
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

import createn  # noqa: E402


def manual():
    return [{"key": tab.key, "title": tab.title,
             "pages": [{"title": page.title, "lines": list(page.text(True)),
                        "figure": [list(part) for part in page.figure],
                        "link": list(page.link) if page.link else None}
                       for page in tab.pages]}
            for tab in createn.MANUAL]


def tutorial():
    return {"steps": [{"title": step.title, "symbols": list(step.symbols), "lines": list(step.text(True)),
                       "after": list(step.after), "draw": step.draw, "missing": list(step.missing_text(True))}
                      for step in createn.TUTORIAL_STEPS],
            "summary": list(createn.tutorial_summary(True))}


def quiz():
    return [{"key": p.key, "title": p.title, "symbols": list(p.symbols), "unlock": p.unlock, "rarity": p.rarity}
            for p in createn.QUIZ_PROBLEMS]


def item_notes():
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        createn.print_item_notes()
    return [line for line in out.getvalue().split("\n")]


def render():
    data = {"manual": manual(), "tutorial": tutorial(), "quiz": quiz(), "itemNotes": item_notes(),
            "manualLink": createn.MANUAL_LINK}
    body = json.dumps(data, ensure_ascii=False, indent=1)
    return ("// CreaTEN: texts shared with the Python version. Made by web/tools/export_content.py from createn.py;\n"
            "// do not edit by hand (tests/content.test.js checks that the two agree).\n"
            "(function (root) {\n"
            f"  const CONTENT = {body};\n"
            "  if (typeof module === \"object\" && module.exports) module.exports = { CONTENT };\n"
            "  else root.CreaTEN = Object.assign(root.CreaTEN || {}, { CONTENT });\n"
            "})(typeof self !== \"undefined\" ? self : this);\n")


if __name__ == "__main__":
    target = ROOT / "web" / "js" / "content.js"
    if "--print" in sys.argv:
        sys.stdout.write(render())
    else:
        target.write_text(render(), encoding="utf-8", newline="\n")
        print(f"wrote {target}")
