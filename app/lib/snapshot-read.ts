/** Read a stored End of Day row the same way GET /api/snapshot does. No writes. */

export const RECENT_SHOP_SNAPSHOTS_SQL = `
    SELECT start_date, end_date, total_sales, gross_profit, labor_sales,
           technicians_json, captured_at
    FROM shop_snapshots
    ORDER BY captured_at DESC, id DESC
    LIMIT 15
  `;

export type StoredSnapshot = {
  startDate: string;
  endDate: string;
  totalSales: number;
  grossProfit: number;
  laborSales: number;
  hoursSold: number;
  technicians: Array<{ name: string; billedHours: number; laborSales: number }>;
  totalROs: number;
  aro: number;
  carCount: number;
  period: "weekly" | "daily" | "last_week";
  capturedAt: string;
  lessAR?: number;
  clearedFromAR?: number;
};

/** Newest matching period in an already newest-first row list. */
export function selectStoredSnapshot(
  rows: Array<Record<string, unknown>>,
  period: "weekly" | "daily" | "last_week",
): StoredSnapshot | null {
  const match = rows.find((row) => {
    const stored = JSON.parse(String(row.technicians_json));
    const rowPeriod = Array.isArray(stored) ? "weekly" : stored.period || "weekly";
    return rowPeriod === period;
  });
  if (!match) return null;
  const stored = JSON.parse(String(match.technicians_json));
  const details = Array.isArray(stored)
    ? { technicians: stored, totalROs: 0, hoursSold: 0, aro: 0, carCount: 0, period: "weekly" as const }
    : stored;
  const hours = Number(details.hoursSold);
  return {
    startDate: String(match.start_date),
    endDate: String(match.end_date),
    totalSales: Number(match.total_sales),
    grossProfit: Number(match.gross_profit),
    laborSales: Number(match.labor_sales),
    ...details,
    hoursSold: Number.isFinite(hours) ? hours : 0,
    capturedAt: String(match.captured_at),
  };
}

/**
 * Hours sold stored beside the financials. An older row that only stored the technician array
 * has no hours figure; the snapshot API reports that as 0, which is not a rate.
 */
export function hoursSoldFromStored(techniciansJson: string): number | null {
  let stored: unknown;
  try {
    stored = JSON.parse(techniciansJson);
  } catch {
    return null;
  }
  if (Array.isArray(stored)) return 0;
  if (!stored || typeof stored !== "object" || !("hoursSold" in stored)) return null;
  const value = Number((stored as { hoursSold?: unknown }).hoursSold);
  return Number.isFinite(value) ? value : null;
}
