"use server";

// Expense requests: an officer asks for money for a job; the Operations
// Manager approves (or returns / rejects), Finance pays it out as a staff
// advance, the officer confirms receipt, then records what was actually
// spent with receipts. A manager verifies the receipts -- each line becomes
// a cost on the job, paid from the advance -- and Finance settles any money
// returned or owed. Nobody approves, pays or verifies their own request
// (checked by user id, so combined roles don't get around it).

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { requireJobAccess, requirePermission } from "@/lib/session";
import { audit } from "@/lib/audit";
import { uploadJobFile } from "@/lib/blob";
import { getSettings } from "@/lib/settings";
import { nextFinanceNumber } from "@/lib/numbering";
import { canApproveAmount, hasPermission } from "@/lib/permission-catalog";
import { checkPaymentAuthorization } from "@/lib/finance-rules";
import { makerCheckerError } from "@/lib/maker-checker";
import { chargesLocked, type FinanceStatus } from "@/lib/handover-rules";
import { notify, usersWithPermission } from "@/lib/handover";
import { postAdvanceSettlement, postStaffAdvance, settleExpenseFromAdvance } from "@/lib/ledger";
import { budgetUse, refreshBudgetAlert } from "@/lib/budget";
import { committedOf, exceptionError, overBudgetBy } from "@/lib/budget-rules";
import { canTake, checkRequestLines, checkSpent, settlementOf, type DraftLine, type RequestStatus, type Step } from "@/lib/expense-request-rules";

type State = { error: string | null };
const ok: State = { error: null };

const BILLING = ["NON_BILLABLE", "BILLABLE", "BILLABLE_WITH_MARKUP"] as const;
const PAY_METHODS = ["BANK_TRANSFER", "CASH", "CHECK", "CARD", "MOBILE_MONEY", "OTHER"] as const;
const MAX_RECEIPT = 4 * 1024 * 1024;
const RECEIPT_TYPES = ["application/pdf", "image/jpeg", "image/png"];

// Runs one step in a transaction; a lost race (someone else acted first)
// comes back as a message instead of an error page.
async function guarded(fn: (tx: Prisma.TransactionClient) => Promise<void>): Promise<State | null> {
  try {
    await prisma.$transaction(fn);
    return null;
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Couldn't save -- try again." };
  }
}

function refresh(id: string, jobId: string) {
  revalidatePath(`/expense-requests/${id}`);
  revalidatePath("/expense-requests");
  revalidatePath(`/jobs/${jobId}`);
  revalidatePath("/");
}

const text = (fd: FormData, k: string, max = 500) => String(fd.get(k) ?? "").trim().slice(0, max);

function readLines(fd: FormData): DraftLine[] {
  const desc = fd.getAll("lineDescription").map(String);
  const amount = fd.getAll("lineAmount").map(String);
  const cat = fd.getAll("lineCategory").map(String);
  const billing = fd.getAll("lineBilling").map(String);
  const markup = fd.getAll("lineMarkup").map(String);
  const lines: DraftLine[] = [];
  desc.forEach((d, i) => {
    // Rows left completely empty are ignored.
    if (!d.trim() && !String(amount[i] ?? "").trim()) return;
    const b = BILLING.includes(billing[i] as (typeof BILLING)[number]) ? (billing[i] as DraftLine["billingType"]) : "BILLABLE";
    lines.push({ description: d.trim().slice(0, 300), amount: Number(amount[i]), categoryName: String(cat[i] ?? "").trim().slice(0, 100), billingType: b, markupAmount: b === "BILLABLE_WITH_MARKUP" ? Number(markup[i] || 0) : 0 });
  });
  return lines;
}

async function loadRequest(id: string) {
  return prisma.expenseRequest.findUniqueOrThrow({
    where: { id },
    include: { job: { select: { id: true, jobNumber: true, status: true, financeStatus: true, clientId: true } }, lines: { orderBy: { position: "asc" } } },
  });
}
type Loaded = Awaited<ReturnType<typeof loadRequest>>;

function stepError(r: Loaded, step: Step): string | null {
  return canTake(step, r.status as RequestStatus) ? null : `This request is ${r.status.toLowerCase().replace(/_/g, " ")} -- that step isn't possible now. Reload the page.`;
}

