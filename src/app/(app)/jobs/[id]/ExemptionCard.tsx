import { prisma } from "@/lib/prisma";
import { Fold } from "@/components/ui";
import ActionForm from "@/components/ActionForm";
import { fieldClass } from "@/components/field-class";
import { formatDate } from "@/lib/format";
import {
  DELIVERED_TO,
  dutyPayable,
  MINISTRY_NAMES,
  type LineMinistry,
} from "@/lib/exemption-procedure";
import { saveExemptionRecordAction } from "../exemption-actions";

const num = (v: unknown) => (typeof v === "number" ? v : null);
const str = (v: unknown) => (typeof v === "string" && v ? v : null);
const money = (cur: string, v: number | null) =>
  v === null
    ? "—"
    : `${cur} ${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Exemption jobs: one record per ministry on the route, the final authorisation, duty amounts and delivery. */
export async function ExemptionCard({
  jobId,
  details,
  route,
  canEdit,
}: {
  jobId: string;
  details: Record<string, unknown>;
  route: LineMinistry[] | null;
  canEdit: boolean;
}) {
  const submissions = await prisma.jobSubmission.findMany({
    where: { jobId },
    orderBy: { submittedAt: "asc" },
    include: {
      agency: { select: { name: true, exemptionRole: true } },
      collectedBy: { select: { name: true } },
    },
  });
  // The route, ministry by ministry: Foreign Affairs, each line ministry, Finance.
  const steps: {
    label: string;
    match: (s: (typeof submissions)[number]) => boolean;
  }[] = [
    {
      label: MINISTRY_NAMES.FOREIGN_AFFAIRS,
      match: (s) =>
        s.agency.exemptionRole === "FIRST" ||
        s.agency.name === MINISTRY_NAMES.FOREIGN_AFFAIRS,
    },
    ...(route ?? []).map((m) => ({
      label: m,
      match: (s: (typeof submissions)[number]) => s.agency.name.trim() === m,
    })),
    {
      label: MINISTRY_NAMES.FINANCE,
      match: (s) =>
        s.agency.exemptionRole === "FINAL" ||
        s.agency.name === MINISTRY_NAMES.FINANCE,
    },
  ];
  const cur = str(details.dutyCurrency) ?? "USD";
  const assessed = num(details.dutyAssessed);
  const exempted = num(details.dutyExempted);
  const payable = dutyPayable({
    dutyAssessed: assessed,
    dutyExempted: exempted,
  });
  const auth = str(details.authorisationNumber);
  const delivered = str(details.deliveredTo);
  const status = `${auth ? `Authorisation ${auth}` : "Not authorised yet"}${delivered ? ` · delivered to ${delivered.toLowerCase()}` : ""}`;
  return (
    <Fold
      id="exemption"
      title="Exemption record"
      status={status}
      tone={delivered ? "good" : auth ? "muted" : "warn"}
    >
      <p className="mb-2 text-sm font-medium text-zinc-800 dark:text-zinc-200">
        Ministry by ministry
      </p>
      <div className="mb-4 overflow-x-auto">
        <table className="w-full min-w-[620px] text-left text-sm">
          <thead className="text-xs text-zinc-500">
            <tr>
              <th className="py-1 pr-3 font-medium">Ministry</th>
              <th className="py-1 pr-3 font-medium">Reference</th>
              <th className="py-1 pr-3 font-medium">Submitted</th>
              <th className="py-1 pr-3 font-medium">Status</th>
              <th className="py-1 font-medium">Answer collected</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {steps.map((st) => {
              const s = [...submissions].reverse().find(st.match);
              return (
                <tr key={st.label}>
                  <td className="py-1.5 pr-3">{st.label}</td>
                  <td className="py-1.5 pr-3 text-zinc-600 dark:text-zinc-400">
                    {s?.reference ?? "—"}
                  </td>
                  <td className="py-1.5 pr-3 text-zinc-600 dark:text-zinc-400">
                    {s ? formatDate(s.submittedAt) : "—"}
                  </td>
                  <td className="py-1.5 pr-3 text-zinc-600 dark:text-zinc-400">
                    {s
                      ? s.status.replace(/_/g, " ").toLowerCase()
                      : "not submitted"}
                  </td>
                  <td className="py-1.5 text-zinc-600 dark:text-zinc-400">
                    {s?.collectedAt
                      ? `${formatDate(s.collectedAt)} · ${s.collectedBy?.name ?? "—"}`
                      : "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!route && (
          <p className="mt-1 text-xs text-zinc-500">
            Choose the ministry route above to list every ministry.
          </p>
        )}
      </div>

      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-md bg-zinc-50 p-3 text-sm dark:bg-zinc-900">
          <p className="text-xs text-zinc-500">Final authorisation</p>
          <p className="font-medium">{auth ?? "—"}</p>
          {str(details.authorisationDate) && (
            <p className="text-xs text-zinc-500">
              {formatDate(new Date(`${details.authorisationDate}T00:00:00Z`))}
            </p>
          )}
        </div>
        <div className="rounded-md bg-zinc-50 p-3 text-sm dark:bg-zinc-900">
          <p className="text-xs text-zinc-500">Government duty</p>
          <p>Assessed {money(cur, assessed)}</p>
          <p>Exempted {money(cur, exempted)}</p>
          <p className="font-medium">Still payable {money(cur, payable)}</p>
        </div>
        <div className="rounded-md bg-zinc-50 p-3 text-sm dark:bg-zinc-900">
          <p className="text-xs text-zinc-500">Delivered</p>
          <p className="font-medium">{delivered ?? "—"}</p>
          {delivered && (
            <p className="text-xs text-zinc-500">
              {formatDate(new Date(`${details.deliveredAt}T00:00:00Z`))} ·
              received by {str(details.receivedBy)}
            </p>
          )}
        </div>
      </div>
      <p className="mb-3 text-xs text-zinc-500">
        Duty amounts are government money, never Portsimex income. Duty
        Portsimex pays on the customer&apos;s behalf is recorded as a re-charged
        cost.
      </p>

      {canEdit && (
        <details>
          <summary className="cursor-pointer text-sm font-medium text-brand-700 hover:underline dark:text-brand-300">
            Update the exemption record
          </summary>
          <ActionForm
            action={saveExemptionRecordAction.bind(null, jobId)}
            submitLabel="Save record"
            keepValues
            className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-4"
          >
            <label className="flex flex-col gap-0.5 text-xs text-zinc-500 sm:col-span-2">
              Authorisation number
              <input
                name="authorisationNumber"
                defaultValue={auth ?? ""}
                maxLength={120}
                className={fieldClass}
              />
            </label>
            <label className="flex flex-col gap-0.5 text-xs text-zinc-500 sm:col-span-2">
              Authorisation date
              <input
                name="authorisationDate"
                type="date"
                defaultValue={str(details.authorisationDate) ?? ""}
                className={fieldClass}
              />
            </label>
            <label className="flex flex-col gap-0.5 text-xs text-zinc-500">
              Currency
              <input
                name="dutyCurrency"
                defaultValue={cur}
                maxLength={3}
                className={fieldClass}
              />
            </label>
            <label className="flex flex-col gap-0.5 text-xs text-zinc-500">
              Duty assessed
              <input
                name="dutyAssessed"
                type="number"
                min="0"
                step="0.01"
                defaultValue={assessed ?? ""}
                className={fieldClass}
              />
            </label>
            <label className="flex flex-col gap-0.5 text-xs text-zinc-500 sm:col-span-2">
              Duty exempted
              <input
                name="dutyExempted"
                type="number"
                min="0"
                step="0.01"
                defaultValue={exempted ?? ""}
                className={fieldClass}
              />
            </label>
            <label className="flex flex-col gap-0.5 text-xs text-zinc-500">
              Delivered to
              <select
                name="deliveredTo"
                defaultValue={delivered ?? ""}
                className={fieldClass}
              >
                <option value="">Not delivered yet</option>
                {DELIVERED_TO.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-0.5 text-xs text-zinc-500">
              Delivered on
              <input
                name="deliveredAt"
                type="date"
                defaultValue={str(details.deliveredAt) ?? ""}
                className={fieldClass}
              />
            </label>
            <label className="flex flex-col gap-0.5 text-xs text-zinc-500 sm:col-span-2">
              Received by (name)
              <input
                name="receivedBy"
                defaultValue={str(details.receivedBy) ?? ""}
                maxLength={120}
                className={fieldClass}
              />
            </label>
          </ActionForm>
        </details>
      )}
    </Fold>
  );
}
