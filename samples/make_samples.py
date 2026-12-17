"""Make the old and new test drawings, the answer key and the correction letter.

    pip install -r samples/requirements.txt
    python samples/make_samples.py

Input:  samples/source/ADU_C_800.pdf (LA County Public Works, not committed)
Output: samples/old.pdf, samples/new.pdf, samples/answer-key.json, samples/corrections.txt

The source PDF stores text as plain glyph codes (code = ASCII - 29). Values are
replaced inside the page's drawing commands, so no hidden copy of the old text
is left behind.

Box positions use PDF points with the origin at the top left of the page as
displayed: [left, top, right, bottom].
"""
import json
import re
from pathlib import Path

import pymupdf

HERE = Path(__file__).parent
SOURCE = HERE / "source" / "ADU_C_800.pdf"
FOOT = 27.0  # plan scale 3/8" = 1'-0", so one foot is 27 points

# "++" and "?+" never backtrack. Without them a 1 MB page takes minutes.
NUM = r"-?(?:\d++(?:\.\d*+)?+|\.\d++)"
PATH = rf"(?:(?:{NUM}\s++{NUM}\s++[ml]|(?:{NUM}\s++){{6}}c|h)\s++)++"
TOKEN = re.compile(
    rf"(?<![\w.<-])(?P<cm>(?:{NUM}\s++){{6}}cm)\b"
    rf"|(?<![\w.<-])(?P<path>{PATH})(?P<paint>b\*|B\*|f\*|[SsbBf]\b)"
    rf"|BT(?P<text>.*?)\bET\b"
    rf"|(?<![\w/])(?P<q>[qQ])(?!\w)",
    re.S,
)
OPERATOR = re.compile(rf"((?:{NUM}\s+)*)([mlch])\s+")
TEXT_POS = re.compile(rf"({NUM})\s+({NUM})(\s+Tm)")
TEXT_HEX = re.compile(r"<([0-9a-fA-F]+)>(\s*Tj)")


def decode(hexes):
    return "".join(chr(int(hexes[i:i + 4], 16) + 29) for i in range(0, len(hexes), 4))


def encode(text):
    return "".join(f"{ord(c) - 29:04x}" for c in text)


def multiply(a, b):
    return (a[0]*b[0] + a[1]*b[2], a[0]*b[1] + a[1]*b[3],
            a[2]*b[0] + a[3]*b[2], a[2]*b[1] + a[3]*b[3],
            a[4]*b[0] + a[5]*b[2] + b[4], a[4]*b[1] + a[5]*b[3] + b[5])