async function writeLines(tx: Prisma.TransactionClient, requestId: string, lines: DraftLine[]) {
  for (const [i, l] of lines.entries()) {
    const category = await tx.expenseCategory.upsert({ where: { name: l.categoryName }, update: {}, create: { name: l.categoryName } });
    await tx.expenseRequestLine.create({
      data: { requestId, position: i, description: l.description, amount: l.amount, categoryId: category.id, billingType: l.billingType, markupAmount: l.markupAmount },
    });
  }
}

// ---------------------------------------------------------------------------
// Officer: raise, correct, cancel
// ---------------------------------------------------------------------------

export async function createExpenseRequestAction(jobId: string, _prev: State, fd: FormData): Promise<State> {
  const user = await requireJobAccess(jobId, "expenses.create");
  const job = await prisma.job.findUniqueOrThrow({ where: { id: jobId }, select: { jobNumber: true, status: true, financeStatus: true } });
  if (job.status === "CLOSED" || job.status === "CANCELLED") return { error: `The job is ${job.status.toLowerCase()}.` };
  if (chargesLocked(job.financeStatus as FinanceStatus)) return { error: "Finance holds this job -- ask Finance to return it before asking for more money." };
  const purpose = text(fd, "purpose", 300);
  if (purpose.length < 3) return { error: "Say what the money is for." };
  const lines = readLines(fd);
  const checked = checkRequestLines(lines);
  if ("error" in checked) return { error: checked.error };

  const id = await prisma.$transaction(async (tx) => {
    const r = await tx.expenseRequest.create({
      data: { requestNumber: await nextFinanceNumber(tx, "ER"), purpose, amount: checked.total, note: text(fd, "note", 1000) || null, jobId, requestedById: user.id },
    });
    await writeLines(tx, r.id, lines);
    await audit(tx, user, {
      action: "EXPENSE_REQUEST_SUBMITTED",
      module: "Expenses",
      entityType: "ExpenseRequest",
      entityId: r.id,
      reference: r.requestNumber,
      jobId,
      message: `${r.requestNumber} for ${job.jobNumber}: ${checked.total.toFixed(2)} requested (${lines.length} line${lines.length === 1 ? "" : "s"}) -- ${purpose}.`,
      after: { lines } as unknown as Prisma.InputJsonValue,
    });
    const approvers = (await usersWithPermission("expenses.approve", tx)).filter((u) => u !== user.id);
    await notify(tx, approvers, jobId, `${r.requestNumber} (${job.jobNumber}): ${user.name} asks for ${checked.total.toFixed(2)} -- ${purpose}.`);
    return r.id;
  });
  revalidatePath(`/jobs/${jobId}`);
  revalidatePath("/expense-requests");
  redirect(`/expense-requests/${id}`);
}

export async function resubmitExpenseRequestAction(id: string, _prev: State, fd: FormData): Promise<State> {
  const r = await loadRequest(id);
  const user = await requireJobAccess(r.jobId, "expenses.create");
  if (r.requestedById !== user.id) return { error: "Only the officer who raised the request can correct it." };
  const err = stepError(r, "resubmit");
  if (err) return { error: err };
  const purpose = text(fd, "purpose", 300);
  if (purpose.length < 3) return { error: "Say what the money is for." };
  const lines = readLines(fd);
  const checked = checkRequestLines(lines);
  if ("error" in checked) return { error: checked.error };
  const before = { purpose: r.purpose, amount: Number(r.amount), lines: r.lines.map((l) => ({ description: l.description, amount: Number(l.amount) })) };

  const failed = await guarded(async (tx) => {
    // Nothing has been paid on a returned request, so its lines are replaced;
    // the previous version is kept in History.
    await tx.expenseRequestLine.deleteMany({ where: { requestId: id } });
    await writeLines(tx, id, lines);
    await tx.expenseRequest.update({ where: { id }, data: { purpose, amount: checked.total, status: "SUBMITTED", submittedAt: new Date(), note: text(fd, "note", 1000) || null } });
    await audit(tx, user, {
      action: "EXPENSE_REQUEST_RESUBMITTED",
      module: "Expenses",
      entityType: "ExpenseRequest",
      entityId: id,
      reference: r.requestNumber,
      jobId: r.jobId,
      message: `${r.requestNumber} corrected and sent again: ${checked.total.toFixed(2)}.`,
      before: before as unknown as Prisma.InputJsonValue,
      after: { purpose, amount: checked.total, lines } as unknown as Prisma.InputJsonValue,
    });
    await notify(tx, (await usersWithPermission("expenses.approve", tx)).filter((u) => u !== user.id), r.jobId, `${r.requestNumber} (${r.job.jobNumber}) was corrected and sent again for approval.`);
  });
  if (failed) return failed;
  refresh(id, r.jobId);
  return ok;
}

