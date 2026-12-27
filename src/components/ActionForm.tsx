"use client";

import { startTransition, useActionState, useEffect, useRef } from "react";

type State = { error: string | null };

// Generic server-action form: renders the given fields, a submit button and
// any validation error returned by the action. Resets the fields after a
// successful submit unless `keepValues` is set.
export default function ActionForm({
  action,
  children,
  submitLabel,
  pendingLabel,
  className = "flex flex-col gap-3",
  buttonClassName,
  confirmMessage,
  keepValues = false,
  readOnly = false,
}: {
  action: (state: State, formData: FormData) => Promise<State>;
  children?: React.ReactNode;
  submitLabel: string;
  pendingLabel?: string;
  className?: string;
  buttonClassName?: string;
  confirmMessage?: string;
  keepValues?: boolean;
  // Show the fields disabled with no submit button (e.g. on a closed job).
  readOnly?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, { error: null });
  const ref = useRef<HTMLFormElement>(null);
  const submitted = useRef(false);

  useEffect(() => {
    if (!pending && submitted.current && !state.error) {
      if (!keepValues) ref.current?.reset();
      // Forms living in a collapsible panel ("Record follow-up…") close
      // once they've done their job.
      ref.current?.closest("details")?.removeAttribute("open");
    }
    if (!pending) submitted.current = false;
  }, [pending, state, keepValues]);

  return (
    <form
      ref={ref}
      className={className}
      // Sent by hand (not <form action>) so React doesn't clear what was
      // typed when the server answers with an error; on success the effect
      // above clears it (unless keepValues).
      onSubmit={(e) => {
        e.preventDefault();
        if (confirmMessage && !confirm(confirmMessage)) return;
        submitted.current = true;
        const data = new FormData(e.currentTarget);
        startTransition(() => formAction(data));
      }}
    >
      <fieldset disabled={readOnly} className="contents">
        {children}
      </fieldset>
      <div hidden={readOnly}>
        <button
          type="submit"
          disabled={pending}
          className={
            buttonClassName ??
            "rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60"
          }
        >
          {pending ? (pendingLabel ?? "Saving...") : submitLabel}
        </button>
      </div>
      {state.error && <p className="text-sm text-red-600 dark:text-red-400">{state.error}</p>}
    </form>
  );
}

// The style lives in a plain module so server pages can use it too.
export { fieldClass } from "./field-class";
