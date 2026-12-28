import { formatCurrency, formatDate } from "@/lib/format";
import { Card } from "@/components/ui";
import ActionForm from "@/components/ActionForm";
import { fieldClass } from "@/components/field-class";
import SimpleActionButton from "@/components/SimpleActionButton";
import { canSubmit, FINANCE_STAGES, FINANCE_STATUS_LABEL, financeStageOf, readConfirmations, readServiceCharges, type FinanceStatus } from "@/lib/handover-rules";
import { jobChecklist, loadHandover } from "@/lib/handover";
import { isRateActive } from "@/lib/agreement-rules";
import { prisma } from "@/lib/prisma";
import {
  acceptHandoverAction,
  decideAmendmentAction,
  requestAmendmentAction,
  returnHandoverAction,
  startReviewAction,
  submitHandoverAction,
} from "../handover-actions";

const btnPrimary = "rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60";
const btnGreen = "rounded-md bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-60";
const btn = "rounded-md border border-zinc-300 px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800 disabled:opacity-60";

const STATUS_TONE: Record<FinanceStatus, string> = {
  NOT_SUBMITTED: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  PENDING_REVIEW: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
  UNDER_REVIEW: "bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-300",
  RETURNED: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300",
  ACCEPTED: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300",
  AMENDMENT_REQUESTED: "bg-orange-100 text-orange-800 dark:bg-orange-900/40 dark:text-orange-300",
  FINANCIALLY_CLOSED: "bg-zinc-800 text-white dark:bg-zinc-200 dark:text-zinc-900",
};

