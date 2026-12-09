-- CreateEnum
CREATE TYPE "RwModuleSessionStatus" AS ENUM ('IN_PROGRESS', 'COMPLETED', 'EXPIRED', 'ABANDONED');

-- CreateTable
CREATE TABLE "RwModuleSession" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "examSectionId" TEXT NOT NULL,
    "status" "RwModuleSessionStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "lastActivityAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "timeSpent" INTEGER NOT NULL DEFAULT 0,
    "totalCorrect" INTEGER,
    "totalSkipped" INTEGER,
    "totalWrong" INTEGER,
    "rawScore" INTEGER,
    "scaledScore" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RwModuleSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RwModuleAnswer" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "selectedOptionId" TEXT,
    "textAnswer" TEXT,
    "isCorrect" BOOLEAN,
    "timeSpent" INTEGER NOT NULL DEFAULT 0,
    "isFlagged" BOOLEAN NOT NULL DEFAULT false,
    "answeredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RwModuleAnswer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RwModuleSession_userId_status_idx" ON "RwModuleSession"("userId", "status");

-- CreateIndex
CREATE INDEX "RwModuleSession_examSectionId_idx" ON "RwModuleSession"("examSectionId");

-- CreateIndex
CREATE INDEX "RwModuleSession_userId_startedAt_idx" ON "RwModuleSession"("userId", "startedAt");

-- CreateIndex
CREATE INDEX "RwModuleAnswer_sessionId_idx" ON "RwModuleAnswer"("sessionId");

-- CreateIndex
CREATE INDEX "RwModuleAnswer_questionId_idx" ON "RwModuleAnswer"("questionId");

-- CreateIndex
CREATE UNIQUE INDEX "RwModuleAnswer_sessionId_questionId_key" ON "RwModuleAnswer"("sessionId", "questionId");

-- AddForeignKey
ALTER TABLE "RwModuleSession" ADD CONSTRAINT "RwModuleSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RwModuleSession" ADD CONSTRAINT "RwModuleSession_examSectionId_fkey" FOREIGN KEY ("examSectionId") REFERENCES "ExamSection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RwModuleAnswer" ADD CONSTRAINT "RwModuleAnswer_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "RwModuleSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RwModuleAnswer" ADD CONSTRAINT "RwModuleAnswer_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "Question"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RwModuleAnswer" ADD CONSTRAINT "RwModuleAnswer_selectedOptionId_fkey" FOREIGN KEY ("selectedOptionId") REFERENCES "Option"("id") ON DELETE SET NULL ON UPDATE CASCADE;
