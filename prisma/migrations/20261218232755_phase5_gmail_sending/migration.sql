-- CreateEnum
CREATE TYPE "mailbox_status" AS ENUM ('connected', 'needs_reconnect', 'disconnected');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "draft_status" ADD VALUE 'sending';
ALTER TYPE "draft_status" ADD VALUE 'failed';

-- AlterTable
ALTER TABLE "outreach_campaigns" ADD COLUMN     "generation" JSONB,
ADD COLUMN     "paused_reason" TEXT;

-- AlterTable
ALTER TABLE "outreach_drafts" ADD COLUMN     "complained_at" TIMESTAMPTZ(3),
ADD COLUMN     "last_error" TEXT,
ADD COLUMN     "message_id_header" TEXT,
ADD COLUMN     "send_attempts" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "llm_usage" (
    "id" UUID NOT NULL,
    "purpose" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "input_tokens" INTEGER NOT NULL,
    "output_tokens" INTEGER NOT NULL,
    "cost_usd" DOUBLE PRECISION NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "llm_usage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outreach_mailboxes" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "status" "mailbox_status" NOT NULL DEFAULT 'connected',
    "refresh_token_encrypted" TEXT,
    "scopes" TEXT[],
    "history_id" TEXT,
    "connected_by" TEXT,
    "connected_at" TIMESTAMPTZ(3),
    "last_sent_at" TIMESTAMPTZ(3),
    "last_sync_at" TIMESTAMPTZ(3),
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "outreach_mailboxes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "llm_usage_created_at_idx" ON "llm_usage"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "outreach_mailboxes_email_key" ON "outreach_mailboxes"("email");

-- CreateIndex
CREATE INDEX "outreach_drafts_gmail_thread_id_idx" ON "outreach_drafts"("gmail_thread_id");
