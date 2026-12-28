// Shared dashboard pieces: KPI cards, panels, status pills, simple SVG
// charts, dashboard tabs and the date-range switch. Server components (no
// client JavaScript) except the sortable table in SortableTable.tsx.
import Link from "next/link";
import type { ReactNode } from "react";
import { Icon } from "@/components/icons";

export type Tone = "navy" | "green" | "amber" | "red" | "violet" | "grey";

const TONE_ICON: Record<Tone, string> = {
  navy: "bg-brand-50 text-brand-700 dark:bg-brand-900/40 dark:text-brand-200",
  green: "bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300",
  amber: "bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300",
  red: "bg-red-50 text-accent-600 dark:bg-red-900/30 dark:text-red-300",
  violet: "bg-violet-50 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300",
  grey: "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300",
};
const TONE_TEXT: Record<Tone, string> = {
  navy: "text-brand-700 dark:text-brand-300",
  green: "text-emerald-700 dark:text-emerald-400",
  amber: "text-amber-700 dark:text-amber-400",
  red: "text-accent-600 dark:text-red-400",
  violet: "text-violet-700 dark:text-violet-300",
  grey: "text-zinc-600 dark:text-zinc-400",
};
const PILL: Record<Tone, string> = {
  navy: "bg-brand-50 text-brand-700 dark:bg-brand-900/40 dark:text-brand-200",
  green: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300",
  amber: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
  red: "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300",
  violet: "bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-300",
  grey: "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300",
};

export const card = "rounded-xl border border-zinc-200 bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)] dark:border-zinc-800 dark:bg-zinc-950";

export function KpiCard({
  icon,
  label,
  value,
  href,
  linkLabel = "View",
  tone = "navy",
  sub,
  delta,
}: {
  icon: string;
  label: string;
  value: string | number;
  href: string;
  linkLabel?: string;
  tone?: Tone;
  sub?: string;
  /** Change against the previous period, e.g. +12% (shown only when known). */
  delta?: { text: string; good: boolean } | null;
}) {
  const strong = tone === "red" || tone === "amber";
  return (
    <Link href={href} className={`${card} group flex gap-3 p-4 transition-shadow hover:shadow-md focus-visible:outline-2 focus-visible:outline-brand-600`}>
      <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg ${TONE_ICON[tone]}`}>
        <Icon name={icon} className="h-5 w-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm text-zinc-600 dark:text-zinc-400">{label}</span>
        <span className={`mt-0.5 block text-2xl font-semibold tabular-nums ${strong && value !== 0 && value !== "0" ? TONE_TEXT[tone] : "text-zinc-900 dark:text-zinc-50"}`}>{value}</span>
        <span className="mt-1 flex flex-wrap items-center gap-x-2 text-xs">
          {delta && <span className={delta.good ? "text-emerald-700 dark:text-emerald-400" : "text-accent-600 dark:text-red-400"}>{delta.text}</span>}
          {sub && <span className="text-zinc-500">{sub}</span>}
          <span className={`font-medium ${TONE_TEXT[tone]} group-hover:underline`}>{linkLabel} →</span>
        </span>
      </span>
    </Link>
  );
}

export function Panel({ title, icon, action, right, children, className = "", id }: { title: string; icon?: string; action?: { href: string; label: string }; right?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} className={`${card} ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 px-4 py-3 dark:border-zinc-800">
        <h2 className="flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-50">
          {icon && <Icon name={icon} className="h-5 w-5 text-brand-600 dark:text-brand-300" />}
          {title}
        </h2>
        <div className="flex items-center gap-3 text-sm">
          {right}
          {action && (
            <Link href={action.href} className="font-medium text-brand-700 hover:underline dark:text-brand-300">
              {action.label} →
            </Link>
          )}
        </div>
      </div>
      {children}
    </section>
  );
}

