"use client";

import { useState } from "react";
import type { Condition, FormField, FormSection, LineSpec } from "@/lib/service-forms/types";

// The service-specific order form on screen. Fields appear as soon as the
// answer they depend on is given; a hidden field is not rendered, so it is
// never sent (and the server ignores it anyway). Repeating rows follow the
// order: e.g. "Number of passports: 3" shows exactly three passport rows.

export type ClientFormSpec = { sections: FormSection[]; lines?: LineSpec };
type Vals = Record<string, string | string[]>;
type Row = { id?: string; values: Vals; fileName?: string | null; fileHref?: string | null; locked?: boolean };

const input = "w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-brand-500 dark:border-zinc-700 dark:bg-zinc-900";

function met(c: Condition | undefined, v: Vals) {
  if (!c) return true;
  const x = v[c.field];
  const list = Array.isArray(x) ? x : x ? [x] : [];
  if (c.filled) return list.length > 0;
  if (c.equals !== undefined) return list.includes(c.equals);
  if (c.in) return list.some((y) => c.in!.includes(y));
  return true;
}

function Field({ f, name, value, onChange, lists, disabled }: { f: FormField; name: string; value: string | string[] | undefined; onChange: (v: string | string[]) => void; lists: Record<string, string[]>; disabled?: boolean }) {
  const opts = f.optionList ? (lists[f.optionList] ?? []) : (f.options ?? []);
  const text = Array.isArray(value) ? "" : (value ?? "");
  const label = (
    <span className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
      {f.label}
      {f.required && <span className="text-red-600"> *</span>}
    </span>
  );
  let control: React.ReactNode;
  switch (f.type) {
    case "yesno":
      control = (
        <div className="flex gap-2" role="radiogroup" aria-label={f.label}>
          {["yes", "no"].map((v) => (
            <label key={v} className={`flex min-h-10 flex-1 cursor-pointer items-center justify-center rounded-md border px-3 text-sm ${text === v ? "border-brand-600 bg-brand-50 font-medium text-brand-800 dark:bg-brand-950/40 dark:text-brand-200" : "border-zinc-300 dark:border-zinc-700"}`}>
              <input type="radio" name={name} value={v} checked={text === v} required={f.required} disabled={disabled} onChange={() => onChange(v)} className="sr-only" />
              {v === "yes" ? "Yes" : "No"}
            </label>
          ))}
        </div>
      );
      break;
    case "select":
      control = (
        <select name={name} value={text} required={f.required} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={input}>
          <option value="">Choose…</option>
          {opts.map((o) => (
            <option key={o} value={o}>
              {f.labels?.[o] ?? o}
            </option>
          ))}
        </select>
      );
      break;
    case "multiselect": {
      const picked = Array.isArray(value) ? value : [];
      control = (
        <div className="flex flex-wrap gap-2">
          {opts.map((o) => (
            <label key={o} className="flex items-center gap-1.5 rounded-md border border-zinc-300 px-2.5 py-1.5 text-sm dark:border-zinc-700">
              <input type="checkbox" name={name} value={o} checked={picked.includes(o)} disabled={disabled} onChange={(e) => onChange(e.target.checked ? [...picked, o] : picked.filter((p) => p !== o))} className="h-4 w-4 accent-brand-600" />
              {f.labels?.[o] ?? o}
            </label>
          ))}
        </div>
      );
      break;
    }
    case "textarea":
      control = <textarea name={name} rows={2} value={text} required={f.required} disabled={disabled} placeholder={f.placeholder} onChange={(e) => onChange(e.target.value)} className={input} />;
      break;
    default:
      control = (
        <input
          name={name}
          type={f.type === "number" ? "number" : f.type === "date" ? "date" : f.type === "datetime" ? "datetime-local" : f.type === "phone" ? "tel" : "text"}
          step={f.type === "number" ? "any" : undefined}
          min={f.min}
          max={f.max}
          value={text}
          required={f.required}
          disabled={disabled}
          placeholder={f.placeholder}
          onChange={(e) => onChange(e.target.value)}
          className={input}
        />
      );
  }
  const cls = `flex flex-col gap-1 ${f.wide || f.type === "textarea" || f.type === "multiselect" ? "sm:col-span-2 lg:col-span-3" : ""}`;
  // Yes/no and multi-choice hold their own labels, so the wrapper must not be a <label>.
  const Wrapper = f.type === "yesno" || f.type === "multiselect" ? "div" : "label";
  return (
    <Wrapper className={cls} role={Wrapper === "div" ? "group" : undefined} aria-label={Wrapper === "div" ? f.label : undefined}>
      {label}
      {control}
      {f.hint && <span className="text-[11px] text-zinc-500">{f.hint}</span>}
    </Wrapper>
  );
}

