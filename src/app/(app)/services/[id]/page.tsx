import { requirePermission } from "@/lib/session";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import {
  documentsToLines,
  fieldsToLines,
  parseDocuments,
  parseFields,
  parseStages,
  parseTasks,
  stagesToLines,
  tasksToLines,
} from "@/lib/service-templates";
import { PageHeader } from "@/components/ui";
import ServiceForm from "../ServiceForm";
import { saveServiceAction } from "../actions";
import { serviceForm } from "@/lib/service-forms";

export default async function EditServicePage({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission("catalog.manage");
  const { id } = await params;
  const s = await prisma.serviceDefinition.findUnique({ where: { id } });
  if (!s) notFound();
  const profiles = await prisma.accessProfile.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } });
  const checks = Array.isArray(s.handoverChecks) ? (s.handoverChecks as { label?: unknown }[]).map((c) => (typeof c?.label === "string" ? c.label : "")).filter(Boolean) : [];
  return (
    <div>
      <PageHeader title={s.name} description={`Service ${s.code} · jobs numbered JOB-${s.jobPrefix}-YYYY-NNNN`} />
      <ServiceForm
        action={saveServiceAction.bind(null, s.id)}
        profiles={profiles}
        formName={serviceForm(s.formKey)?.name ?? null}
        defaults={{
          name: s.name,
          code: s.code,
          category: s.category,
          jobPrefix: s.jobPrefix,
          description: s.description ?? "",
          slaDays: s.slaDays === null ? "" : String(s.slaDays),
          active: s.active,
          reconcileQuantities: s.reconcileQuantities,
          stages: stagesToLines(parseStages(s.stages)),
          documents: documentsToLines(parseDocuments(s.documents)),
          tasks: tasksToLines(parseTasks(s.tasks)),
          fields: fieldsToLines(parseFields(s.fields)),
          handlingProfileId: s.handlingProfileId,
          handoverChecks: checks.join("\n"),
        }}
      />
    </div>
  );
}