export async function cancelExpenseRequestAction(id: string): Promise<State> {
  const r = await loadRequest(id);
  const user = await requireJobAccess(r.jobId, "expenses.create");
  if (r.requestedById !== user.id) return { error: "Only the officer who raised the request can cancel it." };
  const err = stepError(r, "cancel");
  if (err) return { error: err };
  const failed = await guarded(async (tx) => {
    await tx.expenseRequest.update({ where: { id }, data: { status: "CANCELLED" } });
    await audit(tx, user, { action: "EXPENSE_REQUEST_CANCELLED", module: "Expenses", entityType: "ExpenseRequest", entityId: id, reference: r.requestNumber, jobId: r.jobId, message: `${r.requestNumber} cancelled by the officer.` });
  });
  if (failed) return failed;
  refresh(id, r.jobId);
  return ok;
}

// ---------------------------------------------------------------------------
// Operations Manager: approve, return, reject
// ---------------------------------------------------------------------------

export async function decideExpenseRequestAction(id: string, _prev: State, fd: FormData): Promise<State> {
  const user = await requirePermission("expenses.approve");
  const r = await loadRequest(id);
  const decision = text(fd, "decision", 20) as "approve" | "return" | "reject";
  if (!["approve", "return", "reject"].includes(decision)) return { error: "Choose approve, return or reject." };
  const err = stepError(r, decision);
  if (err) return { error: err };
  const self = makerCheckerError(user.id, r.requestedById, "approve");
  if (self) return { error: self };
  const note = text(fd, "note", 1000);
  if (decision !== "approve" && note.length < 3) return { error: decision === "return" ? "Say what the officer should correct." : "Give the reason for rejecting." };
  if (decision === "approve" && !canApproveAmount(user.grant, Number(r.amount))) {
    return { error: `${Number(r.amount).toFixed(2)} is above your approval limit${user.grant.approvalLimit !== null ? ` (${user.grant.approvalLimit.toFixed(2)})` : ""} -- a manager with a higher limit has to approve it.` };
  }
  const status = decision === "approve" ? "APPROVED" : decision === "return" ? "RETURNED" : "REJECTED";
  // Approving commits the money: over the job's budget it needs an authorized exception.
  let exception: { overBudgetApprovedById: string; overBudgetApprovedAt: Date; overBudgetReason: string } | null = null;
  let over = 0;
  if (decision === "approve") {
    const use = await budgetUse(r.jobId);
    over = overBudgetBy(use.budget, committedOf(use), Number(r.amount));
    const reason = text(fd, "overBudgetReason", 500);
    const e = exceptionError(over, hasPermission(user.grant, "payments.authorize"), reason);
    if (e) return { error: e };
    if (over > 0) exception = { overBudgetApprovedById: user.id, overBudgetApprovedAt: new Date(), overBudgetReason: reason };
  }

  const failed = await guarded(async (tx) => {
    // Guarded update: two managers deciding at once can't both win.
    const n = await tx.expenseRequest.updateMany({
      where: { id, status: "SUBMITTED" },
      data: { status, note: note || null, ...(decision === "approve" ? { approvedById: user.id, approvedAt: new Date(), ...(exception ?? {}) } : {}) },
    });
    if (n.count !== 1) throw new Error("Someone else just decided this request -- reload the page.");
    await audit(tx, user, {
      action: decision === "approve" ? "EXPENSE_REQUEST_APPROVED" : decision === "return" ? "EXPENSE_REQUEST_RETURNED" : "EXPENSE_REQUEST_REJECTED",
      module: "Expenses",
      entityType: "ExpenseRequest",
      entityId: id,
      reference: r.requestNumber,
      jobId: r.jobId,
      message: `${r.requestNumber} ${decision === "approve" ? `approved (${Number(r.amount).toFixed(2)})${exception ? `, ${over.toFixed(2)} over the job budget -- exception: ${exception.overBudgetReason}` : ""}` : decision === "return" ? `returned to the officer: ${note}` : `rejected: ${note}`}.`,
    });
    if (decision === "approve") await refreshBudgetAlert(tx, r.jobId, user);
    await notify(tx, [r.requestedById], r.jobId, `${r.requestNumber} (${r.job.jobNumber}) was ${decision === "approve" ? "approved -- Finance will pay it" : decision === "return" ? `returned to you: ${note}` : `rejected: ${note}`}.`);
    if (decision === "approve") {
      await notify(tx, (await usersWithPermission("expenses.pay", tx)).filter((u) => u !== r.requestedById && u !== user.id), r.jobId, `${r.requestNumber} (${r.job.jobNumber}) is approved and ready to pay: ${Number(r.amount).toFixed(2)}.`);
    }
  });
  if (failed) return failed;
  refresh(id, r.jobId);
  return ok;
}

