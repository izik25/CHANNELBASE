-- Every video is at most one minute long (product rule, 2026-11-15). Clamp targets that
-- were planned before the rule so scripts, quality review and the UI agree with it.
UPDATE "ContentPlanItem" SET "targetDurationSeconds" = 60 WHERE "targetDurationSeconds" > 60;
UPDATE "Episode" SET "targetDurationSeconds" = 60 WHERE "targetDurationSeconds" > 60;