class Sheet:
    """Edits one page. on_text and on_path get positions as displayed."""

    def __init__(self, doc, number):
        self.doc, self.page = doc, doc[number - 1]
        assert self.page.rotation == 270
        self.height = self.page.rect.height

    def rewrite(self, on_text=None, on_path=None):
        stack, ctm = [], (1, 0, 0, 1, 0, 0)
        # Page is rotated 270: displayed x = H - raw y, displayed y = height - raw x.
        media_h = self.page.mediabox.height

        def show(x, y):
            px, py = x*ctm[0] + y*ctm[2] + ctm[4], x*ctm[1] + y*ctm[3] + ctm[5]
            return media_h - py, self.height - px

        def back(X, Y):
            px, py = self.height - Y, media_h - X
            det = ctm[0]*ctm[3] - ctm[1]*ctm[2]
            dx, dy = px - ctm[4], py - ctm[5]
            return (dx*ctm[3] - dy*ctm[2]) / det, (dy*ctm[0] - dx*ctm[1]) / det

        def handle(m):
            nonlocal ctm
            whole = m.group(0)
            if m["q"]:
                if m["q"] == "q":
                    stack.append(ctm)
                elif stack:
                    ctm = stack.pop()
                return whole
            if m["cm"]:
                ctm = multiply(tuple(map(float, m["cm"].split()[:6])), ctm)
                return whole
            if m["path"]:
                if not on_path:
                    return whole
                ops = []
                for nums, op in OPERATOR.findall(m["path"]):
                    v = list(map(float, nums.split()))
                    ops.append((op, [show(*v[i:i + 2]) for i in range(0, len(v), 2)]))
                points = [p for _, pts in ops for p in pts]
                new = on_path(ops, points)
                if new is None:
                    return whole
                if new == []:
                    return ""
                it, out = iter(new), []
                for op, pts in ops:
                    coords = [f"{c:.2f}" for _ in pts for c in back(*next(it))]
                    out.append(" ".join(coords + [op]))
                return "\n".join(out) + "\n" + m["paint"]
            pos, hx = TEXT_POS.search(whole), TEXT_HEX.search(whole)
            if not (on_text and pos and hx) or len(hx[1]) % 4:
                return whole
            X, Y = show(float(pos[1]), float(pos[2]))
            new = on_text(decode(hx[1]), X, Y)
            if new is None:
                return whole
            text, dx = new
            if text == "":
                return ""
            nx, ny = back(X + dx, Y)
            whole = TEXT_HEX.sub(lambda h: f"<{encode(text)}>{h[2]}", whole, count=1)
            return TEXT_POS.sub(lambda p: f"{nx:.2f} {ny:.2f}{p[3]}", whole, count=1)

        xrefs = self.page.get_contents()
        data = self.page.read_contents().decode("latin1")
        data = TOKEN.sub(handle, data).encode("latin1")
        self.doc.update_stream(xrefs[0], data)
        if len(xrefs) > 1:
            self.page.set_contents(xrefs[0])

    def replace(self, old, new, near=None, count=1):
        """Change text. `near` (x, y as displayed) picks one of several copies."""
        hits = []

        def look(text, X, Y):
            if text.strip() == old and (
                near is None or (abs(X - near[0]) < 25 and abs(Y - near[1]) < 25)
            ):
                hits.append(text)
                return new, 0
        self.rewrite(on_text=look)
        if len(hits) != count:
            raise SystemExit(f"page {self.page.number + 1}: {old!r} found {len(hits)} times, wanted {count}")


def narrow_bathroom(doc):
    """Move the bathroom's left wall and its fixtures 1 ft right on sheet A1 (6 ft to 5 ft)."""
    tick_rows = (373.1, 427.4, 522.4, 563.1)

    def on_path(ops, pts):
        flat = all(1150 < x < 1206 and 428 < y < 433 for x, y in pts)
        if flat:  # underline below the word BATH
            return [(x + 7, y) for x, y in pts]
        mx = (min(p[0] for p in pts) + max(p[0] for p in pts)) / 2
        my = (min(p[1] for p in pts) + max(p[1] for p in pts)) / 2
        size = max(max(p[i] for p in pts) - min(p[i] for p in pts) for i in (0, 1))
        if size < 14 and abs(mx - 1124.1) < 1 and any(abs(my - r) < 1 for r in tick_rows):
            return [(x + FOOT, y) for x, y in pts]

        def inside(x, y):
            right = 1060 if y < 372.5 else 1142
            return 1044 < x < right and 304 < y < 563.6
        hit = [inside(*p) for p in pts]
        if not any(hit):
            return None
        if not all(hit):
            if any(op == "c" for op, _ in ops):
                return None
            (x0, y0), (x1, y1) = pts[0], pts[-1]
            diagonal = abs(x0 - x1) > .5 and abs(y0 - y1) > .5
            if len(pts) == 2 and diagonal and size < 60:
                return None  # hatching of a neighbouring wall
        return [(x + FOOT, y) if h else (x, y) for (x, y), h in zip(pts, hit)]

    def on_text(text, X, Y):
        if not (1060 < X < 1215 and 372 < Y < 563):
            return None
        t = text.strip()
        if t in ("LAV.", "W.C.", "2'-0\"", "3'-6\"", "1'-6\""):
            return text, FOOT
        if t == "BATH" or t.endswith("CEILING") or t.startswith("("):
            return text, 7
    Sheet(doc, 2).rewrite(on_text=on_text, on_path=on_path)


def remove_bedroom_smoke_detector(doc):
    removed = []

    def box(x, y):
        return 1128 < x < 1166 and 620 < y < 662

    def on_text(text, X, Y):
        if text.strip() == "S.D" and box(X, Y):
            removed.append("text")
            return "", 0

    def on_path(ops, pts):
        if all(box(*p) for p in pts):
            removed.append("circle")
            return []
    Sheet(doc, 3).rewrite(on_text=on_text, on_path=on_path)
    if removed.count("text") != 1 or "circle" not in removed:
        raise SystemExit(f"smoke detector: removed {removed}")


