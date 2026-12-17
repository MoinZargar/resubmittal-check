"""Check old.pdf and new.pdf. Independent of make_samples.py on purpose.

    python samples/check_samples.py
"""
import json
import sys
from pathlib import Path

import pymupdf

HERE = Path(__file__).parent
docs = {k: pymupdf.open(HERE / f"{k}.pdf") for k in ("old", "new")}
key = json.loads((HERE / "answer-key.json").read_text(encoding="utf-8"))
failed = 0


def check(name, ok):
    global failed
    failed += not ok
    print("ok  " if ok else "FAIL", name)


def count(kind, page, text):
    return docs[kind][page - 1].get_text().count(text)


# (page, text, times in old, times in new)
EXPECT = [
    (2, "2'-0\" x 2'-0\"", 1, 0), (2, "4'-6\" x 4'-0\"", 0, 1),
    (2, "2'-0\" x 3'-0\"", 1, 1),
    (2, "2'-4\" x 6'-8\"", 1, 0), (2, "2'-8\" x 6'-8\"", 0, 1),
    (2, "2'-6\" x 6'-8\"", 1, 0), (2, "2'-10\" x 6'-8\"", 0, 1), (2, "3'-0\" x 6'-8\"", 0, 0),
    (2, "\nY\n", 0, 1),
    (2, "7'-0\" CEILING", 1, 0), (2, "8'-0\" CEILING", 4, 5),
    (3, "S.D", 2, 3),  # legend, hallway, and (new only) bedroom
    (2, "(5'-0\" x 9'-6\")", 1, 0), (2, "(6'-0\" x 9'-6\")", 0, 1),
    (2, "5'-0\" MAX HEIGHT", 1, 1), (2, "4'-0\" MAX HEIGHT", 0, 0),
    (2, "6'-0\" x 6'-8\"", 1, 0), (2, "5'-0\" x 6'-8\"", 0, 1),
]
for page, times in {2: 1, 3: 1, 6: 1, 8: 2, 9: 1}.items():
    EXPECT += [(page, "18\" X 24\" ATTIC", times, 0), (page, "22\" X 30\" ATTIC", 0, times),
               (page, "WITH 20\" MIN.", 1, 1), (page, "WITH 30\" MIN.", 0, 0)]

for kind, doc in docs.items():
    check(f"{kind}: opens, 10 pages, not repaired", len(doc) == 10 and not doc.is_repaired)
    check(f"{kind}: every page says it is a modified sample",
          all("MODIFIED TEST SAMPLE" in " ".join(p.get_text().split()) for p in doc))
for page, text, old, new in EXPECT:
    got = count("old", page, text), count("new", page, text)
    check(f"page {page} {text.strip()!r}: old {got[0]}, new {got[1]}", got == (old, new))

# Every saved box must contain real text.
for item in key["items"] + key["extra_changes"]:
    for kind in docs:
        box = item[f"{kind}_box"]
        if box:
            page = docs[kind][item[f"{kind}_page"] - 1]
            rect = (pymupdf.Rect(box) + (-1, -1, 1, 1)) * page.derotation_matrix
            found = " ".join(page.get_textbox(rect.normalize()).split())
            check(f"{item.get('id', 'extra')} {kind} box holds {found!r}", bool(found))

# Measure the drawn bathroom: inner face of each side wall, at 27 points per foot.
for kind, doc in docs.items():
    page, left, right = doc[1], [], []
    for d in page.get_drawings():
        for it in d["items"]:
            if it[0] != "l":
                rects = [it[1].rect if it[0] == "qu" else it[1]] if it[0] in ("qu", "re") else []
            else:
                rects = [pymupdf.Rect(it[1], it[2]).normalize()]
            for r in rects:
                r = (pymupdf.Rect(r) * page.rotation_matrix).normalize()
                if r.y0 < 310 and 560 < r.y1 < 566 and r.height > 250:
                    (left if r.x1 < 1150 else right).append(r.x1 if r.x1 < 1150 else r.x0)
    feet = (min(right) - max(left)) / 27
    check(f"{kind}: bathroom drawn {feet:.2f} ft wide", abs(feet - 5) < .1)

check("answer key has 12 items", len(key["items"]) == 12)
print(f"\n{failed} failed")
sys.exit(bool(failed))
