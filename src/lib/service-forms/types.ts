// Service-specific order forms: what each of the nine services asks for.
// Definitions are plain data (see ./forms/*), read by one engine
// (./engine.ts) and one form screen, so every service behaves the same:
// fields appear only when another answer needs them, hidden fields are
// never saved, and each service adds its own checks.

import type { ServiceCategory } from "@/lib/service-templates";
import type { DocumentTemplate, StageTemplate, TaskTemplate } from "@/lib/service-templates";

export const FORM_KEYS = ["IMPORT", "EXPORT", "TRANSPORT", "EXPEDITION", "IMMIGRATION", "MEV", "TOPUP", "SIM", "CAR_RENTAL"] as const;
export type FormKey = (typeof FORM_KEYS)[number];

export type LineKind = "PASSPORT" | "APPLICANT" | "PASSENGER" | "TOPUP" | "SIM" | "VEHICLE";

export type FieldType = "text" | "number" | "date" | "datetime" | "select" | "multiselect" | "textarea" | "yesno" | "phone";

/** Show a field or section only when another answer matches. */
export type Condition = {
  field: string;
  /** Equal to this value ("yes"/"no" for yes/no fields). */
  equals?: string;
  /** One of these values (for a multiselect: contains any of them). */
  in?: string[];
  /** Has any answer. */
  filled?: true;
};

export type FormField = {
  key: string;
  label: string;
  type: FieldType;
  /** Fixed choices. */
  options?: string[];
  /** Or an editable list from Settings -> Dropdown lists. */
  optionList?: string;
  /** Display names for stored option values (e.g. SEA -> "Sea"). */
  labels?: Record<string, string>;
  required?: boolean;
  showIf?: Condition;
  hint?: string;
  placeholder?: string;
  min?: number;
  max?: number;
  /** Takes the whole row. */
  wide?: boolean;
};

export type FormSection = { title: string; hint?: string; showIf?: Condition; fields: FormField[] };

/** Repeating rows (passports, passengers, top-ups, SIMs, vehicles ...). */
export type LineSpec = {
  kind: LineKind;
  title: string;
  /** "Passport", "Passenger" ... */
  itemLabel: string;
  fields: FormField[];
  /** Exactly this many rows: the number in this order field (e.g. MEV passports). */
  countFrom?: string;
  /** At least this many rows (default 0). */
  minRows?: number;
  /** Row field stored as the line's reference (passport no., transaction ID, ICCID, plate). */
  referenceKey?: string;
  /** Row field stored as the line's amount (top-up amount). */
  amountKey?: string;
  /** Row field stored as the line's status. */
  statusKey?: string;
  /** A private document copy can be attached to each row (passport bio page, ID, licence). */
  fileLabel?: string;
};

export type Values = Record<string, string | string[]>;
export type Details = Record<string, string | number | string[] | null>;
export type LineInput = { id?: string; values: Values };
export type ParsedLine = { id?: string; data: Details; reference: string | null; amount: number | null; status: string | null };

export type ServiceForm = {
  key: FormKey;
  /** Service catalog code of the service this form creates. */
  code: string;
  name: string;
  category: ServiceCategory;
  jobPrefix: string;
  slaDays: number | null;
  description: string;
  /** Access role (profile key) that normally handles it. */
  handlingProfile?: string;
  sections: FormSection[];
  lines?: LineSpec;
  stages: StageTemplate[];
  documents: DocumentTemplate[];
  tasks: TaskTemplate[];
  /** Extra ticks before sending to Finance. */
  handoverChecks: { key: string; label: string }[];
  /** Cross-field checks on save; each string is an error. */
  validate?: (d: Details, lines: ParsedLine[]) => string[];
  /** What blocks sending the job to Finance; each string is a reason. */
  handoverBlockers?: (d: Details, lines: { data: unknown; status: string | null; reversalOfId: string | null; reversedBy: boolean }[]) => string[];
  /**
   * Rows billed to the customer, added to the Finance handover automatically
   * as service charges (e.g. successful, non-reversed top-ups).
   */
  billableLines?: (d: Details, lines: StoredLine[]) => { description: string; amount: number }[];
};

/** A saved row as the handover and billing rules see it. */
export type StoredLine = { data: unknown; status: string | null; amount: number | null; reference: string | null; reversalOfId: string | null; reversedBy: boolean };
