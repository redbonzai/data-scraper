-- CreateEnum
CREATE TYPE "job_origin" AS ENUM ('directed', 'company_site', 'job_board', 'apollo');

-- DropIndex
DROP INDEX "job_postings_company_domain_idx";

-- AlterTable
ALTER TABLE "job_postings" ADD COLUMN     "closed_at" TIMESTAMPTZ(3),
ADD COLUMN     "origin" "job_origin" NOT NULL DEFAULT 'directed',
ALTER COLUMN "source_id" DROP NOT NULL,
ALTER COLUMN "run_id" DROP NOT NULL;

-- CreateTable
CREATE TABLE "company_job_reads" (
    "project_slug" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "site_id" UUID,
    "status" TEXT NOT NULL,
    "sources" JSONB NOT NULL,
    "found" INTEGER NOT NULL DEFAULT 0,
    "kept" INTEGER NOT NULL DEFAULT 0,
    "closed" INTEGER NOT NULL DEFAULT 0,
    "note" TEXT,
    "read_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "company_job_reads_pkey" PRIMARY KEY ("project_slug","domain")
);

-- CreateIndex
CREATE INDEX "job_postings_company_domain_origin_idx" ON "job_postings"("company_domain", "origin");
