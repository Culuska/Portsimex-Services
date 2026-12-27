-- Phase 3: customer agreements (rate cards), quotation terms, acceptance lock,
-- pricing approval and variations. Additive only.

-- CreateEnum
CREATE TYPE "ClientRateStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'RETIRED');

-- CreateEnum
CREATE TYPE "QuoteVariationStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- AlterTable
ALTER TABLE "quote_items" ADD COLUMN     "agreedPrice" DECIMAL(12,2),
ADD COLUMN     "rateId" TEXT,
ADD COLUMN     "unit" TEXT,
ADD COLUMN     "variationId" TEXT;

-- AlterTable
ALTER TABLE "quotes" ADD COLUMN     "acceptanceNote" TEXT,
ADD COLUMN     "acceptedAt" TIMESTAMP(3),
ADD COLUMN     "acceptedById" TEXT,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "excludedServices" TEXT,
ADD COLUMN     "includedServices" TEXT,
ADD COLUMN     "paymentTerms" TEXT,
ADD COLUMN     "pricingApprovedAt" TIMESTAMP(3),
ADD COLUMN     "pricingApprovedById" TEXT,
ADD COLUMN     "pricingNote" TEXT,
ADD COLUMN     "sentAt" TIMESTAMP(3),
ADD COLUMN     "withExemption" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "client_rates" (
    "id" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "price" DECIMAL(12,2) NOT NULL,
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "effectiveTo" TIMESTAMP(3),
    "status" "ClientRateStatus" NOT NULL DEFAULT 'PENDING',
    "notes" TEXT,
    "documentUrl" TEXT,
    "documentName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "clientId" TEXT NOT NULL,
    "serviceId" TEXT,
    "createdById" TEXT NOT NULL,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "retiredAt" TIMESTAMP(3),

    CONSTRAINT "client_rates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quote_variations" (
    "id" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "QuoteVariationStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "quoteId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "decidedById" TEXT,

    CONSTRAINT "quote_variations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "client_rates_clientId_status_idx" ON "client_rates"("clientId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "quote_variations_quoteId_number_key" ON "quote_variations"("quoteId", "number");

-- AddForeignKey
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_acceptedById_fkey" FOREIGN KEY ("acceptedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_pricingApprovedById_fkey" FOREIGN KEY ("pricingApprovedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_items" ADD CONSTRAINT "quote_items_rateId_fkey" FOREIGN KEY ("rateId") REFERENCES "client_rates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_items" ADD CONSTRAINT "quote_items_variationId_fkey" FOREIGN KEY ("variationId") REFERENCES "quote_variations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_rates" ADD CONSTRAINT "client_rates_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_rates" ADD CONSTRAINT "client_rates_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "service_definitions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_rates" ADD CONSTRAINT "client_rates_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_rates" ADD CONSTRAINT "client_rates_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_variations" ADD CONSTRAINT "quote_variations_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "quotes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_variations" ADD CONSTRAINT "quote_variations_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_variations" ADD CONSTRAINT "quote_variations_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

