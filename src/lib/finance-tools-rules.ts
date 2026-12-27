// Cheque register and bank reconciliation rules. Pure functions, unit tested.

export type ChequeStatus = "PREPARED" | "SIGNED" | "ISSUED" | "CLEARED" | "CANCELLED";
export type ChequeStep = "sign" | "issue" | "clear" | "cancel";

const FROM: Record<ChequeStep, ChequeStatus[]> = {
  sign: ["PREPARED"],
  issue: ["SIGNED"],
  clear: ["ISSUED"],
  // Once issued the money has gone: a cheque is only cancelled before that.
  cancel: ["PREPARED", "SIGNED"],
};
const TO: Record<ChequeStep, ChequeStatus> = { sign: "SIGNED", issue: "ISSUED", clear: "CLEARED", cancel: "CANCELLED" };

export function chequeMove(step: ChequeStep, status: ChequeStatus): ChequeStatus | null {
  return FROM[step].includes(status) ? TO[step] : null;
}

export function checkCheque(c: { chequeNumber: string; payee: string; amount: number; chequeDate: string; purpose: string }): string | null {
  if (!/^[A-Za-z0-9-]{1,30}$/.test(c.chequeNumber.trim())) return "Enter the cheque number (letters, digits, dashes).";
  if (c.payee.trim().length < 2) return "Enter who the cheque is made out to.";
  if (!(c.amount > 0) || c.amount > 100_000_000) return "Enter the cheque amount.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(c.chequeDate)) return "Enter the cheque date.";
  if (c.purpose.trim().length < 3) return "Say what the cheque is for.";
  return null;
}

// ---------------------------------------------------------------------------
// Bank statements
// ---------------------------------------------------------------------------

export type StatementRow = { date: string; description: string; reference: string | null; amount: number };

function parseDate(v: string): string | null {
  const t = v.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/.exec(t); // day/month/year
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return null;
}

function parseAmount(v: string): number | null {
  let t = v.trim().replace(/[$\s]/g, "");
  if (!t) return null;
  let neg = false;
  if (/^\(.*\)$/.test(t)) {
    neg = true;
    t = t.slice(1, -1);
  }
  t = t.replace(/,/g, "");
  if (!/^-?\d+(\.\d{1,2})?$/.test(t)) return null;
  const n = Number(t);
  return neg ? -n : n;
}

function splitCsv(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (const ch of line) {
    if (ch === '"') quoted = !quoted;
    else if ((ch === "," || ch === "\t" || ch === ";") && !quoted) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out.map((x) => x.trim());
}

/**
 * Lines pasted from a bank statement: date, description, amount[, reference]
 * (money in positive, out negative; "(1,200.00)" counts as out). A header
 * row is skipped. Returns the rows, or the first problem.
 */
export function parseStatement(text: string): { rows: StatementRow[] } | { error: string } {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const rows: StatementRow[] = [];
  for (const [i, line] of lines.entries()) {
    const cols = splitCsv(line);
    const date = parseDate(cols[0] ?? "");
    if (!date) {
      if (i === 0) continue; // header
      return { error: `Line ${i + 1}: the date "${cols[0] ?? ""}" isn't a date (use 2027-01-31 or 31/01/2027).` };
    }
    if (cols.length < 3) return { error: `Line ${i + 1}: expected date, description, amount.` };
    const amount = parseAmount(cols[2]);
    if (amount === null || amount === 0) return { error: `Line ${i + 1}: the amount "${cols[2]}" isn't an amount.` };
    rows.push({ date, description: cols[1].slice(0, 300) || "—", reference: cols[3]?.slice(0, 100) || null, amount });
  }
  if (rows.length === 0) return { error: "Paste at least one statement line." };
  if (rows.length > 500) return { error: "Paste at most 500 lines at a time." };
  return { rows };
}

/** A book movement on a bank account, as money in (+) or out (-). */
export type BookLine = { id: string; date: string; amount: number; memo: string };

export function signedBookAmount(direction: "DEBIT" | "CREDIT", amount: number): number {
  return direction === "DEBIT" ? amount : -amount;
}

const days = (a: string, b: string) => Math.abs((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);

/**
 * The book movement a statement line most likely is: same amount, within a
 * week, closest date. Null when none, or when two are equally close (a
 * person decides).
 */
export function suggestMatch(line: { date: string; amount: number }, book: BookLine[]): BookLine | null {
  const same = book.filter((b) => Math.round(b.amount * 100) === Math.round(line.amount * 100) && days(b.date, line.date) <= 7);
  if (same.length === 0) return null;
  same.sort((a, b) => days(a.date, line.date) - days(b.date, line.date));
  if (same.length > 1 && days(same[0].date, line.date) === days(same[1].date, line.date)) return null;
  return same[0];
}
