-- Allow multiple knowledge bases per project.
DROP INDEX "ProjectKnowledge_projectId_key";

ALTER TABLE "ProjectKnowledge" ADD COLUMN "name" TEXT;

UPDATE "ProjectKnowledge"
SET "name" = COALESCE(NULLIF(BTRIM("document" ->> 'name'), ''), '默认知识库');

ALTER TABLE "ProjectKnowledge" ALTER COLUMN "name" SET NOT NULL;

CREATE UNIQUE INDEX "ProjectKnowledge_projectId_name_key" ON "ProjectKnowledge"("projectId", "name");
CREATE INDEX "ProjectKnowledge_projectId_idx" ON "ProjectKnowledge"("projectId");
