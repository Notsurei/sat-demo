'use server';
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "../../../util/prisma";
import { getUserFromRequest } from "@/app/api/util/auth";
import { UnauthorizedError } from "@/app/api/util/permission";

interface RouteContext {
  params: Promise<{ examId: string }>;
}

const NO_STORE = {
  "Cache-Control": "no-store, max-age=0, must-revalidate",
} as const;

const STALE_SESSION_MS = 30 * 60_000; 

const MAX_TX_RETRIES = 3;
const RETRY_DELAY_MS = 80;

function getPrismaErrorCode(error: unknown): string | null {
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string"
  ) {
    return error.code;
  }
  return null;
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const user = getUserFromRequest(request);
    const userId = user.id;

    const { examId } = await context.params;
    if (!examId || !/^c[a-z0-9]{24}$/i.test(examId)) {
      return NextResponse.json(
        { success: false, message: "Invalid exam ID" },
        { status: 400, headers: NO_STORE },
      );
    }

    const dbUser = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true },
    });
    if (!dbUser) {
      return NextResponse.json(
        { success: false, message: "User not found" },
        { status: 401, headers: NO_STORE },
      );
    }

    const exam = await prisma.exam.findUnique({
      where: { id: examId },
      select: {
        id: true,
        title: true,
        duration: true,
        totalQuestions: true,
        sections: {
          orderBy: { order: "asc" },
          select: {
            id: true,
            subject: true,
            title: true,
            order: true,
            duration: true,
            breakAfter: true,
          },
        },
      },
    });

    if (!exam) {
      return NextResponse.json(
        { success: false, message: "Exam not found" },
        { status: 404, headers: NO_STORE },
      );
    }

    if (exam.sections.length === 0) {
      return NextResponse.json(
        { success: false, message: "This exam has no sections" },
        { status: 400, headers: NO_STORE },
      );
    }

    const firstSection = exam.sections[0];
    if (!firstSection) {
      return NextResponse.json(
        { success: false, message: "Exam configuration is invalid" },
        { status: 400, headers: NO_STORE },
      );
    }

    if (
      exam.sections.some(
        (s) => !Number.isFinite(s.duration) || s.duration <= 0,
      )
    ) {
      console.error("[start] Invalid section duration:", exam.id);
      return NextResponse.json(
        { success: false, message: "Exam configuration is invalid" },
        { status: 400, headers: NO_STORE },
      );
    }

    if (
      !Number.isFinite(exam.totalQuestions) ||
      exam.totalQuestions <= 0
    ) {
      return NextResponse.json(
        { success: false, message: "Exam configuration is invalid" },
        { status: 400, headers: NO_STORE },
      );
    }

    const now = new Date();

    let result:
      | { created: true; sessionId: string; status: string; currentSectionOrder: number }
      | { created: false; sessionId: string; status: string; currentSectionOrder: number }
      | null = null;

    for (let attempt = 0; attempt < MAX_TX_RETRIES; attempt++) {
      try {
        result = await prisma.$transaction(
          async (tx) => {
            const existing = await tx.fullTestSession.findFirst({
              where: {
                userId: user.id,
                examId: exam.id,
                status: { in: ["IN_PROGRESS", "BREAK"] },
              },
              select: {
                id: true,
                status: true,
                currentSectionOrder: true,
                lastActivityAt: true,
              },
            });

            if (existing) {
              const ageMs =
                now.getTime() - new Date(existing.lastActivityAt).getTime();
              const isStale = ageMs > STALE_SESSION_MS;

              if (isStale) {
                await tx.fullTestSession.update({
                  where: { id: existing.id },
                  data: {
                    status: "EXPIRED",
                    completedAt: now,
                  },
                });
                console.info("[start] auto-abandoned stale session", {
                  sessionId: existing.id,
                  userId: user.id,
                  examId: exam.id,
                  ageMinutes: Math.floor(ageMs / 60_000),
                });
              } else {
                return {
                  created: false as const,
                  sessionId: existing.id,
                  status: existing.status,
                  currentSectionOrder: existing.currentSectionOrder,
                };
              }
            }

            const newSession = await tx.fullTestSession.create({
              data: {
                userId: user.id,
                examId: exam.id,
                status: "IN_PROGRESS",
                currentSectionOrder: firstSection.order,
                startedAt: now,
                lastActivityAt: now,
              },
              select: {
                id: true,
                status: true,
                currentSectionOrder: true,
              },
            });

            await tx.fullTestSectionSession.createMany({
              data: exam.sections.map((section, idx) => ({
                fullTestSessionId: newSession.id,
                examSectionId: section.id,
                status: idx === 0 ? "IN_PROGRESS" : "NOT_STARTED",
                startedAt: idx === 0 ? now : null,
                timeSpent: 0,
                remainingTime: section.duration * 60,
                lastActivityAt: now,
              })),
            });

            return {
              created: true as const,
              sessionId: newSession.id,
              status: newSession.status,
              currentSectionOrder: newSession.currentSectionOrder,
            };
          },
          { isolationLevel: "Serializable" },
        );

        break; // transaction thành công → thoát retry loop
      } catch (err) {
        const code = getPrismaErrorCode(err);

        /* P2034 = serialization conflict → retry (transient) */
        if (code === "P2034" && attempt < MAX_TX_RETRIES - 1) {
          console.warn(
            `[start] P2034 conflict, retry ${attempt + 1}/${MAX_TX_RETRIES}`,
          );
          await sleep(RETRY_DELAY_MS * (attempt + 1));
          continue;
        }

        /* P2002 = unique constraint (nếu bạn thêm unique index sau này) */
        if (code === "P2002") {
          return NextResponse.json(
            {
              success: false,
              code: "ACTIVE_SESSION_CONFLICT",
              message: "You already have an active full test session",
            },
            { status: 409, headers: NO_STORE },
          );
        }

        /* P2034 hết retry → coi như conflict thật, trả 409 */
        if (code === "P2034") {
          return NextResponse.json(
            {
              success: false,
              code: "CONCURRENT_REQUEST",
              message: "Please retry in a moment.",
            },
            { status: 409, headers: NO_STORE },
          );
        }

        throw err;
      }
    }

    if (!result) {
      return NextResponse.json(
        { success: false, message: "Failed to start full test" },
        { status: 500, headers: NO_STORE },
      );
    }

    /* 5. Session đã active → 409 + data để frontend redirect */
    if (!result.created) {
      return NextResponse.json(
        {
          success: false,
          message:
            result.status === "BREAK"
              ? "You have a session on break. Please finish the break first."
              : "You already have an active full test session",
          data: {
            sessionId: result.sessionId,
            status: result.status,
            currentSectionOrder: result.currentSectionOrder,
          },
        },
        { status: 409, headers: NO_STORE },
      );
    }

    /* 6. Trả thành công */
    return NextResponse.json(
      {
        success: true,
        message: "Full test started successfully",
        data: {
          sessionId: result.sessionId,
          examId: exam.id,
          status: result.status,
          currentSectionOrder: result.currentSectionOrder,
          startedAt: now,
          exam: {
            id: exam.id,
            title: exam.title,
            duration: exam.duration,
            totalQuestions: exam.totalQuestions,
          },
          currentSection: {
            id: firstSection.id,
            subject: firstSection.subject,
            title: firstSection.title,
            order: firstSection.order,
            duration: firstSection.duration,
            durationSeconds: firstSection.duration * 60,
            breakAfter: firstSection.breakAfter,
          },
        },
      },
      { status: 201, headers: NO_STORE },
    );
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return NextResponse.json(
        { success: false, message: "Unauthorized" },
        { status: 401, headers: NO_STORE },
      );
    }
    console.error("POST /api/full-test/[examId]/start error:", error);
    return NextResponse.json(
      { success: false, message: "Failed to start full test" },
      { status: 500, headers: NO_STORE },
    );
  }
}