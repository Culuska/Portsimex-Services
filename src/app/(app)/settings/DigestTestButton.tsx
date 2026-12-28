"use client";

import { useActionState } from "react";
import { sendTestDigestAction } from "./digest-actions";

export default function DigestTestButton({ disabled }: { disabled: boolean }) {
  const [state, action, pending] = useActionState(sendTestDigestAction, { error: null });
  return (
    <form action={action} className="flex flex-wrap items-center gap-3">
      <button type="submit" disabled={pending || disabled} className="rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60">
        {pending ? "Sending…" : "Send me a test now"}
      </button>
      {state.ok && <span className="text-sm text-emerald-700 dark:text-emerald-400">✓ {state.ok}</span>}
      {state.error && <span className="text-sm text-red-600 dark:text-red-400">{state.error}</span>}
    </form>
  );
}
