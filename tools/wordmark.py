"""Generates src/assets/wordmark/pontarolo.svg from Martian Grotesk (SIL OFL 1.1, no Reserved Font Name).

Usage (fontTools in a local virtualenv):
  python tools/wordmark.py MartianGrotesk-VFVF.ttf src/assets/wordmark/pontarolo.svg 820 87

The variable font is instanced at the given weight/width, PONTAROLO is set as a single path,
and the optical kerning table below is applied on top of the font's own spacing.
"""
import sys

from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

TEXT = "PONTAROLO"
# Font units (negative tightens). Tuned by eye against the default metrics:
# T/A and L/O open large counters; R/O and N/T need small corrections; O/N is relaxed slightly.
KERN = {"PO": -10, "ON": 4, "NT": -14, "TA": -62, "AR": -6, "RO": -14, "OL": -6, "LO": -58}
TRACKING = -16


def main(src: str, out: str, wght: float, wdth: float) -> None:
    font = instantiateVariableFont(TTFont(src), {"wght": wght, "wdth": wdth})
    glyphs = font.getGlyphSet()
    cmap = font.getBestCmap()
    paths, x, left, right, ymin, ymax = [], 0.0, None, 0.0, 0.0, 0.0
    for i, ch in enumerate(TEXT):
        name = cmap[ord(ch)]
        pen = SVGPathPen(glyphs)
        glyphs[name].draw(TransformPen(pen, (1, 0, 0, -1, x, 0)))
        paths.append(pen.getCommands())
        bounds = BoundsPen(glyphs)
        glyphs[name].draw(bounds)
        if bounds.bounds:
            bx0, by0, bx1, by1 = bounds.bounds
            left = x + bx0 if left is None else left
            right = x + bx1
            ymin, ymax = min(ymin, by0), max(ymax, by1)
        x += glyphs[name].width + TRACKING
        if i + 1 < len(TEXT):
            x += KERN.get(ch + TEXT[i + 1], 0)
    view_box = f"{left:.0f} {-ymax:.0f} {right - left:.0f} {ymax - ymin:.0f}"
    with open(out, "w") as f:
        f.write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{view_box}"><path d="{" ".join(paths)}"/></svg>')
    print("viewBox", view_box)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2], float(sys.argv[3]), float(sys.argv[4]))