// ---------------------------------------------------------------------------
// Finance: pay out (staff advance)
// ---------------------------------------------------------------------------

export async function payExpenseRequestAction(id: string, _prev: State, fd: FormData): Promise<State> {
  const user = await requirePermission("expenses.pay");
  const r = await loadRequest(id);
  const err = stepError(r, "pay");
  if (err) return { error: err };
  const self = makerCheckerError(user.id, r.requestedById, "pay");
  if (self) return { error: self };
  const settings = await getSettings();
  const auth = checkPaymentAuthorization(Number(r.amount), settings.paymentAuthorizationThreshold, hasPermission(user.grant, "payments.authorize"));
  if (auth) return { error: auth };
  const paidFromId = text(fd, "paidFromId", 50) || null;
  const m = text(fd, "paymentMethod", 30);
  const paymentMethod = (PAY_METHODS as readonly string[]).includes(m) ? (m as (typeof PAY_METHODS)[number]) : null;
  if (!paidFromId || !paymentMethod) return { error: "Choose the cash box or bank account and how it was paid." };
  const reference = text(fd, "paymentReference", 100) || null;
  // Re-checked at payment: the budget may have been lowered, or other money
  // committed, since approval. Without an exception on record, the payer gives one.
  const use = await budgetUse(r.jobId);
  const over = overBudgetBy(use.budget, committedOf(use), 0);
  let exception: { overBudgetApprovedById: string; overBudgetApprovedAt: Date; overBudgetReason: string } | null = null;
  if (over > 0 && !r.overBudgetApprovedById) {
    const reason = text(fd, "overBudgetReason", 500);
    const e = exceptionError(over, hasPermission(user.grant, "payments.authorize"), reason);
    if (e) return { error: e };
    exception = { overBudgetApprovedById: user.id, overBudgetApprovedAt: new Date(), overBudgetReason: reason };
  }

  const failed = await guarded(async (tx) => {
    // Guarded: an approved request is paid once.
    const n = await tx.expenseRequest.updateMany({
      where: { id, status: "APPROVED" },
      data: { status: "PAID", paidById: user.id, paidAt: new Date(), paidFromId, paymentMethod, paymentReference: reference, ...(exception ?? {}) },
    });
    if (n.count !== 1) throw new Error("This request was already paid -- reload the page.");
    await postStaffAdvance(tx, id, user.id);
    await audit(tx, user, {
      action: "EXPENSE_REQUEST_PAID",
      module: "Expenses",
      entityType: "ExpenseRequest",
      entityId: id,
      reference: r.requestNumber,
      jobId: r.jobId,
      message: `${r.requestNumber}: ${Number(r.amount).toFixed(2)} paid to the officer as a staff advance (${paymentMethod.toLowerCase().replace(/_/g, " ")}${reference ? `, ref ${reference}` : ""})${exception ? `; ${over.toFixed(2)} over the job budget -- exception: ${exception.overBudgetReason}` : ""}.`,
    });
    await notify(tx, [r.requestedById], r.jobId, `${r.requestNumber} (${r.job.jobNumber}): ${Number(r.amount).toFixed(2)} was paid to you -- confirm when you have received it.`);
  });
  if (failed) return failed;
  refresh(id, r.jobId);
  return ok;
}

