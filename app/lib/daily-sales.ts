export type DailySalesDay = {
  date: string;
  sales: number;
  grossProfit: number;
};

/** Latest End of Day row per calendar day. Weekly ranges (start != end) stay out. */
export const MONTH_DAILY_SNAPSHOT_SQL = `
SELECT s.start_date, s.end_date, s.total_sales, s.gross_profit, s.labor_sales, s.captured_at
FROM shop_snapshots s
INNER JOIN (
  SELECT start_date, MAX(captured_at) AS captured_at
  FROM shop_snapshots
  WHERE start_date = end_date
    AND start_date >= ?
    AND start_date <= ?
  GROUP BY start_date
) latest
  ON s.start_date = latest.start_date
 AND s.captured_at = latest.captured_at
ORDER BY s.start_date ASC, s.id DESC
`;

export function collapseDailyRows(rows: Array<Record<string, unknown>>): DailySalesDay[] {
  const seen = new Set<string>();
  const days: DailySalesDay[] = [];
  for (const row of rows) {
    const date = String(row.start_date || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || seen.has(date)) continue;
    const sales = Number(row.total_sales);
    const grossProfit = Number(row.gross_profit);
    if (!Number.isFinite(sales) || !Number.isFinite(grossProfit)) continue;
    seen.add(date);
    days.push({ date, sales, grossProfit });
  }
  return days;
}
