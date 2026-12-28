// "Fresh start": clears every operational and financial transaction so the
// company can launch on a clean system, while keeping users, roles,
// settings and master data (customers, suppliers, service catalog,
// government offices, chart of accounts, cash / bank accounts, charges).
//
// Used by scripts/fresh-start.ts, which only reports (dry run) unless the
// owner has approved the plan, a verified backup exists and they type the
// confirmation. Tables are listed here, once, so the report and the
// clean-up can never disagree.

import type { Prisma, PrismaClient } from "../generated/prisma/client";

type Db = Prisma.TransactionClient | PrismaClient;

export type PlanRow = { table: string; what: string; related: string; files?: string };

// Cleared, children before parents (the order the clean-up deletes in).
export const CLEAR_TABLES: PlanRow[] = [
  // Finance handover, handling and job detail (all hang off jobs)
  { table: "finance_handovers", what: "Operations → Finance handover rounds", related: "jobs, users" },
  { table: "job_lines", what: "Order rows: passports, passengers, top-ups, SIMs, vehicles", related: "jobs, users", files: "fileUrl (private storage)" },
  { table: "handling_records", what: "Airport / seaport handling (ARIMAS, ALPERAK)", related: "jobs, vendors" },
  { table: "job_follow_ups", what: "Government case follow-ups", related: "job_submissions" },
  { table: "job_submissions", what: "Government case submissions", related: "jobs, government_agencies" },
  { table: "job_documents", what: "Job document checklist and uploaded files", related: "jobs", files: "fileUrl (private storage)" },
  { table: "job_tasks", what: "Job tasks", related: "jobs, users" },
  { table: "job_stages", what: "Job steps / procedure progress", related: "jobs" },
  // Money (ledger first: it points at everything below)
  { table: "ledger_lines", what: "General ledger lines", related: "ledger_transactions, accounts" },
  { table: "ledger_transactions", what: "Journal entries (automatic and manual)", related: "invoices, payments, expenses, advances, transfers" },
  { table: "rental_extensions", what: "Rental extensions", related: "vehicle_bookings, users" },
  { table: "vehicle_bookings", what: "Vehicle bookings on rental jobs", related: "vehicles, jobs" },
  { table: "bank_statement_lines", what: "Bank statement lines and their matches", related: "money_accounts, ledger_lines" },
  { table: "cheques", what: "Cheque register", related: "money_accounts, expense_requests" },
  { table: "expense_request_lines", what: "Expense request lines and receipts", related: "expense_requests, expenses", files: "receiptUrl (private storage)" },
  { table: "expense_requests", what: "Expense requests / staff advances", related: "jobs, users, money_accounts" },
  { table: "invoice_items", what: "Invoice lines", related: "invoices, jobs, expenses" },
  { table: "payments", what: "Customer payments / receipts", related: "invoices, money_accounts" },
  { table: "advance_refunds", what: "Refunds of customer advances", related: "client_advances" },
  { table: "client_advances", what: "Customer advances / deposits / credit", related: "clients, invoices, jobs" },
  { table: "invoices", what: "Customer invoices", related: "clients, quotes" },
  { table: "quote_items", what: "Quotation lines", related: "quotes" },
  { table: "quote_variations", what: "Changes to accepted quotations", related: "quotes, users" },
  { table: "supplier_payments", what: "Supplier payments", related: "supplier_bills, money_accounts" },
  { table: "purchase_requests", what: "Purchase requests", related: "expenses, vendors" },
  { table: "expenses", what: "Expenses, disbursements and job costs", related: "jobs, vendors, charge_types", files: "receiptUrl (private storage)" },
  { table: "supplier_bills", what: "Supplier bills (accounts payable)", related: "vendors", files: "attachmentUrl (private storage)" },
  { table: "money_transfers", what: "Cash / bank / mobile money transfers", related: "money_accounts" },
  // Work
  { table: "jobs", what: "Jobs / work orders (all services)", related: "clients, service_definitions, service_requests" },
  { table: "service_request_lines", what: "Services on each customer request", related: "service_requests" },
  { table: "service_requests", what: "Customer requests", related: "clients, quotes" },
  { table: "quotes", what: "Quotations", related: "clients, shipments" },
  // First-version screens (shipments / ministry clearance / deliveries)
  { table: "approval_actions", what: "Old ministry clearance approvals", related: "approval_steps, clearance_document_versions" },
  { table: "approval_steps", what: "Old ministry clearance steps", related: "shipments, ministries" },
  { table: "clearance_document_versions", what: "Old clearance document versions", related: "clearance_documents", files: "fileUrl (private storage)" },
  { table: "clearance_documents", what: "Old clearance documents", related: "shipments" },
  { table: "delivery_records", what: "Old delivery confirmations", related: "shipments" },
  { table: "shipments", what: "Old shipments", related: "clients" },
  // Messages about old records
  { table: "notifications", what: "Notifications (all point at old records)", related: "users" },
];

