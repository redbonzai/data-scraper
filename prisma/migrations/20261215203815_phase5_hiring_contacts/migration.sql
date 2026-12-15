-- CreateEnum
CREATE TYPE "hiring_contact_status" AS ENUM ('found', 'none');

-- CreateEnum
CREATE TYPE "hiring_contact_source" AS ENUM ('posting', 'site', 'enrichment', 'inbox');

-- AlterEnum
ALTER TYPE "lead_source" ADD VALUE 'posting';

-- CreateTable
CREATE TABLE "enrichment_lookups" (
    "id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "result" JSONB NOT NULL,
    "credits" INTEGER NOT NULL DEFAULT 0,
    "run_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "enrichment_lookups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hiring_contacts" (
    "posting_id" UUID NOT NULL,
    "status" "hiring_contact_status" NOT NULL,
    "source" "hiring_contact_source",
    "name" TEXT,
    "title" TEXT,
    "email" TEXT,
    "email_status" TEXT,
    "phone" TEXT,
    "company_id" UUID,
    "contact_id" UUID,
    "reason" TEXT,
    "credits" INTEGER NOT NULL DEFAULT 0,
    "steps" JSONB NOT NULL DEFAULT '[]',
    "resolved_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "hiring_contacts_pkey" PRIMARY KEY ("posting_id")
);

-- CreateIndex
CREATE INDEX "enrichment_lookups_provider_kind_key_created_at_idx" ON "enrichment_lookups"("provider", "kind", "key", "created_at");

-- CreateIndex
CREATE INDEX "enrichment_lookups_provider_created_at_idx" ON "enrichment_lookups"("provider", "created_at");

-- CreateIndex
CREATE INDEX "enrichment_lookups_run_id_idx" ON "enrichment_lookups"("run_id");

-- CreateIndex
CREATE INDEX "hiring_contacts_status_idx" ON "hiring_contacts"("status");

-- CreateIndex
CREATE INDEX "hiring_contacts_email_idx" ON "hiring_contacts"("email");

-- CreateIndex
CREATE INDEX "hiring_contacts_phone_idx" ON "hiring_contacts"("phone");

-- AddForeignKey
ALTER TABLE "hiring_contacts" ADD CONSTRAINT "hiring_contacts_posting_id_fkey" FOREIGN KEY ("posting_id") REFERENCES "job_postings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
