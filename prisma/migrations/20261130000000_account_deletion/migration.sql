-- Deleting an account keeps its guest's runs and leaderboard entries, marked as a deleted account.

-- AlterTable
ALTER TABLE "guests" ADD COLUMN "account_deleted_at" TIMESTAMP(3);
