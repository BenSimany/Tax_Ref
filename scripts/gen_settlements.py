# -*- coding: utf-8 -*-
"""Generates data/tax/<year>/settlements.json - the list of "favoured
settlements" (יישובים מוטבים) with each one's discount rate and income ceiling.

Source: chapter H of the official "לוח עזר לחישוב מס הכנסה ממשכורת ושכר עבודה"
for that tax year (research/raw/nikuyim_<year>.pdf).

The table is printed in three columns - settlement name, discount rate, income
ceiling - and `pdftotext -layout` interleaves the rows because the page is RTL.
`pdftotext -table` keeps the columns apart, which is what this reads.

Nothing here is inferred. A row is emitted only when the name, the rate and the
ceiling were all read off the same printed line, and every row is cross-checked
against the tier table in chapter E of the same booklet: a (rate, ceiling) pair
that is not one of the printed tiers is a parse failure, not a new tier.
"""
import json
import pathlib
import re
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
RAW = ROOT / "research" / "raw"

YEARS = (2020, 2021, 2022, 2023, 2024, 2025)

# The "ceiling code" that fields 093/193 and 287/327 ask for, which the booklet
# does not print. It was read from the settlement wizard of the official
# simulator, where every settlement carries (rate, ceiling code, symbol).
#
# Only one representative settlement per (rate, code) group is written down
# here, with alternates in case the first is not in that year's main table. The
# generator resolves each group to the (rate, ceiling) pair of its
# representative and then assigns the code to every settlement sharing it, and
# refuses to ship unless every settlement in the year came out with a code.
CEILING_CODE_GROUPS = {
    2020: [
        (700, "02", ["אבטליון", "אבן שמואל", "אדורה"]),
        (900, "04", ["אשלים", "גונן", "טללים"]),
        (1000, "05", ["אבו סנאן", "אבירים", "אבן מנחם"]),
        (1100, "1", ["כפר ורדים"]),
        (1200, "08", ["אבו קורינאת (יישוב)", "אבו תלול"]),
        (1200, "10", ["נהרייה"]),
        (1200, "17", ["אדמית", "בצת", "חניתה", "כפר ראש הנקרה"]),
        (1300, "05", ["מיתר"]),
        (1400, "13", ["בית ג'ן", "ג'ש (גוש חלב)", "חורפיש"]),
        (1400, "16", ["אביבים", "אלוני הבשן", "ברעם"]),
        (1600, "08", ["דימונה", "ערד"]),
        (1600, "10", ["נתיבות", "רהט"]),
        (1800, "13", ["אופקים", "חורה", "ירוחם"]),
        (2000, "14", ["אבשלום", "אוהד", "אור הנר"]),
        (2000, "18", ["קריית שמונה", "שלומי"]),
    ],
    2021: [
        (700, "02", ["אבן שמואל", "אדורה", "אורים"]),
        (900, "04", ["טללים", "יחיעם", "להבות הבשן"]),
        (1000, "05", ["אבירים", "אבן מנחם"]),
        (1100, "1", ["כפר ורדים"]),
        (1200, "08", ["אבו קורינאת (יישוב)", "אבו תלול"]),
        (1200, "10", ["נהרייה"]),
        (1200, "17", ["חניתה", "כפר ראש הנקרה", "נטועה", "שומרה"]),
        (1200, "19", ["ג'ולס", "חצור הגלילית", "טבריה", "טמרה"]),
        (1300, "05", ["מיתר"]),
        (1400, "13", ["בית ג'ן", "ג'ש (גוש חלב)"]),
        (1400, "16", ["ברעם", "דישון", "דפנה", "יובל", "יערה"]),
        (1600, "08", ["דימונה", "ירוחם"]),
        (1600, "10", ["נתיבות", "רהט"]),
        (1800, "13", ["אופקים", "חורה"]),
        (2000, "14", ["אבשלום", "אוהד"]),
        (2000, "18", ["קריית שמונה", "שלומי"]),
    ],
    2022: [
        (700, "02", ["אבן שמואל", "אדורה"]),
        (1000, "05", ["אבירים", "אבן מנחם"]),
        (1200, "06", ["אדמית", "בצת"]),
        (1200, "08", ["אבו קורינאת (יישוב)", "אבו תלול"]),
        (1200, "10", ["נהרייה"]),
        (1200, "19", ["אבו סנאן", "בענה"]),
        (1300, "05", ["מיתר"]),
        (1400, "09", ["אביבים", "אלוני הבשן"]),
        (1400, "13", ["בית ג'ן", "ג'ש (גוש חלב)"]),
        (1600, "08", ["דימונה", "ירוחם"]),
        (1600, "10", ["נתיבות", "רהט"]),
        (1800, "13", ["אופקים", "חורה"]),
        (2000, "13", ["מג'דל שמס", "ע'ג'ר"]),
        (2000, "14", ["אבשלום", "אוהד"]),
    ],
    2023: [
        (700, "02", ["אבן שמואל", "אדורה"]),
        (1000, "05", ["אמירים", "בירייה"]),
        (1200, "06", ["בצת"]),
        (1200, "08", ["אבו קורינאת (יישוב)", "אבו תלול"]),
        (1200, "10", ["נהרייה"]),
        (1400, "09", ["אביבים", "אדמית"]),
        (1400, "13", ["בית ג'ן", "חורפיש"]),
        (1600, "08", ["דימונה"]),
        (1600, "10", ["נתיבות", "רהט"]),
        (1800, "13", ["אופקים", "חורה"]),
        (2000, "13", ["מג'דל שמס", "ע'ג'ר"]),
        (2000, "14", ["אבשלום", "אוהד"]),
    ],
    2024: [
        (700, "02", ["אבן שמואל", "אדורה"]),
        (1000, "05", ["אמירים", "בירייה"]),
        (1200, "06", ["בצת"]),
        (1200, "08", ["אבו קורינאת (יישוב)", "אבו תלול"]),
        (1200, "10", ["נהרייה"]),
        (1200, "19", ["אבו סנאן", "בענה"]),
        (1400, "09", ["אביבים", "אדמית"]),
        (1400, "13", ["חורפיש", "כסרא-סמיע", "מעלות-תרשיחא", "פסוטה"]),
        (1600, "08", ["דימונה"]),
        (1600, "10", ["נתיבות", "רהט"]),
        (1800, "13", ["אופקים", "חורה"]),
        (2000, "13", ["מג'דל שמס", "ע'ג'ר"]),
        (2000, "14", ["אבשלום", "אוהד"]),
    ],
    2025: [
        (700, "02", ["אבן שמואל", "אדורה"]),
        (1000, "05", ["אביגיל", "אמירים"]),
        (1200, "06", ["בצת"]),
        (1200, "08", ["אבו קורינאת (יישוב)", "אבו תלול"]),
        (1200, "10", ["נהרייה"]),
        (1200, "35", ["אבו סנאן", "בענה"]),
        (1300, "05", ["מיתר"]),
        (1400, "09", ["אביבים", "אדמית"]),
        (1400, "13", ["בית ג'ן", "חורפיש"]),
        (1600, "10", ["נתיבות", "רהט"]),
        (1800, "13", ["אופקים", "חורה"]),
        (1800, "19", ["דימונה", "ירוחם"]),
        (2000, "13", ["מג'דל שמס", "ע'ג'ר"]),
        (2000, "14", ["אבשלום", "אוהד"]),
    ],
}

