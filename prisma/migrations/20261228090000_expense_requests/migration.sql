-- Phase 1: expense requests paid as staff advances, who recorded each
-- expense (maker-checker), and officers limited to their assigned jobs.
-- Additive only: new tables, nullable columns, new enum values.


-- CreateEnum
CREATE TYPE "ExpenseRequestStatus" AS ENUM ('SUBMITTED', 'RETURNED', 'APPROVED', 'REJECTED', 'CANCELLED', 'PAID', 'RECEIVED', 'SPENT_SUBMITTED', 'VERIFIED', 'CLOSED');

-- AlterEnum

ALTER TYPE "LedgerSourceType" ADD VALUE 'STAFF_ADVANCE';
ALTER TYPE "LedgerSourceType" ADD VALUE 'STAFF_ADVANCE_SETTLEMENT';

-- AlterTable
ALTER TABLE "expenses" ADD COLUMN     "createdById" TEXT;

-- AlterTable
ALTER TABLE "ledger_transactions" ADD COLUMN     "expenseRequestId" TEXT;

-- CreateTable
CREATE TABLE "expense_requests" (
    "id" TEXT NOT NULL,
    "requestNumber" TEXT NOT NULL,
    "status" "ExpenseRequestStatus" NOT NULL DEFAULT 'SUBMITTED',
    "purpose" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "jobId" TEXT NOT NULL,
    "requestedById" TEXT NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "paidById" TEXT,
    "paidAt" TIMESTAMP(3),
    "paymentMethod" "PaymentMethod",
    "paidFromId" TEXT,
    "paymentReference" TEXT,
    "receivedById" TEXT,
    "receivedAt" TIMESTAMP(3),
    "spentSubmittedAt" TIMESTAMP(3),
    "verifiedById" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "settlementAmount" DECIMAL(12,2),
    "closedById" TEXT,
    "closedAt" TIMESTAMP(3),

    CONSTRAINT "expense_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense_request_lines" (
    "id" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "description" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "billingType" "ExpenseBillingType" NOT NULL DEFAULT 'BILLABLE',
    "markupAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "actualAmount" DECIMAL(12,2),
    "receiptUrl" TEXT,
    "receiptName" TEXT,
    "requestId" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "chargeTypeId" TEXT,
    "vendorId" TEXT,
    "expenseId" TEXT,

    CONSTRAINT "expense_request_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "expense_requests_requestNumber_key" ON "expense_requests"("requestNumber");

-- CreateIndex
CREATE INDEX "expense_requests_jobId_idx" ON "expense_requests"("jobId");

-- CreateIndex
CREATE INDEX "expense_requests_status_idx" ON "expense_requests"("status");

-- CreateIndex
CREATE INDEX "expense_requests_requestedById_idx" ON "expense_requests"("requestedById");

-- CreateIndex
CREATE UNIQUE INDEX "expense_request_lines_expenseId_key" ON "expense_request_lines"("expenseId");

-- CreateIndex
CREATE INDEX "expense_request_lines_requestId_idx" ON "expense_request_lines"("requestId");

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_expenseRequestId_fkey" FOREIGN KEY ("expenseRequestId") REFERENCES "expense_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_requests" ADD CONSTRAINT "expense_requests_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_requests" ADD CONSTRAINT "expense_requests_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_requests" ADD CONSTRAINT "expense_requests_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_requests" ADD CONSTRAINT "expense_requests_paidById_fkey" FOREIGN KEY ("paidById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_requests" ADD CONSTRAINT "expense_requests_paidFromId_fkey" FOREIGN KEY ("paidFromId") REFERENCES "money_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_requests" ADD CONSTRAINT "expense_requests_receivedById_fkey" FOREIGN KEY ("receivedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_requests" ADD CONSTRAINT "expense_requests_verifiedById_fkey" FOREIGN KEY ("verifiedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_requests" ADD CONSTRAINT "expense_requests_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_request_lines" ADD CONSTRAINT "expense_request_lines_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "expense_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_request_lines" ADD CONSTRAINT "expense_request_lines_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "expense_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_request_lines" ADD CONSTRAINT "expense_request_lines_chargeTypeId_fkey" FOREIGN KEY ("chargeTypeId") REFERENCES "charge_types"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_request_lines" ADD CONSTRAINT "expense_request_lines_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_request_lines" ADD CONSTRAINT "expense_request_lines_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "expenses"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Decision E (approved): officers see only the jobs they are responsible
-- for or have a task on. Managers, Finance and Admin keep seeing all jobs.
-- Changeable per role in Settings -> Users & roles.
UPDATE "access_profiles" SET "assignedJobsOnly" = true
WHERE "key" IN ('logistics-officer', 'customs-tax-officer', 'immigration-officer', 'fleet-officer', 'communication-officer');