export function Pill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${PILL[tone]}`}>{children}</span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="px-4 py-6 text-center text-sm text-zinc-500">{children}</p>;
}

/** Dashboard header: title, subtitle and the controls on the right. */
export function DashHeader({ title, subtitle, children }: { title: string; subtitle: string; children?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold text-zinc-900 dark:text-zinc-50">{title}</h1>
        <p className="mt-1 text-sm text-zinc-500">{subtitle}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

/** Search box that reuses an existing list's search (?q=). */
export function SearchBox({ action, placeholder }: { action: string; placeholder: string }) {
  return (
    <form action={action} role="search" className="relative">
      <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
      <input
        name="q"
        placeholder={placeholder}
        aria-label={placeholder}
        className="w-56 rounded-lg border border-zinc-300 bg-white py-2 pl-9 pr-3 text-sm outline-none focus:ring-2 focus:ring-brand-500 dark:border-zinc-700 dark:bg-zinc-900"
      />
    </form>
  );
}

export function ButtonLink({ href, children, primary = false }: { href: string; children: ReactNode; primary?: boolean }) {
  return (
    <Link
      href={href}
      className={
        primary
          ? "rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700"
          : "rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
      }
    >
      {children}
    </Link>
  );
}

/** Switch between the dashboards this person may see. */
export function DashTabs({ current, views }: { current: string; views: { key: string; label: string }[] }) {
  if (views.length < 2) return null;
  return (
    <nav aria-label="Dashboards" className="mb-5 flex gap-1 overflow-x-auto border-b border-zinc-200 dark:border-zinc-800">
      {views.map((v) => (
        <Link
          key={v.key}
          href={`/?view=${v.key}`}
          aria-current={v.key === current ? "page" : undefined}
          className={`-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium ${
            v.key === current ? "border-brand-600 text-brand-700 dark:text-brand-300" : "border-transparent text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
          }`}
        >
          {v.label}
        </Link>
      ))}
    </nav>
  );
}

/** Date range links (?range=), keeping the current dashboard. */
export function RangeSwitch({ view, current, options }: { view: string; current: string; options: { key: string; label: string }[] }) {
  return (
    <div className="flex items-center gap-1 rounded-lg border border-zinc-300 bg-white p-0.5 text-sm dark:border-zinc-700 dark:bg-zinc-900" role="group" aria-label="Period">
      <Icon name="calendar" className="ml-2 h-4 w-4 text-zinc-400" />
      {options.map((o) => (
        <Link
          key={o.key}
          href={`/?view=${view}&range=${o.key}`}
          aria-current={o.key === current ? "true" : undefined}
          className={`rounded-md px-2.5 py-1.5 ${o.key === current ? "bg-brand-600 font-medium text-white" : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"}`}
        >
          {o.label}
        </Link>
      ))}
    </div>
  );
}

const money0 = (n: number) => (Math.abs(n) >= 1000 ? `${(n / 1000).toFixed(n % 1000 === 0 ? 0 : 1)}k` : n.toFixed(0));

