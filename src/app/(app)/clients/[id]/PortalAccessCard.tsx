import { prisma } from "@/lib/prisma";
import { Card } from "@/components/ui";
import { fieldClass } from "@/components/field-class";
import { formatDate } from "@/lib/format";
import PortalLinkForm from "./PortalLinkForm";
import ActionForm from "@/components/ActionForm";
import { givePortalAccessAction, newPortalLinkAction, setPortalAccessAction } from "../portal-actions";

/** Who at this customer can use the customer portal (managed by the Super Admin). */
export async function PortalAccessCard({ clientId, canManage }: { clientId: string; canManage: boolean }) {
  const users = await prisma.user.findMany({ where: { role: "CUSTOMER", vendorClientId: clientId }, orderBy: { name: "asc" }, select: { id: true, name: true, email: true, active: true, lastLoginAt: true } });
  if (!canManage && users.length === 0) return null;
  return (
    <Card className="mb-6">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold text-zinc-900 dark:text-zinc-50">Customer portal</h2>
        <span className="text-sm text-zinc-500">Their own login: requests, quotations, jobs and invoices -- only theirs.</span>
      </div>
      {users.length > 0 && (
        <ul className="mb-3 divide-y divide-zinc-100 text-sm dark:divide-zinc-800">
          {users.map((u) => (
            <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>
                <span className="font-medium">{u.name}</span> · {u.email}
                <span className="block text-xs text-zinc-500">{u.active ? (u.lastLoginAt ? `Last signed in ${formatDate(u.lastLoginAt)}` : "Hasn't signed in yet") : "Access turned off"}</span>
              </span>
              {canManage && (
                <span className="flex flex-wrap items-start gap-3">
                  {u.active && <PortalLinkForm action={newPortalLinkAction.bind(null, u.id)} label="New password link" />}
                  <ActionForm
                    action={async () => {
                      "use server";
                      return setPortalAccessAction(u.id, !u.active);
                    }}
                    submitLabel={u.active ? "Turn off access" : "Turn access back on"}
                    confirmMessage={u.active ? `Turn off ${u.name}'s portal access?` : undefined}
                    buttonClassName={`text-xs hover:underline ${u.active ? "text-red-700" : "text-brand-700"}`}
                  />
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {canManage ? (
        <details>
          <summary className="cursor-pointer text-sm font-medium text-brand-700 hover:underline dark:text-brand-300">+ Give someone portal access</summary>
          <PortalLinkForm action={givePortalAccessAction.bind(null, clientId)} label="Give access" className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
            <input name="name" required maxLength={100} placeholder="Name" className={fieldClass} aria-label="Name" />
            <input name="email" type="email" required maxLength={200} placeholder="Email (their sign-in)" className={fieldClass} aria-label="Email" />
          </PortalLinkForm>
        </details>
      ) : (
        <p className="text-xs text-zinc-500">The Super Admin gives and removes portal access.</p>
      )}
    </Card>
  );
}
