import Link from "next/link";

export function PageHeader({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold text-zinc-900 dark:text-zinc-50">
          {title}
        </h1>
        {description && (
          <p className="mt-1 text-sm text-zinc-500">{description}</p>
        )}
      </div>
      {action}
    </div>
  );
}

export function Card({
  children,
  className = "",
  id,
}: {
  children: React.ReactNode;
  className?: string;
  /** Anchor for "next step" links (e.g. #billing). */
  id?: string;
}) {
  return (
    <div
      id={id}
      className={`scroll-mt-6 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 ${className}`}
    >
      {children}
    </div>
  );
}

export function StatCard({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <Card>
      <p className="text-sm text-zinc-500">{label}</p>
      <p className="mt-2 text-2xl font-semibold text-zinc-900 dark:text-zinc-50">
        {value}
      </p>
      {hint && <p className="mt-1 text-xs text-zinc-400">{hint}</p>}
    </Card>
  );
}

export function ButtonLink({
  href,
  children,
}: {
  href: string;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className="rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
    >
      {children}
    </Link>
  );
}

const badgeColors: Record<string, string> = {
  PENDING: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
  PENDING_APPROVAL: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
  IN_TRANSIT: "bg-brand-100 text-brand-800 dark:bg-brand-900/40 dark:text-brand-300",
  ARRIVED: "bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-300",
  CUSTOMS_HOLD: "bg-orange-100 text-orange-800 dark:bg-orange-900/40 dark:text-orange-300",
  COMPLETED: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300",
  CANCELLED: "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-400",
  DRAFT: "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-400",
  SENT: "bg-brand-100 text-brand-800 dark:bg-brand-900/40 dark:text-brand-300",
  PARTIALLY_PAID: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
  PAID: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300",
  OVERDUE: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300",
  APPROVED: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300",
  REJECTED: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300",
  ACCEPTED: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300",
  EXPIRED: "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-400",
  PROSPECT: "bg-brand-100 text-brand-800 dark:bg-brand-900/40 dark:text-brand-300",
  SUSPENDED: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300",
  ON: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300",
  OFF: "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-400",
  ACTIVE: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300",
  INACTIVE: "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-400",
  DORMANT: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
  LOST: "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-400",
  NOT_STARTED: "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-400",
  IN_REVIEW: "bg-brand-100 text-brand-800 dark:bg-brand-900/40 dark:text-brand-300",
  AWAITING_VENDOR_CORRECTION:
    "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
  CLEARED_FOR_DELIVERY: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300",
  CORRECTION_REQUESTED: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
  // Jobs, service requests, tasks, SLA
  OPEN: "bg-brand-100 text-brand-800 dark:bg-brand-900/40 dark:text-brand-300",
  IN_PROGRESS: "bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-300",
  WAITING: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
  CLOSED: "bg-zinc-800 text-white dark:bg-zinc-200 dark:text-zinc-900",
  SUBMITTED: "bg-brand-100 text-brand-800 dark:bg-brand-900/40 dark:text-brand-300",
  REVIEWED: "bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-300",
  QUOTED: "bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-300",
  DONE: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300",
  SKIPPED: "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-400",
  TODO: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  LOW: "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400",
  NORMAL: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  HIGH: "bg-orange-100 text-orange-800 dark:bg-orange-900/40 dark:text-orange-300",
  URGENT: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300",
  DUE_TODAY: "bg-orange-100 text-orange-800 dark:bg-orange-900/40 dark:text-orange-300",
  DUE_SOON: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
  ON_TRACK: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300",
  COMPLETED_ON_TIME: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300",
  COMPLETED_LATE: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300",
  NO_SLA: "bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400",
  NON_BILLABLE: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  BILLABLE: "bg-brand-100 text-brand-800 dark:bg-brand-900/40 dark:text-brand-300",
  BILLABLE_WITH_MARKUP: "bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-300",
};

export function Badge({ status }: { status: string }) {
  const color =
    badgeColors[status] ??
    "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300";
  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${color}`}
    >
      {status.replace(/_/g, " ")}
    </span>
  );
}

export function EmptyState({ message }: { message: string }) {
  return (
    <div className="rounded-lg border border-dashed border-zinc-300 dark:border-zinc-700 p-8 text-center text-sm text-zinc-500">
      {message}
    </div>
  );
}

const FOLD_TONE = {
  muted: "text-zinc-500",
  good: "text-emerald-600 dark:text-emerald-400",
  warn: "text-amber-700 dark:text-amber-400",
  bad: "text-red-600 dark:text-red-400",
} as const;

/**
 * A card that opens and closes: the title and a one-line status stay
 * visible, the detail shows on click. Keeps long pages short. Links to
 * "#id" open it (see FoldOpener).
 */
export function Fold({
  id,
  title,
  status,
  tone = "muted",
  open = false,
  children,
}: {
  id?: string;
  title: string;
  status?: React.ReactNode;
  tone?: keyof typeof FOLD_TONE;
  open?: boolean;
  children: React.ReactNode;
}) {
  return (
    <details id={id} open={open} className="group scroll-mt-6 rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-lg px-5 py-4 hover:bg-zinc-50 dark:hover:bg-zinc-900/50 [&::-webkit-details-marker]:hidden">
        <span className="flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-50">
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden className="shrink-0 text-zinc-400 transition-transform group-open:rotate-90">
            <path d="M4 2l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.5" />
          </svg>
          {title}
        </span>
        {status && <span className={`text-right text-xs font-semibold ${FOLD_TONE[tone]}`}>{status}</span>}
      </summary>
      <div className="border-t border-zinc-100 px-5 pb-5 pt-4 dark:border-zinc-800">{children}</div>
    </details>
  );
}
