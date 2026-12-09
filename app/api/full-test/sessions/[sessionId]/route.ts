"use server";

import { NextRequest, NextResponse } from "next/server";

import { prisma } from "../../../util/prisma";
import { getUserFromRequest } from "@/app/api/util/auth";
import { UnauthorizedError } from "@/app/api/util/permission";

interface RouteContext {
  params: Promise<{ sessionId: string }>;
}

const NO_STORE = {
  "Cache-Control": "no-store, max-age=0, must-revalidate",
} as const;

const TERMINAL_STATUSES = new Set(["COMPLETED", "EXPIRED", "ABANDONED"]);

const VIEWABLE_STATUSES = new Set([
  "IN_PROGRESS",
  "BREAK",
  "COMPLETED",
  "EXPIRED",
  "ABANDONED",
]);

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const user = getUserFromRequest(request);
    const userId = user.id;

    const { sessionId } = await context.params;
    if (!sessionId || !/^c[a-z0-9]{24}$/i.test(sessionId)) {
      return NextResponse.json(
        { success: false, message: "Invalid session ID" },
        { status: 400, headers: NO_STORE },
      );
    }

    const session = await prisma.fullTestSession.findFirst({
      where: { id: sessionId, userId },
      select: {
        id: true,
        examId: true,
        status: true,
        currentSectionOrder: true,
        startedAt: true,
        completedAt: true,
        totalTimeSpent: true,
        lastActivityAt: true,

        exam: {
          select: {
            id: true,
            title: true,
            description: true,
            version: true,
            duration: true,
            totalQuestions: true,
          },
        },

        sections: {
          orderBy: { examSection: { order: "asc" } },
          select: {
            id: true,
            examSectionId: true,
            status: true,
            startedAt: true,
            completedAt: true,
            timeSpent: true,
            remainingTime: true,
            lastActivityAt: true,

            examSection: {
              select: {
                id: true,
                subject: true,
                title: true,
                order: true,
                duration: true,
                breakAfter: true,

                questions: {
                  orderBy: { order: "asc" },
                  select: {
                    id: true,
                    questionId: true,
                    order: true,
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
                        options: {
                          orderBy: { label: "asc" },
                          select: {
                            id: true,
                            label: true,
                            content: true,
                          },
                        },
                      },
                    },
                  },
                },
              },
            },

            answers: {
              select: {
                id: true,
                questionId: true,
                selectedOptionId: true,
                textAnswer: true,
                isFlagged: true,
                timeSpent: true,
                answeredAt: true,
              },
            },
          },
        },
      },
    });

    if (!session) {
      return NextResponse.json(
        { success: false, message: "Session not found" },
        { status: 404, headers: NO_STORE },
      );
    }

    if (!VIEWABLE_STATUSES.has(session.status)) {
      return NextResponse.json(
        {
          success: false,
          code: "INVALID_SESSION_STATUS",
          message: "This session cannot be viewed.",
          data: { status: session.status },
        },
        { status: 409, headers: NO_STORE },
      );
    }

    const now = new Date();
    const expiredSectionIds: string[] = [];

    if (!TERMINAL_STATUSES.has(session.status)) {
      for (const section of session.sections) {
        if (section.status !== "IN_PROGRESS") continue;
        if (!section.startedAt) continue;

        const durationSec = section.examSection.duration * 60;
        const elapsedSec = Math.floor(
          (now.getTime() - new Date(section.startedAt).getTime()) / 1000,
        );

        if (elapsedSec > durationSec + 5) {
          expiredSectionIds.push(section.id);
        }
      }

      if (expiredSectionIds.length > 0) {
        prisma.fullTestSectionSession
          .updateMany({
            where: { id: { in: expiredSectionIds } },
            data: {
              status: "EXPIRED",
              completedAt: now,
            },
          })
          .then(() => {
            for (const section of session.sections) {
              if (expiredSectionIds.includes(section.id)) {
                section.status = "EXPIRED";
                section.completedAt = now;
              }
            }
          })
          .catch((e) =>
            console.error("[session] mark expired sections failed:", e),
          );
      }
    }

    const sections = session.sections.map((section) => {
      const durationSec = section.examSection.duration * 60;

      let remainingTime: number;
      if (section.status === "COMPLETED" || section.status === "EXPIRED") {
        remainingTime = 0;
      } else if (section.status === "NOT_STARTED") {
        remainingTime = durationSec;
      } else if (section.startedAt) {
        const elapsedSec = Math.floor(
          (now.getTime() - new Date(section.startedAt).getTime()) / 1000,
        );
        remainingTime = Math.max(0, durationSec - elapsedSec);
      } else {
        remainingTime = section.remainingTime ?? durationSec;
      }

      return {
        id: section.id,
        examSectionId: section.examSectionId,
        status: section.status,
        startedAt: section.startedAt,
        completedAt: section.completedAt,
        timeSpent: section.timeSpent,
        remainingTime,
        lastActivityAt: section.lastActivityAt,

        section: {
          id: section.examSection.id,
          subject: section.examSection.subject,
          title: section.examSection.title,
          order: section.examSection.order,
          duration: section.examSection.duration,
          durationSeconds: durationSec,
          breakAfter: section.examSection.breakAfter,
        },

        questions: section.examSection.questions.map((examQuestion) => {
          const answer = section.answers.find(
            (item) => item.questionId === examQuestion.questionId,
          );

          return {
            id: examQuestion.id,
            questionId: examQuestion.questionId,
            order: examQuestion.order,

            question: {
              id: examQuestion.question.id,
              externalId: examQuestion.question.externalId,
              prompt: examQuestion.question.prompt,
              passage: examQuestion.question.passage,
              domain: examQuestion.question.domain,
              subtopic: examQuestion.question.subtopic,
              difficulty: examQuestion.question.difficulty,
              type: examQuestion.question.type,
              options: examQuestion.question.options,
            },

            answer: answer
              ? {
                  selectedOptionId: answer.selectedOptionId,
                  textAnswer: answer.textAnswer,
                  isFlagged: answer.isFlagged,
                  timeSpent: answer.timeSpent,
                  answeredAt: answer.answeredAt,
                }
              : null,
          };
        }),
      };
    });

    if (!TERMINAL_STATUSES.has(session.status)) {
      prisma.fullTestSession
        .update({
          where: { id: session.id },
          data: { lastActivityAt: now },
        })
        .catch((e) =>
          console.error("[session] touch lastActivityAt failed:", e),
        );
    }

    return NextResponse.json(
      {
        success: true,
        data: {
          sessionId: session.id,
          status: session.status,
          currentSectionOrder: session.currentSectionOrder,

          startedAt: session.startedAt,
          completedAt: session.completedAt,
          totalTimeSpent: session.totalTimeSpent,

          exam: session.exam,

          sections,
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
    console.error(
      "GET /api/full-test/sessions/[sessionId] error:",
      error,
    );
    return NextResponse.json(
      { success: false, message: "Failed to fetch test session" },
      { status: 500, headers: NO_STORE },
    );
  }
}