# Two entries the wizard carries that are not settlements in the booklet table.
SPECIAL_CEILING_CODES = {
    "eilat": {"name": "אילת", "discountBps": 1000, "ceilingCode": "15"},
    "securityForces": {"name": "כוחות הביטחון", "discountBps": 500, "ceilingCode": "01"},
}


def assign_ceiling_codes(year, settlements):
    """Resolves each (rate, code) group through a representative settlement and
    hands the code to everyone sharing that rate and ceiling."""
    by_name = {normalise_name(s["name"]): s for s in settlements}
    mapping = {}
    for rate_bps, code, examples in CEILING_CODE_GROUPS[year]:
        found = next((by_name[normalise_name(e)] for e in examples if normalise_name(e) in by_name), None)
        if found is None:
            # A group whose settlements all sit in an appendix for this year.
            # The wizard gives them one rate, the booklet gives them two, and
            # taking the wizard's would be choosing between the two sources.
            continue
        if found["discountBps"] != rate_bps:
            raise SystemExit(
                f"{year}: {found['name']} is {found['discountBps']} bps, not the {rate_bps} the wizard gives"
            )
        key = (rate_bps, found["incomeCeiling"])
        if mapping.get(key, code) != code:
            raise SystemExit(f"{year}: {key} resolves to both {mapping[key]} and {code}")
        mapping[key] = code
    for s in settlements:
        code = mapping.get((s["discountBps"], s["incomeCeiling"]))
        if code is None:
            raise SystemExit(f"{year}: no ceiling code for {s['name']}")
        s["ceilingCode"] = code


def normalise_name(name):
    return re.sub(r"[\s\"'`״׳()\-–־]", "", name)


