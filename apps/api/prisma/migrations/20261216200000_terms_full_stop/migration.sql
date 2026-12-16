-- Owner 2026-12-16: the client's Terms & Conditions end with a full stop.
-- Only the text exactly as the client sent it changes; an Owner's own wording is left alone.
UPDATE "BusinessSettings"
SET "returnPolicyText" = "returnPolicyText" || '.'
WHERE "returnPolicyText" LIKE 'TERMS & CONDITIONS – HOME COMFORT FURNITURE INC.%'
  AND "returnPolicyText" LIKE '%All applicable statutory consumer rights remain protected';
