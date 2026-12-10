"""Map Tekmetric profit tables onto the service-manager pay inputs.

The workbook's Commissions sheet says the manager block is
"data from Reports: Financial Reports, Profit Details":

    profit dollars = Profit sales − parts/other (row 15, often blank) − sublet

The shop reader already opens End of Day, whose Profit Summary is the
category table behind that workbook: Labor, Parts, Sublet, Fees, Total,
with Sales, Discounts, Net Sales, Cost, and Profit $. Profit Details is
the repair-order list of the same dollars. We read whichever totals table
is on the page.

Mapping (also documented in the README):

- profitSales is profit before fees. Each Profit $ cell is that row's
  Net Sales minus Cost, and the Total row adds Labor + Parts + Sublet + Fees.
  Fees cost is already inside the Fees row's Profit $, so it is already
  netted out of Total. Pre-fee profit is the sum of Profit $ on every
  category except Fees/Other (Total Profit $ minus the Fees row's Profit $).
  Adding only the fees cost would leave fee sales in the number, so we do
  not do that when the Fees Profit $ row is present. Fees are never
  subtracted again.
- sublet = the Sublet row's Net Sales (fallback: Sublet cost, or a
  Profit Details "Sublet" total). The sheet's sublet cells are hundreds
  to a couple thousand, which is sublet billed, not the thin sublet profit.
- partsOther stays 0 from this feed. Parts Cost is stored for the optional
  "subtract parts cost" setting, which defaults off and never includes fees.
"""

from __future__ import annotations


def money(value: object) -> float:
    text = str(value or "").strip()
    if not text or text in {"-", "—", "–"}:
        return 0.0
    negative = text.startswith("(") and text.endswith(")")
    text = text.replace("$", "").replace(",", "").replace("(", "").replace(")", "").strip()
    if text.startswith("-"):
        negative = True
        text = text[1:].strip()
    try:
        number = float(text)
    except ValueError:
        return 0.0
    return -number if negative else number


def _norm(value: object) -> str:
    return " ".join(str(value or "").strip().lower().split())


def _category(label: str) -> str:
    text = _norm(label)
    if text in {"total", "totals", "grand total"}:
        return "total"
    if text.startswith("labor"):
        return "labor"
    if text.startswith("part"):
        return "parts"
    if text.startswith("sublet"):
        return "sublet"
    if text.startswith("fee") or text.startswith("other") or "surcharge" in text:
        return "fees"
    return ""


def parse_end_of_day_summary(tables: list[list[list[str]]]) -> dict | None:
    """Category rows from an End of Day Profit Summary table."""
    for rows in tables:
        header_index = next(
            (
                index
                for index, row in enumerate(rows)
                if any(_norm(cell) == "net sales" for cell in row)
                and any("profit" in _norm(cell) for cell in row)
            ),
            None,
        )
        if header_index is None:
            continue
        headers = [_norm(cell) for cell in rows[header_index]]
        net_index = headers.index("net sales")
        profit_index = next(index for index, cell in enumerate(headers) if "profit $" in cell or cell in {"profit", "gp $"})
        cost_index = next((index for index, cell in enumerate(headers) if cell == "cost"), None)
        categories: dict[str, dict[str, float]] = {}
        for row in rows[header_index + 1 :]:
            if not row or not str(row[0]).strip():
                continue
            kind = _category(row[0])
            if not kind or max(net_index, profit_index) >= len(row):
                continue
            categories[kind] = {
                "netSales": money(row[net_index]),
                "cost": money(row[cost_index]) if cost_index is not None and cost_index < len(row) else 0.0,
                "profit": money(row[profit_index]),
            }
        if "total" in categories:
            return {"layout": "end_of_day_profit_summary", "categories": categories}
    return None


def parse_profit_details_totals(tables: list[list[list[str]]]) -> dict | None:
    """Totals row of a Profit Details (or similar) report."""
    for rows in tables:
        header_index = next(
            (
                index
                for index, row in enumerate(rows)
                if any("profit" in _norm(cell) or _norm(cell) in {"gp $", "gp$"} for cell in row)
                and any("sublet" in _norm(cell) or "parts cost" in _norm(cell) for cell in row)
            ),
            None,
        )
        if header_index is None:
            continue
        headers = [_norm(cell) for cell in rows[header_index]]

        def column(*names: str) -> int | None:
            for name in names:
                if name in headers:
                    return headers.index(name)
            for index, header in enumerate(headers):
                if any(name in header for name in names):
                    return index
            return None

        profit_index = column("gp $", "gp$", "profit $", "gross profit")
        sublet_index = column("sublet sales", "sublet", "sublets")
        parts_index = column("parts cost", "parts costs")
        fees_index = column("fees", "other cost", "fee cost")
        if profit_index is None:
            continue
        total_row = next(
            (row for row in reversed(rows[header_index + 1 :]) if row and _category(row[0]) == "total"),
            None,
        )
        if total_row is None or profit_index >= len(total_row):
            continue

        def cell(index: int | None) -> float:
            if index is None or index >= len(total_row):
                return 0.0
            return money(total_row[index])

        return {
            "layout": "profit_details",
            "categories": {
                "total": {"netSales": 0.0, "cost": 0.0, "profit": cell(profit_index)},
                "sublet": {"netSales": cell(sublet_index), "cost": 0.0, "profit": 0.0},
                "parts": {"netSales": 0.0, "cost": cell(parts_index), "profit": 0.0},
                "fees": {"netSales": 0.0, "cost": cell(fees_index), "profit": 0.0},
            },
        }
    return None


def pre_fee_profit(categories: dict) -> float:
    """Profit before the Fees/Other row.

    Category Profit $ is Net Sales minus Cost. Total Profit $ adds those
    rows, so fees are already netted out of the total. Summing the non-fee
    rows removes the whole fees line. If the table only has a Total and a
    Fees cost, add that cost back onto Total Profit $.
    """
    others = [row for name, row in categories.items() if name not in {"fees", "total"} and isinstance(row, dict)]
    fees = categories.get("fees") or {}
    total = categories.get("total") or {}
    other_profit = sum(float(row.get("profit") or 0.0) for row in others)
    if other_profit:
        return other_profit
    total_profit = float(total.get("profit") or 0.0)
    fees_profit = float(fees.get("profit") or 0.0)
    if fees_profit:
        return total_profit - fees_profit
    return total_profit + float(fees.get("cost") or 0.0)


def manager_figures(parsed: dict) -> dict:
    categories = parsed.get("categories") or {}
    sublet = categories.get("sublet") or {}
    fees = categories.get("fees") or {}
    parts = categories.get("parts") or {}
    sublet_amount = sublet.get("netSales") or 0.0
    if not sublet_amount:
        sublet_amount = sublet.get("cost") or 0.0
    return {
        "source": parsed.get("layout") or "end_of_day_profit_summary",
        "profitSales": round(pre_fee_profit(categories), 2),
        "partsOther": 0.0,
        "sublet": round(float(sublet_amount), 2),
        "partsCost": round(float(parts.get("cost") or 0.0), 2),
        "feesCost": round(float(fees.get("cost") or 0.0), 2),
        "categories": categories,
    }


def choose_manager_figures(tables: list[list[list[str]]]) -> dict | None:
    """End of Day Profit Summary wins. Profit Details is only a fallback."""
    summary = parse_end_of_day_summary(tables)
    if summary:
        return manager_figures(summary)
    details = parse_profit_details_totals(tables)
    if details:
        return manager_figures(details)
    return None
