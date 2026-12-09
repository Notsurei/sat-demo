-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "public"."AttempStatus" AS ENUM ('IN_PROGRESS', 'DONE', 'EXPIRED');

-- CreateEnum
CREATE TYPE "public"."BankPurpose" AS ENUM ('PRACTICE', 'FULL_TEST', 'MIXED');

-- CreateEnum
CREATE TYPE "public"."Difficulty" AS ENUM ('EASY', 'MEDIUM', 'HARD');

-- CreateEnum
CREATE TYPE "public"."FullTestSectionStatus" AS ENUM ('IN_PROGRESS', 'NOT_STARTED', 'COMPLETED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "public"."FullTestStatus" AS ENUM ('IN_PROGRESS', 'BREAK', 'COMPLETED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "public"."Genders" AS ENUM ('MALE', 'FEMALE', 'OTHERS');

-- CreateEnum
CREATE TYPE "public"."PaymentStatus" AS ENUM ('PENDING', 'COMPLETED', 'FAILED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "public"."PracticeMode" AS ENUM ('ALL_LEVEL', 'EASY', 'MEDIUM', 'HARD');

-- CreateEnum
CREATE TYPE "public"."PracticeStatus" AS ENUM ('IN_PROGRESS', 'DONE', 'ABANDONED');

-- CreateEnum
CREATE TYPE "public"."QuestionType" AS ENUM ('MCQ', 'GRID_IN');

-- CreateEnum
CREATE TYPE "public"."Subject" AS ENUM ('SAT_MATH', 'SAT_RW', 'SAT_PRECALCULUS');

-- CreateEnum
CREATE TYPE "public"."SubscriptionPlan" AS ENUM ('FREE', 'BASIC', 'PREMIUM', 'VIP');

-- CreateEnum
CREATE TYPE "public"."SubscriptionStatus" AS ENUM ('ACTIVE', 'TRIALING', 'PAST_DUE', 'CANCELED', 'INCOMPLETE', 'UNPAID');

-- CreateEnum
CREATE TYPE "public"."UserRole" AS ENUM ('USER', 'ADMIN');

-- CreateTable
CREATE TABLE "public"."Attempt" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "examId" TEXT NOT NULL,
    "score" INTEGER,
    "correctAnswers" INTEGER,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "submittedAt" TIMESTAMP(3),
    "status" "public"."AttempStatus" NOT NULL DEFAULT 'IN_PROGRESS',

    CONSTRAINT "Attempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."Exam" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "version" TEXT,
    "duration" INTEGER NOT NULL,
    "totalQuestions" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Exam_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."ExamQuestion" (
    "id" TEXT NOT NULL,
    "examSectionId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExamQuestion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."ExamSection" (
    "id" TEXT NOT NULL,
    "examId" TEXT NOT NULL,
    "subject" "public"."Subject" NOT NULL,
    "title" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "duration" INTEGER NOT NULL,
    "breakAfter" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "moduleNumber" INTEGER NOT NULL DEFAULT 1,
    "variant" TEXT,

    CONSTRAINT "ExamSection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."FullTestAnswer" (
    "id" TEXT NOT NULL,
    "fullTestSectionSessionId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "selectedOptionId" TEXT,
    "textAnswer" TEXT,
    "isCorrect" BOOLEAN,
    "timeSpent" INTEGER NOT NULL DEFAULT 0,
    "isFlagged" BOOLEAN NOT NULL DEFAULT false,
    "answeredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FullTestAnswer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."FullTestSectionSession" (
    "id" TEXT NOT NULL,
    "fullTestSessionId" TEXT NOT NULL,
    "examSectionId" TEXT NOT NULL,
    "status" "public"."FullTestSectionStatus" NOT NULL DEFAULT 'NOT_STARTED',
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "timeSpent" INTEGER NOT NULL DEFAULT 0,
    "remainingTime" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "lastActivityAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FullTestSectionSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."FullTestSession" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "examId" TEXT NOT NULL,
    "status" "public"."FullTestStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "currentSectionOrder" INTEGER NOT NULL DEFAULT 1,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "totalTimeSpent" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "lastActivityAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "rawScore" INTEGER,
    "scaledScore" INTEGER,
    "totalCorrect" INTEGER,
    "totalSkipped" INTEGER,
    "totalWrong" INTEGER,

    CONSTRAINT "FullTestSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."Option" (
    "id" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "isCorrect" BOOLEAN NOT NULL DEFAULT false,
    "questionId" TEXT NOT NULL,

    CONSTRAINT "Option_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."Payment" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "status" "public"."PaymentStatus" NOT NULL DEFAULT 'PENDING',
    "plan" "public"."SubscriptionPlan" NOT NULL,
    "metadata" JSONB,
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cardBrand" TEXT,
    "cardLast4" TEXT,
    "receiptUrl" TEXT,
    "stripeChargeId" TEXT,
    "stripeInvoiceId" TEXT,
    "stripePaymentIntentId" TEXT,
    "subscriptionId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."Practice" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "subject" "public"."Subject" NOT NULL,
    "domain" TEXT,
    "subtopic" TEXT,
    "totalQuestions" INTEGER NOT NULL,
    "correctAnswers" INTEGER NOT NULL DEFAULT 0,
    "score" INTEGER,
    "timeSpent" INTEGER,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "answeredQuestions" INTEGER NOT NULL DEFAULT 0,
    "difficulty" "public"."Difficulty",
    "mode" "public"."PracticeMode" NOT NULL,
    "status" "public"."PracticeStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "parentPracticeId" TEXT,

    CONSTRAINT "Practice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."PracticeAnswer" (
    "id" TEXT NOT NULL,
    "practiceId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "selectedOptionId" TEXT,
    "textAnswer" TEXT,
    "isCorrect" BOOLEAN,
    "timeSpent" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PracticeAnswer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."Question" (
    "id" TEXT NOT NULL,
    "externalId" TEXT,
    "prompt" TEXT NOT NULL,
    "domain" TEXT,
    "subtopic" TEXT,
    "difficulty" "public"."Difficulty" NOT NULL DEFAULT 'MEDIUM',
    "type" "public"."QuestionType" NOT NULL,
    "correctAnswer" TEXT,
    "correctTextAnswer" TEXT,
    "explanation" TEXT,
    "order" INTEGER NOT NULL,
    "bankModuleId" TEXT,
    "groupId" TEXT,
    "passage" TEXT,
    "bankPurpose" "public"."BankPurpose",

    CONSTRAINT "Question_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."QuestionBank" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "version" TEXT,
    "description" TEXT,
    "generatedAt" TIMESTAMP(3),
    "sourceFileName" TEXT,
    "totalQuestions" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "purpose" "public"."BankPurpose" NOT NULL DEFAULT 'MIXED',

    CONSTRAINT "QuestionBank_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."QuestionBankModule" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "title" TEXT,
    "passage" TEXT,
    "imageUrl" TEXT,
    "audioUrl" TEXT,
    "order" INTEGER NOT NULL,
    "sectionId" TEXT NOT NULL,
    "difficulty" "public"."Difficulty",

    CONSTRAINT "QuestionBankModule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."QuestionBankSection" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "title" TEXT,
    "subject" "public"."Subject",
    "order" INTEGER NOT NULL,
    "bankId" TEXT NOT NULL,

    CONSTRAINT "QuestionBankSection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."QuestionGroup" (
    "id" TEXT NOT NULL,
    "title" TEXT,
    "passage" TEXT,
    "imageUrl" TEXT,
    "audioUrl" TEXT,
    "order" INTEGER NOT NULL,
    "sectionId" TEXT NOT NULL,

    CONSTRAINT "QuestionGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."Section" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "examId" TEXT NOT NULL,

    CONSTRAINT "Section_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."SmartMemory" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SmartMemory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."Subscription" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "plan" "public"."SubscriptionPlan" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "stripeSubscriptionId" TEXT,
    "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
    "currentPeriodEnd" TIMESTAMP(3),
    "currentPeriodStart" TIMESTAMP(3),
    "status" "public"."SubscriptionStatus" NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Subscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."User" (
    "id" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" "public"."UserRole" NOT NULL DEFAULT 'USER',
    "subscriptionPlan" "public"."SubscriptionPlan" NOT NULL DEFAULT 'FREE',
    "isVerified" BOOLEAN NOT NULL DEFAULT false,
    "trialExpiresAt" TIMESTAMP(3),
    "nextBillingDate" TIMESTAMP(3),
    "resetToken" TEXT,
    "resetTokenExpiry" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "verifyToken" TEXT,
    "verifyTokenExpiry" TIMESTAMP(3),
    "phone" TEXT NOT NULL DEFAULT '',
    "gender" "public"."Genders" NOT NULL DEFAULT 'MALE',
    "stripeCustomerId" TEXT,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."UserAnswer" (
    "id" TEXT NOT NULL,
    "attemptId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "selectedOptionId" TEXT,
    "textAnswer" TEXT,
    "isCorrect" BOOLEAN,

    CONSTRAINT "UserAnswer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ExamQuestion_examSectionId_idx" ON "public"."ExamQuestion"("examSectionId" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "ExamQuestion_examSectionId_order_key" ON "public"."ExamQuestion"("examSectionId" ASC, "order" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "ExamQuestion_examSectionId_questionId_key" ON "public"."ExamQuestion"("examSectionId" ASC, "questionId" ASC);

-- CreateIndex
CREATE INDEX "ExamSection_examId_idx" ON "public"."ExamSection"("examId" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "ExamSection_examId_order_key" ON "public"."ExamSection"("examId" ASC, "order" ASC);

-- CreateIndex
CREATE INDEX "ExamSection_examId_subject_moduleNumber_idx" ON "public"."ExamSection"("examId" ASC, "subject" ASC, "moduleNumber" ASC);

-- CreateIndex
CREATE INDEX "FullTestAnswer_fullTestSectionSessionId_idx" ON "public"."FullTestAnswer"("fullTestSectionSessionId" ASC);

-- CreateIndex
CREATE INDEX "FullTestAnswer_fullTestSectionSessionId_isCorrect_idx" ON "public"."FullTestAnswer"("fullTestSectionSessionId" ASC, "isCorrect" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "FullTestAnswer_fullTestSectionSessionId_questionId_key" ON "public"."FullTestAnswer"("fullTestSectionSessionId" ASC, "questionId" ASC);

-- CreateIndex
CREATE INDEX "FullTestAnswer_questionId_idx" ON "public"."FullTestAnswer"("questionId" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "FullTestSectionSession_fullTestSessionId_examSectionId_key" ON "public"."FullTestSectionSession"("fullTestSessionId" ASC, "examSectionId" ASC);

-- CreateIndex
CREATE INDEX "FullTestSectionSession_fullTestSessionId_idx" ON "public"."FullTestSectionSession"("fullTestSessionId" ASC);

-- CreateIndex
CREATE INDEX "FullTestSectionSession_status_idx" ON "public"."FullTestSectionSession"("status" ASC);

-- CreateIndex
CREATE INDEX "FullTestSession_examId_idx" ON "public"."FullTestSession"("examId" ASC);

-- CreateIndex
CREATE INDEX "FullTestSession_userId_startedAt_idx" ON "public"."FullTestSession"("userId" ASC, "startedAt" ASC);

-- CreateIndex
CREATE INDEX "FullTestSession_userId_status_idx" ON "public"."FullTestSession"("userId" ASC, "status" ASC);

-- CreateIndex
CREATE INDEX "Payment_status_idx" ON "public"."Payment"("status" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "Payment_stripeChargeId_key" ON "public"."Payment"("stripeChargeId" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "Payment_stripeInvoiceId_key" ON "public"."Payment"("stripeInvoiceId" ASC);

-- CreateIndex
CREATE INDEX "Payment_stripePaymentIntentId_idx" ON "public"."Payment"("stripePaymentIntentId" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "Payment_stripePaymentIntentId_key" ON "public"."Payment"("stripePaymentIntentId" ASC);

-- CreateIndex
CREATE INDEX "Payment_subscriptionId_idx" ON "public"."Payment"("subscriptionId" ASC);

-- CreateIndex
CREATE INDEX "Payment_userId_idx" ON "public"."Payment"("userId" ASC);

-- CreateIndex
CREATE INDEX "Practice_parentPracticeId_idx" ON "public"."Practice"("parentPracticeId" ASC);

-- CreateIndex
CREATE INDEX "Practice_subject_idx" ON "public"."Practice"("subject" ASC);

-- CreateIndex
CREATE INDEX "Practice_userId_idx" ON "public"."Practice"("userId" ASC);

-- CreateIndex
CREATE INDEX "PracticeAnswer_practiceId_idx" ON "public"."PracticeAnswer"("practiceId" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "PracticeAnswer_practiceId_questionId_key" ON "public"."PracticeAnswer"("practiceId" ASC, "questionId" ASC);

-- CreateIndex
CREATE INDEX "Question_bankModuleId_order_idx" ON "public"."Question"("bankModuleId" ASC, "order" ASC);

-- CreateIndex
CREATE INDEX "Question_bankPurpose_difficulty_idx" ON "public"."Question"("bankPurpose" ASC, "difficulty" ASC);

-- CreateIndex
CREATE INDEX "Question_bankPurpose_domain_subtopic_idx" ON "public"."Question"("bankPurpose" ASC, "domain" ASC, "subtopic" ASC);

-- CreateIndex
CREATE INDEX "Question_difficulty_idx" ON "public"."Question"("difficulty" ASC);

-- CreateIndex
CREATE INDEX "Question_domain_subtopic_idx" ON "public"."Question"("domain" ASC, "subtopic" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "Question_externalId_key" ON "public"."Question"("externalId" ASC);

-- CreateIndex
CREATE INDEX "QuestionBank_purpose_idx" ON "public"."QuestionBank"("purpose" ASC);

-- CreateIndex
CREATE INDEX "QuestionBankModule_difficulty_idx" ON "public"."QuestionBankModule"("difficulty" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "QuestionBankModule_sectionId_key_key" ON "public"."QuestionBankModule"("sectionId" ASC, "key" ASC);

-- CreateIndex
CREATE INDEX "QuestionBankModule_sectionId_order_idx" ON "public"."QuestionBankModule"("sectionId" ASC, "order" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "QuestionBankSection_bankId_key_key" ON "public"."QuestionBankSection"("bankId" ASC, "key" ASC);

-- CreateIndex
CREATE INDEX "QuestionBankSection_bankId_order_idx" ON "public"."QuestionBankSection"("bankId" ASC, "order" ASC);

-- CreateIndex
CREATE INDEX "SmartMemory_questionId_idx" ON "public"."SmartMemory"("questionId" ASC);

-- CreateIndex
CREATE INDEX "SmartMemory_userId_idx" ON "public"."SmartMemory"("userId" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "SmartMemory_userId_questionId_key" ON "public"."SmartMemory"("userId" ASC, "questionId" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "Subscription_stripeSubscriptionId_key" ON "public"."Subscription"("stripeSubscriptionId" ASC);

-- CreateIndex
CREATE INDEX "Subscription_userId_status_idx" ON "public"."Subscription"("userId" ASC, "status" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "public"."User"("email" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "User_stripeCustomerId_key" ON "public"."User"("stripeCustomerId" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "UserAnswer_attemptId_questionId_key" ON "public"."UserAnswer"("attemptId" ASC, "questionId" ASC);

-- AddForeignKey
ALTER TABLE "public"."Attempt" ADD CONSTRAINT "Attempt_examId_fkey" FOREIGN KEY ("examId") REFERENCES "public"."Exam"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Attempt" ADD CONSTRAINT "Attempt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "public"."User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."ExamQuestion" ADD CONSTRAINT "ExamQuestion_examSectionId_fkey" FOREIGN KEY ("examSectionId") REFERENCES "public"."ExamSection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."ExamQuestion" ADD CONSTRAINT "ExamQuestion_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "public"."Question"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."ExamSection" ADD CONSTRAINT "ExamSection_examId_fkey" FOREIGN KEY ("examId") REFERENCES "public"."Exam"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."FullTestAnswer" ADD CONSTRAINT "FullTestAnswer_fullTestSectionSessionId_fkey" FOREIGN KEY ("fullTestSectionSessionId") REFERENCES "public"."FullTestSectionSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."FullTestAnswer" ADD CONSTRAINT "FullTestAnswer_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "public"."Question"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."FullTestAnswer" ADD CONSTRAINT "FullTestAnswer_selectedOptionId_fkey" FOREIGN KEY ("selectedOptionId") REFERENCES "public"."Option"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."FullTestSectionSession" ADD CONSTRAINT "FullTestSectionSession_examSectionId_fkey" FOREIGN KEY ("examSectionId") REFERENCES "public"."ExamSection"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."FullTestSectionSession" ADD CONSTRAINT "FullTestSectionSession_fullTestSessionId_fkey" FOREIGN KEY ("fullTestSessionId") REFERENCES "public"."FullTestSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."FullTestSession" ADD CONSTRAINT "FullTestSession_examId_fkey" FOREIGN KEY ("examId") REFERENCES "public"."Exam"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."FullTestSession" ADD CONSTRAINT "FullTestSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "public"."User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Option" ADD CONSTRAINT "Option_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "public"."Question"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Payment" ADD CONSTRAINT "Payment_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "public"."Subscription"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Payment" ADD CONSTRAINT "Payment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "public"."User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Practice" ADD CONSTRAINT "Practice_parentPracticeId_fkey" FOREIGN KEY ("parentPracticeId") REFERENCES "public"."Practice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Practice" ADD CONSTRAINT "Practice_userId_fkey" FOREIGN KEY ("userId") REFERENCES "public"."User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."PracticeAnswer" ADD CONSTRAINT "PracticeAnswer_practiceId_fkey" FOREIGN KEY ("practiceId") REFERENCES "public"."Practice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."PracticeAnswer" ADD CONSTRAINT "PracticeAnswer_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "public"."Question"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."PracticeAnswer" ADD CONSTRAINT "PracticeAnswer_selectedOptionId_fkey" FOREIGN KEY ("selectedOptionId") REFERENCES "public"."Option"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Question" ADD CONSTRAINT "Question_bankModuleId_fkey" FOREIGN KEY ("bankModuleId") REFERENCES "public"."QuestionBankModule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Question" ADD CONSTRAINT "Question_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "public"."QuestionGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."QuestionBankModule" ADD CONSTRAINT "QuestionBankModule_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "public"."QuestionBankSection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."QuestionBankSection" ADD CONSTRAINT "QuestionBankSection_bankId_fkey" FOREIGN KEY ("bankId") REFERENCES "public"."QuestionBank"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."QuestionGroup" ADD CONSTRAINT "QuestionGroup_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "public"."Section"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Section" ADD CONSTRAINT "Section_examId_fkey" FOREIGN KEY ("examId") REFERENCES "public"."Exam"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."SmartMemory" ADD CONSTRAINT "SmartMemory_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "public"."Question"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."SmartMemory" ADD CONSTRAINT "SmartMemory_userId_fkey" FOREIGN KEY ("userId") REFERENCES "public"."User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Subscription" ADD CONSTRAINT "Subscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "public"."User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."UserAnswer" ADD CONSTRAINT "UserAnswer_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "public"."Attempt"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."UserAnswer" ADD CONSTRAINT "UserAnswer_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "public"."Question"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."UserAnswer" ADD CONSTRAINT "UserAnswer_selectedOptionId_fkey" FOREIGN KEY ("selectedOptionId") REFERENCES "public"."Option"("id") ON DELETE SET NULL ON UPDATE CASCADE;
