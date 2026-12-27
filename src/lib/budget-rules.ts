// Job budgets: what counts against the budget, the alert levels, and when
// an over-budget exception is needed. Pure functions, unit tested.

export const ALERT_LEVELS = [75, 90, 100] as const;

/**
 * Money used on a job:
 * - costs: recorded expenses (not rejected), including those from verified requests;
 * - advances: money approved or paid out on requests whose receipts aren't verified yet;
 * - requested: requests still waiting for a decision (shown, not counted).
 */
export type BudgetUse = { budget: number | null; costs: number; advances: number; requested: number };

const cents = (n: number) => Math.round(n * 100);

export function committedOf(u: Pick<BudgetUse, "costs" | "advances">): number {
  return (cents(u.costs) + cents(u.advances)) / 100;
}

export function remainingOf(u: BudgetUse): number | null {
  return u.budget === null ? null : (cents(u.budget) - cents(committedOf(u))) / 100;
}

/** Percent of the budget used (rounded down), or null without a budget. A zero budget is 100% at any use. */
export function percentUsed(budget: number | null, committed: number): number | null {
  if (budget === null) return null;
  if (cents(budget) <= 0) return committed > 0 ? 100 : 0;
  return Math.floor((cents(committed) * 100) / cents(budget));
}

/** The highest alert level reached: 0, 75, 90 or 100. */
export function alertLevel(budget: number | null, committed: number): number {
  const p = percentUsed(budget, committed);
  if (p === null) return 0;
  return [...ALERT_LEVELS].reverse().find((l) => p >= l) ?? 0;
}

/** By how much `extra` more would go over the budget (0 if it fits, or there is no budget). */
export function overBudgetBy(budget: number | null, committedBefore: number, extra: number): number {
  if (budget === null) return 0;
  const over = cents(committedBefore) + cents(extra) - cents(budget);
  return over > 0 ? over / 100 : 0;
}

/**
 * Whether an over-budget step may go ahead: only with an authorized person
 * (who can authorize payments) giving a reason. Returns an error, or null.
 */
export function exceptionError(over: number, canAuthorize: boolean, reason: string): string | null {
  if (over <= 0) return null;
  if (!canAuthorize) return `This takes the job ${over.toFixed(2)} over its budget. A manager has to raise the budget, or someone who can authorize payments must approve the exception.`;
  if (reason.trim().length < 3) return `This takes the job ${over.toFixed(2)} over its budget -- give the reason for the exception.`;
  return null;
}

export type BudgetTone = "none" | "ok" | "watch" | "warn" | "over";
export function budgetTone(budget: number | null, committed: number): BudgetTone {
  const level = alertLevel(budget, committed);
  if (budget === null) return "none";
  if (overBudgetBy(budget, committed, 0) > 0) return "over";
  return level >= 90 ? "warn" : level >= 75 ? "watch" : "ok";
}
