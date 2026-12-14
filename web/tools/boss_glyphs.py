"""Boss emblems (Greek numerals): one data set, drawn as SVG here (and later by tkinter).

Run from anywhere:  python web/tools/boss_glyphs.py
It writes web/js/boss_glyphs.js (the emblems the page draws) and, with --sheet DIR, a sheet of all of them.
Box: 100 wide, baseline y=100, capitals 18..100, small letters 55..100 (ascenders to 26, descenders to 125).
Capitals (the bosses) are rigid: strokes of set weights with an engraved line, wedge and bar serifs.
Small letters (the familiars) are supple: each stroke is drawn as a broad pen would leave it
(thick and thin by direction, tapering ends), so the outline is a filled shape."""
import json, math, re

INK_DARK = "#e9dcb8"

def loz(cx, cy, s=16):  # a boss's heart (big; sits on the body)
    return {"loz": [cx, cy, s]}
def bar(x1, y1, x2, y2, w=4):
    return {"s": f"M{x1},{y1} L{x2},{y2}", "w": w}

UPPER = {
  "0": {"name": "オミクロン", "char": "Ο", "parts": [
      {"ring": [50, 60, 37, 41, 25, 33]}, {"gring": [50, 60, 14, 4.5]}]},  # the heart is the void inside
  "1": {"name": "アルファ", "char": "Α", "parts": [
      {"s": "M50,20 L18,100", "w": 5}, {"s": "M50,20 L84,100", "w": 11},
      {"f": "M42,22 L50,14 L58,22 L50,26 Z"},
      bar(8, 100, 28, 100), bar(72, 100, 95, 100),
      {"s": "M29,76 L72,66", "w": 6}, loz(51, 71)]},
  "2": {"name": "ベータ", "char": "Β", "parts": [
      {"s": "M28,20 L28,100", "w": 11},
      {"s": "M28,23 L52,23 C69,23 76,31 76,41 C76,51 68,58 52,58 L28,58", "w": 7},
      {"s": "M28,58 L56,58 C76,58 84,67 84,79 C84,90 74,97 56,97 L28,97", "w": 8},
      bar(16, 21, 28, 21), bar(16, 99, 28, 99), loz(50, 58)]},
  "3": {"name": "ガンマ", "char": "Γ", "parts": [
      {"s": "M32,20 L32,100", "w": 11}, {"s": "M32,24 L82,24", "w": 7},
      {"f": "M78,20 L86,20 L86,40 Z"}, bar(18, 100, 47, 100), bar(22, 20, 32, 20), loz(32, 62)]},
  "4": {"name": "デルタ", "char": "Δ", "parts": [
      {"s": "M50,20 L15,97", "w": 5}, {"s": "M50,20 L85,97", "w": 11},
      {"f": "M42,22 L50,14 L58,22 L50,26 Z"}, {"s": "M10,97 L90,97", "w": 9}, loz(50, 97, 15)]},
  "5": {"name": "イプシロン", "char": "Ε", "parts": [
      {"s": "M28,20 L28,100", "w": 11},
      {"s": "M28,24 L80,24", "w": 7}, {"f": "M76,20 L84,20 L84,38 Z"},
      {"s": "M28,96 L84,96", "w": 8}, {"f": "M78,100 L86,100 L86,80 Z"},
      {"s": "M28,60 L66,60", "w": 6}, bar(16, 21, 28, 21), bar(16, 99, 28, 99), loz(28, 60)]},
  # Stigma: a great open bowl whose foot turns into a short stem standing on a bracketed base.
  "6": {"name": "スティグマ", "char": "Ϛ", "parts": [
      {"s": "M82,31 C75,22 64,18 52,18 C30,18 16,36 16,58 C16,74 27,84 41,86 C47,87 50,89 50,94 L50,100", "w": 10},
      {"ball": [82, 35, 6.5]},
      {"f": "M37,100 C44,98 47,95 47,90 L53,90 C53,95 56,98 63,100 Z"}, bar(28, 100, 72, 100, 5),
      loz(17, 60)]},
  "7": {"name": "ゼータ", "char": "Ζ", "parts": [
      {"s": "M18,24 L80,24", "w": 7}, {"f": "M14,20 L22,20 L14,40 Z"},
      {"s": "M79,26 L21,96", "w": 11},
      {"s": "M18,96 L84,96", "w": 8}, {"f": "M80,100 L88,100 L88,80 Z"}, loz(50, 61)]},
  "8": {"name": "エータ", "char": "Η", "parts": [
      {"s": "M22,20 L22,100", "w": 11}, {"s": "M78,20 L78,100", "w": 11},
      {"s": "M22,60 L78,60", "w": 6}, loz(50, 60),
      bar(10, 21, 34, 21), bar(66, 21, 90, 21), bar(10, 99, 34, 99), bar(66, 99, 90, 99)]},
  "9": {"name": "シータ", "char": "Θ", "parts": [
      {"ring": [50, 60, 37, 41, 25, 33]}, {"s": "M28,60 L72,60", "w": 7}, loz(50, 60, 15)]},
  # Omega: three hearts, at the head and either side of the body.
  "Ω": {"name": "オメガ（ラスボス）", "char": "Ω", "parts": [
      {"s": "M38,99 C24,90 16,76 16,58 C16,35 31,20 50,20 C69,20 84,35 84,58 C84,76 76,90 62,99", "w": 10},
      bar(10, 99, 42, 99, 6), bar(58, 99, 90, 99, 6), loz(50, 20, 12), loz(17, 64, 12), loz(83, 64, 12)]},
  # Chi: no heart at all.
  "Χ": {"name": "カイ（裏ボス）", "char": "Χ", "parts": [
      {"s": "M21,20 L79,100", "w": 5}, {"s": "M79,20 L21,100", "w": 11},
      bar(8, 21, 32, 21), bar(68, 21, 92, 21), bar(8, 99, 32, 99), bar(68, 99, 92, 99)]},
}

