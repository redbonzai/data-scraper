-- CreateEnum
CREATE TYPE "search_profile_source" AS ENUM ('config', 'ui');

-- CreateEnum
CREATE TYPE "search_run_status" AS ENUM ('queued', 'running', 'completed', 'stopped_budget', 'failed');

-- CreateEnum
CREATE TYPE "search_run_trigger" AS ENUM ('manual', 'schedule');

-- CreateEnum
CREATE TYPE "search_execution_status" AS ENUM ('pending', 'done', 'skipped_fresh', 'failed');

-- CreateEnum
CREATE TYPE "search_hit_decision" AS ENUM ('accepted', 'below_threshold', 'excluded', 'listing', 'duplicate');

-- CreateEnum
CREATE TYPE "site_status" AS ENUM ('pending', 'crawling', 'done', 'blocked', 'error');

-- CreateEnum
CREATE TYPE "robots_decision" AS ENUM ('allowed', 'partially_disallowed', 'disallowed', 'unknown');

-- CreateEnum
CREATE TYPE "page_type" AS ENUM ('home', 'contact', 'about', 'careers', 'team', 'locations', 'other');

-- CreateTable
CREATE TABLE "search_profiles" (
    "id" UUID NOT NULL,
    "project_slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "source" "search_profile_source" NOT NULL,
    "queries" TEXT[],
    "locations" TEXT[],
    "location_source" TEXT NOT NULL,
    "segments" TEXT[],
    "exclude_domains" TEXT[],
    "provider" TEXT,
    "schedule" TEXT,
    "max_results_per_query" INTEGER NOT NULL,
    "freshness_days" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "search_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "search_runs" (
    "id" UUID NOT NULL,
    "profile_id" UUID NOT NULL,
    "status" "search_run_status" NOT NULL DEFAULT 'queued',
    "trigger" "search_run_trigger" NOT NULL,
    "requested_by" TEXT,
    "queries_planned" INTEGER NOT NULL DEFAULT 0,
    "queries_executed" INTEGER NOT NULL DEFAULT 0,
    "queries_skipped_fresh" INTEGER NOT NULL DEFAULT 0,
    "hits" INTEGER NOT NULL DEFAULT 0,
    "hits_accepted" INTEGER NOT NULL DEFAULT 0,
    "cost_usd" DECIMAL(12,6) NOT NULL DEFAULT 0,
    "started_at" TIMESTAMPTZ(3),
    "finished_at" TIMESTAMPTZ(3),
    "error" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "search_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "search_executions" (
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "query" TEXT NOT NULL,
    "location" TEXT,
    "status" "search_execution_status" NOT NULL DEFAULT 'pending',
    "provider" TEXT,
    "results" INTEGER NOT NULL DEFAULT 0,
    "credits" INTEGER NOT NULL DEFAULT 0,
    "cost_usd" DECIMAL(12,6) NOT NULL DEFAULT 0,
    "error" TEXT,
    "executed_at" TIMESTAMPTZ(3),

    CONSTRAINT "search_executions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "search_hits" (
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "query" TEXT NOT NULL,
    "location" TEXT,
    "rank" INTEGER NOT NULL,
    "url" TEXT NOT NULL,
    "title" TEXT,
    "snippet" TEXT,
    "domain" TEXT NOT NULL,
    "score" DOUBLE PRECISION NOT NULL,
    "decision" "search_hit_decision" NOT NULL,
    "reasons" TEXT[],
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "search_hits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sites" (
    "id" UUID NOT NULL,
    "domain" TEXT NOT NULL,
    "status" "site_status" NOT NULL DEFAULT 'pending',
    "robots_decision" "robots_decision" NOT NULL DEFAULT 'unknown',
    "crawl_delay_seconds" DOUBLE PRECISION,
    "pages_fetched" INTEGER NOT NULL DEFAULT 0,
    "last_crawled_at" TIMESTAMPTZ(3),
    "blocked_reason" TEXT,
    "last_error" TEXT,
    "company_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "sites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "site_sources" (
    "site_id" UUID NOT NULL,
    "project_slug" TEXT NOT NULL,
    "hit_id" UUID NOT NULL,
    "url" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "site_sources_pkey" PRIMARY KEY ("site_id","hit_id")
);

-- CreateTable
CREATE TABLE "pages" (
    "id" UUID NOT NULL,
    "site_id" UUID NOT NULL,
    "url" TEXT NOT NULL,
    "page_type" "page_type" NOT NULL,
    "http_status" INTEGER NOT NULL,
    "content_hash" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "title" TEXT,
    "rendered" BOOLEAN NOT NULL DEFAULT false,
    "storage_key" TEXT,
    "fetched_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "pages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "search_profiles_project_slug_name_key" ON "search_profiles"("project_slug", "name");

-- CreateIndex
CREATE INDEX "search_runs_profile_id_created_at_idx" ON "search_runs"("profile_id", "created_at");

-- CreateIndex
CREATE INDEX "search_runs_status_idx" ON "search_runs"("status");

-- CreateIndex
CREATE INDEX "search_executions_query_location_executed_at_idx" ON "search_executions"("query", "location", "executed_at");

-- CreateIndex
CREATE INDEX "search_executions_provider_executed_at_idx" ON "search_executions"("provider", "executed_at");

-- CreateIndex
CREATE UNIQUE INDEX "search_executions_run_id_query_location_key" ON "search_executions"("run_id", "query", "location");

-- CreateIndex
CREATE INDEX "search_hits_run_id_decision_idx" ON "search_hits"("run_id", "decision");

-- CreateIndex
CREATE INDEX "search_hits_domain_idx" ON "search_hits"("domain");

-- CreateIndex
CREATE UNIQUE INDEX "search_hits_run_id_query_location_rank_key" ON "search_hits"("run_id", "query", "location", "rank");

-- CreateIndex
CREATE UNIQUE INDEX "sites_domain_key" ON "sites"("domain");

-- CreateIndex
CREATE INDEX "sites_status_idx" ON "sites"("status");

-- CreateIndex
CREATE INDEX "site_sources_project_slug_idx" ON "site_sources"("project_slug");

-- CreateIndex
CREATE INDEX "pages_content_hash_idx" ON "pages"("content_hash");

-- CreateIndex
CREATE UNIQUE INDEX "pages_site_id_url_key" ON "pages"("site_id", "url");

-- AddForeignKey
ALTER TABLE "search_runs" ADD CONSTRAINT "search_runs_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "search_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "search_executions" ADD CONSTRAINT "search_executions_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "search_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "search_hits" ADD CONSTRAINT "search_hits_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "search_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "site_sources" ADD CONSTRAINT "site_sources_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "sites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pages" ADD CONSTRAINT "pages_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "sites"("id") ON DELETE CASCADE ON UPDATE CASCADE;
