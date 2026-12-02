/** Block edits from the schedule side panel. A successful one closes the drawer; a failed one leaves it open. */
const BLOCK_EDITS = new Set(["edit", "update", "unpin", "delete"]);

export function closeBlockDrawer(action: unknown, ok: boolean) {
  return ok === true && BLOCK_EDITS.has(String(action));
}
