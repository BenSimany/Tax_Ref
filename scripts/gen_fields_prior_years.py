# -*- coding: utf-8 -*-
"""Generates data/tax/<year>/fields.json for tax years 2020-2024.

The field table itself is NOT repeated here. It is imported from
gen_fields_135.py, which holds the verified 2025 catalog, and each prior year
is expressed as a small set of declared deltas against it. Every delta below
was read off that year's own official form 135 (research/raw/forms135/) and is
recorded in research/notes/FORM135_YEARS.md together with how it was checked.

Two structural differences were found between 2021 and 2025, and nothing else:

  1. Code 059, "income from house property", exists in 2020-2024 and was
     REMOVED from the 2025 form. It sits at item 8 of section D, which pushes
     every later item number up by one in those years.
  2. Codes 011/012, the temporary reduction of recuperation pay, exist only in
     2024 and 2025. Their absence pulls every item number after them down by
     one in 2021-2023.

The code set is otherwise identical in every year, which was established by
diffing the 3-digit tokens of all six printed forms (2020-2025) and reading the
context of every single difference by hand.
"""
import pathlib
import sys

# Run with -I for isolation, which keeps the script's own directory off the
# import path, so the sibling generator is made importable explicitly.
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

from gen_fields_135 import (
    F,
    HOUSE_PROPERTY_LAST_YEAR,
    build_doc,
    write_doc,
    year_specific_notes,
)



SERVICE_PAGE = "https://www.gov.il/he/service/itc135"
BLOB = "https://www.gov.il/BlobFolder/service/itc135/he"

# The official file each year's catalog was read from.
FORM_PDF = {
    2024: f"{BLOB}/Service_Pages_Income_tax_annual-report-2024_135-2024-ACC.pdf",
    2023: f"{BLOB}/Service_Pages_Income_tax_annual-report-2023_135-2023.pdf",
    2022: f"{BLOB}/Service_Pages_Income_tax_annual-report-2022_annual-singular-report-2022_135-2022.pdf",
    2021: f"{BLOB}/Service_Pages_Income_tax_annual-report-2021_135%20-%202021.pdf",
    2020: f"{BLOB}/Service_Pages_Income_tax_annual-report-2020_135%20-%202020.pdf",
}

# Item 8 of section D in every year that has it. Its note, which carries that
# year's monthly adjusted ceiling for exempt residential rent, is built by
# gen_fields_135.year_specific_notes from the year's rule pack.
HOUSE_PROPERTY_LABEL = "הכנסה מנכס בית, שאינה הכנסה מחברת בית"


def house_property_row(year):
    return ("059", "", HOUSE_PROPERTY_LABEL, "D", 8, "money", year_specific_notes(year)["059"])


# The deduction of rent paid against income from a single apartment was added
# to the form in 2023; the 2021 and 2022 forms do not mention it.
SINGLE_APARTMENT_FROM_YEAR = 2023

# Codes 011/012, the temporary reduction of recuperation pay, exist in 2024 and
# 2025 only. Both the form and the standing order are limited to those years.
RECUPERATION_YEARS = (2024, 2025)


def note_overrides(year):
    """Notes that change with the form's own wording rather than with a figure.
    Everything that is only a figure comes from the rule pack instead."""
    if year >= SINGLE_APARTMENT_FROM_YEAR:
        return {}
    return {
        "222": (
            "קיום הכנסה משכר דירה אינו פוסל 135. הפחתת שכר דירה ששולם בעד דירה יחידה "
            f"הונהגה בטופס משנת המס {SINGLE_APARTMENT_FROM_YEAR} ואינה חלה בשנה זו."
        )
    }


def shifted_line(line, year):
    """The printed item number of a 2025 field in that year's form.

    2024 carries field 059 at item 8, so every 2025 item from 8 on moves up by
    one. 2021-2023 carry 059 as well but lack items 011/012 at item 32, so the
    two shifts cancel from item 33 on and only items 8-32 move up by one."""
    if line is None or line < 8:
        return line
    if year == 2024:
        return line + 1
    return line + 1 if line <= 32 else line


def fields_for(year):
    overrides = note_overrides(year)
    rows = [house_property_row(year)]
    for code, pair, label, section, line, kind, note in F:
        if code == "011" and year not in RECUPERATION_YEARS:
            continue
        rows.append((code, pair, label, section, shifted_line(line, year), kind,
                     overrides.get(code, note)))
    expected = len(F) + 1 - (0 if year in RECUPERATION_YEARS else 1)
    if len(rows) != expected:
        raise SystemExit("year %s produced %s rows, expected %s" % (year, len(rows), expected))
    return rows


def main():
    for year in (2024, 2023, 2022, 2021, 2020):
        doc = build_doc(year, fields_for(year), [FORM_PDF[year], SERVICE_PAGE], "2026-11-14")
        write_doc(doc)


if __name__ == "__main__":
    main()