BIDI = re.compile("[‪-‮‎‏⁦-⁩]")
HEADER = re.compile(r"שם\s*י[יו]שוב")
CELLS = re.compile(r"\s{2,}")
AMOUNT = re.compile(r"^[\d,]{5,}$")
RATE = re.compile(r"^(\d{1,2})%$")
CODE = re.compile(r"^\d{1,5}$")
NAME = re.compile(r"^[^\d]+$")
# One settlement was added part-way through 2021 and the booklet prints the date
# inside the name cell. The RTL text mangles the brackets, so match on the word.
EFFECTIVE_FROM = re.compile(r"מיום[^\d]*(\d{1,2})\.(\d{1,2})\.(\d{2,4})")


def split_effective_date(cell):
    """Separates a name from an inline "from this date" annotation."""
    hit = EFFECTIVE_FROM.search(cell)
    if not hit:
        return cell, None
    day, month, year = (int(x) for x in hit.groups())
    if year < 100:
        year += 2000
    name = cell[: hit.start()].strip(" ()[]־-")
    return name, f"{year:04d}-{month:02d}-{day:02d}"


def join_name(parts):
    """Rebuilds a settlement name from the cells it was split across.

    The page is right-to-left, so a bracketed qualifier comes out of the text
    layer BEFORE the base name: ")יישוב( אבו קורינאת" is really
    "אבו קורינאת )יישוב(". Reading it as printed would record the bracket as the
    whole name and lose the settlement."""
    cells = [re.sub(r"\s+", " ", p).strip() for p in parts if p.strip()]
    if len(cells) > 1 and cells[0].startswith((")", "(")):
        cells = cells[1:] + cells[:1]
    return " ".join(cells).strip(" .*")


def read_row(cells):
    """Reads one printed line of the table: income ceiling, discount rate, the
    settlement name, and in some years a trailing settlement symbol."""
    if len(cells) < 3:
        return None
    ceiling, rate = cells[0], cells[1]
    if not AMOUNT.match(ceiling) or not RATE.match(rate):
        return None
    rest = cells[2:]
    symbol = None
    if len(rest) > 1 and CODE.match(rest[-1]):
        symbol = int(rest[-1])
        rest = rest[:-1]
    name, effective_from = split_effective_date(join_name(rest))
    name = name.strip(" .*")
    if not name or not NAME.match(name):
        return None
    row = {
        "name": name,
        "discountBps": int(RATE.match(rate).group(1)) * 100,
        "incomeCeiling": int(ceiling.replace(",", "")) * 100,
    }
    if symbol is not None:
        row["symbol"] = symbol
    if effective_from is not None:
        row["effectiveFrom"] = effective_from
    return row


def booklet_text(year):
    result = subprocess.run(
        ["pdftotext", "-table", "-enc", "UTF-8", str(RAW / f"nikuyim_{year}.pdf"), "-"],
        capture_output=True,
        check=True,
    )
    return BIDI.sub("", result.stdout.decode("utf-8"))


def shekels(raw):
    return int(raw.replace(",", "")) * 100


def tiers_of(year):
    """The (rate bps, ceiling agorot) pairs the year's rule pack already holds,
    read from chapter E. Used as the allow-list for every parsed row."""
    pack = json.loads((ROOT / "data" / "tax" / str(year) / "rules.json").read_text(encoding="utf-8"))
    tiers = pack["settlements"].get("tiers") or []
    return {(t["bps"], t["incomeCeiling"]) for t in tiers}


# The 2021 and 2023 booklets print appendices after the main table: lists of
# settlements whose rate or ceiling was extended or changed part-way through the
# year, with two rate columns per settlement. Those cannot be reduced to one
# rate for the year, so they are kept apart and the engine refuses to compute
# for a settlement that appears in one.
# The chapter that holds the settlement lists. Everything before it - the
# bracket tables, the adjusted amounts - also prints percentages, so the scan
# starts here and not at page one.
# The text layer reverses the words of a right-to-left heading, so the chapter
# title cannot be matched as a phrase. Its three parts are matched instead.
CHAPTER_PARTS = (re.compile(r"רשימ(?:ות|ת)"), re.compile(r"י+שובים"), re.compile(r"המוטבים"))


def is_chapter_heading(line):
    return all(part.search(line) for part in CHAPTER_PARTS)

# In 2021 the main list is itself printed as "נספח א'", so the word "נספח" says
# nothing on its own. These are the appendices that carry a changed rate or
# ceiling part-way through the year, named explicitly.
APPENDIX_HEAD = re.compile(r"נספח\s*[בגד]['’]?|לפי חוק לתיקון")
RATE_ANY = re.compile(r"\d{1,2}%")


def page_lines(page):
    return [line for line in page.split("\n") if line.strip()]


def two_rate_page(page):
    """A continuation page of an appendix carries no heading of its own. What
    marks it is that its rows hold two rate columns, which the main list never
    does."""
    data = [x for x in page_lines(page) if "%" in x]
    two = [x for x in data if len(RATE_ANY.findall(x)) > 1]
    return len(data) > 0 and len(two) * 2 > len(data)


