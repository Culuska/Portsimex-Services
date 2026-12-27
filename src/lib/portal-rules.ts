// Customer portal rules (no database access). Unit tested.

/** Internal bookkeeping steps (costs, reconciliation, billing) aren't shown to customers. */
export function customerStep(name: string): boolean {
  return !/\bcosts?\b|reconcil|billing|invoic/i.test(name);
}
