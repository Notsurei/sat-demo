"use server";

import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";

import { prisma } from "../../util/prisma";
import { getUserFromRequest } from "@/app/api/util/auth";
import { UnauthorizedError } from "@/app/api/util/permission";

const NO_STORE = {
  "Cache-Control": "no-store, max-age=0, must-revalidate",
} as const;

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

type FullTestHistorySession = Prisma.FullTestSessionGetPayload<{
  select: {
    id: true;
    examId: true;
    status: true;
    startedAt: true;
    completedAt: true;
    totalTimeSpent: true;
    totalCorrect: true;
    totalWrong: true;
    totalSkipped: true;
    rawScore: true;
    scaledScore: true;
    createdAt: true;
    exam: {
      select: {
        id: true;
        title: true;
        version: true;
        totalQuestions: true;
        duration: true;
      };
    };
    sections: {
      select: {
        id: true;
        status: true;
        timeSpent: true;
        startedAt: true;
        completedAt: true;
        examSection: {
          select: {
            id: true;
            subject: true;
            title: true;
            order: true;
            duration: true;
            questions: { select: { id: true; questionId: true } };
          };
        };
        answers: {
          select: {
            questionId: true;
            isCorrect: true;
            selectedOptionId: true;
            textAnswer: true;
          };
        };
      };
    };
  };
}>;

export async function GET(request: NextRequest) {
  try {
    const user = getUserFromRequest(request);
    const userId = user.id;

    const url = new URL(request.url);
    const limitRaw = Number(url.searchParams.get("limit") ?? DEFAULT_LIMIT);
    const offsetRaw = Number(url.searchParams.get("offset") ?? 0);
    const limit = Number.isFinite(limitRaw)
      ? Math.min(Math.max(Math.trunc(limitRaw), 1), MAX_LIMIT)
      : DEFAULT_LIMIT;
    const offset = Number.isFinite(offsetRaw)
      ? Math.max(Math.trunc(offsetRaw), 0)
      : 0;

    const where = { userId };

    const [sessions, total] = await Promise.all([
      prisma.fullTestSession.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: offset,
        take: limit,
        select: {
          id: true,
          examId: true,
          status: true,
          startedAt: true,
          completedAt: true,
          totalTimeSpent: true,
          totalCorrect: true,
          totalWrong: true,
          totalSkipped: true,
          rawScore: true,
          scaledScore: true,
          createdAt: true,
          exam: {
            select: {
              id: true,
              title: true,
              version: true,
              totalQuestions: true,
              duration: true,
            },
          },
          sections: {
            select: {
              id: true,
              status: true,
              timeSpent: true,
              startedAt: true,
              completedAt: true,
              examSection: {
                select: {
                  id: true,
                  subject: true,
                  title: true,
                  order: true,
                  duration: true,
                  questions: { select: { id: true, questionId: true } },
                },
              },
              answers: {
                select: {
                  questionId: true,
                  isCorrect: true,
                  selectedOptionId: true,
                  textAnswer: true,
                },
              },
            },
          },
        },
      }),
      prisma.fullTestSession.count({ where }),
    ]);

    const history = sessions.map((session: FullTestHistorySession) => {
      const totalQuestions = session.exam.totalQuestions;

      const calculatedCorrect = session.sections.reduce(
        (sum, section) =>
          sum + section.answers.filter((a) => a.isCorrect === true).length,
        0,
      );
      const totalCorrect = session.totalCorrect ?? calculatedCorrect;

      const calculatedWrong = session.sections.reduce(
        (sum, section) =>
          sum + section.answers.filter((a) => a.isCorrect === false).length,
        0,
      );
      const totalWrong = session.totalWrong ?? calculatedWrong;

      const calculatedSkipped = Math.max(
        totalQuestions - totalCorrect - totalWrong,
        0,
      );
      const totalSkipped = session.totalSkipped ?? calculatedSkipped;

      const answered = totalCorrect + totalWrong;
      const accuracy =
        answered > 0 ? Number(((totalCorrect / answered) * 100).toFixed(2)) : 0;

      const sectionStats = session.sections.map((section) => {
        const total = section.examSection.questions.length;
        const correct = section.answers.filter(
          (a) => a.isCorrect === true,
        ).length;
        const wrong = section.answers.filter(
          (a) => a.isCorrect === false,
        ).length;
        const answered = correct + wrong;
        const unanswered = Math.max(total - answered, 0);
        const sectionAccuracy =
          answered > 0 ? Number(((correct / answered) * 100).toFixed(2)) : 0;

        return {
          id: section.id,
          sectionId: section.examSection.id,
          subject: section.examSection.subject,
          title: section.examSection.title,
          order: section.examSection.order,
          status: section.status,
          total,
          answered,
          unanswered,
          correct,
          wrong,
          accuracy: sectionAccuracy,
          timeSpent: section.timeSpent,
          duration: section.examSection.duration,
          startedAt: section.startedAt,
          completedAt: section.completedAt,
        };
      });

      return {
        id: session.id,
        examId: session.examId,
        exam: {
          id: session.exam.id,
          title: session.exam.title,
          version: session.exam.version,
          totalQuestions: session.exam.totalQuestions,
          duration: session.exam.duration,
        },
        status: session.status,
        totalQuestions,
        answered,
        unanswered: totalSkipped,
        correct: totalCorrect,
        incorrect: totalWrong,
        accuracy,
        rawScore: session.rawScore ?? totalCorrect,
        scaledScore: session.scaledScore ?? null,
        totalTimeSpent: session.totalTimeSpent ?? 0,
        startedAt: session.startedAt,
        completedAt: session.completedAt,
        createdAt: session.createdAt,
        sections: sectionStats,
      };
    });

    return NextResponse.json(
      {
        success: true,
        data: history,
        pagination: {
          total,
          limit,
          offset,
          hasMore: offset + history.length < total,
        },
      },
      { status: 200, headers: NO_STORE },
    );
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return NextResponse.json(
        { success: false, message: "Unauthorized" },
        { status: 401, headers: NO_STORE },
      );
    }
    console.error("[FullTestHistory] Error:", error);
    return NextResponse.json(
      { success: false, message: "Failed to fetch full test history." },
      { status: 500, headers: NO_STORE },
    );
  }
}
