-- CreateEnum
CREATE TYPE "suppression_kind" AS ENUM ('email', 'phone', 'domain');

-- CreateEnum
CREATE TYPE "company_segment" AS ENUM ('smb_employer', 'staffing_agency', 'enterprise', 'unknown');

-- CreateEnum
CREATE TYPE "personal_data_policy" AS ENUM ('full', 'generic_inboxes_only');

-- CreateEnum
CREATE TYPE "contact_point_type" AS ENUM ('email', 'phone', 'linkedin', 'facebook', 'instagram', 'x', 'youtube', 'tiktok', 'website');

-- CreateEnum
CREATE TYPE "lead_source" AS ENUM ('scrape', 'llm', 'csv', 'extension', 'manual', 'enrichment');

-- CreateTable
CREATE TABLE "suppressions" (
    "id" UUID NOT NULL,
    "kind" "suppression_kind" NOT NULL,
    "value" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "created_by" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "suppressions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "companies" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "domain" TEXT,
    "segment" "company_segment" NOT NULL DEFAULT 'unknown',
    "description" TEXT,
    "country" TEXT,
    "city" TEXT,
    "region" TEXT,
    "personal_data" "personal_data_policy" NOT NULL DEFAULT 'generic_inboxes_only',
    "first_found_at" TIMESTAMPTZ(3) NOT NULL,
    "last_extracted_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "companies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "company_projects" (
    "company_id" UUID NOT NULL,
    "project_slug" TEXT NOT NULL,
    "added_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "company_projects_pkey" PRIMARY KEY ("company_id","project_slug")
);

-- CreateTable
CREATE TABLE "company_contact_points" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "contact_id" UUID,
    "type" "contact_point_type" NOT NULL,
    "value" TEXT NOT NULL,
    "role" TEXT,
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "suppressed" BOOLEAN NOT NULL DEFAULT false,
    "confidence" DOUBLE PRECISION NOT NULL,
    "source" "lead_source" NOT NULL,
    "provenance" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "company_contact_points_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "company_locations" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "line1" TEXT,
    "line2" TEXT,
    "city" TEXT,
    "region" TEXT,
    "postal_code" TEXT,
    "country" TEXT NOT NULL,
    "is_hq" BOOLEAN NOT NULL DEFAULT false,
    "source" "lead_source" NOT NULL,
    "provenance" JSONB NOT NULL DEFAULT '[]',

    CONSTRAINT "company_locations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hiring_signals" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "role_title" TEXT NOT NULL,
    "page_id" UUID,
    "url" TEXT,
    "first_seen_at" TIMESTAMPTZ(3) NOT NULL,
    "last_seen_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "hiring_signals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contacts" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "title" TEXT,
    "country" TEXT,
    "linkedin_url" TEXT,
    "source" "lead_source" NOT NULL,
    "lawful_basis" TEXT NOT NULL DEFAULT 'legitimate_interest',
    "marketing_email" TEXT NOT NULL DEFAULT 'none',
    "consent_recorded_at" TIMESTAMPTZ(3),
    "suppressed" BOOLEAN NOT NULL DEFAULT false,
    "provenance" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "contacts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "suppressions_kind_value_key" ON "suppressions"("kind", "value");

-- CreateIndex
CREATE UNIQUE INDEX "companies_domain_key" ON "companies"("domain");

-- CreateIndex
CREATE INDEX "companies_country_idx" ON "companies"("country");

-- CreateIndex
CREATE INDEX "companies_first_found_at_idx" ON "companies"("first_found_at");

-- CreateIndex
CREATE INDEX "company_projects_project_slug_idx" ON "company_projects"("project_slug");

-- CreateIndex
CREATE INDEX "company_contact_points_type_value_idx" ON "company_contact_points"("type", "value");

-- CreateIndex
CREATE UNIQUE INDEX "company_contact_points_company_id_type_value_key" ON "company_contact_points"("company_id", "type", "value");

-- CreateIndex
CREATE UNIQUE INDEX "company_locations_company_id_key_key" ON "company_locations"("company_id", "key");

-- CreateIndex
CREATE UNIQUE INDEX "hiring_signals_company_id_role_title_key" ON "hiring_signals"("company_id", "role_title");

-- CreateIndex
CREATE UNIQUE INDEX "contacts_company_id_name_key" ON "contacts"("company_id", "name");

-- AddForeignKey
ALTER TABLE "company_projects" ADD CONSTRAINT "company_projects_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_contact_points" ADD CONSTRAINT "company_contact_points_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_contact_points" ADD CONSTRAINT "company_contact_points_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_locations" ADD CONSTRAINT "company_locations_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hiring_signals" ADD CONSTRAINT "hiring_signals_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
