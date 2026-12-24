-- Link generated checks back to their knowledge feature.
ALTER TABLE "Test" ADD COLUMN "knowledgeRef" JSONB;

-- Version history for project knowledge bases.
CREATE TABLE "ProjectKnowledgeVersion" (
    "id" TEXT NOT NULL,
    "knowledgeId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "pages" INTEGER NOT NULL DEFAULT 0,
    "features" INTEGER NOT NULL DEFAULT 0,
    "document" JSONB NOT NULL,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProjectKnowledgeVersion_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ProjectKnowledgeVersion_knowledgeId_createdAt_idx" ON "ProjectKnowledgeVersion"("knowledgeId", "createdAt");

ALTER TABLE "ProjectKnowledgeVersion" ADD CONSTRAINT "ProjectKnowledgeVersion_knowledgeId_fkey" FOREIGN KEY ("knowledgeId") REFERENCES "ProjectKnowledge"("id") ON DELETE CASCADE ON UPDATE CASCADE;
