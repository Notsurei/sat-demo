"use server";

import { NextRequest, NextResponse } from "next/server";

import { prisma } from "@/app/api/util/prisma";
import { getUserFromRequest } from "@/app/api/util/auth";
import { UnauthorizedError } from "@/app/api/util/permission";

interface RouteContext {
  params: Promise<{ sessionId: string; questionId: string }>;
}

interface AnswerBody {
  selectedOptionId?: string | null;
  textAnswer?: string | null;
  isFlagged?: boolean;
  timeSpent?: number;
}

const NO_STORE = {
  "Cache-Control": "no-store, max-age=0, must-revalidate",
} as const;

const MAX_BODY_BYTES = 10_000;
const SECTION_GRACE_SEC = 5;

export async function PUT(request: NextRequest, context: RouteContext) {
  try {
    const user = getUserFromRequest(request);
    const userId = user.id;
    const now = new Date();

    const contentLength = Number(request.headers.get("content-length") ?? 0);
    if (contentLength > MAX_BODY_BYTES) {
      return NextResponse.json(
        { success: false, message: "Payload too large" },
        { status: 413, headers: NO_STORE },
      );
    }

    const { sessionId, questionId } = await context.params;
    if (!sessionId || !questionId) {
      return NextResponse.json(
        { success: false, message: "Session ID and Question ID are required" },
        { status: 400, headers: NO_STORE },
      );
    }

    const body: AnswerBody = await request.json().catch(() => ({}));

    const selectedOptionId = body.selectedOptionId ?? null;
    const textAnswer =
      typeof body.textAnswer === "string" ? body.textAnswer.trim() : null;
    const isFlagged =
      typeof body.isFlagged === "boolean" ? body.isFlagged : undefined;
    const rawTimeSpent =
      typeof body.timeSpent === "number" &&
      Number.isFinite(body.timeSpent) &&
      body.timeSpent >= 0
        ? Math.floor(body.timeSpent)
        : undefined;

    const session = await prisma.mathModuleSession.findFirst({
      where: { id: sessionId, userId },
      select: {
        id: true,
        status: true,
        currentSectionOrder: true,
        sections: {
          select: {
            id: true,
            examSectionId: true,
            status: true,
            startedAt: true,
            remainingTime: true,
            examSection: { select: { id: true, order: true, duration: true } },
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

    if (session.status !== "IN_PROGRESS") {
      return NextResponse.json(
        { success: false, message: "Session not active" },
        { status: 409, headers: NO_STORE },
      );
    }

    let sectionSession = session.sections.find(
      (s) => s.examSection.order === session.currentSectionOrder,
    );

    if (!sectionSession) {
      return NextResponse.json(
        { success: false, message: "Current section not found" },
        { status: 404, headers: NO_STORE },
      );
    }

    if (sectionSession.status === "COMPLETED") {
      return NextResponse.json(
        { success: false, message: "Section already completed" },
        { status: 409, headers: NO_STORE },
      );
    }

    if (sectionSession.status === "EXPIRED") {
      return NextResponse.json(
        { success: false, message: "Section expired" },
        { status: 409, headers: NO_STORE },
      );
    }

    if (sectionSession.status === "NOT_STARTED") {
      sectionSession = await prisma.mathModuleSectionSession.update({
        where: { id: sectionSession.id },
        data: {
          status: "IN_PROGRESS",
          startedAt: sectionSession.startedAt ?? now,
          lastActivityAt: now,
          remainingTime:
            sectionSession.remainingTime ??
            sectionSession.examSection.duration * 60,
        },
        select: {
          id: true,
          examSectionId: true,
          status: true,
          startedAt: true,
          remainingTime: true,
          examSection: { select: { id: true, order: true, duration: true } },
        },
      });
    }

    if (sectionSession.status !== "IN_PROGRESS") {
      return NextResponse.json(
        { success: false, message: "Section not active" },
        { status: 409, headers: NO_STORE },
      );
    }

    const sectionDurationSec = sectionSession.examSection.duration * 60;

    if (sectionSession.startedAt) {
      const elapsedSec = Math.floor(
        (now.getTime() - new Date(sectionSession.startedAt).getTime()) / 1000,
      );

      if (elapsedSec > sectionDurationSec + SECTION_GRACE_SEC) {
        prisma.mathModuleSectionSession
          .update({
            where: { id: sectionSession.id },
            data: {
              status: "EXPIRED",
              completedAt: now,
              timeSpent: sectionDurationSec,
            },
          })
          .catch((e) => console.error("[math-answers] mark expired failed:", e));

        return NextResponse.json(
          {
            success: false,
            message:
              "Section time has expired. Please move to the next section.",
          },
          { status: 409, headers: NO_STORE },
        );
      }
    }

    const timeSpent =
      rawTimeSpent !== undefined
        ? Math.min(rawTimeSpent, sectionDurationSec)
        : undefined;

    const examQuestion = await prisma.examQuestion.findFirst({
      where: { examSectionId: sectionSession.examSectionId, questionId },
      select: {
        question: {
          select: {
            id: true,
            type: true,
            correctAnswer: true,
            correctTextAnswer: true,
          },
        },
      },
    });

    if (!examQuestion) {
      return NextResponse.json(
        { success: false, message: "Question not in current section" },
        { status: 400, headers: NO_STORE },
      );
    }

    const question = examQuestion.question;

    if (question.type === "MCQ") {
      if (textAnswer !== null) {
        return NextResponse.json(
          { success: false, message: "MCQ must use selectedOptionId" },
          { status: 400, headers: NO_STORE },
        );
      }
      if (selectedOptionId !== null) {
        const option = await prisma.option.findFirst({
          where: { id: selectedOptionId, questionId: question.id },
          select: { id: true },
        });
        if (!option) {
          return NextResponse.json(
            {
              success: false,
              message: "Selected option does not belong to this question",
            },
            { status: 400, headers: NO_STORE },
          );
        }
      }
    }

    if (question.type === "GRID_IN" && selectedOptionId !== null) {
      return NextResponse.json(
        { success: false, message: "Grid-in must use textAnswer" },
        { status: 400, headers: NO_STORE },
      );
    }

    let isCorrect: boolean | null = null;

    if (question.type === "MCQ" && selectedOptionId) {
      const correct = await prisma.option.findFirst({
        where: { questionId: question.id, isCorrect: true },
        select: { id: true },
      });
      isCorrect = correct?.id === selectedOptionId;
    }

    if (question.type === "GRID_IN" && textAnswer) {
      const expected = question.correctTextAnswer ?? question.correctAnswer;
      if (expected) {
        isCorrect = textAnswer.toLowerCase() === expected.trim().toLowerCase();
      }
    }

    const existing = await prisma.mathModuleAnswer.findUnique({
      where: {
        mathModuleSectionSessionId_questionId: {
          mathModuleSectionSessionId: sectionSession.id,
          questionId: question.id,
        },
      },
      select: { id: true, answeredAt: true, timeSpent: true },
    });

    const hasAnswerNow =
      selectedOptionId !== null || (textAnswer !== null && textAnswer !== "");

    const answeredAt = existing?.answeredAt
      ? existing.answeredAt
      : hasAnswerNow
        ? now
        : null;

    const nextTimeSpent =
      timeSpent !== undefined
        ? Math.max(existing?.timeSpent ?? 0, timeSpent)
        : undefined;

    const answer = await prisma.mathModuleAnswer.upsert({
      where: {
        mathModuleSectionSessionId_questionId: {
          mathModuleSectionSessionId: sectionSession.id,
          questionId: question.id,
        },
      },
      create: {
        mathModuleSectionSessionId: sectionSession.id,
        questionId: question.id,
        selectedOptionId,
        textAnswer,
        isCorrect,
        isFlagged: isFlagged ?? false,
        timeSpent: timeSpent ?? 0,
        answeredAt,
      },
      update: {
        selectedOptionId,
        textAnswer,
        isCorrect,
        ...(isFlagged !== undefined && { isFlagged }),
        ...(nextTimeSpent !== undefined && { timeSpent: nextTimeSpent }),
        answeredAt,
      },
      select: {
        id: true,
        questionId: true,
        selectedOptionId: true,
        textAnswer: true,
        // isCorrect: true,
        isFlagged: true,
        timeSpent: true,
        answeredAt: true,
      },
    });

    await prisma.$transaction([
      prisma.mathModuleSession.update({
        where: { id: session.id },
        data: { lastActivityAt: now },
      }),
      prisma.mathModuleSectionSession.update({
        where: { id: sectionSession.id },
        data: { lastActivityAt: now },
      }),
    ]);

    return NextResponse.json(
      { success: true, data: { answer } },
      { status: 200, headers: NO_STORE },
    );
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return NextResponse.json(
        { success: false, message: "Unauthorized" },
        { status: 401, headers: NO_STORE },
      );
    }
    console.error("[MathAnswer] Error:", error);
    return NextResponse.json(
      { success: false, message: "Failed to save answer" },
      { status: 500, headers: NO_STORE },
    );
  }
}