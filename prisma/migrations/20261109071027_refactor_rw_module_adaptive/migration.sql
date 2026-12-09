/*
  Warnings:

  - You are about to drop the column `sessionId` on the `MathModuleAnswer` table. All the data in the column will be lost.
  - You are about to drop the column `examSectionId` on the `MathModuleSession` table. All the data in the column will be lost.
  - You are about to drop the column `sessionId` on the `RwModuleAnswer` table. All the data in the column will be lost.
  - You are about to drop the column `examSectionId` on the `RwModuleSession` table. All the data in the column will be lost.
  - A unique constraint covering the columns `[mathModuleSectionSessionId,questionId]` on the table `MathModuleAnswer` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[rwModuleSectionSessionId,questionId]` on the table `RwModuleAnswer` will be added. If there are existing duplicate values, this will fail.
  - Added the required column `mathModuleSectionSessionId` to the `MathModuleAnswer` table without a default value. This is not possible if the table is not empty.
  - Added the required column `examId` to the `MathModuleSession` table without a default value. This is not possible if the table is not empty.
  - Added the required column `rwModuleSectionSessionId` to the `RwModuleAnswer` table without a default value. This is not possible if the table is not empty.
  - Added the required column `examId` to the `RwModuleSession` table without a default value. This is not possible if the table is not empty.

*/
-- CreateEnum
CREATE TYPE "SectionSessionStatus" AS ENUM ('NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'EXPIRED');

-- DropForeignKey
ALTER TABLE "MathModuleAnswer" DROP CONSTRAINT "MathModuleAnswer_sessionId_fkey";

-- DropForeignKey
ALTER TABLE "MathModuleSession" DROP CONSTRAINT "MathModuleSession_examSectionId_fkey";

-- DropForeignKey
ALTER TABLE "RwModuleAnswer" DROP CONSTRAINT "RwModuleAnswer_sessionId_fkey";

-- DropForeignKey
ALTER TABLE "RwModuleSession" DROP CONSTRAINT "RwModuleSession_examSectionId_fkey";

-- DropIndex
DROP INDEX "MathModuleAnswer_sessionId_idx";

-- DropIndex
DROP INDEX "MathModuleAnswer_sessionId_questionId_key";

-- DropIndex
DROP INDEX "MathModuleSession_examSectionId_idx";

-- DropIndex
DROP INDEX "RwModuleAnswer_sessionId_idx";

-- DropIndex
DROP INDEX "RwModuleAnswer_sessionId_questionId_key";

-- DropIndex
DROP INDEX "RwModuleSession_examSectionId_idx";

-- AlterTable
ALTER TABLE "MathModuleAnswer" DROP COLUMN "sessionId",
ADD COLUMN     "mathModuleSectionSessionId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "MathModuleSession" DROP COLUMN "examSectionId",
ADD COLUMN     "currentSectionOrder" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "examId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "RwModuleAnswer" DROP COLUMN "sessionId",
ADD COLUMN     "rwModuleSectionSessionId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "RwModuleSession" DROP COLUMN "examSectionId",
ADD COLUMN     "currentSectionOrder" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "examId" TEXT NOT NULL;

-- CreateTable
CREATE TABLE "MathModuleSectionSession" (
    "id" TEXT NOT NULL,
    "mathModuleSessionId" TEXT NOT NULL,
    "examSectionId" TEXT NOT NULL,
    "status" "SectionSessionStatus" NOT NULL DEFAULT 'NOT_STARTED',
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "timeSpent" INTEGER NOT NULL DEFAULT 0,
    "remainingTime" INTEGER,
    "lastActivityAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MathModuleSectionSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RwModuleSectionSession" (
    "id" TEXT NOT NULL,
    "rwModuleSessionId" TEXT NOT NULL,
    "examSectionId" TEXT NOT NULL,
    "status" "SectionSessionStatus" NOT NULL DEFAULT 'NOT_STARTED',
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "timeSpent" INTEGER NOT NULL DEFAULT 0,
    "remainingTime" INTEGER,
    "lastActivityAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RwModuleSectionSession_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MathModuleSectionSession_mathModuleSessionId_idx" ON "MathModuleSectionSession"("mathModuleSessionId");

-- CreateIndex
CREATE INDEX "MathModuleSectionSession_examSectionId_idx" ON "MathModuleSectionSession"("examSectionId");

-- CreateIndex
CREATE UNIQUE INDEX "MathModuleSectionSession_mathModuleSessionId_examSectionId_key" ON "MathModuleSectionSession"("mathModuleSessionId", "examSectionId");

-- CreateIndex
CREATE INDEX "RwModuleSectionSession_rwModuleSessionId_idx" ON "RwModuleSectionSession"("rwModuleSessionId");

-- CreateIndex
CREATE INDEX "RwModuleSectionSession_examSectionId_idx" ON "RwModuleSectionSession"("examSectionId");

-- CreateIndex
CREATE UNIQUE INDEX "RwModuleSectionSession_rwModuleSessionId_examSectionId_key" ON "RwModuleSectionSession"("rwModuleSessionId", "examSectionId");

-- CreateIndex
CREATE INDEX "MathModuleAnswer_mathModuleSectionSessionId_idx" ON "MathModuleAnswer"("mathModuleSectionSessionId");

-- CreateIndex
CREATE UNIQUE INDEX "MathModuleAnswer_mathModuleSectionSessionId_questionId_key" ON "MathModuleAnswer"("mathModuleSectionSessionId", "questionId");

-- CreateIndex
CREATE INDEX "MathModuleSession_examId_idx" ON "MathModuleSession"("examId");

-- CreateIndex
CREATE INDEX "RwModuleAnswer_rwModuleSectionSessionId_idx" ON "RwModuleAnswer"("rwModuleSectionSessionId");

-- CreateIndex
CREATE UNIQUE INDEX "RwModuleAnswer_rwModuleSectionSessionId_questionId_key" ON "RwModuleAnswer"("rwModuleSectionSessionId", "questionId");

-- CreateIndex
CREATE INDEX "RwModuleSession_examId_idx" ON "RwModuleSession"("examId");

-- AddForeignKey
ALTER TABLE "MathModuleSession" ADD CONSTRAINT "MathModuleSession_examId_fkey" FOREIGN KEY ("examId") REFERENCES "Exam"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MathModuleSectionSession" ADD CONSTRAINT "MathModuleSectionSession_mathModuleSessionId_fkey" FOREIGN KEY ("mathModuleSessionId") REFERENCES "MathModuleSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MathModuleSectionSession" ADD CONSTRAINT "MathModuleSectionSession_examSectionId_fkey" FOREIGN KEY ("examSectionId") REFERENCES "ExamSection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MathModuleAnswer" ADD CONSTRAINT "MathModuleAnswer_mathModuleSectionSessionId_fkey" FOREIGN KEY ("mathModuleSectionSessionId") REFERENCES "MathModuleSectionSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RwModuleSession" ADD CONSTRAINT "RwModuleSession_examId_fkey" FOREIGN KEY ("examId") REFERENCES "Exam"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RwModuleSectionSession" ADD CONSTRAINT "RwModuleSectionSession_rwModuleSessionId_fkey" FOREIGN KEY ("rwModuleSessionId") REFERENCES "RwModuleSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RwModuleSectionSession" ADD CONSTRAINT "RwModuleSectionSession_examSectionId_fkey" FOREIGN KEY ("examSectionId") REFERENCES "ExamSection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RwModuleAnswer" ADD CONSTRAINT "RwModuleAnswer_rwModuleSectionSessionId_fkey" FOREIGN KEY ("rwModuleSectionSessionId") REFERENCES "RwModuleSectionSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
