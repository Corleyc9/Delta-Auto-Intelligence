from __future__ import annotations

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from parsers.profit_summary import choose_manager_figures, parse_end_of_day_summary


EOD = [[
    ["", "Sales", "Discounts", "Net Sales", "Cost", "Profit $", "Profit %"],
    ["Labor", "$22,000.00", "$0.00", "$22,000.00", "$0.00", "$22,000.00", "100%"],
    ["Parts", "$18,000.00", "$0.00", "$18,000.00", "$9,100.00", "$8,900.00", "49%"],
    ["Sublet", "$525.12", "$0.00", "$525.12", "$400.00", "$125.12", "24%"],
    ["Fees", "$200.00", "$0.00", "$200.00", "$40.00", "$160.00", "80%"],
    ["Total", "$40,725.12", "$0.00", "$40,725.12", "$9,540.00", "$31,185.12", "77%"],
]]

DETAILS = [[
    ["RO #", "Total Sales", "Parts Cost", "Sublet", "GP $"],
    ["44001", "$500.00", "$200.00", "$25.00", "$180.00"],
    ["Total", "$20,832.98", "$9,100.00", "$525.12", "$11,200.00"],
]]


class ProfitSummaryTests(unittest.TestCase):
    def test_end_of_day_maps_profit_sublet_and_fees(self) -> None:
        figures = choose_manager_figures(EOD)
        assert figures is not None
        self.assertEqual(figures["source"], "end_of_day_profit_summary")
        self.assertEqual(figures["profitSales"], 31185.12)
        self.assertEqual(figures["sublet"], 525.12)
        self.assertEqual(figures["partsOther"], 40.0)
        self.assertEqual(figures["partsCost"], 9100.0)
        parsed = parse_end_of_day_summary(EOD)
        assert parsed is not None
        self.assertEqual(parsed["categories"]["labor"]["netSales"], 22000.0)

    def test_profit_details_totals_win_over_end_of_day(self) -> None:
        figures = choose_manager_figures(DETAILS + EOD)
        assert figures is not None
        self.assertEqual(figures["source"], "profit_details")
        self.assertEqual(figures["profitSales"], 11200.0)
        self.assertEqual(figures["sublet"], 525.12)
        self.assertEqual(figures["partsCost"], 9100.0)
        self.assertEqual(figures["partsOther"], 0.0)

    def test_empty_tables(self) -> None:
        self.assertIsNone(choose_manager_figures([[["Name", "Hours"]]]))


if __name__ == "__main__":
    unittest.main()
