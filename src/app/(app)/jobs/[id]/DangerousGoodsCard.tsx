import ActionForm from "@/components/ActionForm";
import { fieldClass } from "@/components/field-class";
import { formatDate } from "@/lib/format";
import { reviewDangerousGoodsAction } from "../dg-actions";

/** Shown on shipments with dangerous goods: review needed, or who reviewed it. */
export function DangerousGoodsCard({ jobId, details, canReview }: { jobId: string; details: Record<string, unknown>; canReview: boolean }) {
  if (details.dangerousGoods !== "yes") return null;
  const what = [details.unNumber, details.dgClass].filter(Boolean).join(" · ");
  if (details.dgReviewedAt) {
    return (
      <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
        ⚠ Dangerous goods{what ? ` (${what})` : ""} -- reviewed by {String(details.dgReviewedBy ?? "a manager")} on {formatDate(new Date(String(details.dgReviewedAt)))}: {String(details.dgReviewNote ?? "")}
      </p>
    );
  }
  return (
    <div className="rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
      <p className="font-semibold">⚠ Dangerous goods{what ? ` (${what})` : ""} -- review before work starts</p>
      {details.dgNotes ? <p className="mt-1">{String(details.dgNotes)}</p> : null}
      {canReview ? (
        <ActionForm action={reviewDangerousGoodsAction.bind(null, jobId)} submitLabel="Reviewed -- work can start" className="mt-3 flex flex-col gap-2">
          <textarea name="note" required minLength={5} maxLength={1000} rows={2} placeholder="How they will be handled: permits, packing, segregation, carrier acceptance" className={fieldClass} aria-label="Handling" />
        </ActionForm>
      ) : (
        <p className="mt-1">A manager reviews the handling first; until then no step can be completed.</p>
      )}
    </div>
  );
}
