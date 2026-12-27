-- Phase 2: job budgets. Additive only: nullable columns and one column with a default.

-- AlterTable
ALTER TABLE "expense_requests" ADD COLUMN     "overBudgetApprovedAt" TIMESTAMP(3),
ADD COLUMN     "overBudgetApprovedById" TEXT,
ADD COLUMN     "overBudgetReason" TEXT;

-- AlterTable
ALTER TABLE "jobs" ADD COLUMN     "budgetAlertLevel" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "budgetAmount" DECIMAL(12,2),
ADD COLUMN     "budgetSetAt" TIMESTAMP(3),
ADD COLUMN     "budgetSetById" TEXT;

-- AddForeignKey
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_budgetSetById_fkey" FOREIGN KEY ("budgetSetById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_requests" ADD CONSTRAINT "expense_requests_overBudgetApprovedById_fkey" FOREIGN KEY ("overBudgetApprovedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

