// Shared input style. Kept in a plain module (not a "use client" file) so
// server-rendered pages get the class string itself: importing a constant
// from a client module on the server gives a client reference, not its value.
export const fieldClass =
  "rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-1.5 text-sm outline-none focus:ring-2 focus:ring-brand-500";
