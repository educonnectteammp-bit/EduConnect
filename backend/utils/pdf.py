"""A small, dependency-free PDF writer for tabular reports.

It produces PDF 1.4 documents using the standard Helvetica fonts that every PDF reader
provides, so nothing is embedded or downloaded. Enough for attendance reports: a
title, a few subtitle lines, a table that repeats its header on every page, page
numbers, and landscape pages for wide tables.

Text is encoded as WinAnsi (Latin-1 subset); characters outside it are replaced with
"?". Cell text that does not fit its column is shortened with "...".
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, field

# Helvetica glyph widths (1/1000 em) for ASCII 32..126, from the standard AFM metrics.
_WIDTHS = [
    278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
    556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
    1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
    667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
    333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
    556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
]  # fmt: skip


def text_width(text: str, size: float, bold: bool = False) -> float:
    total = 0
    for ch in text:
        code = ord(ch)
        total += _WIDTHS[code - 32] if 32 <= code <= 126 else 556
    # Helvetica-Bold is about 5% wider on average.
    return total * size / 1000 * (1.05 if bold else 1.0)


def _encode(text: str) -> bytes:
    safe = text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
    return safe.encode("cp1252", errors="replace")


def fit(text: str, width: float, size: float, bold: bool = False) -> str:
    if text_width(text, size, bold) <= width:
        return text
    ellipsis = "..."
    while text and text_width(text + ellipsis, size, bold) > width:
        text = text[:-1]
    return text + ellipsis if text else ""


@dataclass
class _Page:
    commands: list[bytes] = field(default_factory=list)

    def text(self, x: float, y: float, value: str, size: float, bold: bool = False) -> None:
        font = b"/F2" if bold else b"/F1"
        self.commands.append(
            b"BT " + font + b" %.1f Tf %.2f %.2f Td (" % (size, x, y) + _encode(value) + b") Tj ET"
        )

    def line(self, x1: float, y1: float, x2: float, y2: float, gray: float = 0.75) -> None:
        self.commands.append(b"%.2f G 0.5 w %.2f %.2f m %.2f %.2f l S" % (gray, x1, y1, x2, y2))

    def fill(self, x: float, y: float, w: float, h: float, gray: float) -> None:
        self.commands.append(b"%.2f g %.2f %.2f %.2f %.2f re f 0 g" % (gray, x, y, w, h))


def table_pdf(
    *,
    title: str,
    subtitle: Sequence[str],
    columns: Sequence[str],
    rows: Sequence[Sequence[object]],
    footer: str = "",
    landscape: bool | None = None,
) -> bytes:
    """Render a report table as a PDF document."""
    if landscape is None:
        landscape = len(columns) > 6
    page_w, page_h = (842.0, 595.0) if landscape else (595.0, 842.0)
    margin = 36.0
    size = 8.0 if len(columns) > 8 else 9.0
    row_h = size + 6
    usable = page_w - 2 * margin

    # Column widths: proportional to the longest text, at least the header width.
    cells = [[str(c) for c in columns]] + [["" if v is None else str(v) for v in r] for r in rows]
    natural = [
        max(text_width(row[i], size, bold=(j == 0)) for j, row in enumerate(cells) if i < len(row))
        + 8
        for i in range(len(columns))
    ]
    scale = min(1.0, usable / sum(natural)) if natural else 1.0
    widths = [w * scale for w in natural]
    if sum(widths) < usable and widths:
        widths[0] += usable - sum(widths)

    pages: list[_Page] = []

    def new_page() -> tuple[_Page, float]:
        page = _Page()
        pages.append(page)
        y = page_h - margin
        if len(pages) == 1:
            page.text(margin, y - 14, title, 14, bold=True)
            y -= 22
            for line in subtitle:
                page.text(margin, y - 10, fit(line, usable, 9), 9)
                y -= 13
            y -= 6
        return page, y

    def header(page: _Page, y: float) -> float:
        page.fill(margin, y - row_h + 2, usable, row_h, 0.92)
        x = margin
        for col, width in zip(columns, widths, strict=False):
            page.text(x + 4, y - size - 1, fit(str(col), width - 8, size, True), size, bold=True)
            x += width
        page.line(margin, y - row_h + 2, margin + usable, y - row_h + 2, 0.5)
        return y - row_h

    page, y = new_page()
    y = header(page, y)
    if not rows:
        page.text(margin + 4, y - size - 1, "No records for this selection.", size)
    for row in rows:
        if y - row_h < margin + 20:
            page, y = new_page()
            y = header(page, y)
        x = margin
        for value, width in zip(row, widths, strict=False):
            text = "" if value is None else str(value)
            page.text(x + 4, y - size - 1, fit(text, width - 8, size), size)
            x += width
        page.line(margin, y - row_h + 2, margin + usable, y - row_h + 2)
        y -= row_h

    total = len(pages)
    for number, pg in enumerate(pages, start=1):
        label = f"Page {number} of {total}"
        pg.text(page_w - margin - text_width(label, 8), margin - 16, label, 8)
        if footer:
            pg.text(margin, margin - 16, fit(footer, usable * 0.7, 8), 8)

    return _assemble(pages, page_w, page_h)


def receipt_pdf(
    *,
    college: str,
    address: str,
    contact: str,
    title: str,
    lines: Sequence[tuple[str, str]],
    amount: str,
    amount_words: str,
    summary: Sequence[tuple[str, str]],
    note: str | None = None,
    stamp: str | None = None,
    footer: str = "",
) -> bytes:
    """A one-page A5 (landscape A4 halves badly on office printers, so A5 portrait)
    payment receipt: college heading, label/value lines, the amount in figures and
    words, the fee position, and an optional stamp such as CANCELLED."""
    page_w, page_h = 420.0, 595.0  # A5 portrait
    margin = 30.0
    usable = page_w - 2 * margin
    page = _Page()
    y = page_h - margin

    page.text(margin, y - 14, fit(college, usable, 14, True), 14, bold=True)
    y -= 20
    for text in (address, contact):
        if text:
            page.text(margin, y - 9, fit(text, usable, 8.5), 8.5)
            y -= 12
    y -= 4
    page.line(margin, y, margin + usable, y, 0.3)
    y -= 22
    page.text(margin, y, title.upper(), 12, bold=True)
    if stamp:
        width = text_width(stamp, 10, True) + 12
        x = margin + usable - width
        page.fill(x, y - 4, width, 16, 0.85)
        page.text(x + 6, y, stamp, 10, bold=True)
    y -= 20

    label_w = 110.0
    for label, value in lines:
        page.text(margin, y, fit(label, label_w - 6, 9), 9)
        page.text(margin + label_w, y, fit(str(value), usable - label_w, 9, True), 9, bold=True)
        y -= 15

    y -= 6
    page.fill(margin, y - 34, usable, 42, 0.93)
    page.text(margin + 8, y - 8, "Amount received", 9)
    page.text(margin + label_w, y - 8, fit(amount, usable - label_w - 8, 13, True), 13, bold=True)
    page.text(margin + 8, y - 26, fit(amount_words, usable - 16, 8.5), 8.5)
    y -= 52

    for label, value in summary:
        page.text(margin, y, fit(label, usable - 120, 9), 9)
        page.text(margin + usable - text_width(value, 9), y, value, 9)
        y -= 14
    if note:
        y -= 6
        page.text(margin, y, fit(note, usable, 9, True), 9, bold=True)
        y -= 14

    page.line(margin, margin + 40, margin + usable, margin + 40, 0.6)
    page.text(
        margin + usable - text_width("Authorised signatory", 8.5),
        margin + 28,
        "Authorised signatory",
        8.5,
    )
    if footer:
        page.text(margin, margin + 10, fit(footer, usable, 7), 7)
    return _assemble([page], page_w, page_h)


def _assemble(pages: list[_Page], page_w: float, page_h: float) -> bytes:
    objects: list[bytes] = []

    def add(body: bytes) -> int:
        objects.append(body)
        return len(objects)

    catalog = add(b"")  # placeholder, filled below
    pages_obj = add(b"")
    font_regular = add(
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"
    )
    font_bold = add(
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"
    )
    kids: list[int] = []
    for page in pages:
        content = b"\n".join(page.commands)
        stream = add(b"<< /Length %d >>\nstream\n" % len(content) + content + b"\nendstream")
        kids.append(
            add(
                b"<< /Type /Page /Parent %d 0 R /MediaBox [0 0 %.0f %.0f] "
                b"/Resources << /Font << /F1 %d 0 R /F2 %d 0 R >> >> /Contents %d 0 R >>"
                % (pages_obj, page_w, page_h, font_regular, font_bold, stream)
            )
        )
    objects[catalog - 1] = b"<< /Type /Catalog /Pages %d 0 R >>" % pages_obj
    objects[pages_obj - 1] = b"<< /Type /Pages /Kids [%s] /Count %d >>" % (
        b" ".join(b"%d 0 R" % k for k in kids),
        len(kids),
    )

    out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets: list[int] = []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += b"%d 0 obj\n" % number + body + b"\nendobj\n"
    xref = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1)
    for offset in offsets:
        out += b"%010d 00000 n \n" % offset
    out += b"trailer\n<< /Size %d /Root %d 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (
        len(objects) + 1,
        catalog,
        xref,
    )
    return bytes(out)
