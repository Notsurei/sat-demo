/*
  Warnings:

  - You are about to drop the column `stripeChargeId` on the `Payment` table. All the data in the column will be lost.
  - You are about to drop the column `stripeInvoiceId` on the `Payment` table. All the data in the column will be lost.
  - You are about to drop the column `stripePaymentIntentId` on the `Payment` table. All the data in the column will be lost.
  - You are about to drop the column `passwordHash` on the `User` table. All the data in the column will be lost.
  - A unique constraint covering the columns `[dodoPaymentId]` on the table `Payment` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[dodoInvoiceId]` on the table `Payment` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[dodoSubscriptionId]` on the table `Subscription` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[subscriptionId]` on the table `User` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[dodoCustomerId]` on the table `User` will be added. If there are existing duplicate values, this will fail.

*/
-- CreateEnum
CREATE TYPE "MathModuleSessionStatus" AS ENUM ('IN_PROGRESS', 'COMPLETED', 'EXPIRED', 'ABANDONED');

-- DropIndex
DROP INDEX "Payment_stripeChargeId_key";

-- DropIndex
DROP INDEX "Payment_stripeInvoiceId_key";

-- DropIndex
DROP INDEX "Payment_stripePaymentIntentId_idx";

-- DropIndex
DROP INDEX "Payment_stripePaymentIntentId_key";

-- AlterTable
ALTER TABLE "Payment" DROP COLUMN "stripeChargeId",
DROP COLUMN "stripeInvoiceId",
DROP COLUMN "stripePaymentIntentId",
ADD COLUMN     "dodoCustomerId" TEXT,
ADD COLUMN     "dodoInvoiceId" TEXT,
ADD COLUMN     "dodoPaymentId" TEXT,
ADD COLUMN     "dodoRefundId" TEXT,
ADD COLUMN     "dodoSubscriptionId" TEXT;

-- AlterTable
ALTER TABLE "Subscription" ADD COLUMN     "dodoSubscriptionId" TEXT;

-- AlterTable
ALTER TABLE "User" DROP COLUMN "passwordHash",
ADD COLUMN     "dodoCustomerId" TEXT,
ADD COLUMN     "subscriptionEndsAt" TIMESTAMP(3),
ADD COLUMN     "subscriptionId" TEXT,
ADD COLUMN     "subscriptionStatus" TEXT DEFAULT 'INACTIVE';

-- CreateTable
CREATE TABLE "MathModuleSession" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "examSectionId" TEXT NOT NULL,
    "status" "MathModuleSessionStatus" NOT NULL DEFAULT 'IN_PROGRESS',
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

    CONSTRAINT "MathModuleSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MathModuleAnswer" (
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

    CONSTRAINT "MathModuleAnswer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DodoWebhookEvent" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PROCESSING',
    "processedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DodoWebhookEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MathModuleSession_userId_status_idx" ON "MathModuleSession"("userId", "status");

-- CreateIndex
CREATE INDEX "MathModuleSession_examSectionId_idx" ON "MathModuleSession"("examSectionId");

-- CreateIndex
CREATE INDEX "MathModuleSession_userId_startedAt_idx" ON "MathModuleSession"("userId", "startedAt");

-- CreateIndex
CREATE INDEX "MathModuleAnswer_sessionId_idx" ON "MathModuleAnswer"("sessionId");

-- CreateIndex
CREATE INDEX "MathModuleAnswer_questionId_idx" ON "MathModuleAnswer"("questionId");

-- CreateIndex
CREATE UNIQUE INDEX "MathModuleAnswer_sessionId_questionId_key" ON "MathModuleAnswer"("sessionId", "questionId");

-- CreateIndex
CREATE INDEX "DodoWebhookEvent_status_idx" ON "DodoWebhookEvent"("status");

-- CreateIndex
CREATE INDEX "DodoWebhookEvent_createdAt_idx" ON "DodoWebhookEvent"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_dodoPaymentId_key" ON "Payment"("dodoPaymentId");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_dodoInvoiceId_key" ON "Payment"("dodoInvoiceId");

-- CreateIndex
CREATE INDEX "Payment_dodoPaymentId_idx" ON "Payment"("dodoPaymentId");

-- CreateIndex
CREATE INDEX "Payment_dodoSubscriptionId_idx" ON "Payment"("dodoSubscriptionId");

-- CreateIndex
CREATE UNIQUE INDEX "Subscription_dodoSubscriptionId_key" ON "Subscription"("dodoSubscriptionId");

-- CreateIndex
CREATE UNIQUE INDEX "User_subscriptionId_key" ON "User"("subscriptionId");

-- CreateIndex
CREATE UNIQUE INDEX "User_dodoCustomerId_key" ON "User"("dodoCustomerId");

-- AddForeignKey
ALTER TABLE "MathModuleSession" ADD CONSTRAINT "MathModuleSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MathModuleSession" ADD CONSTRAINT "MathModuleSession_examSectionId_fkey" FOREIGN KEY ("examSectionId") REFERENCES "ExamSection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MathModuleAnswer" ADD CONSTRAINT "MathModuleAnswer_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "MathModuleSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MathModuleAnswer" ADD CONSTRAINT "MathModuleAnswer_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "Question"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MathModuleAnswer" ADD CONSTRAINT "MathModuleAnswer_selectedOptionId_fkey" FOREIGN KEY ("selectedOptionId") REFERENCES "Option"("id") ON DELETE SET NULL ON UPDATE CASCADE;
