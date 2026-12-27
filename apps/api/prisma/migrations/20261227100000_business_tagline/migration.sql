-- Client 2026-12-27: a tagline printed under the logo on invoices and estimates (empty = none).
ALTER TABLE "BusinessSettings" ADD COLUMN "tagline" TEXT;
