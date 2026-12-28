"use client";

import { startTransition, useActionState, useState } from "react";
import { createQuoteAction } from "./actions";
import {
  RATE_BASED_SERVICE_TYPES,
  FLAT_SERVICE_TYPES,
  SERVICE_TYPE_LABELS,
} from "@/lib/services";

type LineItem = {
  description: string;
  quantity: string;
  unitPrice: string;
  serviceType: string;
  purchaseRequestId?: string;
  // From the customer's agreed rate card.
  rateId?: string;
  unit?: string;
  agreedPrice?: number;
};

export type AgreedRate = { id: string; description: string; unit: string; currency: string; price: string; serviceName: string | null };

const TYPES = [
  { value: "IMPORT", label: "Import" },
  { value: "EXPORT", label: "Export" },
  { value: "TRANSSHIPMENT", label: "Transshipment" },
  { value: "DOMESTIC", label: "Domestic" },
  { value: "CUSTOMS_CLEARANCE", label: "Customs clearance" },
] as const;

export default function QuoteForm({
  clients,
  shipments,
  purchaseRequests,
  defaultShipmentId,
  defaultClientId,
  defaultType,
  serviceRequest,
}: {
  clients: {
    id: string;
    name: string;
    serviceRates: { serviceType: string; markupPercent: string }[];
    rates: AgreedRate[];
    paymentTermsDays: number | null;
  }[];
  shipments: { id: string; reference: string; clientId: string }[];
  purchaseRequests: {
    id: string;
    description: string;
    amount: string;
    clientId: string;
    serviceType: string | null;
  }[];
  defaultShipmentId?: string;
  defaultClientId?: string;
  defaultType?: (typeof TYPES)[number]["value"];
  // The customer request this quotation answers, when started from one.
  serviceRequest?: { id: string; requestNumber: string } | null;
}) {
  const [state, formAction, pending] = useActionState(createQuoteAction, {
    error: null,
  });
  const [items, setItems] = useState<LineItem[]>([
    { description: "", quantity: "1", unitPrice: "", serviceType: "" },
  ]);
  const termsFor = (id: string) => {
    const days = clients.find((c) => c.id === id)?.paymentTermsDays;
    return days ? `Payment within ${days} days of the invoice date` : "Payment on receipt of the invoice";
  };
  const [clientId, setClientId] = useState(defaultClientId ?? "");
  const [paymentTerms, setPaymentTerms] = useState(defaultClientId ? termsFor(defaultClientId) : "");

  const total = items.reduce(
    (sum, item) => sum + (Number(item.quantity) || 0) * (Number(item.unitPrice) || 0),
    0,
  );

  function updateItem(index: number, field: keyof LineItem, value: string) {
    setItems((prev) =>
      prev.map((item, i) => (i === index ? { ...item, [field]: value } : item)),
    );
  }

  function addItem() {
    setItems((prev) => [
      ...prev,
      { description: "", quantity: "1", unitPrice: "", serviceType: "" },
    ]);
  }

  function removeItem(index: number) {
    setItems((prev) => prev.filter((_, i) => i !== index));
  }

  const selectedClient = clients.find((c) => c.id === clientId);
  const clientShipments = clientId ? shipments.filter((s) => s.clientId === clientId) : shipments;
  const linkedPurchaseRequestIds = new Set(
    items.map((i) => i.purchaseRequestId).filter((id): id is string => Boolean(id)),
  );
  const availablePurchaseRequests = purchaseRequests.filter(
    (pr) => pr.clientId === clientId && !linkedPurchaseRequestIds.has(pr.id),
  );

  function rateFor(serviceType: string | null) {
    return Number(
      selectedClient?.serviceRates.find((r) => r.serviceType === serviceType)?.markupPercent ?? 0,
    );
  }

  function addPurchaseRequest(pr: {
    id: string;
    description: string;
    amount: string;
    serviceType: string | null;
  }) {
    const markupPercent = rateFor(pr.serviceType);
    const billable = Number(pr.amount) * (1 + markupPercent / 100);
    setItems((prev) => {
      const blank = prev.length === 1 && !prev[0].description ? prev.slice(1) : prev;
      return [
        ...blank,
        {
          description: pr.description,
          quantity: "1",
          unitPrice: billable.toFixed(2),
          serviceType: pr.serviceType ?? "",
          purchaseRequestId: pr.id,
        },
      ];
    });
  }

  function addRate(r: AgreedRate) {
    setItems((prev) => {
      const blank = prev.length === 1 && !prev[0].description ? prev.slice(1) : prev;
      return [...blank, { description: r.description, quantity: "1", unitPrice: Number(r.price).toFixed(2), serviceType: "", rateId: r.id, unit: r.unit, agreedPrice: Number(r.price) }];
    });
  }

  const [defaultExpiryDate] = useState(() =>
    new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
  );

  return (
    <form
      onSubmit={(e) => {
        // Submitted by hand so a server error doesn't clear what was typed.
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        startTransition(() => formAction(fd));
      }}
      className="flex flex-col gap-4 max-w-2xl"
    >
      {serviceRequest && (
        <p className="rounded-md bg-brand-50 px-3 py-2 text-sm text-brand-800 dark:bg-brand-950/40 dark:text-brand-200">
          This quotation answers the customer&apos;s request <strong>{serviceRequest.requestNumber}</strong>. Once they accept it, approve that request to open the work.
          <input type="hidden" name="serviceRequestId" value={serviceRequest.id} />
        </p>
      )}
      <div className="grid grid-cols-2 gap-4">
        <div className="flex flex-col gap-1">
          <label htmlFor="clientId" className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
            Client
          </label>
          <select
            id="clientId"
            name="clientId"
            required
            disabled={!!serviceRequest}
            value={clientId}
            onChange={(e) => {
              setClientId(e.target.value);
              setPaymentTerms(termsFor(e.target.value));
            }}
            className="rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-brand-500"
          >
            <option value="">Select a client</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          {serviceRequest && <input type="hidden" name="clientId" value={clientId} />}
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="type" className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
            Job type
          </label>
          <select
            id="type"
            name="type"
            required
            defaultValue={defaultType ?? "IMPORT"}
            className="rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-brand-500"
          >
            {TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
          <p className="text-xs text-zinc-500">
            Carried over to the shipment when this quote is accepted and started.
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor="shipmentId" className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
          Linked shipment (optional, rare)
        </label>
        <select
          id="shipmentId"
          name="shipmentId"
          defaultValue={defaultShipmentId ?? ""}
          className="w-fit rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-brand-500"
        >
          <option value="">None</option>
          {clientShipments.map((s) => (
            <option key={s.id} value={s.id}>
              {s.reference}
            </option>
          ))}
        </select>
        <p className="text-xs text-zinc-500">
          Only for a follow-up quote against a shipment that already exists -- new shipments
          normally start from an accepted quote instead (see the quote page once accepted).
        </p>
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor="expiryDate" className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
          Valid until
        </label>
        <input
          id="expiryDate"
          name="expiryDate"
          type="date"
          defaultValue={defaultExpiryDate}
          className="w-fit rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-brand-500"
        />
      </div>

      {selectedClient && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 p-3 dark:border-emerald-900 dark:bg-emerald-950/40">
          <p className="mb-2 text-sm font-medium text-zinc-700 dark:text-zinc-300">Agreed rates for this customer</p>
          {selectedClient.rates.length === 0 ? (
            <p className="text-sm text-zinc-500">No active agreement -- price each line.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {selectedClient.rates.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-2 text-sm">
                  <span>
                    {r.description} — {r.currency} {Number(r.price).toFixed(2)} {r.unit}
                    {r.serviceName && <span className="text-zinc-500"> · {r.serviceName}</span>}
                  </span>
                  <button type="button" onClick={() => addRate(r)} className="shrink-0 rounded-md border border-emerald-300 px-2 py-1 text-xs font-medium text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:text-emerald-300 dark:hover:bg-emerald-900">
                    + Add to quote
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {clientId && availablePurchaseRequests.length > 0 && (
        <div className="rounded-md border border-brand-200 dark:border-brand-900 bg-brand-50 dark:bg-brand-950 p-3">
          <p className="mb-2 text-sm font-medium text-zinc-700 dark:text-zinc-300">
            Approved purchase requests for this client
          </p>
          <ul className="flex flex-col gap-2">
            {availablePurchaseRequests.map((pr) => {
              const markupPercent = rateFor(pr.serviceType);
              const billable = Number(pr.amount) * (1 + markupPercent / 100);
              return (
                <li key={pr.id} className="flex items-center justify-between gap-2 text-sm">
                  <span>
                    {pr.description} —{" "}
                    {new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(
                      billable,
                    )}{" "}
                    <span className="text-zinc-500">
                      (cost {new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Number(pr.amount))} + {markupPercent}%)
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => addPurchaseRequest(pr)}
                    className="shrink-0 rounded-md border border-brand-300 dark:border-brand-800 px-2 py-1 text-xs font-medium text-brand-700 dark:text-brand-300 hover:bg-brand-100 dark:hover:bg-brand-900"
                  >
                    + Add to quote
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <div>
        <p className="mb-2 text-sm font-medium text-zinc-700 dark:text-zinc-300">
          Line items
        </p>
        <div className="flex flex-col gap-2">
          {items.map((item, index) => (
            <div key={index} className="flex items-center gap-2">
              <input type="hidden" name="purchaseRequestId[]" value={item.purchaseRequestId ?? ""} />
              <input type="hidden" name="rateId[]" value={item.rateId ?? ""} />
              <input type="hidden" name="unit[]" value={item.unit ?? ""} />
              <select
                name="serviceType[]"
                required
                value={item.serviceType}
                onChange={(e) => updateItem(index, "serviceType", e.target.value)}
                className="w-40 shrink-0 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 py-2 text-sm outline-none focus:ring-2 focus:ring-brand-500"
              >
                <option value="">Service…</option>
                <optgroup label="Rate-based">
                  {RATE_BASED_SERVICE_TYPES.map((s) => (
                    <option key={s} value={s}>
                      {SERVICE_TYPE_LABELS[s]}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Flat quote">
                  {FLAT_SERVICE_TYPES.map((s) => (
                    <option key={s} value={s}>
                      {SERVICE_TYPE_LABELS[s]}
                    </option>
                  ))}
                </optgroup>
              </select>
              <input
                name="description[]"
                placeholder="Description"
                required
                value={item.description}
                onChange={(e) => updateItem(index, "description", e.target.value)}
                className="flex-1 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-brand-500"
              />
              <input
                name="quantity[]"
                type="number"
                min="0"
                step="0.01"
                required
                value={item.quantity}
                onChange={(e) => updateItem(index, "quantity", e.target.value)}
                className="w-20 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-brand-500"
              />
              <input
                name="unitPrice[]"
                type="number"
                min="0"
                step="0.01"
                required
                placeholder="Unit price"
                value={item.unitPrice}
                onChange={(e) => updateItem(index, "unitPrice", e.target.value)}
                className="w-28 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-brand-500"
              />
              {item.agreedPrice !== undefined && (
                <span className={`w-24 shrink-0 text-xs ${Number(item.unitPrice) < item.agreedPrice ? "text-red-700" : "text-emerald-700"}`}>
                  {Number(item.unitPrice) < item.agreedPrice ? "Below agreed rate -- Finance approves" : `Agreed ${item.unit ?? ""}`}
                </span>
              )}
              <button
                type="button"
                onClick={() => removeItem(index)}
                disabled={items.length === 1}
                className="text-sm text-zinc-400 hover:text-red-600 disabled:opacity-30"
              >
                Remove
              </button>
            </div>
          ))}
        </div>
        <button
          type="button"
          onClick={addItem}
          className="mt-2 text-sm text-brand-600 hover:underline"
        >
          + Add line item
        </button>
        <p className="mt-3 text-sm font-medium text-zinc-700 dark:text-zinc-300">
          Total: {new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(total)}
        </p>
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor="paymentTerms" className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
          Payment terms
        </label>
        <input
          id="paymentTerms"
          name="paymentTerms"
          maxLength={500}
          value={paymentTerms}
          onChange={(e) => setPaymentTerms(e.target.value)}
          className="rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-brand-500"
        />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <label htmlFor="includedServices" className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
            Included
          </label>
          <textarea id="includedServices" name="includedServices" rows={3} maxLength={2000} placeholder="e.g. Customs clearance, port handling, delivery to Mogadishu warehouse" className="rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-brand-500" />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="excludedServices" className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
            Not included
          </label>
          <textarea id="excludedServices" name="excludedServices" rows={3} maxLength={2000} placeholder="e.g. Customs duties and taxes, storage beyond 5 free days, insurance" className="rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-brand-500" />
        </div>
      </div>
      <label className="flex items-center gap-2 text-sm text-zinc-700 dark:text-zinc-300">
        <input type="checkbox" name="withExemption" className="h-4 w-4" /> The customer also wants a duty exemption (opens a linked -EX job)
      </label>

      <div className="flex flex-col gap-1">
        <label htmlFor="notes" className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
          Notes
        </label>
        <textarea
          id="notes"
          name="notes"
          rows={2}
          className="rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-brand-500"
        />
      </div>

      {state.error && (
        <p className="text-sm text-red-600 dark:text-red-400">{state.error}</p>
      )}
      <button
        type="submit"
        disabled={pending}
        className="mt-2 w-fit rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60"
      >
        {pending ? "Saving..." : "Create quote"}
      </button>
    </form>
  );
}
