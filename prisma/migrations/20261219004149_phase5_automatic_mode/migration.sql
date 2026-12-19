-- AlterTable
ALTER TABLE "outreach_campaigns" ADD COLUMN     "automatic_by" TEXT,
ADD COLUMN     "automatic_since" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "outreach_mailboxes" ADD COLUMN     "last_summary_day" TEXT;