def dot(cx, cy, r=6.5):  # a familiar's heart
    return {"dot": [cx, cy, r]}
def pen(d, w=8.0, hair=1.4):  # a broad-pen stroke: w at its broadest, hair at its thinnest
    return {"pen": d, "w": w, "hair": hair}

LOWER = {
  "0": {"char": "ο", "parts": [
      pen("M50,55 C38,55 30,66 30,78 C30,91 38,101 50,101 C62,101 70,91 70,78 C70,66 62,55 50,55", 8.5),
      {"gring": [50, 78, 6.5, 2.4]}]},
  "1": {"char": "α", "parts": [
      pen("M84,55 C77,60 70,72 64,84 C58,96 50,101 41,101 C31,101 24,93 24,81 C24,68 33,56 45,56 "
          "C56,56 62,65 66,79 C70,92 75,100 87,101", 8.5),
      dot(25, 79)]},
  "2": {"char": "β", "parts": [
      pen("M32,124 C31,100 30,72 31,50 C32,34 41,25 53,25 C65,25 72,33 72,43 C72,53 63,59 51,60 "
          "C67,61 79,70 79,83 C79,95 69,102 56,102 C45,102 37,97 32,90", 8.5),
      dot(51, 60)]},
  "3": {"char": "γ", "parts": [
      pen("M18,64 C22,57 30,55 36,60 C44,67 50,84 52,100 C53,110 51,119 47,121 C43,123 41,117 43,110 "
          "C47,94 62,67 84,55", 8.5),
      dot(50, 92)]},
  "4": {"char": "δ", "parts": [
      pen("M72,33 C64,26 48,25 41,32 C34,40 42,49 53,57 C66,66 73,73 73,84 C73,95 63,102 50,102 "
          "C37,102 27,94 27,82 C27,69 38,61 53,57", 8.5),
      dot(73, 84)]},
  "5": {"char": "ε", "parts": [
      pen("M75,61 C69,56 61,54 53,54 C40,54 32,60 32,67 C32,74 39,78 49,78", 7.5),
      pen("M53,78 C37,78 26,84 26,92 C26,100 37,103 51,103 C63,103 73,98 79,90", 8.5),
      dot(47, 78)]},
  "6": {"char": "ϛ", "parts": [
      pen("M62,56 C44,56 30,66 30,80 C30,93 42,98 53,100 C63,102 67,108 65,114 C63,120 57,124 50,125", 8.5),
      pen("M50,57 C62,57 72,54 82,44", 5.5),
      dot(31, 80)]},
  "7": {"char": "ζ", "parts": [
      pen("M30,30 C42,36 58,36 74,27", 5.5),
      pen("M73,30 C54,42 29,61 29,82 C29,96 43,100 56,102 C67,104 67,116 57,123", 8.5),
      dot(30, 80)]},
  "8": {"char": "η", "parts": [
      pen("M22,61 C26,55 33,57 33,68 L33,101", 7.5),
      pen("M33,73 C37,61 46,55 55,55 C65,55 71,62 71,73 C71,90 71,108 72,125", 8.5),
      dot(71, 84)]},
  "9": {"char": "θ", "parts": [
      pen("M50,25 C36,25 29,44 29,63 C29,83 36,101 50,101 C64,101 71,83 71,63 C71,44 64,25 50,25", 8.5),
      {"s": "M33,63 L67,63", "w": 3.2}, dot(50, 63)]},
  "Ω": {"char": "ω", "parts": [
      pen("M31,57 C21,65 18,78 20,88 C22,98 30,102 38,101 C46,100 50,91 50,79 "
          "C50,91 54,100 62,101 C70,102 78,98 80,88 C82,78 79,65 69,57", 8.5),
      dot(50, 80)]},
  "Χ": {"char": "χ", "parts": [
      pen("M20,60 C26,55 35,58 41,70 C49,86 56,104 63,115 C68,123 75,126 84,122", 8.5),
      pen("M78,56 C66,74 44,104 25,125", 5.5)]},
}

