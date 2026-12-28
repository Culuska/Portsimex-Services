import { CUSTOMER_PORTAL_ENABLED } from "@/lib/portal-rules";
import { creditState } from "@/lib/finance-rules";
import { jobScopeWhere, requirePermission } from "@/lib/session";
import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { Badge, ButtonLink, Card, EmptyState, PageHeader, StatCard } from "@/components/ui";
import { formatCurrency, formatDate } from "@/lib/format";
import { invoiceBalance, invoiceGrandTotal, invoiceNetOfTax, invoicePaid } from "@/lib/invoices";
import { financialsOf, jobFinanceSelect } from "@/lib/jobs";
import { clientCredits } from "@/lib/finance";
import { SERVICE_CATEGORIES, SERVICE_CATEGORY_LABELS } from "@/lib/service-templates";
import { AGREEMENT_TYPE_LABELS, RATE_BASED_SERVICE_TYPES, SERVICE_TYPE_LABELS } from "@/lib/services";
import ClientForm from "../ClientForm";
import NoteForm from "../NoteForm";
import FollowUpForm from "../FollowUpForm";
import { updateClientAction, toggleFollowUpAction } from "../actions";
import { addContactAction, reactivateClientAction, removeContactAction, suspendClientAction, verifyClientAction } from "../check-actions";
import ActionForm from "@/components/ActionForm";
import { fieldClass } from "@/components/field-class";
import SimpleActionButton from "@/components/SimpleActionButton";
import { hasPermission } from "@/lib/permission-catalog";
import { RatesCard } from "./RatesCard";
import { PortalAccessCard } from "./PortalAccessCard";
import { isSuperAdmin } from "@/lib/roles";

