"use client";

import { startTransition, useActionState } from "react";

type LinkState = { error: string | null; link?: string; emailed?: boolean };

/** A form whose action returns a one-time set-password link (shown once) or says it was emailed. */
export default function PortalLinkForm({ action, label, className = "", children }: { action: (s: LinkState, f: FormData) => Promise<LinkState>; label: string; className?: string; children?: React.ReactNode }) {
  const [state, formAction, pending] = useActionState(action, { error: null });
  return (
    <div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          startTransition(() => formAction(fd));
        }}
        className={className}
      >
        {children}
        <button type="submit" disabled={pending} className={children ? "rounded-md bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60" : "text-xs text-brand-700 hover:underline disabled:opacity-60 dark:text-brand-300"}>
          {pending ? "Working…" : label}
        </button>
      </form>
      {state.error && <p className="mt-1 text-sm text-red-600">{state.error}</p>}
      {state.emailed && <p className="mt-1 text-sm text-emerald-700">The set-password link was emailed to them.</p>}
      {state.link && (
        <div className="mt-2 rounded-md bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          Email isn&apos;t set up, so send them this one-time link yourself (WhatsApp, SMS). It works once and expires in 7 days; it won&apos;t be shown again:
          <input readOnly value={state.link} onFocus={(e) => e.currentTarget.select()} className="mt-1 w-full rounded border border-amber-300 bg-white px-2 py-1 font-mono dark:bg-zinc-900" aria-label="Set-password link" />
        </div>
      )}
    </div>
  );
}