ORDER = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "Ω", "Χ"]
LABEL = {k: f"No. {k}" if k.isdigit() else ("ラスボス" if k == "Ω" else "裏ボス") for k in ORDER}

# ---- the broad pen: sample the path, then offset it by a width that follows the stroke's direction ----
NIB = math.radians(-35)  # the pen's edge, tilted like a calligrapher's

def sample(d, per_curve=28):
    """Points of an M/L/C path (absolute), as one list per subpath."""
    tokens = re.findall(r"[MLC]|-?\d+(?:\.\d+)?", d)
    paths, cur, i, pos = [], None, 0, None
    while i < len(tokens):
        t = tokens[i]
        if t == "M":
            pos = (float(tokens[i + 1]), float(tokens[i + 2])); cur = [pos]; paths.append(cur); i += 3
        elif t == "L":
            p = (float(tokens[i + 1]), float(tokens[i + 2]))
            for k in range(1, 9):
                cur.append((pos[0] + (p[0] - pos[0]) * k / 8, pos[1] + (p[1] - pos[1]) * k / 8))
            pos = p; i += 3
        elif t == "C":
            c1 = (float(tokens[i + 1]), float(tokens[i + 2])); c2 = (float(tokens[i + 3]), float(tokens[i + 4]))
            p = (float(tokens[i + 5]), float(tokens[i + 6]))
            for k in range(1, per_curve + 1):
                u = k / per_curve; v = 1 - u
                cur.append((v**3 * pos[0] + 3 * v * v * u * c1[0] + 3 * v * u * u * c2[0] + u**3 * p[0],
                            v**3 * pos[1] + 3 * v * v * u * c1[1] + 3 * v * u * u * c2[1] + u**3 * p[1]))
            pos = p; i += 7
        else:
            i += 1
    return paths

def pen_outline(d, w, hair):
    """The filled outline a broad pen leaves along d: a list of polygons (lists of points)."""
    polys = []
    for pts in sample(d):
        n = len(pts)
        lengths = [0.0]
        for a, b in zip(pts, pts[1:]):
            lengths.append(lengths[-1] + math.dist(a, b))
        total = lengths[-1]
        left, right = [], []
        for k, p in enumerate(pts):
            a = pts[max(k - 1, 0)]; b = pts[min(k + 1, n - 1)]
            phi = math.atan2(b[1] - a[1], b[0] - a[0])
            width = hair + (w - hair) * abs(math.sin(phi - NIB))
            end = min(lengths[k], total - lengths[k])
            width *= 0.35 + 0.65 * min(1.0, end / 9.0) ** 0.6  # the ends taper
            nx, ny = -math.sin(phi), math.cos(phi)
            left.append((p[0] + nx * width / 2, p[1] + ny * width / 2))
            right.append((p[0] - nx * width / 2, p[1] - ny * width / 2))
        polys.append(left + right[::-1])
    return polys

