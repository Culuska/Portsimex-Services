import { prisma } from "@/lib/prisma";
import { formatDate } from "@/lib/format";
import { Fold } from "@/components/ui";
import ActionForm from "@/components/ActionForm";
import { fieldClass } from "@/components/field-class";
import { saveHandlingAction } from "../handling-actions";

const RELEASE: Record<string, string> = {
  AWAITING_ARRIVAL: "Waiting for arrival",
  ARRIVED: "Arrived",
  CHARGES_PAID: "Charges paid",
  RELEASED: "Released",
  ON_HOLD: "On hold",
};

/** Airport (ARIMAS) or seaport (ALPERAK) handling for a freight job. */
export async function HandlingCard({ jobId, mode, canEdit }: { jobId: string; mode: "AIR" | "SEA"; canEdit: boolean }) {
  const kind = mode === "AIR" ? "AIRPORT" : "SEAPORT";
  const air = kind === "AIRPORT";
  const providerName = air ? "ARIMAS" : "ALPERAK";
  const [record, vendors] = await Promise.all([
    prisma.handlingRecord.findUnique({ where: { jobId_kind: { jobId, kind } }, include: { vendor: { select: { name: true } } } }),
    prisma.vendor.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  const defaultVendor = record?.vendorId ?? vendors.find((v) => v.name.toUpperCase() === providerName)?.id ?? "";
  const label = (t: string, el: React.ReactNode) => (
    <label className="flex flex-col gap-1 text-xs font-medium text-zinc-500">
      {t}
      {el}
    </label>
  );
  const status = record ? `${RELEASE[record.releaseStatus]}${record.transportDocNo ? ` · ${air ? "AWB" : "B/L"} ${record.transportDocNo}` : ""}` : "Not recorded yet";

  return (
    <Fold id="handling" title={air ? "Airport handling" : "Seaport handling"} status={status} tone={record?.releaseStatus === "RELEASED" ? "good" : record?.releaseStatus === "ON_HOLD" ? "bad" : record ? "muted" : "warn"} open={!record && canEdit}>
      <ActionForm action={saveHandlingAction.bind(null, jobId)} submitLabel={record ? "Save changes" : "Save handling details"} keepValues readOnly={!canEdit}>
        <input type="hidden" name="kind" value={kind} />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {label(
            "Handled by",
            <select name="vendorId" defaultValue={defaultVendor} className={fieldClass}>
              <option value="">—</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>,
          )}
          {label(`${providerName} reference`, <input name="reference" defaultValue={record?.reference ?? ""} className={fieldClass} />)}
          {label(
            "Status",
            <select name="releaseStatus" defaultValue={record?.releaseStatus ?? "AWAITING_ARRIVAL"} className={fieldClass}>
              {Object.entries(RELEASE).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>,
          )}
          {label(air ? "Air waybill (AWB) no." : "Bill of lading (B/L) no.", <input name="transportDocNo" defaultValue={record?.transportDocNo ?? ""} className={fieldClass} />)}
          {label(air ? "Airline" : "Shipping line", <input name="carrier" defaultValue={record?.carrier ?? ""} className={fieldClass} />)}
          {label(air ? "Flight" : "Vessel / voyage", <input name="vesselOrFlight" defaultValue={record?.vesselOrFlight ?? ""} className={fieldClass} />)}
          {!air && label("Container number(s)", <input name="containerNumbers" defaultValue={record?.containerNumbers ?? ""} placeholder="MSKU1234567, …" className={fieldClass} />)}
          {!air && label("Container type", <input name="containerType" defaultValue={record?.containerType ?? ""} placeholder="40ft HC" className={fieldClass} />)}
          {label("Packages", <input name="packages" type="number" min="0" defaultValue={record?.packages ?? ""} className={fieldClass} />)}
          {label("Weight (kg)", <input name="weightKg" type="number" min="0" step="0.01" defaultValue={record?.weightKg?.toString() ?? ""} className={fieldClass} />)}
          {label("Arrival date", <input name="arrivalDate" type="date" defaultValue={record?.arrivalDate ? record.arrivalDate.toISOString().slice(0, 10) : ""} className={fieldClass} />)}
        </div>
        {label("Cargo", <input name="cargoDescription" defaultValue={record?.cargoDescription ?? ""} placeholder="What is the cargo?" className={fieldClass} />)}
        {label("Notes", <textarea name="notes" rows={2} defaultValue={record?.notes ?? ""} className={fieldClass} />)}
        {record?.releasedAt && <p className="text-xs text-emerald-700 dark:text-emerald-400">Released {formatDate(record.releasedAt)}</p>}
      </ActionForm>
    </Fold>
  );
}