def attic(doc, size, headroom):
    """The attic note is repeated on five sheets. Change them all so they agree."""
    for page, sizes in {2: 1, 3: 1, 6: 1, 8: 2, 9: 1}.items():
        sheet = Sheet(doc, page)
        if size:
            sheet.replace("22\" X 30\" ATTIC", f"{size} ATTIC", count=sizes)
        sheet.replace("WITH 30\" MIN.", f"WITH {headroom} MIN.", count=1)


def label_and_remove_logos(doc):
    logos = {p.number: [i[0] for i in p.get_images() if i[2] == 155] for p in doc}
    places = {n: doc[n].get_image_rects(x[0])[0] for n, x in logos.items()}
    scans = [i[0] for i in doc[0].get_images() if i[2] == 3517]  # scan with the county seal
    for xref in {x for xs in logos.values() for x in xs}:
        doc[next(n for n, xs in logos.items() if xref in xs)].delete_image(xref)
    for xref in scans:
        doc[0].delete_image(xref)
    text = ("MODIFIED TEST SAMPLE\nNOT FOR CONSTRUCTION\n\n"
            "Based on a public plan by Los Angeles County Public Works. "
            "Changed for software testing. Not endorsed by the County.")
    for n, rect in places.items():
        left = doc[n].insert_textbox(rect + (4, 4, -4, -4), text, fontsize=9.5,
                                     fontname="helv", color=(.75, 0, 0), rotate=270)
        if left < 0:
            raise SystemExit(f"label does not fit on page {n + 1}")


def build(kind):
    doc = pymupdf.open(SOURCE)
    plan = Sheet(doc, 2)
    narrow_bathroom(doc)  # both drawings: the new one only changes the label
    plan.replace("4'-0\" MAX HEIGHT", "5'-0\" MAX HEIGHT")
    if kind == "old":
        plan.replace("4'-6\" x 4'-0\"", "2'-0\" x 2'-0\"")
        plan.replace("2'-8\" x 6'-8\"", "2'-4\" x 6'-8\"")
        plan.replace("3'-0\" x 6'-8\"", "2'-6\" x 6'-8\"")
        plan.replace("Y", "", near=(541, 1414))
        plan.replace("8'-0\" CEILING", "7'-0\" CEILING", near=(1449, 430))
        plan.replace("(6'-0\" x 9'-6\")", "(5'-0\" x 9'-6\")")
        remove_bedroom_smoke_detector(doc)
        attic(doc, "18\" X 24\"", "20\"")
    else:
        plan.replace("3'-0\" x 6'-8\"", "2'-10\" x 6'-8\"")
        plan.replace("6'-0\" x 6'-8\"", "5'-0\" x 6'-8\"")  # nobody asked for this
        attic(doc, None, "20\"")
    label_and_remove_logos(doc)
    doc.set_metadata({"title": f"Modified test sample ({kind}) - not for construction"})
    doc.save(HERE / f"{kind}.pdf", garbage=4, deflate=True)