// Kept as they are.
export const KEEP_TABLES: PlanRow[] = [
  { table: "vehicles", what: "Fleet vehicles", related: "vendors" },
  { table: "client_rates", what: "Customer agreements (agreed rates)", related: "clients, service_definitions", files: "documentUrl (private storage)" },
  { table: "users", what: "User accounts, password hashes, two-factor", related: "access_profiles" },
  { table: "access_profiles", what: "Roles and permissions", related: "users" },
  { table: "auth_tokens", what: "Password-reset / email links", related: "users" },
  { table: "app_settings", what: "Company settings and approval amounts", related: "" },
  { table: "clients", what: "Customer profiles (credit limit, terms, verification)", related: "" },
  { table: "client_contacts", what: "Customer contact people", related: "clients" },
  { table: "client_service_rates", what: "Customer agreed rates", related: "clients" },
  { table: "client_notes", what: "Customer notes", related: "clients" },
  { table: "client_follow_ups", what: "Customer follow-up reminders", related: "clients" },
  { table: "vendors", what: "Supplier profiles (incl. ARIMAS, ALPERAK)", related: "" },
  { table: "charge_types", what: "Charges & prices", related: "vendors" },
  { table: "option_list_items", what: "Dropdown lists (operators, vehicle types ...)", related: "" },
  { table: "service_definitions", what: "Service catalog, procedures, document lists", related: "" },
  { table: "government_agencies", what: "Government offices", related: "" },
  { table: "ministries", what: "Ministries list", related: "" },
  { table: "ministry_chain_steps", what: "Ministry routing (old module)", related: "ministries" },
  { table: "accounts", what: "Chart of accounts", related: "" },
  { table: "money_accounts", what: "Cash / bank / mobile money accounts (balances restart at 0)", related: "accounts" },
  { table: "expense_categories", what: "Expense categories", related: "accounts" },
  { table: "_prisma_migrations", what: "Database version history", related: "" },
];

// History log: entries about transactions go (they describe deleted
// records); entries about security, users, settings and master data stay.
export const TRANSACTION_AUDIT_MODULES = ["Jobs", "Finance", "Billing", "Finance handover", "Service Requests", "Expenses", "Cases", "Purchasing", "Shipments", "Clearance", "Deliveries", "Quotes"];

// Numbering. "continue" keeps the counters, so new numbers never repeat an
// old one (safest if real invoices were ever sent); "restart" starts again
// at 1 (only if every old record was test data).
export const NUMBER_SEQUENCES = ["invoice_number_seq", "quote_number_seq", "purchase_request_number_seq", "shipment_reference_seq"];

async function count(db: Db, sql: string): Promise<number> {
  const rows = await db.$queryRawUnsafe<{ n: bigint }[]>(sql);
  return Number(rows[0]?.n ?? 0);
}

