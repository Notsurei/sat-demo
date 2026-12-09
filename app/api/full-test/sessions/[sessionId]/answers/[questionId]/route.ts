"use server";

import { NextRequest, NextResponse } from "next/server";

import { prisma } from "@/app/api/util/prisma";
import { getUserFromRequest } from "@/app/api/util/auth";
import { UnauthorizedError } from "@/app/api/util/permission";

interface RouteContext {
  params: Promise<{ sessionId: string; questionId: string }>;
}

interface AnswerRequest {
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

    const body: AnswerRequest = await request.json().catch(() => ({}));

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

    const session = await prisma.fullTestSession.findFirst({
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
            examSection: {
              select: { id: true, order: true, duration: true },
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

    if (session.status !== "IN_PROGRESS") {
      return NextResponse.json(
        { success: false, message: "This test session is not active" },
        { status: 409, headers: NO_STORE },
      );
    }

    let sectionSession = session.sections.find(
      (s) => s.examSection.order === session.currentSectionOrder,
    );

    if (!sectionSession) {
      return NextResponse.json(
        { success: false, message: "Current test section not found" },
        { status: 404, headers: NO_STORE },
      );
    }

    if (sectionSession.status === "COMPLETED") {
      return NextResponse.json(
        { success: false, message: "This section has already been completed" },
        { status: 409, headers: NO_STORE },
      );
    }

    if (sectionSession.status === "EXPIRED") {
      return NextResponse.json(
        { success: false, message: "This section has expired" },
        { status: 409, headers: NO_STORE },
      );
    }

    if (sectionSession.status === "NOT_STARTED") {
      const now = new Date();
      sectionSession = await prisma.fullTestSectionSession.update({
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
          examSection: {
            select: { id: true, order: true, duration: true },
          },
        },
      });
    }

    if (sectionSession.status !== "IN_PROGRESS") {
      return NextResponse.json(
        { success: false, message: "This section is not active" },
        { status: 409, headers: NO_STORE },
      );
    }

    const now = new Date();
    const sectionDurationSec = sectionSession.examSection.duration * 60;

    if (sectionSession.startedAt) {
      const elapsedSec = Math.floor(
        (now.getTime() - new Date(sectionSession.startedAt).getTime()) / 1000,
      );

      if (elapsedSec > sectionDurationSec + SECTION_GRACE_SEC) {
        prisma.fullTestSectionSession
          .update({
            where: { id: sectionSession.id },
            data: {
              status: "EXPIRED",
              completedAt: now,
              timeSpent: sectionDurationSec,
            },
          })
          .catch((e) => console.error("[answers] mark expired failed:", e));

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

    if (rawTimeSpent !== undefined && rawTimeSpent > sectionDurationSec) {
      console.warn(
        `[answers] timeSpent capped: raw=${rawTimeSpent} max=${sectionDurationSec} q=${questionId}`,
      );
    }

    const examQuestion = await prisma.examQuestion.findFirst({
      where: {
        examSectionId: sectionSession.examSectionId,
        questionId,
      },
      select: {
        questionId: true,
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
        {
          success: false,
          message: "Question does not belong to the current section",
        },
        { status: 400, headers: NO_STORE },
      );
    }

    const question = examQuestion.question;

    if (question.type === "MCQ") {
      if (textAnswer !== null) {
        return NextResponse.json(
          {
            success: false,
            message: "MCQ questions must use selectedOptionId",
          },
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
        { success: false, message: "Grid-in questions must use textAnswer" },
        { status: 400, headers: NO_STORE },
      );
    }

    let isCorrect: boolean | null = null;

    if (question.type === "MCQ" && selectedOptionId !== null) {
      const correctOption = await prisma.option.findFirst({
        where: { questionId: question.id, isCorrect: true },
        select: { id: true },
      });
      isCorrect = correctOption?.id === selectedOptionId;
    }

    if (question.type === "GRID_IN" && textAnswer !== null) {
      const correctAnswer =
        question.correctTextAnswer ?? question.correctAnswer;
      if (correctAnswer !== null) {
        isCorrect =
          textAnswer.toLowerCase() === correctAnswer.trim().toLowerCase();
      }
    }

    const existingAnswer = await prisma.fullTestAnswer.findUnique({
      where: {
        fullTestSectionSessionId_questionId: {
          fullTestSectionSessionId: sectionSession.id,
          questionId: question.id,
        },
      },
      select: { id: true, answeredAt: true, timeSpent: true },
    });

    const hasAnswerNow =
      selectedOptionId !== null ||
      (textAnswer !== null && textAnswer.trim() !== "");

    const nextAnsweredAt = existingAnswer?.answeredAt
      ? existingAnswer.answeredAt
      : hasAnswerNow
        ? now
        : null;

    const nextTimeSpent =
      timeSpent !== undefined
        ? Math.max(existingAnswer?.timeSpent ?? 0, timeSpent)
        : undefined;

    const answer = await prisma.fullTestAnswer.upsert({
      where: {
        fullTestSectionSessionId_questionId: {
          fullTestSectionSessionId: sectionSession.id,
          questionId: question.id,
        },
      },
      create: {
        fullTestSectionSessionId: sectionSession.id,
        questionId: question.id,
        selectedOptionId,
        textAnswer,
        isCorrect,
        isFlagged: isFlagged ?? false,
        timeSpent: timeSpent ?? 0,
        answeredAt: nextAnsweredAt,
      },
      update: {
        selectedOptionId,
        textAnswer,
        isCorrect,
        ...(isFlagged !== undefined && { isFlagged }),
        ...(nextTimeSpent !== undefined && { timeSpent: nextTimeSpent }),
        answeredAt: nextAnsweredAt,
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
      prisma.fullTestSession.update({
        where: { id: session.id },
        data: { lastActivityAt: now },
      }),
      prisma.fullTestSectionSession.update({
        where: { id: sectionSession.id },
        data: { lastActivityAt: now },
      }),
    ]);

    return NextResponse.json(
      { success: true, message: "Answer saved successfully", data: { answer } },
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
      "PUT /api/full-test/sessions/[sessionId]/answers/[questionId] error:",
      error,
    );
    return NextResponse.json(
      { success: false, message: "Failed to save answer" },
      { status: 500, headers: NO_STORE },
    );
  }
}