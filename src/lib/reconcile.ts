// Book movements on a bank / mobile money account not yet matched to a
// statement line, as money in (+) / out (-).
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { signedBookAmount, type BookLine } from "@/lib/finance-tools-rules";

export async function unmatchedBook(db: Prisma.TransactionClient | typeof prisma, ledgerAccountId: string): Promise<BookLine[]> {
  const lines = await db.ledgerLine.findMany({
    where: { accountId: ledgerAccountId, statementLine: null },
    include: { transaction: { select: { transactionDate: true, memo: true } } },
    orderBy: { transaction: { transactionDate: "desc" } },
    take: 1000,
  });
  return lines.map((l) => ({ id: l.id, date: l.transaction.transactionDate.toISOString().slice(0, 10), amount: signedBookAmount(l.direction, Number(l.amount)), memo: l.transaction.memo }));
}