/** Grouped bar chart (e.g. revenue and expenses by month). */
export function BarChart({ labels, series, height = 200 }: { labels: string[]; series: { name: string; color: string; values: number[] }[]; height?: number }) {
  const max = Math.max(1, ...series.flatMap((s) => s.values));
  const step = Math.pow(10, Math.floor(Math.log10(max)));
  const top = Math.ceil(max / step) * step;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * top);
  const W = 560;
  const H = height;
  const padL = 40;
  const padB = 24;
  const plotW = W - padL - 8;
  const plotH = H - padB - 8;
  const groupW = plotW / Math.max(1, labels.length);
  const barW = Math.min(26, (groupW * 0.7) / series.length);
  const empty = series.every((s) => s.values.every((v) => v === 0));
  return (
    <div>
      <div className="mb-2 flex flex-wrap gap-4 text-xs text-zinc-600 dark:text-zinc-400">
        {series.map((s) => (
          <span key={s.name} className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} />
            {s.name}
          </span>
        ))}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={series.map((s) => `${s.name}: ${labels.map((l, i) => `${l} ${s.values[i]?.toFixed(2)}`).join(", ")}`).join("; ")}>
        {ticks.map((t) => {
          const y = 8 + plotH - (t / top) * plotH;
          return (
            <g key={t}>
              <line x1={padL} x2={W - 8} y1={y} y2={y} className="stroke-zinc-200 dark:stroke-zinc-800" strokeWidth="1" />
              <text x={padL - 6} y={y + 4} textAnchor="end" className="fill-zinc-500 text-[10px]">
                {money0(t)}
              </text>
            </g>
          );
        })}
        {labels.map((l, i) => {
          const gx = padL + i * groupW + (groupW - barW * series.length) / 2;
          return (
            <g key={l}>
              {series.map((s, k) => {
                const v = s.values[i] ?? 0;
                const h = (v / top) * plotH;
                return (
                  <rect key={s.name} x={gx + k * barW} y={8 + plotH - h} width={barW - 3} height={Math.max(0, h)} rx="2" fill={s.color}>
                    <title>{`${s.name} ${l}: ${v.toFixed(2)}`}</title>
                  </rect>
                );
              })}
              <text x={padL + i * groupW + groupW / 2} y={H - 6} textAnchor="middle" className="fill-zinc-500 text-[11px]">
                {l}
              </text>
            </g>
          );
        })}
      </svg>
      {empty && <p className="-mt-24 mb-16 text-center text-sm text-zinc-500">No figures in this period yet.</p>}
    </div>
  );
}

/** Donut with a big centre figure (e.g. share collected). */
export function Donut({ segments, centre, caption }: { segments: { label: string; value: number; color: string }[]; centre: string; caption: string }) {
  const total = segments.reduce((s, x) => s + x.value, 0);
  const r = 42;
  const c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <div className="flex flex-wrap items-center gap-5">
      <svg viewBox="0 0 120 120" className="h-36 w-36 shrink-0" role="img" aria-label={segments.map((s) => `${s.label} ${s.value.toFixed(2)}`).join(", ")}>
        <circle cx="60" cy="60" r={r} fill="none" strokeWidth="14" className="stroke-zinc-100 dark:stroke-zinc-800" />
        {total > 0 &&
          segments.map((s) => {
            const len = (s.value / total) * c;
            const el = <circle key={s.label} cx="60" cy="60" r={r} fill="none" stroke={s.color} strokeWidth="14" strokeDasharray={`${len} ${c - len}`} strokeDashoffset={-offset} transform="rotate(-90 60 60)" />;
            offset += len;
            return el;
          })}
        <text x="60" y="58" textAnchor="middle" className="fill-zinc-900 text-[18px] font-semibold dark:fill-zinc-50">
          {centre}
        </text>
        <text x="60" y="74" textAnchor="middle" className="fill-zinc-500 text-[9px]">
          {caption}
        </text>
      </svg>
      <ul className="flex flex-col gap-1.5 text-sm">
        {segments.map((s) => (
          <li key={s.label} className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: s.color }} />
            <span className="text-zinc-600 dark:text-zinc-400">{s.label}</span>
            <span className="font-medium tabular-nums text-zinc-900 dark:text-zinc-50">{s.value.toLocaleString("en-US", { style: "currency", currency: "USD" })}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A list of alerts, most urgent first. */
export function AlertList({ items }: { items: { tone: Tone; text: string; href: string; count: number }[] }) {
  const shown = items.filter((i) => i.count > 0);
  if (shown.length === 0) return <Empty>Nothing needs attention.</Empty>;
  return (
    <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
      {shown.map((i) => (
        <li key={i.text}>
          <Link href={i.href} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm hover:bg-zinc-50 dark:hover:bg-zinc-900/50">
            <span className="flex items-center gap-2.5">
              <span className={`flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-xs font-semibold ${PILL[i.tone]}`}>{i.count}</span>
              <span className="text-zinc-800 dark:text-zinc-200">{i.text}</span>
            </span>
            <Icon name="chevronRight" className="h-4 w-4 text-zinc-400" />
          </Link>
        </li>
      ))}
    </ul>
  );
}

export const CHART = { navy: "#0B3D91", red: "#B11217", green: "#059669", amber: "#D97706", grey: "#A1A1AA" };