export default async function ClientDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const viewer = await requirePermission("clients.view");
  const { id } = await params;
  const client = await prisma.client.findUnique({
    where: { id },
    include: {
      shipments: { orderBy: { createdAt: "desc" } },
      invoices: { orderBy: { issueDate: "desc" }, include: { items: true, payments: true } },
      serviceRequests: { orderBy: { createdAt: "desc" }, take: 20, include: { lines: { include: { service: true } } } },
      jobs: {
        where: jobScopeWhere(viewer),
        orderBy: { createdAt: "desc" },
        include: { service: true, responsible: true, documents: { where: { received: true } }, ...jobFinanceSelect },
      },
      quotes: { orderBy: { issueDate: "desc" } },
      clientNotes: { orderBy: { createdAt: "desc" }, include: { author: true } },
      followUps: { orderBy: { dueDate: "asc" } },
      serviceRates: true,
      contacts: { orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }] },
      verifiedBy: { select: { name: true } },
    },
  });

  if (!client) notFound();

  // 360° financials across everything billed and spent for this client.
  const costs = await prisma.expense.aggregate({
    where: {
      status: { not: "REJECTED" },
      OR: [{ clientId: client.id }, { job: { clientId: client.id } }, { shipment: { clientId: client.id } }],
    },
    _sum: { amount: true },
  });
  const issued = client.invoices.filter((i) => !["DRAFT", "CANCELLED"].includes(i.status));
  const today = new Date(new Date().setHours(0, 0, 0, 0));
  const revenue = issued.reduce((s, i) => s + invoiceNetOfTax(i), 0);
  const paid = issued.reduce((s, i) => s + Math.min(invoicePaid(i.payments), invoiceGrandTotal(i)), 0);
  const overdue = issued
    .filter((i) => i.dueDate < today)
    .reduce((s, i) => s + Math.max(invoiceBalance(i), 0), 0);
  const outstanding = issued.reduce((s, i) => s + Math.max(invoiceBalance(i), 0), 0);
  const creditCheck = creditState(client.creditLimit === null ? null : Number(client.creditLimit), outstanding);
  const credit = (await clientCredits(prisma, client.id)).reduce((s, c) => s + c.remaining, 0);
  const directCosts = Number(costs._sum.amount ?? 0);
  const grossProfit = revenue - directCosts;
  const margin = revenue > 0 ? Math.round((grossProfit / revenue) * 1000) / 10 : null;
  const jobsByCategory = SERVICE_CATEGORIES.map((c) => ({
    category: c,
    total: client.jobs.filter((j) => j.service.category === c).length,
    open: client.jobs.filter((j) => j.service.category === c && ["OPEN", "IN_PROGRESS", "WAITING"].includes(j.status)).length,
  })).filter((r) => r.total > 0);
  const documents = client.jobs.flatMap((j) => j.documents.map((d) => ({ ...d, jobNumber: j.jobNumber, jobId: j.id })));

  const boundUpdate = updateClientAction.bind(null, client.id);
  const canCheck = hasPermission(viewer.grant, "requests.approve");
  const canEdit = hasPermission(viewer.grant, "clients.manage");
  const serviceRates = Object.fromEntries(
    client.serviceRates.map((r) => [r.serviceType, r.markupPercent.toString()]),
  );

  return (
    <div>
      <PageHeader
        title={client.name}
        description={`Client 360° · Code ${client.mnemonic} · ${client.clientType.replace(/_/g, " ").toLowerCase()}${client.contactPerson ? ` · ${client.contactPerson}` : ""}${client.paymentTermsDays !== null ? ` · net ${client.paymentTermsDays} days` : ""}`}
        action={
          <div className="flex items-center gap-3">
            <Link href={`/finance/reports/statement?client=${client.id}&from=${new Date().getFullYear()}-01-01`} className="rounded-md border border-zinc-300 px-3 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800">
              Statement
            </Link>
            <Link href={`/finance/advances?client=${client.id}`} className="rounded-md border border-zinc-300 px-3 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800">
              Advances
            </Link>
            {hasPermission(viewer.grant, "requests.manage") && client.status !== "SUSPENDED" && <ButtonLink href={`/work/new?clientId=${client.id}`}>+ New work</ButtonLink>}
            <Badge status={client.status === "ACTIVE" ? client.stage : client.status} />
          </div>
        }
      />

      {/* Customer check: verify new customers, suspend or reactivate */}
      {client.status !== "ACTIVE" ? (
        <div
          className={`mb-4 flex flex-wrap items-start justify-between gap-4 rounded-md border px-4 py-3 text-sm ${
            client.status === "SUSPENDED"
              ? "border-red-200 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"
              : "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200"
          }`}
        >
          <div>
            <p className="font-semibold">{client.status === "SUSPENDED" ? "Suspended -- no new work" : "Not verified yet"}</p>
            <p>{client.status === "SUSPENDED" ? client.statusReason : "A manager checks the registration / licence, then verifies the customer."}</p>
          </div>
          {canCheck && client.status === "PENDING" && (
            <ActionForm action={verifyClientAction.bind(null, client.id)} submitLabel="Verify customer" className="flex flex-wrap items-center gap-2">
              <input name="registrationNumber" required defaultValue={client.registrationNumber ?? client.taxNumber ?? ""} placeholder="Registration / licence no." aria-label="Registration number" className={fieldClass} />
            </ActionForm>
          )}
          {canCheck && client.status === "SUSPENDED" && <SimpleActionButton action={reactivateClientAction.bind(null, client.id)} label="Reactivate" />}
        </div>
      ) : (
        <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-500">
          <span className="font-medium text-emerald-700 dark:text-emerald-400">✓ Verified customer</span>
          {client.registrationNumber && <span>Registration {client.registrationNumber}</span>}
          {client.verifiedAt && (
            <span>
              by {client.verifiedBy?.name ?? "a manager"} on {formatDate(client.verifiedAt)}
            </span>
          )}
          {canCheck && (
            <details className="relative">
              <summary className="cursor-pointer text-red-700 hover:underline dark:text-red-400">Suspend…</summary>
              <div className="absolute z-10 mt-1 w-72 rounded-md border border-zinc-200 bg-white p-3 shadow-lg dark:border-zinc-800 dark:bg-zinc-950">
                <ActionForm action={suspendClientAction.bind(null, client.id)} submitLabel="Suspend customer" confirmMessage="Suspend this customer? No new work can be opened for them.">
                  <input name="reason" required placeholder="Reason (e.g. unpaid invoices)" className={fieldClass} />
                </ActionForm>
              </div>
            </details>
          )}
        </div>
      )}

      {creditCheck && (creditCheck.over || creditCheck.near) && (
        <p className={`mb-4 rounded-md px-4 py-3 text-sm ${creditCheck.over ? "bg-red-50 text-red-800 dark:bg-red-950/40 dark:text-red-300" : "bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"}`}>
          {creditCheck.over ? "Over the credit limit" : "Close to the credit limit"}: owes {formatCurrency(creditCheck.outstanding)} of {formatCurrency(creditCheck.limit)}
          {creditCheck.over ? ". New invoices need a manager to issue them." : ` (${formatCurrency(creditCheck.available)} left).`}
        </p>
      )}
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-7">
        <StatCard label="Total revenue" value={formatCurrency(revenue)} hint="issued invoices" />
        <StatCard label="Direct costs" value={formatCurrency(directCosts)} />
        <StatCard label="Gross profit" value={formatCurrency(grossProfit)} hint={margin !== null ? `${margin}% margin` : undefined} />
        <StatCard label="Paid" value={formatCurrency(paid)} />
        <StatCard label="Outstanding" value={formatCurrency(outstanding)} hint={client.creditLimit ? `limit ${formatCurrency(client.creditLimit.toString())}` : undefined} />
        <StatCard label="Overdue" value={formatCurrency(overdue)} />
        <StatCard label="Advance / credit" value={formatCurrency(credit)} hint="unused deposits" />
      </div>

      <div className="mb-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card>
          <h2 className="mb-3 font-semibold text-zinc-900 dark:text-zinc-50">Services used</h2>
          {jobsByCategory.length === 0 ? (
            <EmptyState message="No jobs yet for this client." />
          ) : (
            <ul className="flex flex-col divide-y divide-zinc-100 text-sm dark:divide-zinc-800">
              {jobsByCategory.map((r) => (
                <li key={r.category} className="flex justify-between py-2">
                  <span className="text-zinc-700 dark:text-zinc-300">{SERVICE_CATEGORY_LABELS[r.category]}</span>
                  <span className="text-zinc-500">
                    {r.total} job{r.total > 1 ? "s" : ""}
                    {r.open > 0 && <span className="ml-1 text-brand-600">({r.open} open)</span>}
                  </span>
                </li>
              ))}
              {client.shipments.length > 0 && (
                <li className="flex justify-between py-2">
                  <span className="text-zinc-700 dark:text-zinc-300">Shipments</span>
                  <span className="text-zinc-500">{client.shipments.length}</span>
                </li>
              )}
            </ul>
          )}
        </Card>
        <Card className="lg:col-span-2">
          <h2 className="mb-3 font-semibold text-zinc-900 dark:text-zinc-50">Jobs / cases</h2>
          {client.jobs.length === 0 ? (
            <EmptyState message="No jobs yet -- log a service request to start one." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-left text-sm">
                <thead className="text-zinc-500">
                  <tr>
                    <th className="py-1 font-medium">Job</th>
                    <th className="py-1 font-medium">Service</th>
                    <th className="px-3 py-1 text-right font-medium">Invoiced</th>
                    <th className="px-3 py-1 text-right font-medium">Profit</th>
                    <th className="py-1 pl-3 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                  {client.jobs.map((j) => {
                    const f = financialsOf(j);
                    return (
                      <tr key={j.id}>
                        <td className="py-2">
                          <Link href={`/jobs/${j.id}`} className="font-medium text-zinc-900 hover:underline dark:text-zinc-50">{j.jobNumber}</Link>
                          <p className="text-xs text-zinc-500">{j.responsible?.name ?? "unassigned"}</p>
                        </td>
                        <td className="py-2 text-zinc-500">{j.service.name}</td>
                        <td className="px-3 py-2 text-right">{formatCurrency(f.invoiced)}</td>
                        <td className={`px-3 py-2 text-right ${f.grossProfit < 0 ? "text-red-600" : ""}`}>{formatCurrency(f.grossProfit)}</td>
                        <td className="py-2 pl-3"><Badge status={j.status} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      {CUSTOMER_PORTAL_ENABLED && <PortalAccessCard clientId={client.id} canManage={isSuperAdmin(viewer.role)} />}
      <RatesCard clientId={client.id} userId={viewer.id} canAdd={hasPermission(viewer.grant, "clients.manage") || hasPermission(viewer.grant, "quotes.manage")} canApprove={hasPermission(viewer.grant, "requests.approve")} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="flex flex-col gap-6">
          <Card>
            <details>
              <summary className="cursor-pointer font-semibold text-zinc-900 dark:text-zinc-50">Edit client details</summary>
              <div className="mt-4">
                <ClientForm
                  action={boundUpdate}
                  defaultValues={{ ...client, creditLimit: client.creditLimit?.toString() ?? null, serviceRates }}
                  submitLabel="Save changes"
                />
              </div>
            </details>
            <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-zinc-100 pt-3 text-sm dark:border-zinc-800">
              <div><dt className="text-xs text-zinc-500">Email</dt><dd>{client.email ?? "—"}</dd></div>
              <div><dt className="text-xs text-zinc-500">Phone</dt><dd>{client.phone ?? "—"}</dd></div>
              <div><dt className="text-xs text-zinc-500">Department</dt><dd>{client.department ?? "—"}</dd></div>
              <div><dt className="text-xs text-zinc-500">Country</dt><dd>{client.country ?? "—"}</dd></div>
              <div><dt className="text-xs text-zinc-500">Tax / registration</dt><dd>{client.taxNumber ?? "—"}</dd></div>
              <div><dt className="text-xs text-zinc-500">Currency</dt><dd>{client.currency}</dd></div>
            </dl>
          </Card>

          <Card>
            <h2 className="mb-3 font-semibold text-zinc-900 dark:text-zinc-50">Contact people</h2>
            {client.contacts.length === 0 ? (
              <p className="mb-3 text-sm text-zinc-500">No contacts yet{client.contactPerson ? ` -- main contact on file: ${client.contactPerson}` : ""}.</p>
            ) : (
              <ul className="mb-3 flex flex-col divide-y divide-zinc-100 text-sm dark:divide-zinc-800">
                {client.contacts.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
                    <div>
                      <p className="font-medium text-zinc-900 dark:text-zinc-50">
                        {c.name}
                        {c.isPrimary && <span className="ml-2 rounded-full bg-brand-100 px-2 py-0.5 text-[11px] font-semibold text-brand-800 dark:bg-brand-900/40 dark:text-brand-300">Main</span>}
                      </p>
                      <p className="text-xs text-zinc-500">{[c.position, c.phone, c.email].filter(Boolean).join(" · ")}</p>
                    </div>
                    {canEdit && <SimpleActionButton action={removeContactAction.bind(null, client.id, c.id)} label="Remove" confirmMessage={`Remove ${c.name}?`} className="text-xs text-zinc-500 hover:text-red-700 hover:underline" />}
                  </li>
                ))}
              </ul>
            )}
            {canEdit && (
              <details>
                <summary className="cursor-pointer text-sm font-medium text-brand-700 hover:underline dark:text-brand-300">+ Add a contact</summary>
                <div className="mt-3">
                  <ActionForm action={addContactAction.bind(null, client.id)} submitLabel="Add contact">
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <input name="name" required placeholder="Name" className={fieldClass} />
                      <input name="position" placeholder="Position (e.g. Logistics Officer)" className={fieldClass} />
                      <input name="phone" placeholder="Phone" className={fieldClass} />
                      <input name="email" type="email" placeholder="Email" className={fieldClass} />
                    </div>
                    <label className="flex items-center gap-2 text-sm text-zinc-700 dark:text-zinc-300">
                      <input type="checkbox" name="isPrimary" className="h-4 w-4 accent-brand-600" /> Main contact
                    </label>
                  </ActionForm>
                </div>
              </details>
            )}
          </Card>

          <Card>
            <h2 className="mb-4 font-semibold text-zinc-900 dark:text-zinc-50">
              Agreement
            </h2>
            <dl className="flex flex-col gap-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-zinc-500">Type</dt>
                <dd>
                  {client.agreementType
                    ? AGREEMENT_TYPE_LABELS[client.agreementType]
                    : "Not set"}
                </dd>
              </div>
            </dl>
            {client.services.length > 0 && (
              <ul className="mt-3 flex flex-col divide-y divide-zinc-100 dark:divide-zinc-800 border-t border-zinc-100 dark:border-zinc-800 pt-2 text-sm">
                {client.services.map((s) => (
                  <li key={s} className="flex justify-between py-1.5">
                    <span>{SERVICE_TYPE_LABELS[s]}</span>
                    <span className="text-zinc-500">
                      {serviceRates[s]
                        ? `${serviceRates[s]}% markup`
                        : RATE_BASED_SERVICE_TYPES.includes(s)
                          ? "Rate not set yet"
                          : "Flat quote"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <h2 className="mb-4 font-semibold text-zinc-900 dark:text-zinc-50">
              Follow-ups
            </h2>
            <FollowUpForm clientId={client.id} />
            {client.followUps.length === 0 ? (
              <EmptyState message="No follow-ups scheduled." />
            ) : (
              <ul className="mt-4 flex flex-col divide-y divide-zinc-100 dark:divide-zinc-800">
                {client.followUps.map((f) => {
                  const boundToggle = toggleFollowUpAction.bind(
                    null,
                    f.id,
                    client.id,
                  );
                  return (
                    <li key={f.id} className="flex items-center justify-between gap-3 py-2">
                      <div className={f.done ? "opacity-50" : ""}>
                        <p
                          className={`text-sm text-zinc-900 dark:text-zinc-50 ${f.done ? "line-through" : ""}`}
                        >
                          {f.note}
                        </p>
                        <p className="text-xs text-zinc-500">
                          Due {formatDate(f.dueDate)}
                        </p>
                      </div>
                      <form action={boundToggle}>
                        <input type="hidden" name="done" value={String(f.done)} />
                        <button
                          type="submit"
                          className="rounded-md border border-zinc-300 dark:border-zinc-700 px-2.5 py-1 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                        >
                          {f.done ? "Reopen" : "Mark done"}
                        </button>
                      </form>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Card>
            <h2 className="mb-4 font-semibold text-zinc-900 dark:text-zinc-50">
              Activity &amp; notes
            </h2>
            <NoteForm clientId={client.id} />
            {client.clientNotes.length === 0 ? (
              <EmptyState message="No notes yet." />
            ) : (
              <ul className="mt-4 flex flex-col divide-y divide-zinc-100 dark:divide-zinc-800">
                {client.clientNotes.map((note) => (
                  <li key={note.id} className="py-2">
                    <p className="text-sm text-zinc-900 dark:text-zinc-50">
                      {note.body}
                    </p>
                    <p className="text-xs text-zinc-500">
                      {note.author?.name ?? "Unknown"} · {formatDate(note.createdAt)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="flex flex-col gap-6">
          <Card>
            <h2 className="mb-4 font-semibold text-zinc-900 dark:text-zinc-50">Service requests</h2>
            {client.serviceRequests.length === 0 ? (
              <EmptyState message="No service requests yet." />
            ) : (
              <ul className="flex flex-col divide-y divide-zinc-100 dark:divide-zinc-800">
                {client.serviceRequests.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-3 py-2">
                    <div>
                      <Link href={`/service-requests/${r.id}`} className="text-sm font-medium text-zinc-900 hover:underline dark:text-zinc-50">{r.requestNumber}</Link>
                      <p className="text-xs text-zinc-500">{r.lines.map((l) => l.service.name).join(", ")}</p>
                    </div>
                    <Badge status={r.status} />
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <h2 className="mb-4 font-semibold text-zinc-900 dark:text-zinc-50">Documents</h2>
            {documents.length === 0 ? (
              <EmptyState message="No documents received yet." />
            ) : (
              <ul className="flex flex-col divide-y divide-zinc-100 text-sm dark:divide-zinc-800">
                {documents.slice(0, 30).map((d) => (
                  <li key={d.id} className="flex items-center justify-between gap-3 py-2">
                    <span className="text-zinc-700 dark:text-zinc-300">
                      {d.fileUrl ? (
                        <a href={`/files/job-document/${d.id}`} target="_blank" rel="noreferrer" className="text-brand-600 hover:underline">{d.name}</a>
                      ) : (
                        d.name
                      )}
                      {d.expiryDate && <span className="ml-2 text-xs text-zinc-500">expires {formatDate(d.expiryDate)}</span>}
                    </span>
                    <Link href={`/jobs/${d.jobId}`} className="text-xs text-zinc-500 hover:underline">{d.jobNumber}</Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <h2 className="mb-4 font-semibold text-zinc-900 dark:text-zinc-50">
              Shipments
            </h2>
            {client.shipments.length === 0 ? (
              <EmptyState message="No shipments for this client." />
            ) : (
              <ul className="flex flex-col divide-y divide-zinc-100 dark:divide-zinc-800">
                {client.shipments.map((s) => (
                  <li key={s.id} className="flex items-center justify-between py-2">
                    <Link
                      href={`/shipments/${s.id}`}
                      className="text-sm font-medium text-zinc-900 hover:underline dark:text-zinc-50"
                    >
                      {s.reference}
                    </Link>
                    <Badge status={s.status} />
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <h2 className="mb-4 font-semibold text-zinc-900 dark:text-zinc-50">
              Quotes
            </h2>
            {client.quotes.length === 0 ? (
              <EmptyState message="No quotes for this client." />
            ) : (
              <ul className="flex flex-col divide-y divide-zinc-100 dark:divide-zinc-800">
                {client.quotes.map((q) => (
                  <li key={q.id} className="flex items-center justify-between py-2">
                    <Link
                      href={`/quotes/${q.id}`}
                      className="text-sm font-medium text-zinc-900 hover:underline dark:text-zinc-50"
                    >
                      {q.quoteNumber}
                    </Link>
                    <Badge status={q.status} />
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <h2 className="mb-4 font-semibold text-zinc-900 dark:text-zinc-50">
              Invoices
            </h2>
            {client.invoices.length === 0 ? (
              <EmptyState message="No invoices for this client." />
            ) : (
              <ul className="flex flex-col divide-y divide-zinc-100 dark:divide-zinc-800">
                {client.invoices.map((inv) => (
                  <li key={inv.id} className="flex items-center justify-between py-2">
                    <div>
                      <Link
                        href={`/invoices/${inv.id}`}
                        className="text-sm font-medium text-zinc-900 hover:underline dark:text-zinc-50"
                      >
                        {inv.invoiceNumber}
                      </Link>
                      <p className="text-xs text-zinc-500">
                        due {formatDate(inv.dueDate)}
                      </p>
                    </div>
                    <Badge status={inv.status} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