def is_appendix_page(page):
    head = [re.sub(r"\s+", " ", x.strip()) for x in page_lines(page)[:5]]
    return any(APPENDIX_HEAD.search(x) for x in head) or two_rate_page(page)


def parse(year):
    """Returns (main table rows, appendix blocks, unparsed lines)."""
    rows = {}
    appendices = []
    unparsed = []
    in_chapter = False
    for page in booklet_text(year).split("\f"):
        if not page.strip():
            continue
        if not in_chapter:
            # The chapter title must appear as a heading of the page. It also
            # appears in the table of contents, which is not the chapter.
            head = [re.sub(r"\s+", " ", x.strip()) for x in page_lines(page)[:3]]
            if "תוכן עניינים" in " ".join(head) or not any(is_chapter_heading(x) for x in head):
                continue
            in_chapter = True
        if is_appendix_page(page):
            heading = " | ".join(
                re.sub(r"\s+", " ", x.strip()) for x in page_lines(page)[:3]
            )
            names = []
            for line in page_lines(page):
                cells = [c for c in CELLS.split(line.strip()) if c]
                # Appendix rows carry two (ceiling, rate) pairs; take the names
                # only, because which pair applies depends on the period.
                letters = [c for c in cells if NAME.match(c) and len(c) > 2]
                if "%" in line and letters:
                    names.append(join_name(letters))
            appendices.append({"heading": heading[:300], "settlements": sorted(set(names))})
            continue
        if not HEADER.search(page):
            # A chapter page that is neither the table nor an appendix is the
            # chapter's own explanatory text.
            continue
        for line in page_lines(page):
            if HEADER.search(line):
                continue
            cells = [c for c in CELLS.split(line.strip()) if c]
            row = read_row(cells)
            if row is None:
                # A line that shows a percentage but produced no row is a parse
                # failure, and it must be visible rather than silently dropped.
                if "%" in line:
                    unparsed.append(line.strip())
                continue
            if row["name"] in rows and rows[row["name"]] != row:
                raise SystemExit(f"{year}: {row['name']} appears twice with different values")
            rows[row["name"]] = row
    return sorted(rows.values(), key=lambda r: r["name"]), appendices, unparsed


def main():
    strict = "--strict" in sys.argv
    for year in YEARS:
        settlements, appendices, unparsed = parse(year)
        assign_ceiling_codes(year, settlements)
        allowed = tiers_of(year)
        off_tier = [
            s for s in settlements
            if allowed and (s["discountBps"], s["incomeCeiling"]) not in allowed
        ]
        # Settlements that appear only in an appendix. In 2021 and 2023 these
        # are not variations on main-table rows: they are settlements that the
        # main chapter does not list at all, each with two rate columns for two
        # parts of the year. Leaving them out would tell a resident of one that
        # their settlement is not favoured, which is worse than refusing.
        main_names = {s["name"] for s in settlements}
        split_period = [
            {"name": name, "appendix": a["heading"]}
            for a in appendices
            for name in a["settlements"]
            if name not in main_names
        ]
        split_period.sort(key=lambda s: s["name"])
        overlapping = sorted({n for a in appendices for n in a["settlements"]} & main_names)
        out = ROOT / "data" / "tax" / str(year)
        doc = {
            "schemaVersion": 1,
            "taxYear": year,
            "status": "verified" if not unparsed and not off_tier else "partial",
            "source": f"לוח עזר לחישוב מס הכנסה ממשכורת ושכר עבודה לשנת המס {year}, פרק היישובים המוטבים",
            "count": len(settlements),
            "settlements": settlements,
            "specialCeilingCodes": SPECIAL_CEILING_CODES,
            "splitPeriodSettlements": split_period,
            "settlementsAlsoInAnAppendix": overlapping,
            "splitPeriodNote": (
                "יישוב שמופיע כאן נמצא בנספח של לוח העזר ולא בטבלה הראשית, ובנספח "
                "מופיעים לו שני שיעורי הטבה ושתי תקרות לשתי תקופות בתוך שנת המס. "
                "אי אפשר לייחס לו שיעור אחד לשנה, ולכן יש לקרוא את הנספח עצמו."
            ),
            "appendices": appendices,
            "unparsedLines": unparsed,
            "offTierRows": off_tier,
        }
        (out / "settlements.json").write_text(
            json.dumps(doc, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        print(
            f"wrote {out / 'settlements.json'} settlements: {len(settlements)}"
            f" unparsed: {len(unparsed)} off-tier: {len(off_tier)}"
        )
        if strict and (unparsed or off_tier):
            raise SystemExit(f"{year}: refusing to ship a partial table")


if __name__ == "__main__":
    main()