export default function ServiceFormFields({
  spec,
  lists,
  initial = {},
  initialRows = [],
}: {
  spec: ClientFormSpec;
  lists: Record<string, string[]>;
  initial?: Vals;
  initialRows?: Row[];
}) {
  const [vals, setVals] = useState<Vals>(initial);
  // Forms that need at least N rows (top-ups) start with N empty ones.
  const [rows, setRows] = useState<Row[]>(() => (initialRows.length === 0 && spec.lines?.minRows ? Array.from({ length: spec.lines.minRows }, () => ({ values: {} })) : initialRows));
  const set = (k: string, v: string | string[]) => setVals((old) => ({ ...old, [k]: v }));
  const lines = spec.lines;

  // "countFrom": the order says how many rows; keep exactly that many.
  const wanted = lines?.countFrom ? Number(vals[lines.countFrom]) : NaN;
  const shown = lines?.countFrom && Number.isInteger(wanted) && wanted >= 0 && wanted <= 200 ? Array.from({ length: wanted }, (_, i) => rows[i] ?? { values: {} }) : rows;
  const extra = lines?.countFrom && Number.isInteger(wanted) ? rows.slice(wanted).filter((r) => r.id || Object.values(r.values).some((v) => (Array.isArray(v) ? v.length : String(v).trim()))) : [];
  const setRow = (i: number, k: string, v: string | string[]) =>
    setRows((old) => {
      const next = [...old];
      while (next.length <= i) next.push({ values: {} });
      next[i] = { ...next[i], values: { ...next[i].values, [k]: v } };
      return next;
    });

  // Answers visible so far, section by section (a field under a hidden one stays hidden).
  const visible: Vals = {};
  return (
    <div className="flex flex-col gap-5">
      {spec.sections.map((s) => {
        if (!met(s.showIf, visible)) return null;
        return (
          <fieldset key={s.title} className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
            <legend className="px-1 text-sm font-semibold text-zinc-800 dark:text-zinc-200">{s.title}</legend>
            {s.hint && <p className="mb-2 text-xs text-zinc-500">{s.hint}</p>}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {s.fields.map((f) => {
                if (!met(f.showIf, visible)) return null;
                if (vals[f.key] !== undefined && vals[f.key] !== "") visible[f.key] = vals[f.key];
                return <Field key={f.key} f={f} name={`f.${f.key}`} value={vals[f.key]} onChange={(v) => set(f.key, v)} lists={lists} />;
              })}
            </div>
          </fieldset>
        );
      })}

      {lines && (
        <fieldset className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
          <legend className="px-1 text-sm font-semibold text-zinc-800 dark:text-zinc-200">{lines.title}</legend>
          <input type="hidden" name="lineCount" value={shown.length} />
          {shown.length === 0 && <p className="text-sm text-zinc-500">{lines.countFrom ? `Enter the number above to add the ${lines.itemLabel.replace(/^[A-Z][a-z]/, (c) => c.toLowerCase())} rows.` : `No ${lines.itemLabel.replace(/^[A-Z][a-z]/, (c) => c.toLowerCase())}s yet.`}</p>}
          <ol className="flex flex-col gap-3">
            {shown.map((r, i) => (
              <li key={r.id ?? `new-${i}`} className="rounded-md bg-zinc-50 p-3 dark:bg-zinc-900/60">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-zinc-800 dark:text-zinc-200">
                    {lines.itemLabel} {i + 1}
                    {r.locked && <span className="ml-2 text-xs font-normal text-zinc-500">🔒 recorded transaction</span>}
                  </span>
                  {!lines.countFrom && !r.locked && (
                    <button type="button" onClick={() => setRows((old) => old.filter((_, j) => j !== i))} className="text-xs text-zinc-500 hover:text-red-700 hover:underline">
                      Remove
                    </button>
                  )}
                </div>
                {r.id && <input type="hidden" name={`l.${i}.id`} value={r.id} />}
                {r.locked ? (
                  <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-3">
                    {lines.fields.map((f) => {
                      if (!met(f.showIf, r.values)) return null;
                      const v = r.values[f.key];
                      const list = Array.isArray(v) ? v : v === undefined || v === "" ? [] : [v];
                      return (
                        <div key={f.key}>
                          <dt className="text-xs text-zinc-500">{f.label}</dt>
                          <dd className="text-zinc-900 dark:text-zinc-100">{list.length ? list.map((x) => f.labels?.[x] ?? x).join(", ") : "—"}</dd>
                          {list.map((x, j) => (
                            <input key={j} type="hidden" name={`l.${i}.${f.key}`} value={x} />
                          ))}
                        </div>
                      );
                    })}
                  </dl>
                ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {lines.fields.map((f) =>
                    met(f.showIf, r.values) ? <Field key={f.key} f={f} name={`l.${i}.${f.key}`} value={r.values[f.key]} onChange={(v) => setRow(i, f.key, v)} lists={lists} /> : null,
                  )}
                  {lines.fileLabel && (
                    <label className="flex flex-col gap-1">
                      <span className="text-xs font-medium text-zinc-600 dark:text-zinc-400">{lines.fileLabel} (private)</span>
                      <input type="file" name={`l.${i}.file`} accept=".pdf,.jpg,.jpeg,.png" className="text-sm" />
                      {r.fileHref && (
                        <a href={r.fileHref} target="_blank" rel="noreferrer" className="text-xs text-brand-700 hover:underline dark:text-brand-300">
                          Current: {r.fileName ?? "file"} (opening it is recorded)
                        </a>
                      )}
                    </label>
                  )}
                </div>
                )}
              </li>
            ))}
          </ol>
          {!lines.countFrom && (
            <button type="button" onClick={() => setRows((old) => [...old, { values: {} }])} className="mt-3 rounded-md border border-zinc-300 px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800">
              + Add {lines.itemLabel.replace(/^[A-Z][a-z]/, (c) => c.toLowerCase())}
            </button>
          )}
          {lines.amountKey && shown.length > 0 && (
            <p className="mt-2 text-sm text-zinc-700 dark:text-zinc-300">
              Total: <span className="font-semibold">{shown.reduce((s, r) => s + (Number(r.values[lines.amountKey!]) || 0), 0).toFixed(2)}</span> for {shown.length} {lines.itemLabel.replace(/^[A-Z][a-z]/, (c) => c.toLowerCase())}
              {shown.length === 1 ? "" : "s"}
            </p>
          )}
          {extra.length > 0 && <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">The number was lowered: {extra.length} filled-in row(s) beyond it will be removed when you save.</p>}
        </fieldset>
      )}
    </div>
  );
}
