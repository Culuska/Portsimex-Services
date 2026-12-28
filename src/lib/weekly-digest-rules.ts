// Wording of the weekly "how your jobs are going" email. Pure (unit tested).

export type DigestFacts = {
  name: string;
  weekOf: string;
  inProgress: number;
  overdue: number;
  dueThisWeek: number;
  waitingFinance: number;
  doneWeek: number;
  todo: { what: string; ref: string; customer: string | null; due: string | null; state: string }[];
  todoTotal: number;
  team: { inProgress: number; overdue: number; unassigned: number; notSent: number; toApprove: number } | null;
};

export function digestSubject(f: DigestFacts): string {
  const parts = [`${f.inProgress} in progress`];
  if (f.overdue) parts.unshift(`${f.overdue} overdue`);
  if (f.todoTotal) parts.push(`${f.todoTotal} to do`);
  return `Your jobs this week -- ${parts.join(", ")}`;
}

const STATE: Record<string, string> = { overdue: "OVERDUE", today: "due today", upcoming: "upcoming", none: "", done: "done" };

export function digestText(f: DigestFacts, baseUrl: string): string {
  const lines: string[] = [];
  lines.push(`Hello ${f.name},`, "", `Here is how your jobs are going (week of ${f.weekOf}).`, "");
  lines.push("YOUR JOBS");
  lines.push(`- In progress: ${f.inProgress}`);
  lines.push(`- Overdue: ${f.overdue}${f.overdue ? "  <-- please update these first" : ""}`);
  lines.push(`- Due in the next 7 days: ${f.dueThisWeek}`);
  lines.push(`- Completed, with the manager or Finance: ${f.waitingFinance}`);
  lines.push(`- Completed in the last 7 days: ${f.doneWeek}`);
  lines.push("");
  if (f.todo.length) {
    lines.push(`WAITING FOR YOU (${f.todoTotal})`);
    for (const t of f.todo) {
      const extra = [t.customer, t.due ? `due ${t.due}` : null, STATE[t.state] || null].filter(Boolean).join(" · ");
      lines.push(`- ${t.what} -- ${t.ref}${extra ? ` (${extra})` : ""}`);
    }
    if (f.todoTotal > f.todo.length) lines.push(`- ... and ${f.todoTotal - f.todo.length} more`);
    lines.push("");
  } else {
    lines.push("Nothing is waiting for you right now -- well done.", "");
  }
  if (f.team) {
    lines.push("YOUR TEAM");
    lines.push(`- Jobs in progress: ${f.team.inProgress} (${f.team.overdue} overdue)`);
    lines.push(`- Jobs without an assigned officer: ${f.team.unassigned}`);
    lines.push(`- Completed jobs to review and send to Finance: ${f.team.notSent}`);
    lines.push(`- Money requests waiting for approval: ${f.team.toApprove}`);
    lines.push("");
  }
  lines.push(`Open your work: ${baseUrl}/my-work`);
  lines.push(`Dashboard: ${baseUrl}/`);
  lines.push("", "If a job is delayed, add a note on the job so your manager can see why.", "", "-- Portsimex Services");
  return lines.join("\n");
}
