-- Archive finished jobs. Additive only: existing jobs stay unarchived.

-- AlterTable
ALTER TABLE "jobs" ADD COLUMN     "archivedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "jobs_archivedAt_idx" ON "jobs"("archivedAt");