# number, sentence, answer, old value, new value, (page, text, near) for each drawing, note
WIN_B, DOOR_1 = "4'-6\" x 4'-0\"", "2'-10\" x 6'-8\""
ITEMS = [
    ("Window B is too small, min 5 sq ft", "fixed", "4 sq ft", "18 sq ft",
     (2, "2'-0\" x 2'-0\""), (2, WIN_B), ""),
    ("Window D must be at least 2'-6\" wide", "not_fixed", "2'-0\"", "2'-0\"",
     (2, "2'-0\" x 3'-0\""), (2, "2'-0\" x 3'-0\""), ""),
    ("Door 2 must be at least 2'-8\" wide", "fixed", "2'-4\"", "2'-8\"",
     (2, "2'-4\" x 6'-8\""), (2, "2'-8\" x 6'-8\""), ""),
    ("Door 1 must be at least 3'-0\" wide", "not_fixed", "2'-6\"", "2'-10\"",
     (2, "2'-6\" x 6'-8\""), (2, DOOR_1), "Changed, but not enough."),
    ("Window C must be tempered", "fixed", "blank", "Y",
     (2, "3'-0\" x 2'-0\""), (2, "Y", (545, 1420)), "Old box is the size cell in the same row, because the tempered cell is empty."),
    ("Bedroom ceiling must be at least 7'-6\"", "fixed", "7'-0\"", "8'-0\"",
     (2, "7'-0\" CEILING"), (2, "8'-0\" CEILING", (1479, 433)), ""),
    ("Add a smoke detector in the bedroom", "fixed", "missing", "present",
     None, (3, "S.D", (1147, 642)), "The hallway has its own detector in both drawings. It must not count."),
    ("Attic access must be at least 22\" x 30\" and have 30\" headroom", "partly_fixed",
     "18\" x 24\", 20\" headroom", "22\" x 30\", 20\" headroom",
     (2, "18\" X 24\" ATTIC"), (2, "22\" X 30\" ATTIC"), "Only the size was corrected."),
    ("Hallway is too narrow", "not_sure", None, None, None, None, "The letter gives no minimum width."),
    ("Bathroom must be at least 6'-0\" wide", "not_sure",
     "label 5'-0\", drawn 5'-0\"", "label 6'-0\", drawn 5'-0\"",
     (2, "(5'-0\" x 9'-6\")"), (2, "(6'-0\" x 9'-6\")"), "Label and drawn wall disagree. Needs line measuring."),
    ("Pony wall must be at most 4'-0\" high", "not_fixed", "5'-0\"", "5'-0\"",
     (2, "5'-0\" MAX HEIGHT"), (2, "5'-0\" MAX HEIGHT"), ""),
    ("Engineer must confirm the roof design", "not_sure", None, None, None, None, "Check type is other."),
]


def lines(page):
    for block in page.get_text("dict")["blocks"]:
        for line in block.get("lines", []):
            rect = pymupdf.Rect(line["bbox"]) * page.rotation_matrix
            yield "".join(s["text"] for s in line["spans"]).strip(), rect.normalize()


def find_box(doc, place):
    if place is None:
        return None, None
    page, text, *near = place
    hits = [r for t, r in lines(doc[page - 1]) if t == text]
    if near:
        hits = [r for r in hits if abs(r.x0 + r.width/2 - near[0][0]) < 15
                and abs(r.y0 + r.height/2 - near[0][1]) < 15]
    if len(hits) != 1:
        raise SystemExit(f"{place}: found {len(hits)} times, wanted 1")
    return page, [round(v, 1) for v in hits[0]]


def write_key():
    old, new = pymupdf.open(HERE / "old.pdf"), pymupdf.open(HERE / "new.pdf")
    items = []
    for n, (text, answer, ov, nv, op, np, note) in enumerate(ITEMS, 1):
        old_page, old_box = find_box(old, op)
        new_page, new_box = find_box(new, np)
        items.append(dict(id=n, mistake=text, expected=answer, old_value=ov, new_value=nv,
                          old_page=old_page, old_box=old_box, new_page=new_page,
                          new_box=new_box, note=note))
    page, old_box = find_box(old, (2, "6'-0\" x 6'-8\""))
    _, new_box = find_box(new, (2, "5'-0\" x 6'-8\""))
    key = {
        "warning": "Only the scoring script may read this file. The numbers are made up for testing and are not building rules.",
        "box_format": "PDF points, origin top left of the page as displayed: [left, top, right, bottom]",
        "items": items,
        "extra_changes": [dict(what="Door 4 width", old_value="6'-0\"", new_value="5'-0\"",
                               old_page=page, old_box=old_box, new_page=page, new_box=new_box)],
    }
    (HERE / "answer-key.json").write_text(json.dumps(key, indent=2) + "\n", encoding="utf-8")
    (HERE / "corrections.txt").write_text(
        "".join(f"{i['id']}. {i['mistake']}.\n" for i in items), encoding="utf-8")


if __name__ == "__main__":
    build("old")
    build("new")
    write_key()
    print("Wrote old.pdf, new.pdf, answer-key.json and corrections.txt")