def poly_d(poly):
    return "M" + " L".join(f"{x:.1f},{y:.1f}" for x, y in poly) + " Z"

def svg_parts(glyph, ink, gold, bg, small=False):
    out = []
    cap = "round" if small else "butt"
    for p in glyph["parts"]:
        if "pen" in p:
            for poly in pen_outline(p["pen"], p["w"], p["hair"]):
                out.append(f'<path d="{poly_d(poly)}" fill="{ink}" stroke="{ink}" stroke-width="0.4" stroke-linejoin="round"/>')
        elif "s" in p:
            out.append(f'<path d="{p["s"]}" fill="none" stroke="{ink}" stroke-width="{p["w"]}" stroke-linecap="{cap}" stroke-linejoin="round"/>')
            if not small and p["w"] >= 9:  # an engraved line down the thick strokes of a capital
                out.append(f'<path d="{p["s"]}" fill="none" stroke="{bg}" stroke-width="1.8" stroke-linejoin="round"/>')
        elif "ball" in p:
            cx, cy, r = p["ball"]
            out.append(f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="{ink}"/>')
        elif "f" in p:
            out.append(f'<path d="{p["f"]}" fill="{ink}"/>')
        elif "ring" in p:
            cx, cy, rx, ry, irx, iry = p["ring"]
            out.append(f'<path fill="{ink}" fill-rule="evenodd" d="M{cx-rx},{cy} a{rx},{ry} 0 1,0 {2*rx},0 a{rx},{ry} 0 1,0 {-2*rx},0 Z '
                       f'M{cx-irx},{cy} a{irx},{iry} 0 1,0 {2*irx},0 a{irx},{iry} 0 1,0 {-2*irx},0 Z"/>')
            if not small:
                mx, my = (rx + irx) / 2, (ry + iry) / 2
                out.append(f'<ellipse cx="{cx}" cy="{cy}" rx="{mx}" ry="{my}" fill="none" stroke="{bg}" stroke-width="1.8"/>')
    for p in glyph["parts"]:  # hearts last, over the strokes
        if "loz" in p:
            cx, cy, s = p["loz"]
            w = s * 0.62
            out.append(f'<path d="M{cx},{cy-s} L{cx+w},{cy} L{cx},{cy+s} L{cx-w},{cy} Z" fill="{gold}" stroke="{bg}" stroke-width="2.2" stroke-linejoin="miter"/>')
            out.append(f'<path d="M{cx},{cy-s*0.5} L{cx+w*0.5},{cy} L{cx},{cy+s*0.5} L{cx-w*0.5},{cy} Z" fill="none" stroke="{bg}" stroke-width="1" opacity="0.55"/>')
        elif "gring" in p:
            cx, cy, r, w = p["gring"]
            out.append(f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="none" stroke="{gold}" stroke-width="{w}"/>')
        elif "dot" in p:
            cx, cy, r = p["dot"]
            out.append(f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="{gold}" stroke="{bg}" stroke-width="1.8"/>')
            out.append(f'<circle cx="{cx}" cy="{cy}" r="{r*0.45}" fill="none" stroke="{bg}" stroke-width="0.9" opacity="0.55"/>')
    return "\n".join(out)

THEMES = {"dark": ("#e9dcb8", "#c9a24e", "#171c31", "#9aa3bf"), "light": ("#1d2a4c", "#b07f22", "#f3eee1", "#6b6455")}

def sheet():
    cell_w, cell_h = 128, 330
    width = 16 * 2 + cell_w * len(ORDER) - 10
    body = []
    for n, theme in enumerate(("dark", "light")):
        ink, gold, bg, sub = THEMES[theme]
        cells = []
        for i, key in enumerate(ORDER):
            x = 16 + i * cell_w
            up, lo = UPPER[key], LOWER[key]
            cells.append(f'''<g transform="translate({x},0)">
  <rect x="0" y="0" width="{cell_w-10}" height="{cell_h-16}" rx="10" fill="{bg}"/>
  <text x="{(cell_w-10)/2}" y="24" text-anchor="middle" font-size="13" fill="{sub}" font-family="sans-serif">{LABEL[key]}</text>
  <g transform="translate(9,26)">{svg_parts(up, ink, gold, bg)}</g>
  <text x="{(cell_w-10)/2}" y="152" text-anchor="middle" font-size="12" fill="{gold}" font-family="sans-serif">{up["name"]}</text>
  <g transform="translate(9,150)">{svg_parts(lo, ink, gold, bg, small=True)}</g>
  <text x="{(cell_w-10)/2}" y="300" text-anchor="middle" font-size="11" fill="{sub}" font-family="sans-serif">{up["char"]} ／ {lo["char"]}</text>
</g>''')
        y0 = n * (cell_h + 20)
        frame = "#0e1120" if theme == "dark" else "#ddd5c2"
        body.append(f'<rect x="0" y="{y0}" width="{width}" height="{cell_h+4}" fill="{frame}"/><g transform="translate(0,{y0+10})">{"".join(cells)}</g>')
    total_h = 2 * (cell_h + 20) - 20 + 4
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {total_h}" width="{width}" height="{total_h}">\n' + "\n".join(body) + "\n</svg>\n"

def page_module() -> str:
    """web/js/boss_glyphs.js: each emblem as SVG markup. The ink is currentColor, the gold and the cut-out
    lines are CSS variables (--boss-gold, --boss-bg), so the page colours them."""
    ink, gold, bg = "currentColor", "var(--boss-gold, #c9a24e)", "var(--boss-bg, #171c31)"
    glyphs = {}
    for key in ORDER:
        up, lo = UPPER[key], LOWER[key]
        wrap = lambda body: f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 130" aria-hidden="true">{body}</svg>'
        # Where each heart is, in the emblem's own units (100 × 130), for attacks aimed at it.
        hearts = [p["loz"][:2] for p in up["parts"] if "loz" in p] + [p["gring"][:2] for p in up["parts"] if "gring" in p]
        glyphs[key] = {"name": up["name"], "upper_char": up["char"], "lower_char": lo["char"], "hearts": hearts,
                       "upper": wrap(svg_parts(up, ink, gold, bg).replace("\n", "")),
                       "lower": wrap(svg_parts(lo, ink, gold, bg, small=True).replace("\n", ""))}
    data = json.dumps(glyphs, ensure_ascii=False, indent=1)
    return ("// CreaTEN: the bosses' emblems (capital: the boss, small letter: its familiar).\n"
            "// Written by web/tools/boss_glyphs.py from its drawing data; do not edit by hand.\n"
            "(function (root, factory) {\n"
            "  const api = factory();\n"
            "  if (typeof module === \"object\" && module.exports) module.exports = api;\n"
            "  else root.CreaTEN = Object.assign(root.CreaTEN || {}, api);\n"
            "})(typeof self !== \"undefined\" ? self : this, function () {\n"
            "  \"use strict\";\n"
            f"  const BOSS_GLYPHS = {data};\n"
            "  return { BOSS_GLYPHS };\n"
            "});\n")


if __name__ == "__main__":
    import os, sys
    from pathlib import Path
    here = Path(__file__).resolve().parent
    with open(here.parent / "js" / "boss_glyphs.js", "w", encoding="utf-8", newline="\n") as file:
        file.write(page_module())  # the same bytes on every system (the test compares them)
    if "--sheet" in sys.argv:
        out = sys.argv[sys.argv.index("--sheet") + 1]
        os.makedirs(out, exist_ok=True)
        open(f"{out}/boss_glyphs_sheet.svg", "w", encoding="utf-8").write(sheet())
        json.dump({"upper": UPPER, "lower": LOWER, "order": ORDER}, open(f"{out}/boss_glyphs.json", "w", encoding="utf-8"),
                  ensure_ascii=False, indent=1)
    print("ok")
