"use client";

// A dashboard table whose columns sort on click. Rows come rendered from the
// server; each cell carries the value it sorts by.
import { useState, type ReactNode } from "react";

export type SortCell = { v: string | number; node?: ReactNode; className?: string };
export type SortRow = { key: string; cells: SortCell[] };
export type SortColumn = { label: string; numeric?: boolean };

export default function SortableTable({ columns, rows, minWidth = 640, empty = "Nothing to show." }: { columns: SortColumn[]; rows: SortRow[]; minWidth?: number; empty?: string }) {
  const [sort, setSort] = useState<{ i: number; dir: 1 | -1 } | null>(null);
  const sorted = sort
    ? [...rows].sort((a, b) => {
        const x = a.cells[sort.i]?.v ?? "";
        const y = b.cells[sort.i]?.v ?? "";
        return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y))) * sort.dir;
      })
    : rows;
  if (rows.length === 0) return <p className="px-4 py-6 text-center text-sm text-zinc-500">{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm" style={{ minWidth }}>
        <thead className="border-b border-zinc-200 dark:border-zinc-800">
          <tr>
            {columns.map((c, i) => {
              const active = sort?.i === i;
              return (
                <th key={c.label} scope="col" aria-sort={active ? (sort!.dir === 1 ? "ascending" : "descending") : "none"} className={`px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-zinc-500 ${c.numeric ? "text-right" : "text-left"}`}>
                  <button
                    type="button"
                    onClick={() => setSort(active ? { i, dir: sort!.dir === 1 ? -1 : 1 } : { i, dir: c.numeric ? -1 : 1 })}
                    className="inline-flex items-center gap-1 uppercase hover:text-zinc-800 dark:hover:text-zinc-200"
                  >
                    {c.label}
                    <span aria-hidden className={active ? "text-brand-600" : "text-zinc-300 dark:text-zinc-600"}>
                      {active ? (sort!.dir === 1 ? "▲" : "▼") : "↕"}
                    </span>
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {sorted.map((r) => (
            <tr key={r.key} className="hover:bg-zinc-50 dark:hover:bg-zinc-900/40">
              {r.cells.map((c, i) => (
                <td key={i} className={`px-4 py-2.5 ${columns[i]?.numeric ? "text-right tabular-nums" : ""} ${c.className ?? ""}`}>
                  {c.node ?? c.v}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
