-- CreateEnum
CREATE TYPE "outreach_mode" AS ENUM ('approval', 'automatic');

-- CreateEnum
CREATE TYPE "campaign_status" AS ENUM ('draft', 'active', 'paused');

-- CreateEnum
CREATE TYPE "draft_status" AS ENUM ('pending', 'approved', 'rejected', 'sent', 'cancelled');

-- CreateEnum
CREATE TYPE "draft_variant" AS ENUM ('A', 'B');

-- CreateEnum
CREATE TYPE "call_outcome" AS ENUM ('spoke', 'left_message', 'not_interested', 'do_not_call');

-- CreateTable
CREATE TABLE "outreach_campaigns" (
    "id" UUID NOT NULL,
    "project_slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sender_email" TEXT NOT NULL,
    "sender_name" TEXT NOT NULL,
    "subject_template" TEXT NOT NULL,
    "body_template" TEXT NOT NULL,
    "sales_copy" TEXT NOT NULL,
    "media_kit_url" TEXT NOT NULL,
    "daily_cap" INTEGER NOT NULL DEFAULT 25,
    "send_days" INTEGER[] DEFAULT ARRAY[1, 2, 3, 4, 5]::INTEGER[],
    "send_start_hour" INTEGER NOT NULL DEFAULT 9,
    "send_end_hour" INTEGER NOT NULL DEFAULT 16,
    "mode" "outreach_mode" NOT NULL DEFAULT 'approval',
    "status" "campaign_status" NOT NULL DEFAULT 'draft',
    "ab_test_active" BOOLEAN NOT NULL DEFAULT true,
    "ab_winner" "draft_variant",
    "created_by" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "outreach_campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outreach_drafts" (
    "id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "project_slug" TEXT NOT NULL,
    "company_id" UUID,
    "company_name" TEXT NOT NULL,
    "company_domain" TEXT,
    "contact_email" TEXT NOT NULL,
    "contact_name" TEXT,
    "contact_title" TEXT,
    "contact_source" TEXT NOT NULL,
    "contact_id" UUID,
    "posting_ids" TEXT[],
    "jobs" JSONB NOT NULL,
    "variant" "draft_variant" NOT NULL,
    "personal_paragraph" TEXT,
    "paragraph_fallback" BOOLEAN NOT NULL DEFAULT false,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "status" "draft_status" NOT NULL DEFAULT 'pending',
    "reviewed_by" TEXT,
    "reviewed_at" TIMESTAMPTZ(3),
    "reject_reason" TEXT,
    "sent_at" TIMESTAMPTZ(3),
    "gmail_message_id" TEXT,
    "gmail_thread_id" TEXT,
    "replied_at" TIMESTAMPTZ(3),
    "bounced_at" TIMESTAMPTZ(3),
    "unsubscribed_at" TIMESTAMPTZ(3),
    "media_kit_clicks" INTEGER NOT NULL DEFAULT 0,
    "first_click_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "outreach_drafts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outreach_calls" (
    "id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "project_slug" TEXT NOT NULL,
    "company_id" UUID,
    "company_name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "contact_name" TEXT,
    "contact_title" TEXT,
    "posting_ids" TEXT[],
    "jobs" JSONB NOT NULL,
    "talking_points" TEXT NOT NULL,
    "outcome" "call_outcome",
    "notes" TEXT,
    "called_by" TEXT,
    "called_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "outreach_calls_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "outreach_campaigns_project_slug_name_key" ON "outreach_campaigns"("project_slug", "name");

-- CreateIndex
CREATE INDEX "outreach_drafts_contact_email_sent_at_idx" ON "outreach_drafts"("contact_email", "sent_at");

-- CreateIndex
CREATE INDEX "outreach_drafts_campaign_id_status_idx" ON "outreach_drafts"("campaign_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "outreach_drafts_campaign_id_contact_email_key" ON "outreach_drafts"("campaign_id", "contact_email");

-- CreateIndex
CREATE INDEX "outreach_calls_campaign_id_outcome_idx" ON "outreach_calls"("campaign_id", "outcome");

-- CreateIndex
CREATE UNIQUE INDEX "outreach_calls_campaign_id_phone_key" ON "outreach_calls"("campaign_id", "phone");

-- AddForeignKey
ALTER TABLE "outreach_drafts" ADD CONSTRAINT "outreach_drafts_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "outreach_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outreach_calls" ADD CONSTRAINT "outreach_calls_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "outreach_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
