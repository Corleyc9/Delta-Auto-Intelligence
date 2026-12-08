/** The Verify screen's waiting list: pending cycles only, in the order the API returned them. */

export function pendingVerificationRecords<T extends { status: string }>(records: T[]): T[] {
  return records.filter((item) => item.status === "pending");
}

/**
 * GP/hr the Verify screen shows for an RO.
 * The first ticket audit with that RO number wins. A missing audit becomes 0, and the shared band treats 0 as not read.
 */
export function verifyQueueGpPerHour(
  roNumber: string,
  audits: Array<{ roNumber?: string; grossProfitPerHour?: number | null }>,
): number {
  return audits.find((audit) => audit.roNumber === roNumber)?.grossProfitPerHour ?? 0;
}