export type FreshStartReport = {
  clear: (PlanRow & { count: number })[];
  keep: (PlanRow & { count: number })[];
  audit: { remove: number; keep: number; byModule: { module: string; count: number; action: "remove" | "keep" }[] };
  manualJournal: { id: string; date: Date; memo: string | null; amount: number }[];
  files: number;
  counters: { key: string; value: number }[];
  customers: { name: string; mnemonic: string; jobs: number; invoices: number }[];
};

/** Read-only: what the fresh start would clear and keep. Writes nothing. */
export async function freshStartReport(db: Db): Promise<FreshStartReport> {
  const clear = [];
  for (const r of CLEAR_TABLES) clear.push({ ...r, count: await count(db, `SELECT count(*) AS n FROM "${r.table}"`) });
  const keep = [];
  for (const r of KEEP_TABLES) keep.push({ ...r, count: await count(db, `SELECT count(*) AS n FROM "${r.table}"`) });
  const modules = await db.$queryRawUnsafe<{ module: string; n: bigint; withjob: bigint }[]>(
    `SELECT module, count(*) AS n, count("jobId") AS withjob FROM audit_logs GROUP BY module ORDER BY module`,
  );
  const byModule = modules.map((m) => ({
    module: m.module,
    count: Number(m.n),
    action: (TRANSACTION_AUDIT_MODULES.includes(m.module) ? "remove" : "keep") as "remove" | "keep",
  }));
  const auditRemove = await count(db, auditRemoveWhere("SELECT count(*) AS n FROM audit_logs"));
  const auditTotal = await count(db, `SELECT count(*) AS n FROM audit_logs`);
  const manualJournal = await db.$queryRawUnsafe<{ id: string; date: Date; memo: string | null; amount: string }[]>(
    `SELECT t.id, t."transactionDate" AS date, t.memo, COALESCE(SUM(CASE WHEN l.direction = 'DEBIT' THEN l.amount ELSE 0 END), 0)::text AS amount
       FROM ledger_transactions t LEFT JOIN ledger_lines l ON l."transactionId" = t.id
      WHERE t."sourceType" = 'MANUAL' GROUP BY t.id ORDER BY t."transactionDate"`,
  );
  const files = await count(
    db,
    `SELECT (SELECT count(*) FROM job_documents WHERE "fileUrl" IS NOT NULL)
          + (SELECT count(*) FROM expenses WHERE "receiptUrl" IS NOT NULL)
          + (SELECT count(*) FROM supplier_bills WHERE "attachmentUrl" IS NOT NULL)
          + (SELECT count(*) FROM clearance_document_versions WHERE "fileUrl" IS NOT NULL)
          + (SELECT count(*) FROM job_lines WHERE "fileUrl" IS NOT NULL)
          + (SELECT count(*) FROM expense_request_lines WHERE "receiptUrl" IS NOT NULL) AS n`,
  );
  const counters = (await db.$queryRawUnsafe<{ key: string; value: number }[]>(`SELECT key, value FROM document_counters ORDER BY key`)).map((c) => ({ key: c.key, value: Number(c.value) }));
  for (const seq of NUMBER_SEQUENCES) {
    const v = await db.$queryRawUnsafe<{ last_value: bigint; is_called: boolean }[]>(`SELECT last_value, is_called FROM "${seq}"`);
    counters.push({ key: seq.replace(/_seq$/, "").replace(/_/g, " "), value: v[0]?.is_called ? Number(v[0].last_value) : 0 });
  }
  const customers = (
    await db.$queryRawUnsafe<{ name: string; mnemonic: string; jobs: bigint; invoices: bigint }[]>(
      `SELECT c.name, c.mnemonic, (SELECT count(*) FROM jobs j WHERE j."clientId" = c.id) AS jobs, (SELECT count(*) FROM invoices i WHERE i."clientId" = c.id) AS invoices FROM clients c ORDER BY c.name`,
    )
  ).map((c) => ({ name: c.name, mnemonic: c.mnemonic, jobs: Number(c.jobs), invoices: Number(c.invoices) }));
  return {
    clear,
    keep,
    audit: { remove: auditRemove, keep: auditTotal - auditRemove, byModule },
    manualJournal: manualJournal.map((m) => ({ ...m, amount: Number(m.amount) })),
    files,
    counters,
    customers,
  };
}