// ---------------------------------------------------------------------------
// Officer: confirm receipt, record what was spent
// ---------------------------------------------------------------------------

export async function confirmReceiptAction(id: string): Promise<State> {
  const r = await loadRequest(id);
  const user = await requireJobAccess(r.jobId, "expenses.create");
  if (r.requestedById !== user.id) return { error: "Only the officer who received the money can confirm it." };
  const err = stepError(r, "receive");
  if (err) return { error: err };
  const failed = await guarded(async (tx) => {
    const n = await tx.expenseRequest.updateMany({ where: { id, status: "PAID" }, data: { status: "RECEIVED", receivedById: user.id, receivedAt: new Date() } });
    if (n.count !== 1) throw new Error("Already confirmed -- reload the page.");
    await audit(tx, user, { action: "EXPENSE_REQUEST_RECEIVED", module: "Expenses", entityType: "ExpenseRequest", entityId: id, reference: r.requestNumber, jobId: r.jobId, message: `${r.requestNumber}: ${user.name} confirmed receiving ${Number(r.amount).toFixed(2)}.` });
  });
  if (failed) return failed;
  refresh(id, r.jobId);
  return ok;
}

export async function submitSpentAction(id: string, _prev: State, fd: FormData): Promise<State> {
  const r = await loadRequest(id);
  const user = await requireJobAccess(r.jobId, "expenses.create");
  if (r.requestedById !== user.id) return { error: "Only the officer who received the money can record what was spent." };
  const err = stepError(r, "submitSpent");
  if (err) return { error: err };

  // Read and check every line first; upload receipts only when all is valid.
  const files: Record<string, File> = {};
  const actuals = r.lines.map((l) => {
    const raw = String(fd.get(`actual_${l.id}`) ?? "").trim();
    const f = fd.get(`receipt_${l.id}`);
    if (f instanceof File && f.size > 0) files[l.id] = f;
    return { id: l.id, actual: raw === "" ? null : Number(raw), hasReceipt: !!files[l.id] || !!l.receiptUrl };
  });
  const checked = checkSpent(actuals);
  if ("error" in checked) return { error: checked.error };
  for (const [i, l] of r.lines.entries()) {
    const f = files[l.id];
    if (!f) continue;
    if (f.size > MAX_RECEIPT) return { error: `Line ${i + 1}: the receipt is larger than 4 MB.` };
    if (!RECEIPT_TYPES.includes(f.type)) return { error: `Line ${i + 1}: upload the receipt as a PDF, JPG or PNG.` };
  }
  const stored: Record<string, { url: string; fileName: string }> = {};
  for (const [lineId, f] of Object.entries(files)) {
    try {
      stored[lineId] = await uploadJobFile(f, `${r.jobId}/receipts`);
    } catch {
      return { error: "A receipt couldn't be stored. Try again." };
    }
  }

  const failed = await guarded(async (tx) => {
    for (const a of actuals) {
      await tx.expenseRequestLine.update({ where: { id: a.id }, data: { actualAmount: a.actual, ...(stored[a.id] ? { receiptUrl: stored[a.id].url, receiptName: stored[a.id].fileName } : {}) } });
    }
    const n = await tx.expenseRequest.updateMany({ where: { id, status: "RECEIVED" }, data: { status: "SPENT_SUBMITTED", spentSubmittedAt: new Date(), note: text(fd, "note", 1000) || null } });
    if (n.count !== 1) throw new Error("This request changed -- reload the page.");
    const diff = settlementOf(Number(r.amount), checked.spent);
    await audit(tx, user, {
      action: "EXPENSE_REQUEST_SPENT_SUBMITTED",
      module: "Expenses",
      entityType: "ExpenseRequest",
      entityId: id,
      reference: r.requestNumber,
      jobId: r.jobId,
      message: `${r.requestNumber}: ${checked.spent.toFixed(2)} spent of ${Number(r.amount).toFixed(2)}${diff > 0 ? `, ${diff.toFixed(2)} to return` : diff < 0 ? `, ${(-diff).toFixed(2)} overspent` : ""}; receipts sent for verification.`,
      after: { actuals: actuals.map((a) => ({ id: a.id, actual: a.actual })) } as unknown as Prisma.InputJsonValue,
    });
    await notify(tx, (await usersWithPermission("expenses.approve", tx)).filter((u) => u !== user.id), r.jobId, `${r.requestNumber} (${r.job.jobNumber}): receipts are ready to verify.`);
  });
  if (failed) return failed;
  refresh(id, r.jobId);
  return ok;
}

