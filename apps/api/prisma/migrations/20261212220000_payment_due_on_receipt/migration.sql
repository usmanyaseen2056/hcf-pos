-- Reviewer 2026-12-12: "Payment Due" is "On receipt" (the invoice date) unless Settings says otherwise.
-- 30 was only the default added earlier the same day; a value the Owner chose (not 30) is kept.
ALTER TABLE "BusinessSettings" ALTER COLUMN "paymentDueDays" SET DEFAULT 0;
UPDATE "BusinessSettings" SET "paymentDueDays" = 0 WHERE "paymentDueDays" = 30;