function auditRemoveWhere(prefix: string) {
  const list = TRANSACTION_AUDIT_MODULES.map((m) => `'${m.replace(/'/g, "''")}'`).join(", ");
  return `${prefix} WHERE module IN (${list}) OR "jobId" IS NOT NULL`;
}

/** Private-storage addresses of every file attached to a record that will be cleared. */
export async function filesToDelete(db: Db): Promise<string[]> {
  const rows = await db.$queryRawUnsafe<{ url: string }[]>(
    `SELECT "fileUrl" AS url FROM job_documents WHERE "fileUrl" IS NOT NULL
     UNION SELECT "receiptUrl" FROM expenses WHERE "receiptUrl" IS NOT NULL
     UNION SELECT "attachmentUrl" FROM supplier_bills WHERE "attachmentUrl" IS NOT NULL
     UNION SELECT "fileUrl" FROM clearance_document_versions WHERE "fileUrl" IS NOT NULL
     UNION SELECT "fileUrl" FROM job_lines WHERE "fileUrl" IS NOT NULL
     UNION SELECT "receiptUrl" FROM expense_request_lines WHERE "receiptUrl" IS NOT NULL`,
  );
  return rows.map((r) => r.url);
}

/**
 * The clean-up itself. Run inside one transaction (all or nothing), only
 * after the owner approved the plan and a verified backup exists.
 */
export async function executeFreshStart(tx: Prisma.TransactionClient, opts: { restartNumbering: boolean }) {
  // TRUNCATE (not DELETE) because the ledger and history tables refuse
  // row deletes by design; this is the one deliberate exception. Listing
  // every cleared table in one statement keeps the foreign keys satisfied;
  // no CASCADE, so a kept table is never emptied by accident.
  await tx.$executeRawUnsafe(`TRUNCATE ${CLEAR_TABLES.map((t) => `"${t.table}"`).join(", ")}`);
  // History about the cleared transactions; security / users / settings /
  // master-data entries stay. The trigger that makes the log append-only
  // is paused for this statement only.
  await tx.$executeRawUnsafe(`ALTER TABLE audit_logs DISABLE TRIGGER audit_logs_immutable`);
  await tx.$executeRawUnsafe(auditRemoveWhere(`DELETE FROM audit_logs`));
  await tx.$executeRawUnsafe(`ALTER TABLE audit_logs ENABLE TRIGGER audit_logs_immutable`);
  if (opts.restartNumbering) {
    await tx.$executeRawUnsafe(`TRUNCATE "document_counters"`);
    for (const seq of NUMBER_SEQUENCES) await tx.$executeRawUnsafe(`ALTER SEQUENCE "${seq}" RESTART WITH 1`);
  }
}

// ---------------------------------------------------------------------------
// Optional: also remove test customers, suppliers and vehicles. Runs after
// the transactions are cleared (so nothing refers to them any more), in the
// same transaction. Only what the owner names is removed.
// ---------------------------------------------------------------------------

export type MasterLists = {
  customers: { id: string; code: string; name: string; portalUsers: number; agreedRates: number }[];
  suppliers: { id: string; code: string; name: string }[];
  vehicles: { id: string; code: string; name: string }[];
};

