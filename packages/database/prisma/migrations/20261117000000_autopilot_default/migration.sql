-- New channels run on autopilot by default; existing channels keep the mode they have.
ALTER TABLE "Channel" ALTER COLUMN "approvalMode" SET DEFAULT 'AUTOPILOT';
