-- AlterTable
ALTER TABLE "Project" ADD COLUMN "defaultEnvironmentId" TEXT;

-- CreateIndex
CREATE INDEX "Project_defaultEnvironmentId_idx" ON "Project"("defaultEnvironmentId");

-- AddForeignKey
ALTER TABLE "Project" ADD CONSTRAINT "Project_defaultEnvironmentId_fkey" FOREIGN KEY ("defaultEnvironmentId") REFERENCES "Environment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
