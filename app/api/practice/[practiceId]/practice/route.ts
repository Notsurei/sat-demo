"use server";

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/app/api/util/prisma";
import { getUserFromRequest } from "@/app/api/util/auth";
import { UnauthorizedError } from "@/app/api/util/permission";

const NO_STORE = {
  "Cache-Control": "no-store, max-age=0, must-revalidate",
} as const;

const RUNNABLE_STATUSES = new Set(["IN_PROGRESS"]);

export async function GET(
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

    const practice = await prisma.practice.findFirst({
      where: { id: practiceId, userId },
      select: {
        id: true,
        subject: true,
        domain: true,
        subtopic: true,
        status: true,
        totalQuestions: true,
        startedAt: true,
        answers: {
          orderBy: { question: { order: "asc" } },
          select: {
            questionId: true,
            selectedOptionId: true,
            textAnswer: true,
            timeSpent: true,
            question: {
              select: {
                id: true,
                externalId: true,
                prompt: true,
                passage: true,
                domain: true,
                subtopic: true,
                difficulty: true,
                type: true,
                order: true,
                correctAnswer: true,
                correctTextAnswer: true,
                explanation: true,
                options: {
                  orderBy: { label: "asc" },
                  select: {
                    id: true,
                    label: true,
                    content: true,
                    isCorrect: true, 
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!practice) {
      return NextResponse.json(
        { success: false, error: "Practice not found" },
        { status: 404, headers: NO_STORE },
      );
    }

    if (!RUNNABLE_STATUSES.has(practice.status)) {
      return NextResponse.json(
        {
          success: false,
          code: "PRACTICE_NOT_RUNNING",
          error: "This practice has ended. View the report instead.",
          data: { status: practice.status },
        },
        { status: 409, headers: NO_STORE },
      );
    }

    const answersMap = practice.answers.reduce(
      (acc, a) => {
        if (a.selectedOptionId) {
          acc[a.questionId] = { optionId: a.selectedOptionId };
        } else if (a.textAnswer !== null) {
          acc[a.questionId] = { textAnswer: a.textAnswer };
        }
        return acc;
      },
      {} as Record<string, { optionId?: string; textAnswer?: string }>,
    );

    const questions = practice.answers.map((a) => {
      const q = a.question;

      return {
        id: q.id,
        questionId: q.id,        

        prompt: q.prompt,
        passage: q.passage,
        domain: q.domain,
        subtopic: q.subtopic,
        difficulty: q.difficulty,
        type: q.type,
        order: q.order,
        externalId: q.externalId,

        options: q.options,

        /* Đáp án — string thuần, không wrap object */
        correctAnswer: q.correctAnswer ?? null,
        correctTextAnswer: q.correctTextAnswer ?? null,
        explanation: q.explanation ?? null,

        /* State đã chọn (nếu resume) */
        selectedAnswer: a.selectedOptionId
          ? { id: a.selectedOptionId }
          : a.textAnswer !== null
            ? { text: a.textAnswer }
            : null,
      };
    });

    return NextResponse.json(
      {
        success: true,

        /* Metadata practice page cần */
        practiceId: practice.id,
        status: practice.status,
        subject: practice.subject,
        domain: practice.domain,
        subtopic: practice.subtopic,
        totalQuestions: practice.totalQuestions,
        startedAt: practice.startedAt,

        /* State */
        currentQuestion: 0,
        answers: answersMap,
        questions,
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
    console.error("[PracticeLoad] Error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to load practice" },
      { status: 500, headers: NO_STORE },
    );
  }
}