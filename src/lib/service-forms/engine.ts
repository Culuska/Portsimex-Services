// The one engine every service form goes through. Pure: no database, so
// the rules are tested directly.
//
// - A field shows only when its section's and its own condition match the
//   answers given; a hidden field is never saved (even if a value was sent).
// - Required means required when shown.
// - Values are typed (numbers, dates, yes/no, choices from the allowed list).
// - Repeating rows: empty rows are dropped; "countFrom" demands exactly that
//   many rows.

import type { Condition, Details, FormField, LineInput, ParsedLine, ServiceForm, Values } from "./types";

export type Lists = Record<string, string[]>;

function asText(v: unknown): string {
  if (Array.isArray(v)) return v.join(",");
  return v === null || v === undefined ? "" : String(v);
}

export function conditionMet(c: Condition | undefined, values: Record<string, unknown>): boolean {
  if (!c) return true;
  const v = values[c.field];
  const list = Array.isArray(v) ? v.map(String) : asText(v) ? [asText(v)] : [];
  if (c.filled) return list.length > 0;
  if (c.equals !== undefined) return list.includes(c.equals);
  if (c.in) return list.some((x) => c.in!.includes(x));
  return true;
}

export function fieldOptions(f: FormField, lists: Lists): string[] {
  return f.optionList ? (lists[f.optionList] ?? []) : (f.options ?? []);
}

/** Parses one field's raw input. Returns the typed value, or an error. */
function parseField(f: FormField, raw: string | string[] | undefined, lists: Lists): { value: Details[string] } | { error: string } {
  if (f.type === "multiselect") {
    const picked = (Array.isArray(raw) ? raw : raw ? [raw] : []).map((x) => x.trim()).filter(Boolean);
    const allowed = fieldOptions(f, lists);
    const bad = picked.find((x) => allowed.length && !allowed.includes(x));
    if (bad) return { error: `${f.label}: "${bad}" is not one of the choices.` };
    if (f.required && picked.length === 0) return { error: `${f.label} is required.` };
    return { value: picked.length ? picked : null };
  }
  const text = (Array.isArray(raw) ? raw[0] : raw ?? "").trim();
  if (text === "") return f.required ? { error: `${f.label} is required.` } : { value: null };
  switch (f.type) {
    case "number": {
      const n = Number(text);
      if (!Number.isFinite(n)) return { error: `${f.label} must be a number.` };
      if (f.min !== undefined && n < f.min) return { error: `${f.label} must be at least ${f.min}.` };
      if (f.max !== undefined && n > f.max) return { error: `${f.label} must be at most ${f.max}.` };
      return { value: n };
    }
    case "date":
      if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(new Date(text).getTime())) return { error: `${f.label} must be a date.` };
      return { value: text };
    case "datetime":
      if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text) || Number.isNaN(new Date(text).getTime())) return { error: `${f.label} must be a date and time.` };
      return { value: text.slice(0, 16) };
    case "yesno":
      if (text !== "yes" && text !== "no") return { error: `${f.label}: answer yes or no.` };
      return { value: text };
    case "select": {
      const allowed = fieldOptions(f, lists);
      if (allowed.length && !allowed.includes(text)) return { error: `${f.label}: choose one of the options.` };
      return { value: text };
    }
    case "phone":
      if (!/^[+0-9 ()-]{6,20}$/.test(text)) return { error: `${f.label} doesn't look like a phone number.` };
      return { value: text };
    case "textarea":
      return { value: text.slice(0, 4000) };
    default:
      return { value: text.slice(0, 500) };
  }
}

/**
 * Parses a list of fields, skipping hidden ones. Conditions look at the
 * answers already accepted (earlier sections in `before`, earlier fields
 * here), so a field under a hidden parent stays hidden too.
 */
function parseFields(fields: FormField[], input: Values, lists: Lists, before: Details = {}, prefix = ""): { values: Details; errors: string[] } {
  const values: Details = {};
  const errors: string[] = [];
  for (const f of fields) {
    if (!conditionMet(f.showIf, { ...before, ...values })) continue;
    const r = parseField(f, input[f.key], lists);
    if ("error" in r) errors.push(prefix + r.error);
    else if (r.value !== null) values[f.key] = r.value;
  }
  return { values, errors };
}

export type ParsedForm = { details: Details; lines: ParsedLine[]; errors: string[] };

