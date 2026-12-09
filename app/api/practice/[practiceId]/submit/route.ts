"use server";

import { NextRequest, NextResponse } from "next/server";

import { prisma } from "@/app/api/util/prisma";
import { getUserFromRequest } from "@/app/api/util/auth";
import { UnauthorizedError } from "@/app/api/util/permission";

interface SubmitAnswer {
  optionId?: string;
  textAnswer?: string;
}

const NO_STORE = {
  "Cache-Control": "no-store, max-age=0, must-revalidate",
} as const;

const MAX_BODY_BYTES = 50_000;
const MAX_ANSWER_TIME_SEC = 3600;

const rlBuckets = new Map<string, { count: number; resetAt: number }>();
const RL_LIMIT = 20;
const RL_WINDOW_MS = 60_000;

function checkRateLimit(userId: string) {
  const now = Date.now();
  const bucket = rlBuckets.get(userId);
  if (!bucket || bucket.resetAt <= now) {
    rlBuckets.set(userId, { count: 1, resetAt: now + RL_WINDOW_MS });
    return { ok: true as const };
  }
  if (bucket.count >= RL_LIMIT) {
    return {
      ok: false as const,
      retryAfterSec: Math.ceil((bucket.resetAt - now) / 1000),
    };
  }
  bucket.count++;
  return { ok: true as const };
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ practiceId: string }> },
) {
  try {
    const user = getUserFromRequest(request);
    const userId = user.id;

    const { practiceId } = await params;
    if (!practiceId || !/^c[a-z0-9]{24}$/i.test(practiceId)) {
      return NextResponse.json(
        { success: false, error: "Invalid practice ID" },
        { status: 400, headers: NO_STORE },
      );
    }

    const rl = checkRateLimit(userId);
    if (!rl.ok) {
      return NextResponse.json(
        {
          success: false,
          error: "Too many requests. Please try again later.",
        },
        {
          status: 429,
          headers: {
            ...NO_STORE,
            "Retry-After": String(rl.retryAfterSec ?? 60),
          },
        },
      );
    }

    const contentLength = Number(request.headers.get("content-length") ?? 0);
    if (contentLength > MAX_BODY_BYTES) {
      return NextResponse.json(
        { success: false, error: "Payload too large" },
        { status: 413, headers: NO_STORE },
      );
    }

    const body = await request.json().catch(() => ({}));
    const answers: Record<string, SubmitAnswer> = body.answers ?? {};
    const questionTimes: Record<string, number> = body.questionTimes ?? {};

    const answerEntries = Object.entries(answers);
    if (answerEntries.length === 0) {
      return NextResponse.json(
        { success: false, error: "No answers submitted" },
        { status: 400, headers: NO_STORE },
      );
    }

    const practice = await prisma.practice.findFirst({
      where: { id: practiceId, userId },
      select: {
        id: true,
        status: true,
        totalQuestions: true,
        startedAt: true,
        answers: { select: { questionId: true } },
      },
    });

    if (!practice) {
      return NextResponse.json(
        { success: false, error: "Practice not found" },
        { status: 404, headers: NO_STORE },
      );
    }

    if (practice.status === "DONE") {
      const fresh = await prisma.practice.findFirst({
        where: { id: practice.id, userId },
        include: { answers: true },
      });
      return NextResponse.json(
        { success: true, practice: fresh, alreadySubmitted: true },
        { status: 200, headers: NO_STORE },
      );
    }

    if (practice.status !== "IN_PROGRESS") {
      return NextResponse.json(
        { success: false, error: "Practice is no longer active" },
        { status: 409, headers: NO_STORE },
      );
    }

    if (answerEntries.length > practice.totalQuestions) {
      return NextResponse.json(
        { success: false, error: "Too many answers submitted" },
        { status: 400, headers: NO_STORE },
      );
    }

    const practiceQuestionIds = new Set(
      practice.answers.map((a) => a.questionId),
    );

    const invalidQuestionIds = answerEntries
      .map(([qid]) => qid)
      .filter((qid) => !practiceQuestionIds.has(qid));

    if (invalidQuestionIds.length > 0) {
      return NextResponse.json(
        {
          success: false,
          error: "One or more questions do not belong to this practice",
        },
        { status: 400, headers: NO_STORE },
      );
    }

    // const t1 = performance.now();
    // console.log(`[PracticeSubmit] load practice: ${(t1 - t0).toFixed(0)}ms`);

    const questionIds = answerEntries.map(([qid]) => qid);
    const questions = await prisma.question.findMany({
      where: { id: { in: questionIds } },
      select: {
        id: true,
        type: true,
        correctAnswer: true,
        correctTextAnswer: true,
        options: { select: { id: true, isCorrect: true } },
      },
    });

    const questionMap = new Map(questions.map((q) => [q.id, q]));

    type Prepared = {
      questionId: string;
      selectedOptionId: string | null;
      textAnswer: string | null;
      isCorrect: boolean;
      timeSpent: number;
    };

    const preparedAnswers: Prepared[] = [];

    for (const [questionId, answer] of answerEntries) {
      const question = questionMap.get(questionId);
      if (!question) {
        return NextResponse.json(
          { success: false, error: "Question data missing" },
          { status: 400, headers: NO_STORE },
        );
      }

      let isCorrect = false;
      let selectedOptionId: string | null = null;

      if (answer.optionId) {
        const selectedOption = question.options.find(
          (o) => o.id === answer.optionId,
        );
        if (!selectedOption) {
          return NextResponse.json(
            {
              success: false,
              error: `Invalid option for question ${questionId}`,
            },
            { status: 400, headers: NO_STORE },
          );
        }
        selectedOptionId = selectedOption.id;
        isCorrect = selectedOption.isCorrect === true;
      } else if (typeof answer.textAnswer === "string") {
        const userAnswer = answer.textAnswer.trim().toLowerCase();
        const correctAnswer = (
          question.correctTextAnswer ??
          question.correctAnswer ??
          ""
        )
          .trim()
          .toLowerCase();
        isCorrect = correctAnswer.length > 0 && userAnswer === correctAnswer;
      }

      const rawTime = Number(questionTimes[questionId] ?? 0);
      const questionTime = Number.isFinite(rawTime)
        ? Math.min(Math.max(0, Math.floor(rawTime)), MAX_ANSWER_TIME_SEC)
        : 0;

      preparedAnswers.push({
        questionId,
        selectedOptionId,
        textAnswer:
          typeof answer.textAnswer === "string" ? answer.textAnswer : null,
        isCorrect,
        timeSpent: questionTime,
      });
    }

    // const t2 = performance.now();
    // console.log(`[PracticeSubmit] prepare: ${(t2 - t1).toFixed(0)}ms`);

    const submittedMap = new Map(preparedAnswers.map((p) => [p.questionId, p]));

    const newAnswersData = practice.answers.map(({ questionId }) => {
      const submitted = submittedMap.get(questionId);
      if (submitted) {
        return {
          practiceId: practice.id,
          questionId,
          selectedOptionId: submitted.selectedOptionId,
          textAnswer: submitted.textAnswer,
          isCorrect: submitted.isCorrect,
          timeSpent: submitted.timeSpent,
        };
      }
      return {
        practiceId: practice.id,
        questionId,
        selectedOptionId: null as string | null,
        textAnswer: null as string | null,
        isCorrect: false,
        timeSpent: 0,
      };
    });

    const correctAnswers = newAnswersData.filter((a) => a.isCorrect).length;
    const answeredQuestions = newAnswersData.filter(
      (a) => a.selectedOptionId !== null || a.textAnswer !== null,
    ).length;
    const score =
      practice.totalQuestions > 0
        ? Math.round((correctAnswers / practice.totalQuestions) * 100)
        : 0;

    const completedAt = new Date();
    const totalTimeSpent = Math.max(
      0,
      Math.floor((completedAt.getTime() - practice.startedAt.getTime()) / 1000),
    );

    const result = await prisma.$transaction(
      async (tx) => {
        const claim = await tx.practice.updateMany({
          where: {
            id: practice.id,
            userId,
            status: "IN_PROGRESS",
          },
          data: { status: "DONE" },
        });

        if (claim.count === 0) {
          return { alreadySubmitted: true as const };
        }

        await tx.practiceAnswer.deleteMany({
          where: { practiceId: practice.id },
        });
        await tx.practiceAnswer.createMany({
          data: newAnswersData,
        });

        const savedAnswers = await tx.practiceAnswer.findMany({
          where: { practiceId: practice.id },
        });

        const updated = await tx.practice.update({
          where: { id: practice.id },
          data: {
            correctAnswers,
            answeredQuestions,
            score,
            timeSpent: totalTimeSpent,
            completedAt,
          },
        });

        return {
          alreadySubmitted: false as const,
          practice: updated,
          answers: savedAnswers,
        };
      },
      { maxWait: 10_000, timeout: 15_000 },
    );

    // const t3 = performance.now();
    // console.log(`[PracticeSubmit] transaction: ${(t3 - t2).toFixed(0)}ms`);
    // console.log(`[PracticeSubmit] TOTAL: ${(t3 - t0).toFixed(0)}ms`);

    if (result.alreadySubmitted) {
      const fresh = await prisma.practice.findFirst({
        where: { id: practice.id, userId },
        include: { answers: true },
      });
      return NextResponse.json(
        { success: true, practice: fresh, alreadySubmitted: true },
        { status: 200, headers: NO_STORE },
      );
    }

    return NextResponse.json(
      {
        success: true,
        practice: result.practice,
        answers: result.answers,
      },
      { status: 200, headers: NO_STORE },
    );
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return NextResponse.json(
        { success: false, error: "Unauthorized" },
        { status: 401, headers: NO_STORE },
      );
    }
    console.error("Submit practice error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to submit practice" },
      { status: 500, headers: NO_STORE },
    );
  }
}
