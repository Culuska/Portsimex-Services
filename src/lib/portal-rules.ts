// Customer portal rules (no database access). Unit tested.

/**
 * Customer logins are switched off: customers send their requests by email
 * and Operations enters them. The portal pages stay in the code; set this
 * to true to open the portal again.
 */
export const CUSTOMER_PORTAL_ENABLED = false;

/** Internal bookkeeping steps (costs, reconciliation, billing) aren't shown to customers. */
export function customerStep(name: string): boolean {
  return !/\bcosts?\b|reconcil|billing|invoic/i.test(name);
}