/** Read-only: the customers (by code), suppliers (S1, S2 ...) and vehicles (by plate) that can be named. */
export async function masterLists(db: Db): Promise<MasterLists> {
  const customers = await db.$queryRawUnsafe<{ id: string; code: string; name: string; portal: bigint; rates: bigint }[]>(
    `SELECT c.id, c.mnemonic AS code, c.name,
            (SELECT count(*) FROM users u WHERE u."vendorClientId" = c.id) AS portal,
            (SELECT count(*) FROM client_rates r WHERE r."clientId" = c.id) AS rates
       FROM clients c ORDER BY c.name, c.id`,
  );
  const vendors = await db.$queryRawUnsafe<{ id: string; name: string }[]>(`SELECT id, name FROM vendors ORDER BY name, id`);
  const vehicles = await db.$queryRawUnsafe<{ id: string; plate: string; model: string | null }[]>(`SELECT id, plate, "makeModel" AS model FROM vehicles ORDER BY plate`);
  return {
    customers: customers.map((c) => ({ id: c.id, code: c.code, name: c.name, portalUsers: Number(c.portal), agreedRates: Number(c.rates) })),
    suppliers: vendors.map((v, i) => ({ id: v.id, code: `S${i + 1}`, name: v.name })),
    vehicles: vehicles.map((v) => ({ id: v.id, code: v.plate, name: v.model ?? "" })),
  };
}

/** "all", "" (nothing) or a comma list of codes -> the matching rows; unknown codes are an error. */
export function pickByCodes<T extends { code: string }>(rows: T[], spec: string | undefined, what: string): T[] | { error: string } {
  const s = (spec ?? "").trim();
  if (!s) return [];
  if (s.toLowerCase() === "all") return rows;
  const wanted = s.split(",").map((x) => x.trim().toUpperCase()).filter(Boolean);
  const unknown = wanted.filter((w) => !rows.some((r) => r.code.toUpperCase() === w));
  if (unknown.length) return { error: `Unknown ${what}: ${unknown.join(", ")}. Use the codes shown in the report.` };
  return rows.filter((r) => wanted.includes(r.code.toUpperCase()));
}

export type Removals = { customers: MasterLists["customers"]; suppliers: MasterLists["suppliers"]; vehicles: MasterLists["vehicles"] };

/** Agreement documents of the customers being removed (deleted from storage afterwards). */
export async function removalFiles(db: Db, r: Removals): Promise<string[]> {
  if (!r.customers.length) return [];
  const rows = await db.clientRate.findMany({ where: { clientId: { in: r.customers.map((c) => c.id) }, documentUrl: { not: null } }, select: { documentUrl: true } });
  return rows.map((x) => x.documentUrl!).filter(Boolean);
}

/**
 * Removes the named customers (with contacts, notes, agreed rates), their
 * portal logins, and the named suppliers and vehicles. Portal logins are
 * switched off and their email freed rather than deleted, because the
 * security history refers to them.
 */
export async function executeRemovals(tx: Prisma.TransactionClient, r: Removals) {
  const clientIds = r.customers.map((c) => c.id);
  if (clientIds.length) {
    const portal = await tx.user.findMany({ where: { vendorClientId: { in: clientIds } }, select: { id: true } });
    for (const u of portal) {
      await tx.user.update({ where: { id: u.id }, data: { active: false, vendorClientId: null, email: `removed-${u.id}@portsimex.invalid` } });
    }
    await tx.authToken.deleteMany({ where: { userId: { in: portal.map((u) => u.id) } } });
    await tx.clientRate.deleteMany({ where: { clientId: { in: clientIds } } });
    // Contacts, notes, follow-ups and service markups go with the customer (cascade).
    await tx.client.deleteMany({ where: { id: { in: clientIds } } });
  }
  if (r.vehicles.length) await tx.vehicle.deleteMany({ where: { id: { in: r.vehicles.map((v) => v.id) } } });
  // Charges and vehicles that named a removed supplier keep going, without one.
  if (r.suppliers.length) await tx.vendor.deleteMany({ where: { id: { in: r.suppliers.map((v) => v.id) } } });
}
