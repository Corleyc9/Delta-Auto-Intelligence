from __future__ import annotations

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from shop_targets import (  # noqa: E402
    GP_PER_HOUR_GOAL,
    GP_PER_HOUR_MINIMUM,
    gp_per_hour_band,
    gp_per_hour_cause,
)


class ShopTargetTests(unittest.TestCase):
    def test_bands_match_the_shared_json(self) -> None:
        self.assertEqual(GP_PER_HOUR_MINIMUM, 150)
        self.assertEqual(GP_PER_HOUR_GOAL, 190)
        self.assertEqual(gp_per_hour_band(149.99), "low")
        self.assertEqual(gp_per_hour_band(150), "caution")
        self.assertEqual(gp_per_hour_band(189.99), "caution")
        self.assertEqual(gp_per_hour_band(190), "good")
        self.assertEqual(gp_per_hour_band(0), "unavailable")
        self.assertEqual(gp_per_hour_band(None), "unavailable")
        self.assertEqual(gp_per_hour_band(-20), "low")

    def test_causes_skip_missing_hours_and_goal_rate(self) -> None:
        self.assertEqual(gp_per_hour_cause(100, 2), "Low GP per billed hour")
        self.assertEqual(gp_per_hour_cause(160, 2), "GP per hour below goal")
        self.assertIsNone(gp_per_hour_cause(190, 2))
        self.assertIsNone(gp_per_hour_cause(100, 0))


if __name__ == "__main__":
    unittest.main()
