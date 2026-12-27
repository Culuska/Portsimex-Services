import { grantFor } from "@/lib/permission-catalog";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/session";
import { hasPermission } from "@/lib/permission-catalog";
import { activeServices } from "@/lib/catalog";
import { SERVICE_CATEGORY_LABELS } from "@/lib/service-templates";
import { freightKindOf } from "@/lib/freight-procedures";
import { canHaveLinkedExemption, isExemptionService } from "@/lib/exemption-procedure";
import { PageHeader } from "@/components/ui";
import WorkForm from "./WorkForm";
import { serviceForm } from "@/lib/service-forms";
import { optionLists } from "@/lib/service-forms/server";

export default async function NewWorkPage({ searchParams }: { searchParams: Promise<{ clientId?: string; service?: string }> }) {
  const me = await requirePermission("requests.manage");
  const { clientId, service: serviceCode } = await searchParams;
  const [clients, services, users, lists] = await Promise.all([
    prisma.client.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    activeServices(),
    prisma.user.findMany({ where: { active: true, role: { in: ["ADMIN", "SUPERVISOR", "STAFF"] } }, orderBy: { name: "asc" }, select: { id: true, name: true, role: true, accessProfile: { select: { permissions: true, jobCategories: true, assignedJobsOnly: true } } } }),
    optionLists(),
  ]);
  const approveNow = hasPermission(me.grant, "requests.approve");
  return (
    <div>
      <PageHeader
        title="New work"
        description={approveNow ? "Answer a few questions. The job opens straight away with the right steps and documents." : "Answer a few questions. A manager approves it and the job opens."}
      />
      <WorkForm
        clients={clients}
        services={services
          .filter((s) => !isExemptionService(s.code))
          .map((s) => {
            const form = serviceForm(s.formKey);
            return {
              id: s.id,
              name: s.name,
              group: SERVICE_CATEGORY_LABELS[s.category],
              category: s.category,
              freight: !!freightKindOf(s.code),
              cargo: canHaveLinkedExemption(s.category),
              // Plain data only (no functions) for the browser.
              form: form ? { sections: form.sections, lines: form.lines } : null,
            };
          })}
        lists={lists}
        hasExemptionService={services.some((s) => isExemptionService(s.code))}
        // Each person with the service types they can take (null = any).
        users={users
          .map((u) => ({ u, g: grantFor(u.role, u.accessProfile ? { ...u.accessProfile, approvalLimit: null } : null) }))
          .filter(({ g }) => g.fullAccess || (g.permissions.includes("jobs.view") && g.permissions.includes("jobs.manage")))
          .map(({ u, g }) => ({ id: u.id, name: u.name, categories: g.fullAccess || g.jobCategories.length === 0 ? null : g.jobCategories }))}
        meId={me.id}
        approveNow={approveNow}
        defaultClientId={clients.some((c) => c.id === clientId) ? clientId : undefined}
        // ?service=IMPORT (from the Import / Export pages) picks the service.
        defaultServiceId={serviceCode ? services.find((s) => s.code === serviceCode)?.id : undefined}
      />
    </div>
  );
}
