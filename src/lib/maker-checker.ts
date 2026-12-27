// Maker-checker: the person who asked for something can't also approve,
// pay or verify it. Checked on the server by user id, so holding several
// roles (or full access) never gets around it. Unit tested.

/** Why `actorId` may not act as checker on something made by `makerId`, or null if they may. */
export function makerCheckerError(actorId: string, makerId: string | null | undefined, step: "approve" | "pay" | "verify"): string | null {
  if (!makerId || makerId !== actorId) return null;
  if (step === "approve") return "You raised this yourself -- another manager has to approve it.";
  if (step === "pay") return "You raised this yourself -- someone else in Finance has to pay it.";
  return "You raised this yourself -- another manager has to verify the receipts.";
}
