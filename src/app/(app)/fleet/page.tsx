import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/session";
import { hasPermission } from "@/lib/permission-catalog";
import { Card, EmptyState, PageHeader, StatCard } from "@/components/ui";
import ActionForm from "@/components/ActionForm";
import { fieldClass } from "@/components/field-class";
import { formatDate } from "@/lib/format";
import { optionLists } from "@/lib/service-forms/server";
import { ACTIVE_BOOKING, clash, dayGrid, vehicleWarnings } from "@/lib/fleet-rules";
import { saveVehicleAction } from "./actions";

const DAYS = 14;
const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "");

function VehicleFields({ v, types, vendors }: { v?: { plate: string; vehicleType: string; makeModel: string | null; seats: number | null; ownership: string; vendorId: string | null; insuranceExpiry: Date | null; serviceDue: Date | null; active: boolean; notes: string | null }; types: string[]; vendors: { id: string; name: string }[] }) {
  return (
    <>
      <input name="plate" required defaultValue={v?.plate} placeholder="Plate" className={fieldClass} aria-label="Plate" />
      <select name="vehicleType" required defaultValue={v?.vehicleType ?? ""} className={fieldClass} aria-label="Vehicle type">
        <option value="" disabled>
          Type…
        </option>
        {types.map((t) => (
          <option key={t} value={t}>
            {t}
          </option>
        ))}
      </select>
      <input name="makeModel" defaultValue={v?.makeModel ?? ""} placeholder="Make / model" className={fieldClass} aria-label="Make and model" />
      <input name="seats" type="number" min="1" max="99" defaultValue={v?.seats ?? ""} placeholder="Seats" className={fieldClass} aria-label="Seats" />
      <select name="ownership" defaultValue={v?.ownership ?? "OWNED"} className={fieldClass} aria-label="Owned or hired">
        <option value="OWNED">Company owned</option>
        <option value="HIRED">Hired</option>
      </select>
      <select name="vendorId" defaultValue={v?.vendorId ?? ""} className={fieldClass} aria-label="Hired from">
        <option value="">Hired from (if hired)…</option>
        {vendors.map((x) => (
          <option key={x.id} value={x.id}>
            {x.name}
          </option>
        ))}
      </select>
      <label className="flex flex-col gap-0.5 text-xs text-zinc-500">
        Insurance until
        <input name="insuranceExpiry" type="date" defaultValue={ymd(v?.insuranceExpiry ?? null)} className={fieldClass} />
      </label>
      <label className="flex flex-col gap-0.5 text-xs text-zinc-500">
        Next service
        <input name="serviceDue" type="date" defaultValue={ymd(v?.serviceDue ?? null)} className={fieldClass} />
      </label>
      <input name="notes" defaultValue={v?.notes ?? ""} placeholder="Notes" className={`${fieldClass} sm:col-span-2`} aria-label="Notes" />
      {v && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="active" defaultChecked={v.active} /> In service
        </label>
      )}
    </>
  );
}

