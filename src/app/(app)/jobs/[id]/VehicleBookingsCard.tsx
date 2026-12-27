import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { Badge, Fold } from "@/components/ui";
import ActionForm from "@/components/ActionForm";
import { fieldClass } from "@/components/field-class";
import { ACTIVE_BOOKING, clash, notBookable, orderMoment } from "@/lib/fleet-rules";
import { bookVehicleAction, cancelBookingAction, decideExtensionAction, handOutVehicleAction, requestExtensionAction, returnVehicleAction } from "../../fleet/actions";

const at = (d: Date) => d.toISOString().slice(0, 16).replace("T", " ");
const small = "text-xs font-medium text-brand-700 hover:underline dark:text-brand-300";

/** Car rental jobs: fleet vehicles booked for the rental, hand-over, return and extensions. */
export async function VehicleBookingsCard({ jobId, details, canWork, canSupervise, meId }: { jobId: string; details: Record<string, unknown>; canWork: boolean; canSupervise: boolean; meId: string }) {
  const start = orderMoment(details.pickupAt);
  const end = orderMoment(details.returnAt);
  const [bookings, vehicles] = await Promise.all([
    prisma.vehicleBooking.findMany({
      where: { jobId },
      orderBy: { createdAt: "asc" },
      include: { vehicle: true, extensions: { orderBy: { createdAt: "desc" }, include: { requestedBy: { select: { name: true } }, decidedBy: { select: { name: true } } } } },
    }),
    canWork ? prisma.vehicle.findMany({ where: { active: true }, orderBy: { plate: "asc" }, include: { bookings: { where: { status: { in: ACTIVE_BOOKING } } } } }) : Promise.resolve([]),
  ]);
  // Only vehicles free (and bookable) for the whole rental are offered.
  const free = start && end ? vehicles.filter((v) => !notBookable(v, end) && !clash(v.bookings, start, end)) : [];
  const active = bookings.filter((b) => b.status === "BOOKED" || b.status === "OUT");
  const wanted = typeof details.vehicles === "number" ? details.vehicles : null;
  const status = `${active.length}${wanted ? ` of ${wanted}` : ""} vehicle${(wanted ?? active.length) === 1 ? "" : "s"} booked${bookings.some((b) => b.status === "OUT") ? " · out with the customer" : ""}`;
  return (
    <Fold id="vehicles" title="Fleet vehicles" status={status} tone={wanted && active.length < wanted ? "warn" : "muted"} open={!!wanted && active.length < wanted && canWork}>
      {bookings.length > 0 && (
        <ul className="mb-4 flex flex-col gap-3">
          {bookings.map((b) => {
            const pending = b.extensions.find((e) => e.status === "PENDING");
            return (
              <li key={b.id} className="rounded-md border border-zinc-200 p-3 text-sm dark:border-zinc-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <span className="font-medium">{b.vehicle.plate}</span> · {b.vehicle.vehicleType}
                    {b.vehicle.makeModel ? ` · ${b.vehicle.makeModel}` : ""}
                  </span>
                  <Badge status={b.status} />
                </div>
                <p className="text-xs text-zinc-500">
                  {at(b.startsAt)} → {at(b.endsAt)}
                  {b.cancelReason ? ` · cancelled: ${b.cancelReason}` : ""}
                </p>
                {b.extensions.map((e) => (
                  <p key={e.id} className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">
                    Extension to {at(e.newEndsAt)} ({e.reason}) asked by {e.requestedBy.name}: {e.status.toLowerCase()}
                    {e.decidedBy ? ` by ${e.decidedBy.name}` : ""}
                    {e.decisionNote ? ` -- ${e.decisionNote}` : ""}
                  </p>
                ))}
                {canWork && (
                  <div className="mt-2 flex flex-wrap items-start gap-4">
                    {b.status === "BOOKED" && <ActionForm action={handOutVehicleAction.bind(null, b.id)} submitLabel="Handed over to the customer" buttonClassName={small} />}
                    {b.status === "OUT" && <ActionForm action={returnVehicleAction.bind(null, b.id)} submitLabel="Returned" buttonClassName={small} />}
                    {(b.status === "BOOKED" || b.status === "OUT") && !pending && (
                      <details>
                        <summary className={`${small} cursor-pointer`}>Extend…</summary>
                        <ActionForm action={requestExtensionAction.bind(null, b.id)} submitLabel="Ask for approval" className="mt-1 flex w-72 flex-col gap-1">
                          <input name="newEndsAt" type="datetime-local" required className={fieldClass} aria-label="New return" />
                          <input name="reason" required minLength={3} maxLength={500} placeholder="Why (customer asked, delay…)" className={fieldClass} aria-label="Reason" />
                        </ActionForm>
                      </details>
                    )}
                    {b.status === "BOOKED" && (
                      <details>
                        <summary className="cursor-pointer text-xs text-red-700 hover:underline">Cancel booking…</summary>
                        <ActionForm action={cancelBookingAction.bind(null, b.id)} submitLabel="Cancel booking" className="mt-1 flex w-64 flex-col gap-1">
                          <input name="reason" required minLength={3} maxLength={300} placeholder="Reason" className={fieldClass} aria-label="Reason" />
                        </ActionForm>
                      </details>
                    )}
                  </div>
                )}
                {pending && canSupervise && pending.requestedById !== meId && (
                  <ActionForm action={decideExtensionAction.bind(null, pending.id)} submitLabel="Save decision" className="mt-2 flex flex-col gap-1 sm:w-96">
                    <select name="decision" required defaultValue="" className={fieldClass} aria-label="Decision">
                      <option value="" disabled>
                        Extension to {at(pending.newEndsAt)}…
                      </option>
                      <option value="approve">Approve</option>
                      <option value="reject">Reject</option>
                    </select>
                    <input name="note" maxLength={500} placeholder="Note (required to reject)" className={fieldClass} aria-label="Note" />
                  </ActionForm>
                )}
                {pending && pending.requestedById === meId && <p className="mt-1 text-xs text-zinc-500">Your extension waits for another manager.</p>}
              </li>
            );
          })}
        </ul>
      )}
      {canWork &&
        (!wanted || active.length < wanted) &&
        (start && end ? (
          free.length === 0 ? (
            <p className="text-sm text-amber-700 dark:text-amber-400">
              No fleet vehicle is free from {at(start)} to {at(end)}. <Link href="/fleet" className="underline">See the fleet</Link>.
            </p>
          ) : (
            <ActionForm action={bookVehicleAction.bind(null, jobId)} submitLabel="Book vehicle" className="flex flex-col gap-2 sm:flex-row sm:items-start">
              <select name="vehicleId" required defaultValue="" className={`${fieldClass} sm:w-80`} aria-label="Vehicle">
                <option value="" disabled>
                  Free from {at(start)} to {at(end)}…
                </option>
                {free.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.plate} · {v.vehicleType}
                    {v.makeModel ? ` · ${v.makeModel}` : ""}
                    {v.seats ? ` · ${v.seats} seats` : ""}
                  </option>
                ))}
              </select>
            </ActionForm>
          )
        ) : (
          <p className="text-sm text-zinc-500">Fill in the pickup and return times in the order details to book a vehicle.</p>
        ))}
    </Fold>
  );
}
