-- CreateEnum
CREATE TYPE "extraction_status" AS ENUM ('done', 'skipped', 'failed');

-- CreateTable
CREATE TABLE "page_extractions" (
    "id" UUID NOT NULL,
    "page_id" UUID NOT NULL,
    "site_id" UUID NOT NULL,
    "method" TEXT NOT NULL,
    "extractor_version" TEXT NOT NULL,
    "content_hash" TEXT NOT NULL,
    "status" "extraction_status" NOT NULL,
    "reason" TEXT,
    "findings" JSONB NOT NULL DEFAULT '[]',
    "finding_count" INTEGER NOT NULL DEFAULT 0,
    "extracted_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "page_extractions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "page_extractions_site_id_idx" ON "page_extractions"("site_id");

-- CreateIndex
CREATE UNIQUE INDEX "page_extractions_page_id_method_key" ON "page_extractions"("page_id", "method");

-- AddForeignKey
ALTER TABLE "page_extractions" ADD CONSTRAINT "page_extractions_page_id_fkey" FOREIGN KEY ("page_id") REFERENCES "pages"("id") ON DELETE CASCADE ON UPDATE CASCADE;
