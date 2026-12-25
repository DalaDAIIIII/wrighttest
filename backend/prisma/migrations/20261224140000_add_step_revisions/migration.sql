-- Keep a bounded history of every Test.steps rewrite so a bad repair can be rolled back.
ALTER TABLE "Test" ADD COLUMN "stepsRevision" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "StepRevision" (
    "id" TEXT NOT NULL,
    "testId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "source" TEXT NOT NULL,
    "steps" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StepRevision_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "StepRevision_testId_revision_key" ON "StepRevision"("testId", "revision");
CREATE INDEX "StepRevision_testId_createdAt_idx" ON "StepRevision"("testId", "createdAt");

ALTER TABLE "StepRevision" ADD CONSTRAINT "StepRevision_testId_fkey" FOREIGN KEY ("testId") REFERENCES "Test"("id") ON DELETE CASCADE ON UPDATE CASCADE;
