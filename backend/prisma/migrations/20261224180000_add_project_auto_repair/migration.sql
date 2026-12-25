-- Let a failed check heal its own locators instead of waiting for someone to press the repair button.
ALTER TABLE "Project" ADD COLUMN "autoRepairOnFailure" BOOLEAN NOT NULL DEFAULT true;
