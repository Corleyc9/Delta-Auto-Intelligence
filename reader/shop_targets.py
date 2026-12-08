"""Shop GP/hr and pace targets.

The only copy of these numbers is shop_targets.json. The dashboard imports that
same file from app/lib/goals.ts. Do not hardcode a second set here.
"""
from __future__ import annotations

import json
from pathlib import Path

_PATH = Path(__file__).resolve().parent / "shop_targets.json"
TARGETS = json.loads(_PATH.read_text(encoding="utf-8"))

GP_PER_HOUR_MINIMUM = float(TARGETS["gpPerHourMinimum"])
GP_PER_HOUR_GOAL = float(TARGETS["gpPerHourGoal"])
DAILY_SALES_TARGET = float(TARGETS["dailySalesTarget"])
MONTHLY_OVERHEAD = float(TARGETS["monthlyOverhead"])
BREAK_EVEN_DAY = int(TARGETS["breakEvenDay"])


def gp_per_hour_band(value: float | None) -> str:
    """low under the minimum, caution up to the goal, good at the goal. 0 is not read."""
    if value is None:
        return "unavailable"
    try:
        amount = float(value)
    except (TypeError, ValueError):
        return "unavailable"
    if amount == 0:
        return "unavailable"
    if amount < GP_PER_HOUR_MINIMUM:
        return "low"
    if amount < GP_PER_HOUR_GOAL:
        return "caution"
    return "good"


def gp_per_hour_cause(value: float | None, hours: float = 0) -> str | None:
    """Root-cause label for a posted RO. No label when hours are missing or the rate is at goal."""
    try:
        billed = float(hours or 0)
    except (TypeError, ValueError):
        return None
    if billed <= 0:
        return None
    band = gp_per_hour_band(value)
    if band == "low":
        return "Low GP per billed hour"
    if band == "caution":
        return "GP per hour below goal"
    return None
