-- Let a project decide how long run history and its screenshots/traces are kept.
-- NULL falls back to RUN_RETENTION_DAYS; 0 keeps runs forever.
ALTER TABLE "Project" ADD COLUMN "runRetentionDays" INTEGER;
