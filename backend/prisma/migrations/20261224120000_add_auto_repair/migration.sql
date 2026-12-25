-- Track the automatic repair chain for a TestRun.
ALTER TABLE "TestRun" ADD COLUMN "repairOfRunId" TEXT;
ALTER TABLE "TestRun" ADD COLUMN "autoRepairCount" INTEGER NOT NULL DEFAULT 0;

CREATE INDEX "TestRun_repairOfRunId_idx" ON "TestRun"("repairOfRunId");
