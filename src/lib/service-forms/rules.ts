// Row rules shared by the job page and the server (no database access).

/**
 * Rows Finance relies on are never deleted or changed from the form: a
 * recorded top-up (successful or failed), a reversal, or a reversed row.
 */
export function protectedLine(l: { kind: string; status: string | null; reversalOfId: string | null; reversedBy: { id: string } | null }) {
  return !!l.reversalOfId || !!l.reversedBy || (l.kind === "TOPUP" && (l.status === "SUCCESS" || l.status === "FAILED"));
}