export function parseServiceForm(form: ServiceForm, input: Values, rows: LineInput[], lists: Lists): ParsedForm {
  const details: Details = {};
  const errors: string[] = [];
  for (const s of form.sections) {
    if (!conditionMet(s.showIf, details)) continue;
    const r = parseFields(s.fields, input, lists, details);
    Object.assign(details, r.values);
    errors.push(...r.errors);
  }

  const lines: ParsedLine[] = [];
  const spec = form.lines;
  if (spec) {
    rows.forEach((row, i) => {
      const empty = spec.fields.every((f) => {
        const v = row.values[f.key];
        return Array.isArray(v) ? v.length === 0 : !String(v ?? "").trim();
      });
      if (empty && !row.id) return;
      const r = parseFields(spec.fields, row.values, lists, {}, `${spec.itemLabel} ${i + 1}: `);
      errors.push(...r.errors);
      const pick = (k?: string) => (k && r.values[k] !== undefined && r.values[k] !== null ? r.values[k] : null);
      const amount = pick(spec.amountKey);
      lines.push({
        id: row.id,
        data: r.values,
        reference: pick(spec.referenceKey) === null ? null : String(pick(spec.referenceKey)),
        amount: typeof amount === "number" ? amount : null,
        status: pick(spec.statusKey) === null ? null : String(pick(spec.statusKey)),
      });
    });
    if (spec.countFrom) {
      const want = details[spec.countFrom];
      if (typeof want === "number" && lines.length !== want) {
        errors.push(`Enter exactly ${want} ${spec.itemLabel.replace(/^[A-Z][a-z]/, (c) => c.toLowerCase())}${want === 1 ? "" : "s"} (${lines.length} filled in).`);
      }
    }
    if ((spec.minRows ?? 0) > lines.length) errors.push(`Add at least ${spec.minRows} ${spec.itemLabel.replace(/^[A-Z][a-z]/, (c) => c.toLowerCase())}${spec.minRows === 1 ? "" : "s"}.`);
  }
  if (errors.length === 0 && form.validate) errors.push(...form.validate(details, lines));
  return { details, lines, errors };
}

/** Reads the form's answers out of submitted form data (f.<key>, l.<row>.<key>, l.<row>.id). */
export function readFormData(form: ServiceForm, fd: { getAll(name: string): unknown[] }, rowCount: number): { input: Values; rows: LineInput[] } {
  const input: Values = {};
  const all = (name: string) => fd.getAll(name).filter((v): v is string => typeof v === "string");
  for (const s of form.sections) {
    for (const f of s.fields) {
      const v = all(`f.${f.key}`);
      input[f.key] = f.type === "multiselect" ? v : (v[0] ?? "");
    }
  }
  const rows: LineInput[] = [];
  if (form.lines) {
    for (let i = 0; i < rowCount; i++) {
      const values: Values = {};
      for (const f of form.lines.fields) {
        const v = all(`l.${i}.${f.key}`);
        values[f.key] = f.type === "multiselect" ? v : (v[0] ?? "");
      }
      const id = all(`l.${i}.id`)[0];
      rows.push({ id: id || undefined, values });
    }
  }
  return { input, rows };
}

/** Human-readable label for a stored answer. */
export function displayValue(f: FormField, v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (Array.isArray(v)) return v.join(", ");
  if (f.type === "yesno") return v === "yes" ? "Yes" : "No";
  if (f.type === "datetime") return String(v).replace("T", " ");
  return f.labels?.[String(v)] ?? String(v);
}


/** The order in plain lines ("Origin country: UAE"), for notes and fallbacks. */
export function summarizeOrder(form: ServiceForm, order: { details: Details; lines: { data: Details }[] }): string {
  const out: string[] = [];
  for (const s of form.sections) {
    for (const f of s.fields) {
      const v = order.details[f.key];
      if (v !== undefined && v !== null && v !== "") out.push(`${f.label}: ${displayValue(f, v)}`);
    }
  }
  if (form.lines) {
    order.lines.forEach((l, i) => {
      const parts = form.lines!.fields.map((f) => (l.data[f.key] !== undefined && l.data[f.key] !== null ? `${f.label} ${displayValue(f, l.data[f.key])}` : null)).filter(Boolean);
      out.push(`${form.lines!.itemLabel} ${i + 1}: ${parts.join(", ")}`);
    });
  }
  return out.join("\n");
}