export default async function FleetPage() {
  const me = await requirePermission("jobs.view");
  const canEdit = hasPermission(me.grant, "catalog.manage");
  const today = new Date();
  const from = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  const [vehicles, lists, vendors] = await Promise.all([
    prisma.vehicle.findMany({
      orderBy: [{ active: "desc" }, { plate: "asc" }],
      include: {
        vendor: { select: { name: true } },
        bookings: { where: { status: { in: ACTIVE_BOOKING }, endsAt: { gte: from } }, orderBy: { startsAt: "asc" }, include: { job: { select: { id: true, jobNumber: true, client: { select: { name: true } } } } } },
      },
    }),
    optionLists(),
    canEdit ? prisma.vendor.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }) : Promise.resolve([]),
  ]);
  const types = lists.VEHICLE_TYPES ?? [];
  const now = new Date();
  const outNow = vehicles.filter((v) => v.bookings.some((b) => b.status === "OUT")).length;
  // Handed over = out, whatever the booked dates; otherwise a booking covering now.
  const currentOf = (v: (typeof vehicles)[number]) => v.bookings.find((b) => b.status === "OUT") ?? clash(v.bookings, now, new Date(now.getTime() + 1));
  const bookedNow = vehicles.filter((v) => v.active && currentOf(v)).length;
  const warnings = vehicles.filter((v) => v.active && vehicleWarnings(v, now).length > 0).length;
  const days = Array.from({ length: DAYS }, (_, i) => new Date(from.getTime() + i * 86_400_000));

  return (
    <div>
      <PageHeader title="Fleet" description="Company and hired vehicles, what they are booked for, and what needs attention." />
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="Vehicles in service" value={String(vehicles.filter((v) => v.active).length)} />
        <StatCard label="Out with customers" value={String(outNow)} />
        <StatCard label="Free right now" value={String(vehicles.filter((v) => v.active).length - bookedNow)} />
        <StatCard label="Insurance / service warnings" value={String(warnings)} />
      </div>

      {vehicles.length === 0 ? (
        <EmptyState message="No vehicles yet. Add the fleet below." />
      ) : (
        <Card className="mb-6 overflow-x-auto p-0">
          <table className="w-full min-w-[1000px] text-left text-sm">
            <thead className="border-b border-zinc-200 text-zinc-500 dark:border-zinc-800">
              <tr>
                <th className="px-4 py-3 font-medium">Vehicle</th>
                <th className="px-4 py-3 font-medium">Now</th>
                <th className="px-2 py-3 font-medium" colSpan={DAYS}>
                  Next {DAYS} days
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 align-top dark:divide-zinc-800">
              {vehicles.map((v) => {
                const current = currentOf(v);
                const grid = dayGrid(v.bookings, from, DAYS);
                const warn = vehicleWarnings(v, now);
                return (
                  <tr key={v.id} className={v.active ? "" : "opacity-60"}>
                    <td className="px-4 py-3">
                      <span className="font-medium">{v.plate}</span>
                      <span className="block text-xs text-zinc-500">
                        {v.vehicleType}
                        {v.makeModel ? ` · ${v.makeModel}` : ""}
                        {v.seats ? ` · ${v.seats} seats` : ""}
                        {v.ownership === "HIRED" ? ` · hired${v.vendor ? ` from ${v.vendor.name}` : ""}` : ""}
                      </span>
                      {warn.map((w) => (
                        <span key={w} className="block text-xs font-medium text-red-700 dark:text-red-400">
                          ⚠ {w}
                        </span>
                      ))}
                      {canEdit && (
                        <details className="mt-1">
                          <summary className="cursor-pointer text-xs text-brand-700 hover:underline dark:text-brand-300">Edit</summary>
                          <ActionForm action={saveVehicleAction.bind(null, v.id)} submitLabel="Save vehicle" className="mt-2 grid w-[28rem] grid-cols-2 gap-2">
                            <VehicleFields v={v} types={types} vendors={vendors} />
                          </ActionForm>
                        </details>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {!v.active ? (
                        <span className="text-zinc-500">Out of service</span>
                      ) : current ? (
                        <Link href={`/jobs/${current.job.id}`} className="text-brand-700 hover:underline dark:text-brand-300">
                          {current.status === "OUT" ? "Out" : "Booked"} · {current.job.jobNumber}
                          <span className="block text-zinc-500">until {formatDate(current.endsAt)}</span>
                        </Link>
                      ) : (
                        <span className="text-emerald-700 dark:text-emerald-400">Free</span>
                      )}
                    </td>
                    {grid.map((b, i) => (
                      <td key={i} className="px-0.5 py-3">
                        <div
                          title={`${formatDate(days[i])}${b ? ` · ${b.job.jobNumber} (${b.job.client.name})` : " · free"}`}
                          className={`h-6 w-6 rounded ${b ? (b.status === "OUT" ? "bg-brand-600" : "bg-brand-300 dark:bg-brand-800") : "bg-zinc-100 dark:bg-zinc-900"}`}
                        />
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="px-4 py-2 text-xs text-zinc-500">
            <span className="mr-1 inline-block h-3 w-3 rounded bg-brand-600 align-middle" /> out with a customer
            <span className="mr-1 ml-3 inline-block h-3 w-3 rounded bg-brand-300 align-middle" /> booked · hover a day for the job
          </p>
        </Card>
      )}

      {canEdit && (
        <Card>
          <h2 className="mb-3 font-semibold text-zinc-900 dark:text-zinc-50">Add a vehicle</h2>
          <ActionForm action={saveVehicleAction.bind(null, null)} submitLabel="Add vehicle" className="grid grid-cols-1 gap-2 sm:grid-cols-4">
            <VehicleFields types={types} vendors={vendors} />
          </ActionForm>
        </Card>
      )}
    </div>
  );
}