// ---------------------------------------------------------------------------
// Operations Manager: verify receipts (or send them back)
// ---------------------------------------------------------------------------

export async function verifySpentAction(id: string, _prev: State, fd: FormData): Promise<State> {
  const user = await requirePermission("expenses.approve");
  const r = await loadRequest(id);
  const decision = text(fd, "decision", 20) === "sendBack" ? "sendBack" : "verify";
  const err = stepError(r, decision);
  if (err) return { error: err };
  const self = makerCheckerError(user.id, r.requestedById, "verify");
  if (self) return { error: self };
  const note = text(fd, "note", 1000);

  if (decision === "sendBack") {
    if (note.length < 3) return { error: "Say what the officer should correct in the receipts." };
    const failed = await guarded(async (tx) => {
      const n = await tx.expenseRequest.updateMany({ where: { id, status: "SPENT_SUBMITTED" }, data: { status: "RECEIVED", note } });
      if (n.count !== 1) throw new Error("This request changed -- reload the page.");
      await audit(tx, user, { action: "EXPENSE_REQUEST_RECEIPTS_RETURNED", module: "Expenses", entityType: "ExpenseRequest", entityId: id, reference: r.requestNumber, jobId: r.jobId, message: `${r.requestNumber}: receipts sent back to the officer: ${note}.` });
      await notify(tx, [r.requestedById], r.jobId, `${r.requestNumber} (${r.job.jobNumber}): your receipts were sent back -- ${note}.`);
    });
    if (failed) return failed;
    refresh(id, r.jobId);
    return ok;
  }

  if (chargesLocked(r.job.financeStatus as FinanceStatus)) return { error: "Finance holds this job -- ask Finance to return it before adding these costs." };
  const spent = r.lines.reduce((s, l) => s + Number(l.actualAmount ?? 0), 0);
  const diff = settlementOf(Number(r.amount), spent);
  // An overspend is money paid beyond what was approved: over the budget it
  // needs an authorized exception, like any other payment.
  let exception: { overBudgetApprovedById: string; overBudgetApprovedAt: Date; overBudgetReason: string } | null = null;
  if (diff < 0) {
    const use = await budgetUse(r.jobId);
    const over = overBudgetBy(use.budget, committedOf(use), -diff);
    const reason = text(fd, "overBudgetReason", 500);
    const e = exceptionError(over, hasPermission(user.grant, "payments.authorize"), reason);
    if (e) return { error: e };
    if (over > 0) exception = { overBudgetApprovedById: user.id, overBudgetApprovedAt: new Date(), overBudgetReason: reason };
  }

  const failed = await guarded(async (tx) => {
    const n = await tx.expenseRequest.updateMany({
      where: { id, status: "SPENT_SUBMITTED" },
      data: { status: diff === 0 ? "CLOSED" : "VERIFIED", verifiedById: user.id, verifiedAt: new Date(), ...(diff === 0 ? { settlementAmount: 0, closedById: user.id, closedAt: new Date() } : {}), ...(exception ?? {}) },
    });
    if (n.count !== 1) throw new Error("This request changed -- reload the page.");
    // Each spent line becomes a cost on the job, paid from the advance.
    for (const l of r.lines) {
      const actual = Number(l.actualAmount ?? 0);
      if (actual <= 0 || l.expenseId) continue;
      const expense = await tx.expense.create({
        data: {
          expenseNumber: await nextFinanceNumber(tx, "EXP"),
          description: `${l.description} (${r.requestNumber})`,
          amount: actual,
          categoryId: l.categoryId,
          vendorId: l.vendorId,
          chargeTypeId: l.chargeTypeId,
          jobId: r.jobId,
          clientId: r.job.clientId,
          billingType: l.billingType,
          markupAmount: l.billingType === "BILLABLE_WITH_MARKUP" ? l.markupAmount : 0,
          status: "PAID",
          incurredAt: r.receivedAt ?? new Date(),
          paidAt: new Date(),
          paymentMethod: r.paymentMethod,
          receiptUrl: l.receiptUrl,
          receiptName: l.receiptName,
          createdById: r.requestedById,
          approvedById: user.id,
          approvedAt: new Date(),
        },
      });
      await tx.expenseRequestLine.update({ where: { id: l.id }, data: { expenseId: expense.id } });
      await settleExpenseFromAdvance(tx, expense.id, id, user.id);
    }
    await audit(tx, user, {
      action: "EXPENSE_REQUEST_VERIFIED",
      module: "Expenses",
      entityType: "ExpenseRequest",
      entityId: id,
      reference: r.requestNumber,
      jobId: r.jobId,
      message: `${r.requestNumber}: receipts verified, ${spent.toFixed(2)} recorded as costs on ${r.job.jobNumber}${diff === 0 ? "; advance fully used and closed" : diff > 0 ? `; ${diff.toFixed(2)} to be returned by the officer` : `; ${(-diff).toFixed(2)} to reimburse to the officer`}.`,
    });
    // Advances become actual costs: usage can go up (overspend) or down.
    await refreshBudgetAlert(tx, r.jobId, user);
    if (diff !== 0) {
      await notify(tx, (await usersWithPermission("expenses.pay", tx)).filter((u) => u !== r.requestedById), r.jobId, `${r.requestNumber} (${r.job.jobNumber}): ${diff > 0 ? `${diff.toFixed(2)} to collect back from the officer` : `${(-diff).toFixed(2)} to reimburse to the officer`}.`);
    }
  });
  if (failed) return failed;
  refresh(id, r.jobId);
  return ok;
}