export async function HandoverCard({
  job,
  money,
  canOperate,
  canSend,
  isFinance,
}: {
  job: { id: string; jobNumber: string; status: string; financeStatus: string; serviceName: string };
  money: { invoiced: number; outstanding: number; unbilled: number; draftLines: number };
  /** Operations: may send the job / ask for a charge change. */
  canOperate: boolean;
  // Operations Manager: reviews the officer's completed file and sends it.
  canSend: boolean;
  /** Finance: may check, accept or return. */
  isFinance: boolean;
}) {
  const status = job.financeStatus as FinanceStatus;
  const [rounds, checklist, jobRow] = await Promise.all([
    loadHandover(job.id),
    jobChecklist(job.id),
    prisma.job.findUniqueOrThrow({
      where: { id: job.id },
      select: {
        clientId: true,
        serviceId: true,
        serviceRequest: {
          select: {
            _count: { select: { lines: true } },
            quote: { select: { quoteNumber: true, status: true, invoice: { select: { id: true } }, items: { select: { description: true, quantity: true, unitPrice: true, variation: { select: { status: true } } } } } },
          },
        },
      },
    }),
  ]);
  const latest = rounds[0];
  // The customer accepted a quotation for this one-service request: its
  // prices are the default charges (a multi-service quotation would be
  // billed again on every job, so those start from the agreed rates).
  const sr = jobRow.serviceRequest;
  const quoted =
    !latest && sr?.quote?.status === "ACCEPTED" && !sr.quote.invoice && sr._count.lines === 1
      ? sr.quote.items
          .filter((i) => !i.variation || i.variation.status === "APPROVED")
          .map((i) => ({ description: `${i.description} (quotation ${sr.quote!.quoteNumber})`, amount: Math.round(Number(i.quantity) * Number(i.unitPrice) * 100) / 100 }))
      : [];
  // With an active agreement, the customer's agreed rate for this service is
  // the default service charge (the officer can still change it).
  const agreed = latest || quoted.length
    ? []
    : (await prisma.clientRate.findMany({ where: { clientId: jobRow.clientId, status: "APPROVED", OR: [{ serviceId: jobRow.serviceId }, { serviceId: null }] }, orderBy: { serviceId: "asc" } }))
        .filter((r) => isRateActive(r))
        .sort((a, b) => Number(b.serviceId === jobRow.serviceId) - Number(a.serviceId === jobRow.serviceId))
        .slice(0, 3);
  const defaults = latest
    ? readServiceCharges(latest.serviceCharges).slice(0, 1)
    : quoted.length
      ? quoted
      : agreed.map((r) => ({ description: `${r.description} (agreed rate, ${r.unit})`, amount: Number(r.price) }));
  const lastReturn = rounds.find((r) => r.outcome === "RETURNED" || r.outcome === "AMENDMENT_APPROVED");
  const stageAt = financeStageOf({ financeStatus: status, ...money });
  const showSubmit = canOperate && canSend && canSubmit(status) && job.status === "COMPLETED";

  return (
    <Card id="handover">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">Operations → Finance</h2>
        <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_TONE[status]}`}>{FINANCE_STATUS_LABEL[status]}</span>
      </div>

      <HandoverSteps at={stageAt} returned={status === "RETURNED"} />

      {/* Returned: what Finance asked for, in red, before anything else */}
      {status === "RETURNED" && lastReturn && (
        <div className="mb-4 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
          <p className="font-semibold">
            {lastReturn.outcome === "AMENDMENT_APPROVED" ? "Charge change approved -- correct the charges and send again." : "Finance returned this job."}
          </p>
          {lastReturn.returnReason && <p className="mt-1">{lastReturn.returnReason}</p>}
          {lastReturn.requiredCorrections && <p className="mt-1 whitespace-pre-line">To fix: {lastReturn.requiredCorrections}</p>}
          {lastReturn.reviewNote && <p className="mt-1">{lastReturn.reviewNote}</p>}
          <p className="mt-1 text-xs opacity-80">
            {lastReturn.reviewedBy?.name ?? "Finance"} · {formatDate(lastReturn.reviewedAt)}
            {lastReturn.correctionDeadline ? ` · fix by ${formatDate(lastReturn.correctionDeadline)}` : ""}
          </p>
        </div>
      )}

      {/* Operations: checklist + service charges + send */}
      {canSubmit(status) && (
        <>
          <ul className="mb-4 flex flex-col gap-1.5 text-sm">
            {checklist.items
              .filter((i) => i.kind === "auto")
              .map((i) => (
                <li key={i.key} className="flex items-start gap-2">
                  <span
                    aria-hidden
                    className={`mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full text-[10px] font-bold text-white ${i.ok ? "bg-emerald-600" : i.level === "warn" ? "bg-amber-500" : "bg-red-600"}`}
                  >
                    {i.ok ? "✓" : "!"}
                  </span>
                  <span className={i.ok ? "text-zinc-600 dark:text-zinc-400" : "text-zinc-900 dark:text-zinc-100"}>
                    {i.label}
                    {i.detail && <span className={`ml-1 text-xs ${i.level === "warn" ? "text-amber-700 dark:text-amber-400" : "text-red-700 dark:text-red-400"}`}>({i.detail})</span>}
                  </span>
                </li>
              ))}
          </ul>
          {job.status !== "COMPLETED" ? (
            <p className="text-sm text-zinc-500">Finish the work and mark the job completed. An Operations Manager then reviews it and sends it to Finance here.</p>
          ) : showSubmit ? (
            <ActionForm action={submitHandoverAction.bind(null, job.id)} submitLabel="Send to Finance" pendingLabel="Sending…" buttonClassName={btnGreen} keepValues>
              <fieldset className="flex flex-col gap-1.5">
                <legend className="mb-1 text-sm font-medium text-zinc-800 dark:text-zinc-200">Confirm</legend>
                {checklist.items
                  .filter((i) => i.kind === "confirm")
                  .map((i) => (
                    <label key={i.key} className="flex items-start gap-2 text-sm text-zinc-700 dark:text-zinc-300">
                      {/* required: the browser checks the ticks first, so typed charges are never lost to a round trip */}
                      <input type="checkbox" name="confirm" value={i.key} required className="mt-0.5 h-4 w-4 accent-brand-600" />
                      {i.label}
                    </label>
                  ))}
              </fieldset>
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-1 text-sm font-medium text-zinc-800 dark:text-zinc-200">
                  Portsimex service charges <span className="font-normal text-zinc-500">(our fee -- costs to re-charge are added automatically)</span>
                </legend>
                {[0, 1, 2].map((n) => (
                  <div key={n} className="grid grid-cols-[1fr_8rem] gap-2">
                    <input
                      name="chargeDescription"
                      aria-label={`Charge ${n + 1} description`}
                      defaultValue={defaults[n]?.description ?? ""}
                      placeholder={n === 0 ? `${job.serviceName} -- service fee` : "Another charge (optional)"}
                      className={fieldClass}
                    />
                    <input
                      name="chargeAmount"
                      aria-label={`Charge ${n + 1} amount`}
                      type="number"
                      min="0.01"
                      step="0.01"
                      defaultValue={defaults[n]?.amount ?? ""}
                      placeholder="Amount"
                      className={fieldClass}
                    />
                  </div>
                ))}
                {checklist.orderCharges.length > 0 && (
                  <p className="text-xs text-zinc-600 dark:text-zinc-400">
                    Added automatically from the order: {checklist.orderCharges.length} line(s),{" "}
                    {formatCurrency(checklist.orderCharges.reduce((s, c) => s + c.amount, 0))} (successful, not reversed).
                  </p>
                )}
                {agreed.length > 0 && <p className="text-xs text-emerald-700 dark:text-emerald-400">Filled in from the customer&apos;s agreed rates -- change if the job differs.</p>}
                <p className="text-xs text-zinc-500">
                  Costs to re-charge: {formatCurrency(checklist.billingTotal)} · All costs on this job: {formatCurrency(checklist.costTotal)}
                </p>
              </fieldset>
              <textarea name="note" rows={2} placeholder="Note for Finance (optional)" className={fieldClass} />
            </ActionForm>
          ) : (
            <p className="text-sm text-zinc-500">Waiting for an Operations Manager to review the completed job and send it to Finance.</p>
          )}
        </>
      )}

      {/* With Finance: the package, and Finance's buttons */}
      {(status === "PENDING_REVIEW" || status === "UNDER_REVIEW") && latest && (
        <div className="flex flex-col gap-4">
          <Package round={latest} />
          {isFinance ? (
            <div className="flex flex-col gap-3 rounded-md border border-zinc-200 p-3 dark:border-zinc-800">
              {status === "PENDING_REVIEW" && <SimpleActionButton action={startReviewAction.bind(null, job.id)} label="Start checking" className={btn} />}
              <ActionForm action={acceptHandoverAction.bind(null, job.id)} submitLabel="Accept -- charges are correct" buttonClassName={btnGreen} confirmMessage="Accept this job? Its charges will be locked and invoicing can start.">
                <input name="note" placeholder="Note (optional)" className={fieldClass} />
              </ActionForm>
              <details>
                <summary className={`${btn} inline-block cursor-pointer list-none text-red-700 dark:text-red-400`}>Return to Operations…</summary>
                <div className="mt-2">
                  <ActionForm action={returnHandoverAction.bind(null, job.id)} submitLabel="Return with these notes">
                    <input name="reason" required placeholder="What is wrong?" className={fieldClass} />
                    <textarea name="corrections" rows={2} placeholder="What must they fix? (optional)" className={fieldClass} />
                    <label className="flex flex-col gap-1 text-xs text-zinc-500">
                      Fix by (optional)
                      <input type="date" name="deadline" className={fieldClass} />
                    </label>
                  </ActionForm>
                </div>
              </details>
            </div>
          ) : (
            <p className="text-sm text-zinc-500">Finance is checking this job. Charges are locked until they answer.</p>
          )}
        </div>
      )}

      {/* Accepted: locked, with the way to ask for a change */}
      {status === "ACCEPTED" && (
        <div className="flex flex-col gap-3 text-sm">
          <p className="text-zinc-600 dark:text-zinc-400">
            Accepted by {latest?.reviewedBy?.name ?? "Finance"}
            {latest?.reviewedAt ? ` on ${formatDate(latest.reviewedAt)}` : ""}. Charges are locked
            {isFinance ? " -- invoice the customer in the Billing box." : "; Finance now invoices the customer."}
          </p>
          {canOperate && (
            <details>
              <summary className={`${btn} inline-block cursor-pointer list-none`}>A charge is wrong -- ask Finance to change it…</summary>
              <div className="mt-2">
                <ActionForm action={requestAmendmentAction.bind(null, job.id)} submitLabel="Send the request to Finance">
                  <textarea name="reason" required rows={2} placeholder="Which charge, what should it be, and why?" className={fieldClass} />
                </ActionForm>
              </div>
            </details>
          )}
        </div>
      )}

      {status === "AMENDMENT_REQUESTED" && latest && (
        <div className="flex flex-col gap-3 text-sm">
          <div className="rounded-md border border-orange-200 bg-orange-50 p-3 text-orange-900 dark:border-orange-900 dark:bg-orange-950/40 dark:text-orange-200">
            <p className="font-semibold">Operations asked to change charges</p>
            <p className="mt-1">{latest.note}</p>
            <p className="mt-1 text-xs opacity-80">
              {latest.submittedBy?.name} · {formatDate(latest.submittedAt)}
            </p>
          </div>
          {isFinance ? (
            <div className="flex flex-col gap-2">
              <ActionForm action={decideAmendmentAction.bind(null, job.id, true)} submitLabel="Approve -- let Operations correct and resend" buttonClassName={btnPrimary}>
                <input name="note" placeholder="Note (optional)" className={fieldClass} />
              </ActionForm>
              <ActionForm action={decideAmendmentAction.bind(null, job.id, false)} submitLabel="Decline the change" buttonClassName={btn}>
                <input name="note" required placeholder="Why is it declined?" className={fieldClass} />
              </ActionForm>
            </div>
          ) : (
            <p className="text-zinc-500">Waiting for Finance to decide.</p>
          )}
        </div>
      )}

      {status === "FINANCIALLY_CLOSED" && <p className="text-sm text-zinc-600 dark:text-zinc-400">Billed, paid and closed. Nothing more to do.</p>}

      {rounds.length > 0 && (
        <details className="mt-4 border-t border-zinc-100 pt-3 dark:border-zinc-800">
          <summary className="cursor-pointer text-sm font-medium text-zinc-600 dark:text-zinc-400">History ({rounds.length})</summary>
          <ol className="mt-2 flex flex-col gap-2 text-xs text-zinc-600 dark:text-zinc-400">
            {rounds.map((r) => (
              <li key={r.id} className="rounded border border-zinc-100 p-2 dark:border-zinc-800">
                <span className="font-semibold text-zinc-800 dark:text-zinc-200">
                  Round {r.round} · {r.kind === "AMENDMENT" ? "charge change" : "sent to Finance"}
                </span>{" "}
                by {r.submittedBy?.name ?? "—"} on {formatDate(r.submittedAt)} → <span className="font-medium">{r.outcome.replace(/_/g, " ").toLowerCase()}</span>
                {r.reviewedBy && ` by ${r.reviewedBy.name}`}
                {r.reviewedAt && ` on ${formatDate(r.reviewedAt)}`}
                {(r.returnReason || r.reviewNote) && <p className="mt-0.5">“{r.returnReason ?? r.reviewNote}”</p>}
              </li>
            ))}
          </ol>
        </details>
      )}
    </Card>
  );
}

function Package({ round }: { round: Awaited<ReturnType<typeof loadHandover>>[number] }) {
  const charges = readServiceCharges(round.serviceCharges);
  const confirmations = readConfirmations(round.confirmations);
  return (
    <div className="rounded-md bg-zinc-50 p-3 text-sm dark:bg-zinc-900/60">
      <p className="text-xs text-zinc-500">
        Round {round.round} · sent by {round.submittedBy?.name ?? "—"} on {formatDate(round.submittedAt)}
      </p>
      <div className="mt-2 grid grid-cols-2 gap-3">
        <div>
          <p className="text-xs text-zinc-500">To bill the customer</p>
          <p className="text-lg font-semibold tabular-nums text-zinc-900 dark:text-zinc-50">{formatCurrency(Number(round.billingTotal))}</p>
        </div>
        <div>
          <p className="text-xs text-zinc-500">Costs on the job</p>
          <p className="text-lg font-semibold tabular-nums text-zinc-900 dark:text-zinc-50">{formatCurrency(Number(round.costTotal))}</p>
        </div>
      </div>
      {charges.length > 0 && (
        <ul className="mt-2 flex flex-col gap-0.5">
          {charges.map((c, i) => (
            <li key={i} className="flex justify-between gap-2">
              <span>{c.description}</span>
              <span className="tabular-nums">{formatCurrency(c.amount)}</span>
            </li>
          ))}
        </ul>
      )}
      {confirmations.length > 0 && (
        <ul className="mt-2 flex flex-col gap-0.5 text-xs">
          {confirmations.map((c) => (
            <li key={c} className={c.startsWith("WARNING") ? "text-amber-700 dark:text-amber-400" : "text-zinc-600 dark:text-zinc-400"}>
              {c.startsWith("WARNING") ? "⚠ " : "✓ "}
              {c.replace(/^WARNING -- /, "")}
            </li>
          ))}
        </ul>
      )}
      {round.note && <p className="mt-2 text-zinc-700 dark:text-zinc-300">“{round.note}”</p>}
    </div>
  );
}

/** The five plain steps from Operations to a closed file. */
export function HandoverSteps({ at, returned }: { at: number; returned?: boolean }) {
  return (
    <ol className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-5">
      {FINANCE_STAGES.map((s, i) => {
        const state = i < at ? "done" : i === at ? (returned ? "back" : "now") : "later";
        return (
          <li
            key={s.key}
            className={`rounded-md border p-2 text-xs ${
              state === "done"
                ? "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200"
                : state === "now"
                  ? "border-brand-300 bg-brand-50 text-brand-900 ring-2 ring-brand-500/30 dark:border-brand-700 dark:bg-brand-950/40 dark:text-brand-100"
                  : state === "back"
                    ? "border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200"
                    : "border-zinc-200 text-zinc-500 dark:border-zinc-800"
            }`}
          >
            <p className="font-semibold">
              {state === "done" ? "✓ " : `${i + 1}. `}
              {s.who}
            </p>
            <p className="mt-0.5 leading-snug">{s.what}</p>
          </li>
        );
      })}
    </ol>
  );
}
