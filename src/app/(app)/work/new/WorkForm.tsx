"use client";

import Link from "next/link";
import { startTransition, useActionState, useState } from "react";
import { createWorkAction } from "../actions";
import ServiceFormFields, { type ClientFormSpec } from "@/components/ServiceFormFields";

type Service = { id: string; name: string; group: string; category: string; freight: boolean; cargo: boolean; form: ClientFormSpec | null };

const input =
  "w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-brand-500 dark:border-zinc-700 dark:bg-zinc-900";

function Step({ n, title, hint, children, done }: { n: number; title: string; hint?: string; children: React.ReactNode; done: boolean }) {
  return (
    <section className="rounded-lg border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950">
      <h2 className="mb-1 flex items-center gap-3 text-base font-semibold text-zinc-900 dark:text-zinc-50">
        <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-sm text-white ${done ? "bg-emerald-600" : "bg-brand-600"}`} aria-hidden>
          {done ? "✓" : n}
        </span>
        {title}
      </h2>
      {hint && <p className="mb-3 ml-10 text-xs text-zinc-500">{hint}</p>}
      <div className="ml-10 mt-2">{children}</div>
    </section>
  );
}

export default function WorkForm({
  clients,
  services,
  hasExemptionService,
  lists,
  users,
  meId,
  approveNow,
  defaultClientId,
  defaultServiceId,
}: {
  clients: { id: string; name: string }[];
  services: Service[];
  hasExemptionService: boolean;
  lists: Record<string, string[]>;
  users: { id: string; name: string; categories: string[] | null }[];
  meId: string;
  approveNow: boolean;
  defaultClientId?: string;
  defaultServiceId?: string;
}) {
  const [state, formAction, pending] = useActionState(createWorkAction, { error: null });
  const [clientId, setClientId] = useState(defaultClientId ?? "");
  const [serviceId, setServiceId] = useState(defaultServiceId ?? "");
  const [mode, setMode] = useState("");
  const service = services.find((s) => s.id === serviceId);
  const groups = [...new Set(services.map((s) => s.group))];
  let n = 3;

  return (
    <form
      className="flex max-w-3xl flex-col gap-4"
      // Sent by hand so an error from the server keeps every answer typed.
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => formAction(data));
      }}
    >
      <Step n={1} title="Who is the customer?" done={!!clientId}>
        <div className="flex flex-wrap items-center gap-3">
          <select name="clientId" required value={clientId} onChange={(e) => setClientId(e.target.value)} className={`${input} max-w-md`} aria-label="Customer">
            <option value="">Choose a customer…</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <Link href="/clients/new" className="text-sm text-brand-700 hover:underline dark:text-brand-300">
            + New customer
          </Link>
        </div>
      </Step>

      <Step n={2} title="What does the customer need?" hint="Pick the main service. You can add more services later on the request." done={!!serviceId}>
        <select
          name="serviceId"
          required
          value={serviceId}
          onChange={(e) => {
            setServiceId(e.target.value);
            setMode("");
          }}
          className={`${input} max-w-md`}
          aria-label="Service"
        >
          <option value="">Choose a service…</option>
          {groups.map((g) => (
            <optgroup key={g} label={g}>
              {services
                .filter((s) => s.group === g)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
      </Step>

      {service?.form && (
        <Step n={n++} title="Order details" hint="Fields appear as your answers need them. Only what is shown is saved." done={false}>
          <ServiceFormFields key={service.id} spec={service.form} lists={lists} />
        </Step>
      )}

      {service?.freight && !service.form && (
        <Step n={n++} title="Airport or Seaport?" hint="Loads the right steps and documents for the route." done={!!mode}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {[
              { v: "SEA", icon: "⚓", label: "Seaport", sub: "Container or ship -- B/L, delivery order, port release" },
              { v: "AIR", icon: "✈", label: "Airport", sub: "Air cargo -- air waybill, airline release, warehouse" },
            ].map((o) => (
              <label
                key={o.v}
                className={`flex cursor-pointer flex-col gap-1 rounded-lg border-2 p-4 transition-colors ${
                  mode === o.v ? "border-brand-600 bg-brand-50 dark:bg-brand-950/40" : "border-zinc-200 hover:border-zinc-300 dark:border-zinc-800"
                }`}
              >
                <input type="radio" name="mode" value={o.v} required checked={mode === o.v} onChange={() => setMode(o.v)} className="sr-only" />
                <span className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
                  <span aria-hidden>{o.icon}</span> {o.label}
                </span>
                <span className="text-xs text-zinc-500">{o.sub}</span>
              </label>
            ))}
          </div>
        </Step>
      )}

      {service?.cargo && hasExemptionService && !service.form && (
        <Step n={n++} title="Duty / tax exemption?" done={true}>
          <label className="flex items-start gap-2 text-sm text-zinc-700 dark:text-zinc-300">
            <input type="checkbox" name="exemption" className="mt-0.5 h-4 w-4 accent-brand-600" />
            <span>
              Yes, the customer is exempt -- also open an exemption file with the same number (…-EX).
              <span className="block text-xs text-zinc-500">Foreign Affairs → line ministry → Foreign Affairs → Ministry of Finance.</span>
            </span>
          </label>
        </Step>
      )}

      <Step n={n++} title="A few details" done={false}>
        <div className="flex flex-col gap-3">
          <textarea
            name="description"
            rows={3}
            required
            aria-label="What is needed"
            placeholder="What exactly is needed? e.g. 2 x 40ft containers of generators from Dubai, B/L MSKU1234567"
            className={input}
          />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="flex flex-col gap-1 text-xs font-medium text-zinc-500">
              Needed by
              <input type="date" name="requiredBy" className={input} />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium text-zinc-500">
              Who handles it
              <select name="responsibleId" defaultValue={meId} className={input}>
                <option value="">Decide later</option>
                {users.filter((u) => !service || !u.categories || u.categories.includes(service.category)).map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                    {u.id === meId ? " (me)" : ""}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 self-end pb-2 text-sm text-zinc-700 dark:text-zinc-300">
              <input type="checkbox" name="urgent" className="h-4 w-4 accent-red-600" />
              Urgent
            </label>
          </div>
        </div>
      </Step>

      {state.error && <p className="rounded-md bg-red-50 px-4 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">{state.error}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className="rounded-md bg-brand-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60">
          {pending ? "Opening…" : approveNow ? "Open the job" : "Send to a manager for approval"}
        </button>
        <Link href="/service-requests/new" className="text-sm text-zinc-500 hover:underline">
          Need several services, a quote or estimates? Use the full request form
        </Link>
      </div>
    </form>
  );
}
