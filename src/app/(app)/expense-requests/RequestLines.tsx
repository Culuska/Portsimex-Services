"use client";

import { useState } from "react";
import { fieldClass } from "@/components/field-class";

type Line = { description: string; amount: string; category: string; billing: string; markup: string };
const empty = (): Line => ({ description: "", amount: "", category: "", billing: "BILLABLE", markup: "" });

const BILLING = [
  ["BILLABLE", "Re-charge to the customer at cost"],
  ["BILLABLE_WITH_MARKUP", "Re-charge with a markup"],
  ["NON_BILLABLE", "Company cost (not re-charged)"],
] as const;

/** The lines of an expense request: what the money is for, with a live total. */
export default function RequestLines({ categories, initial }: { categories: string[]; initial?: Line[] }) {
  const [lines, setLines] = useState<Line[]>(initial?.length ? initial : [empty()]);
  const set = (i: number, k: keyof Line, v: string) => setLines((old) => old.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  const total = lines.reduce((s, l) => s + (Number(l.amount) || 0), 0);
  return (
    <fieldset className="flex flex-col gap-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
      <legend className="px-1 text-sm font-semibold text-zinc-800 dark:text-zinc-200">What the money is for</legend>
      <datalist id="expense-categories">
        {categories.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      {lines.map((l, i) => (
        <div key={i} className="grid grid-cols-1 gap-2 rounded-md bg-zinc-50 p-3 sm:grid-cols-6 dark:bg-zinc-900/60">
          <input name="lineDescription" aria-label={`Line ${i + 1} description`} value={l.description} onChange={(e) => set(i, "description", e.target.value)} placeholder="e.g. Port storage fee" className={`${fieldClass} sm:col-span-3`} />
          <input name="lineAmount" aria-label={`Line ${i + 1} amount`} type="number" min="0.01" step="0.01" value={l.amount} onChange={(e) => set(i, "amount", e.target.value)} placeholder="Amount" className={fieldClass} />
          <input name="lineCategory" aria-label={`Line ${i + 1} category`} list="expense-categories" value={l.category} onChange={(e) => set(i, "category", e.target.value)} placeholder="Category" className={`${fieldClass} sm:col-span-2`} />
          <select name="lineBilling" aria-label={`Line ${i + 1} billing`} value={l.billing} onChange={(e) => set(i, "billing", e.target.value)} className={`${fieldClass} sm:col-span-3`}>
            {BILLING.map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </select>
          {l.billing === "BILLABLE_WITH_MARKUP" ? (
            <input name="lineMarkup" aria-label={`Line ${i + 1} markup`} type="number" min="0" step="0.01" value={l.markup} onChange={(e) => set(i, "markup", e.target.value)} placeholder="Markup" className={fieldClass} />
          ) : (
            <input type="hidden" name="lineMarkup" value="" />
          )}
          {lines.length > 1 && (
            <button type="button" onClick={() => setLines((old) => old.filter((_, j) => j !== i))} className="justify-self-start text-xs text-zinc-500 hover:text-red-700 hover:underline sm:col-span-2 sm:self-center">
              Remove line
            </button>
          )}
        </div>
      ))}
      <div className="flex items-center justify-between gap-3">
        <button type="button" onClick={() => setLines((old) => [...old, empty()])} className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800">
          + Add line
        </button>
        <p className="text-sm text-zinc-700 dark:text-zinc-300">
          Total: <span className="font-semibold">{total.toFixed(2)}</span>
        </p>
      </div>
    </fieldset>
  );
}