// ---------------------------------------------------------------------------
// Finance: settle the difference and close
// ---------------------------------------------------------------------------

export async function closeExpenseRequestAction(id: string, _prev: State, fd: FormData): Promise<State> {
  const user = await requirePermission("expenses.pay");
  const r = await loadRequest(id);
  const err = stepError(r, "close");
  if (err) return { error: err };
  const spent = r.lines.reduce((s, l) => s + Number(l.actualAmount ?? 0), 0);
  const diff = settlementOf(Number(r.amount), spent);
  // Reimbursing an overspend is a payment to the requester: not by themselves.
  if (diff < 0) {
    const self = makerCheckerError(user.id, r.requestedById, "pay");
    if (self) return { error: self };
  }
  const moneyAccountId = text(fd, "moneyAccountId", 50) || null;
  if (diff !== 0 && !moneyAccountId) return { error: diff > 0 ? "Choose where the returned money was put." : "Choose where the reimbursement is paid from." };

  const failed = await guarded(async (tx) => {
    const n = await tx.expenseRequest.updateMany({ where: { id, status: "VERIFIED" }, data: { status: "CLOSED", settlementAmount: diff, closedById: user.id, closedAt: new Date() } });
    if (n.count !== 1) throw new Error("This request was already closed -- reload the page.");
    await postAdvanceSettlement(tx, id, diff, moneyAccountId, user.id);
    await audit(tx, user, {
      action: "EXPENSE_REQUEST_CLOSED",
      module: "Expenses",
      entityType: "ExpenseRequest",
      entityId: id,
      reference: r.requestNumber,
      jobId: r.jobId,
      message: `${r.requestNumber} closed: ${diff > 0 ? `${diff.toFixed(2)} returned by the officer` : `${(-diff).toFixed(2)} reimbursed to the officer`}.`,
    });
    await notify(tx, [r.requestedById], r.jobId, `${r.requestNumber} (${r.job.jobNumber}) is closed.`);
  });
  if (failed) return failed;
  refresh(id, r.jobId);
  return ok;
}
