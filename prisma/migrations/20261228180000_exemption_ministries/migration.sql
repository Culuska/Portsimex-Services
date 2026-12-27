-- Phase 5: exemption ministries the admin configures, and when / by whom each
-- ministry's answer was collected. Additive only.

-- CreateEnum
CREATE TYPE "ExemptionRole" AS ENUM ('FIRST', 'LINE', 'FINAL');

-- AlterTable
ALTER TABLE "government_agencies" ADD COLUMN     "exemptionRole" "ExemptionRole";

-- AlterTable
ALTER TABLE "job_submissions" ADD COLUMN     "collectedAt" TIMESTAMP(3),
ADD COLUMN     "collectedById" TEXT;

-- AddForeignKey
ALTER TABLE "job_submissions" ADD CONSTRAINT "job_submissions_collectedById_fkey" FOREIGN KEY ("collectedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Existing government offices that are clearly part of the exemption route.
UPDATE "government_agencies" SET "exemptionRole" = 'FIRST' WHERE "exemptionRole" IS NULL AND "name" ILIKE '%foreign affairs%';
UPDATE "government_agencies" SET "exemptionRole" = 'FINAL' WHERE "exemptionRole" IS NULL AND "name" ILIKE 'ministry of finance%';
UPDATE "government_agencies" SET "exemptionRole" = 'LINE' WHERE "exemptionRole" IS NULL AND ("name" ILIKE 'ministry of security%' OR "name" ILIKE 'ministry of health%' OR "name" ILIKE 'ministry of justice%');
