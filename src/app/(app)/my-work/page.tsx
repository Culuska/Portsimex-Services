import { requireStaff } from "@/lib/session";
import { myWork } from "@/lib/dashboard/my-work";
import { formatDate } from "@/lib/format";
import { hasPermission } from "@/lib/permission-catalog";
import { ButtonLink, DashHeader, Panel } from "@/components/dashboard/kit";
import WorkTable from "@/components/dashboard/WorkTable";

export const dynamic = "force-dynamic";

// My work: everything waiting for this person, most urgent first.
export default async function MyWorkPage() {
  const me = await requireStaff();
  const items = await myWork(me);
  const overdue = items.filter((i) => i.state === "overdue").length;
  const today = items.filter((i) => i.state === "today").length;
  return (
    <div>
      <DashHeader title="My work" subtitle={`${formatDate(new Date())} · ${items.length} thing${items.length === 1 ? "" : "s"} to do${overdue ? ` · ${overdue} overdue` : ""}${today ? ` · ${today} due today` : ""}`}>
        {hasPermission(me.grant, "requests.manage") && (
          <ButtonLink href="/work/new" primary>
            + New work
          </ButtonLink>
        )}
      </DashHeader>
      <Panel title="Waiting for you" icon="mywork">
        <WorkTable items={items} />
      </Panel>
    </div>
  );
}
