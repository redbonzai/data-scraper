-- CreateEnum
CREATE TYPE "target_source_kind" AS ENUM ('employer', 'job_board');

-- CreateEnum
CREATE TYPE "source_terms_status" AS ENUM ('unreviewed', 'restricted', 'allowed');

-- CreateEnum
CREATE TYPE "source_support" AS ENUM ('pending', 'supported', 'unsupported');

-- CreateTable
CREATE TABLE "target_sources" (
    "id" UUID NOT NULL,
    "project_slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "origin" "search_profile_source" NOT NULL,
    "kind" "target_source_kind" NOT NULL,
    "url" TEXT NOT NULL,
    "company_name" TEXT,
    "company_domain" TEXT,
    "adapter" JSONB,
    "adapter_pinned" BOOLEAN NOT NULL DEFAULT false,
    "countries" TEXT[],
    "locations" TEXT[],
    "keywords" TEXT[],
    "schedule" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "terms_status" "source_terms_status" NOT NULL DEFAULT 'unreviewed',
    "terms_url" TEXT,
    "terms_note" TEXT,
    "terms_by" TEXT,
    "terms_at" TIMESTAMPTZ(3),
    "support" "source_support" NOT NULL DEFAULT 'pending',
    "support_reason" TEXT,
    "robots" "robots_decision" NOT NULL DEFAULT 'unknown',
    "has_posted_date" BOOLEAN,
    "surveyed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "target_sources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "directed_runs" (
    "id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "status" "search_run_status" NOT NULL DEFAULT 'queued',
    "trigger" "search_run_trigger" NOT NULL,
    "requested_by" TEXT,
    "pages_fetched" INTEGER NOT NULL DEFAULT 0,
    "api_requests" INTEGER NOT NULL DEFAULT 0,
    "found" INTEGER NOT NULL DEFAULT 0,
    "fresh" INTEGER NOT NULL DEFAULT 0,
    "undated" INTEGER NOT NULL DEFAULT 0,
    "stale" INTEGER NOT NULL DEFAULT 0,
    "not_relevant" INTEGER NOT NULL DEFAULT 0,
    "unchanged" INTEGER NOT NULL DEFAULT 0,
    "blocked_robots" INTEGER NOT NULL DEFAULT 0,
    "note" TEXT,
    "error" TEXT,
    "started_at" TIMESTAMPTZ(3),
    "finished_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "directed_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "source_url_checks" (
    "source_id" UUID NOT NULL,
    "url" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "checked_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "source_url_checks_pkey" PRIMARY KEY ("source_id","url")
);

-- CreateTable
CREATE TABLE "job_postings" (
    "id" UUID NOT NULL,
    "project_slug" TEXT NOT NULL,
    "source_id" UUID NOT NULL,
    "source_name" TEXT NOT NULL,
    "external_id" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "canonical_url" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "company_name" TEXT,
    "company_domain" TEXT,
    "city" TEXT,
    "state" TEXT,
    "country" TEXT,
    "posted_on" DATE,
    "source_updated_on" DATE,
    "employment_type" TEXT,
    "excerpt" TEXT,
    "contact_name" TEXT,
    "contact_email" TEXT,
    "contact_phone" TEXT,
    "score" DOUBLE PRECISION NOT NULL,
    "adapter" TEXT NOT NULL,
    "run_id" UUID NOT NULL,
    "first_seen_at" TIMESTAMPTZ(3) NOT NULL,
    "last_seen_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "job_postings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "target_sources_project_slug_name_key" ON "target_sources"("project_slug", "name");

-- CreateIndex
CREATE INDEX "directed_runs_source_id_created_at_idx" ON "directed_runs"("source_id", "created_at");

-- CreateIndex
CREATE INDEX "directed_runs_status_idx" ON "directed_runs"("status");

-- CreateIndex
CREATE INDEX "job_postings_project_slug_posted_on_idx" ON "job_postings"("project_slug", "posted_on");

-- CreateIndex
CREATE INDEX "job_postings_company_domain_idx" ON "job_postings"("company_domain");

-- CreateIndex
CREATE UNIQUE INDEX "job_postings_project_slug_canonical_url_key" ON "job_postings"("project_slug", "canonical_url");

-- CreateIndex
CREATE UNIQUE INDEX "job_postings_source_id_external_id_key" ON "job_postings"("source_id", "external_id");

-- AddForeignKey
ALTER TABLE "directed_runs" ADD CONSTRAINT "directed_runs_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "target_sources"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "source_url_checks" ADD CONSTRAINT "source_url_checks_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "target_sources"("id") ON DELETE CASCADE ON UPDATE CASCADE;
