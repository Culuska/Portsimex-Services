"use client";

import { CUSTOMER_PORTAL_ENABLED } from "@/lib/portal-rules";
import { useActionState, useState } from "react";

type ActionState = { error: string | null };
type UserFormAction = (state: ActionState, formData: FormData) => Promise<ActionState>;

const ROLE_LABELS: Record<string, string> = {
  STAFF: "Staff (access from a permission role)",
  SUPERVISOR: "Supervisor (full access, except users and deleting)",
  ADMIN: "Super Admin (owner -- only one)",
  MINISTRY_REGISTRAR: "Ministry Registrar",
  MINISTRY_OFFICER: "Ministry Officer",
  VENDOR: "Vendor",
  LOGISTICS_STAFF: "Logistics Staff",
  CUSTOMER: "Customer (portal only -- give access from the customer page)",
};

const ROLE_PERMISSIONS: Record<string, string> = {
  STAFF:
    "What they can do comes from the job-title role chosen below (e.g. Finance Manager, Immigration Officer). With no job-title role they keep the original staff access: daily operations, invoices and expenses, but no approvals, users or accounting.",
  SUPERVISOR:
    "Full access to all operations, finance, accounting and approvals -- but cannot create, change or delete user accounts or roles, and cannot delete any data. Those are for the Super Admin only.",
  ADMIN:
    "The owner account: everything in the app, and the only one who can create, change or delete users and roles, and delete data. There is only one Super Admin.",
  MINISTRY_REGISTRAR:
    "Limited to the Ministries section only: registering ministries and setting their position in a shipment type's approval chain. No access to shipments, invoices, or other company data.",
  MINISTRY_OFFICER:
    "Limited to their assigned ministry's approval queue only: reviewing and approving/rejecting/requesting correction on clearance documents for that ministry. No access to other company data.",
  VENDOR:
    "Portal access limited to their own company's shipments and clearance documents only -- uploading documents and tracking clearance status. No access to other clients' data or company financials.",
  LOGISTICS_STAFF:
    "Limited to the Deliveries queue: creating a delivery record (airport/seaport) once a shipment is cleared. No access to other company data.",
};

export default function UserForm({
  action,
  ministries,
  clients,
  profiles,
  canGrantSuperAdmin,
  defaultValues,
  submitLabel,
}: {
  action: UserFormAction;
  ministries: { id: string; name: string }[];
  clients: { id: string; name: string }[];
  profiles: { id: string; name: string; description: string | null }[];
  canGrantSuperAdmin: boolean;
  defaultValues?: {
    name: string;
    jobTitle: string | null;
    email: string;
    role: string;
    accessProfileId: string | null;
    ministryId: string | null;
    vendorClientId: string | null;
  };
  submitLabel: string;
}) {
  const [state, formAction, pending] = useActionState(action, {
    error: null,
  });
  const [role, setRole] = useState(defaultValues?.role ?? "STAFF");
  const [profileId, setProfileId] = useState(defaultValues?.accessProfileId ?? "");
  // Super Admin is offered only on the Super Admin's own account (there is just one).
  const roleOptions = Object.entries(ROLE_LABELS).filter(
    ([value]) =>
      (value !== "ADMIN" || defaultValues?.role === "ADMIN") &&
      (value !== "SUPERVISOR" || canGrantSuperAdmin || defaultValues?.role === "SUPERVISOR") &&
      (value !== "CUSTOMER" || CUSTOMER_PORTAL_ENABLED || defaultValues?.role === "CUSTOMER"),
  );
  const profile = profiles.find((p) => p.id === profileId);
  const isEdit = Boolean(defaultValues);

  return (
    <form action={formAction} autoComplete="off" className="flex flex-col gap-4 max-w-md">
      <div className="flex flex-col gap-1">
        <label htmlFor="name" className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
          Name
        </label>
        <input
          id="name"
          name="name"
          required
          autoComplete="off"
          defaultValue={defaultValues?.name}
          className="rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-brand-500"
        />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor="jobTitle" className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
          Job title <span className="font-normal text-zinc-400">(optional)</span>
        </label>
        <input
          id="jobTitle"
          name="jobTitle"
          maxLength={80}
          placeholder="e.g. Operations Manager, Finance Officer, Project Manager"
          defaultValue={defaultValues?.jobTitle ?? ""}
          className="rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-brand-500"
        />
        <p className="text-xs text-zinc-500">Type any title. It shows next to their name after sign-in. What they can do still comes from the access role below.</p>
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor="email" className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
          Email
        </label>
        <input
          id="email"
          name="email"
          type="email"
          required
          autoComplete="off"
          defaultValue={defaultValues?.email}
          className="rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-brand-500"
        />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor="password" className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
          {isEdit ? "New temporary password (leave blank to keep current)" : "Temporary password"}
        </label>
        <input
          id="password"
          name="password"
          type="password"
          required={!isEdit}
          minLength={10}
          autoComplete="new-password"
          className="rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-brand-500"
        />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor="role" className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
          Role
        </label>
        <select
          id="role"
          name="role"
          value={role}
          onChange={(e) => setRole(e.target.value)}
          className="rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-brand-500"
        >
          {roleOptions.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <p className="rounded-md bg-zinc-50 dark:bg-zinc-900 px-3 py-2 text-xs text-zinc-600 dark:text-zinc-400">
          {ROLE_PERMISSIONS[role]}
        </p>
      </div>

      <label className="flex items-center gap-2 text-sm text-zinc-700 dark:text-zinc-300">
        <input type="checkbox" name="mustChangePassword" defaultChecked />
        Must choose their own password at first sign-in
      </label>

      {role === "STAFF" && (
        <div className="flex flex-col gap-1">
          <label htmlFor="accessProfileId" className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
            Access role
          </label>
          <select
            id="accessProfileId"
            name="accessProfileId"
            value={profileId}
            onChange={(e) => setProfileId(e.target.value)}
            className="rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-brand-500"
          >
            <option value="">None -- original staff access</option>
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {profile?.description && <p className="text-xs text-zinc-500">{profile.description}. See Users &amp; Roles → Roles for exactly what it allows.</p>}
        </div>
      )}

      {(role === "MINISTRY_OFFICER" || role === "MINISTRY_REGISTRAR") && (
        <div className="flex flex-col gap-1">
          <label htmlFor="ministryId" className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
            Ministry
          </label>
          <select
            id="ministryId"
            name="ministryId"
            required
            defaultValue={defaultValues?.ministryId ?? ""}
            className="rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-brand-500"
          >
            <option value="">Select a ministry</option>
            {ministries.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {role === "VENDOR" && (
        <div className="flex flex-col gap-1">
          <label htmlFor="vendorClientId" className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
            Vendor company (Client)
          </label>
          <select
            id="vendorClientId"
            name="vendorClientId"
            required
            defaultValue={defaultValues?.vendorClientId ?? ""}
            className="rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-brand-500"
          >
            <option value="">Select a client</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <p className="text-xs text-zinc-500">
            This user will only be able to see shipments/documents for this client.
          </p>
        </div>
      )}

      {state.error && (
        <p className="text-sm text-red-600 dark:text-red-400">{state.error}</p>
      )}
      <button
        type="submit"
        disabled={pending}
        className="mt-2 w-fit rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60"
      >
        {pending ? "Saving..." : submitLabel}
      </button>
    </form>
  );
}
