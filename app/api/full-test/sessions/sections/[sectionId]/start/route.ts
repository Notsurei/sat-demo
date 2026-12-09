import { NextRequest, NextResponse } from "next/server";

import { prisma } from "@/app/api/util/prisma";
import { getUserFromRequest } from "@/app/api/util/auth";
import { UnauthorizedError } from "@/app/api/util/permission";

type RouteContext = {
  params: Promise<{ sectionId: string }>;
};

const NO_STORE = {
  "Cache-Control": "no-store, max-age=0, must-revalidate",
} as const;

const TERMINAL_STATUSES = new Set<string>(["COMPLETED", "EXPIRED"]);
const VIEWABLE_STATUSES = new Set<string>([
  "IN_PROGRESS",
  "COMPLETED",
  "EXPIRED",
]);
const SECTION_GRACE_SEC = 5;

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const user = getUserFromRequest(request);
    const userId = user.id;

    const { sectionId } = await context.params;
    if (!sectionId || !/^c[a-z0-9]{24}$/i.test(sectionId)) {
      return NextResponse.json(
        { success: false, message: "Invalid session ID" },
        { status: 400, headers: NO_STORE },
      );
    }

    const session = await prisma.rwModuleSession.findFirst({
      where: { id: sectionId, userId }, // ← FIX: sesId → sectionId
      select: {
        id: true,
        examId: true,
        status: true,
        currentSectionOrder: true,
        startedAt: true,
        completedAt: true,
        lastActivityAt: true,
        timeSpent: true,
        totalCorrect: true,
        totalWrong: true,
        totalSkipped: true,
        rawScore: true,
        scaledScore: true,
        exam: {
          select: {
            id: true,
            title: true,
            duration: true,
            totalQuestions: true,
          },
        },
        sections: {
          orderBy: { examSection: { moduleNumber: "asc" } },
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
                moduleNumber: true,
                variant: true,
                questions: {
                  orderBy: { order: "asc" },
                  select: {
                    questionId: true,
                    order: true,
                    question: {
                      select: {
                        id: true,
                        prompt: true,
                        passage: true,
                        domain: true,
                        subtopic: true,
                        difficulty: true,
                        type: true,
                        options: {
                          orderBy: { label: "asc" },
                          select: { id: true, label: true, content: true },
                        },
                      },
                    },
                  },
                },
              },
            },
            answers: {
              select: {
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

        if (elapsedSec > durationSec + SECTION_GRACE_SEC) {
          expiredSectionIds.push(section.id);
        }
      }

      if (expiredSectionIds.length > 0) {
        void prisma.rwModuleSectionSession
          .updateMany({
            where: { id: { in: expiredSectionIds } },
            data: { status: "EXPIRED", completedAt: now },
          })
          .catch((e: unknown) => {
            console.error("[rw-session] mark expired failed:", e);
          });
      }
    }

    // ← FIX: bỏ `: any` — TS tự infer từ Prisma select
    const sections = session.sections.map((s) => {
      const durationSec = s.examSection.duration * 60;
      const isExpired = expiredSectionIds.includes(s.id);
      const effectiveStatus: string = isExpired ? "EXPIRED" : s.status;
      const effectiveCompletedAt = isExpired ? now : s.completedAt;

      let remainingTime: number;
      if (effectiveStatus === "COMPLETED" || effectiveStatus === "EXPIRED") {
        remainingTime = 0;
      } else if (effectiveStatus === "NOT_STARTED") {
        remainingTime = durationSec;
      } else if (s.startedAt) {
        const elapsedSec = Math.floor(
          (now.getTime() - new Date(s.startedAt).getTime()) / 1000,
        );
        remainingTime = Math.max(0, durationSec - elapsedSec);
      } else {
        remainingTime = s.remainingTime ?? durationSec;
      }

      return {
        id: s.id,
        examSectionId: s.examSectionId,
        status: effectiveStatus,
        startedAt: s.startedAt,
        completedAt: effectiveCompletedAt,
        timeSpent: s.timeSpent,
        remainingTime,
        lastActivityAt: s.lastActivityAt,
        section: {
          id: s.examSection.id,
          subject: s.examSection.subject,
          title: s.examSection.title,
          order: s.examSection.order,
          duration: s.examSection.duration,
          durationSeconds: durationSec,
          moduleNumber: s.examSection.moduleNumber,
          variant: s.examSection.variant,
        },
        questions: s.examSection.questions.map((eq) => {
          const answer = s.answers.find((a) => a.questionId === eq.questionId);
          return {
            questionId: eq.questionId,
            order: eq.order,
            question: {
              id: eq.question.id,
              prompt: eq.question.prompt,
              passage: eq.question.passage,
              domain: eq.question.domain,
              subtopic: eq.question.subtopic,
              difficulty: eq.question.difficulty,
              type: eq.question.type,
              options: eq.question.options,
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
      void prisma.rwModuleSession
        .update({
          where: { id: session.id },
          data: { lastActivityAt: now },
        })
        .catch((e: unknown) => {
          console.error("[rw-session] touch lastActivityAt failed:", e);
        });
    }

    return NextResponse.json(
      {
        success: true,
        data: {
          sessionId: session.id,
          examId: session.examId,
          status: session.status,
          currentSectionOrder: session.currentSectionOrder,
          startedAt: session.startedAt,
          completedAt: session.completedAt,
          lastActivityAt: session.lastActivityAt,
          totals: {
            correct: session.totalCorrect,
            wrong: session.totalWrong,
            skipped: session.totalSkipped,
            rawScore: session.rawScore,
            scaledScore: session.scaledScore,
          },
          exam: session.exam,
          sections,
        },
      },
      { status: 200, headers: NO_STORE },
    );
  } catch (error: unknown) {
    if (error instanceof UnauthorizedError) {
      return NextResponse.json(
        { success: false, message: "Unauthorized" },
        { status: 401, headers: NO_STORE },
      );
    }
    console.error("[RwSession] Error:", error);
    return NextResponse.json(
      { success: false, message: "Failed to fetch session" },
      { status: 500, headers: NO_STORE },
    );
  }
}
