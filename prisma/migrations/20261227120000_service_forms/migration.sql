-- CreateEnum
CREATE TYPE "JobLineKind" AS ENUM ('PASSPORT', 'APPLICANT', 'PASSENGER', 'TOPUP', 'SIM', 'VEHICLE');

-- AlterTable
ALTER TABLE "service_definitions" ADD COLUMN     "formKey" TEXT,
ADD COLUMN     "handlingProfileId" TEXT,
ADD COLUMN     "handoverChecks" JSONB NOT NULL DEFAULT '[]';

-- CreateTable
CREATE TABLE "job_lines" (
    "id" TEXT NOT NULL,
    "kind" "JobLineKind" NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "data" JSONB NOT NULL DEFAULT '{}',
    "status" TEXT,
    "reference" TEXT,
    "amount" DECIMAL(12,2),
    "currency" TEXT,
    "fileUrl" TEXT,
    "fileName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "jobId" TEXT NOT NULL,
    "reversalOfId" TEXT,
    "createdById" TEXT,

    CONSTRAINT "job_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "option_list_items" (
    "id" TEXT NOT NULL,
    "listKey" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "option_list_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "job_lines_reversalOfId_key" ON "job_lines"("reversalOfId");

-- CreateIndex
CREATE INDEX "job_lines_jobId_kind_idx" ON "job_lines"("jobId", "kind");

-- CreateIndex
CREATE INDEX "option_list_items_listKey_active_idx" ON "option_list_items"("listKey", "active");

-- CreateIndex
CREATE UNIQUE INDEX "option_list_items_listKey_value_key" ON "option_list_items"("listKey", "value");

-- AddForeignKey
ALTER TABLE "service_definitions" ADD CONSTRAINT "service_definitions_handlingProfileId_fkey" FOREIGN KEY ("handlingProfileId") REFERENCES "access_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_lines" ADD CONSTRAINT "job_lines_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_lines" ADD CONSTRAINT "job_lines_reversalOfId_fkey" FOREIGN KEY ("reversalOfId") REFERENCES "job_lines"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_lines" ADD CONSTRAINT "job_lines_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

