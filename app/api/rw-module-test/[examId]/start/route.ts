"use server";

import { NextRequest, NextResponse } from "next/server";
import { Subject } from "@prisma/client";

import { prisma } from "@/app/api/util/prisma";
import {
  getRwTestLimit,
  isRwTestUnlimited,
  type PlanType,
} from "@/app/api/util/plan-limit";
import { resolveUserSubscription } from "@/app/api/util/subscription";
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

function getMonthStart(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
}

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

    const sub = await resolveUserSubscription(userId);
    const plan = sub.plan as PlanType;
    const limit = getRwTestLimit(plan);
    const unlimited = isRwTestUnlimited(plan);

    if (!unlimited) {
      const used = await prisma.rwModuleSession.count({
        where: {
          userId,
          status: { in: ["IN_PROGRESS", "COMPLETED"] },
          createdAt: { gte: getMonthStart() },
        },
      });
      if (used >= limit) {
        return NextResponse.json(
          {
            success: false,
            code: "QUOTA_EXCEEDED",
            error: `You've reached your limit (${limit} RW tests this month).`,
            data: { plan, limit, used, remaining: 0 },
          },
          { status: 403, headers: NO_STORE },
        );
      }
    }

    const exam = await prisma.exam.findUnique({
      where: { id: examId },
      select: {
        id: true,
        title: true,
        duration: true,
        totalQuestions: true,
        sections: {
          where: { subject: Subject.SAT_RW },
          orderBy: { moduleNumber: "asc" },
          select: {
            id: true,
            subject: true,
            title: true,
            order: true,
            duration: true,
            moduleNumber: true,
            variant: true,
            _count: { select: { questions: true } },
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

    if (exam.sections.length !== 2) {
      return NextResponse.json(
        {
          success: false,
          message: `Expected 2 RW sections (M1+M2), got ${exam.sections.length}`,
        },
        { status: 400, headers: NO_STORE },
      );
    }

    const m1 = exam.sections[0];
    if (!m1) {
      return NextResponse.json(
        { success: false, message: "Exam configuration is invalid" },
        { status: 400, headers: NO_STORE },
      );
    }

    if (m1._count.questions === 0) {
      return NextResponse.json(
        { success: false, message: "Module 1 has no questions" },
        { status: 400, headers: NO_STORE },
      );
    }

    if (
      exam.sections.some((s) => !Number.isFinite(s.duration) || s.duration <= 0)
    ) {
      console.error("[RwStart] Invalid section duration:", exam.id);
      return NextResponse.json(
        { success: false, message: "Exam configuration is invalid" },
        { status: 400, headers: NO_STORE },
      );
    }

    const now = new Date();
    let result:
      | {
          created: true;
          sessionId: string;
          status: string;
          currentSectionOrder: number;
        }
      | {
          created: false;
          sessionId: string;
          status: string;
          currentSectionOrder: number;
        }
      | null = null;

    for (let attempt = 0; attempt < MAX_TX_RETRIES; attempt++) {
      try {
        result = await prisma.$transaction(
          async (tx) => {
            const existing = await tx.rwModuleSession.findFirst({
              where: {
                userId,
                examId: exam.id,
                status: "IN_PROGRESS",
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
                /* Mark COMPLETED — tương thích enum; session cũ không block user */
                await tx.rwModuleSession.update({
                  where: { id: existing.id },
                  data: { status: "COMPLETED", completedAt: now },
                });
                console.info("[RwStart] auto-closed stale session", {
                  sessionId: existing.id,
                  userId,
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

            const newSession = await tx.rwModuleSession.create({
              data: {
                userId,
                examId: exam.id,
                status: "IN_PROGRESS",
                currentSectionOrder: m1.order,
                startedAt: now,
                lastActivityAt: now,
              },
              select: {
                id: true,
                status: true,
                currentSectionOrder: true,
              },
            });

            await tx.rwModuleSectionSession.createMany({
              data: exam.sections.map((s, idx) => ({
                rwModuleSessionId: newSession.id,
                examSectionId: s.id,
                status: idx === 0 ? "IN_PROGRESS" : "NOT_STARTED",
                startedAt: idx === 0 ? now : null,
                timeSpent: 0,
                remainingTime: s.duration * 60,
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

        break;
      } catch (err) {
        const code = getPrismaErrorCode(err);

        if (code === "P2034" && attempt < MAX_TX_RETRIES - 1) {
          console.warn(
            `[RwStart] P2034 conflict, retry ${attempt + 1}/${MAX_TX_RETRIES}`,
          );
          await sleep(RETRY_DELAY_MS * (attempt + 1));
          continue;
        }

        if (code === "P2002") {
          return NextResponse.json(
            {
              success: false,
              code: "ACTIVE_SESSION_CONFLICT",
              message: "You already have an active RW test session",
            },
            { status: 409, headers: NO_STORE },
          );
        }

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
        { success: false, message: "Failed to start RW test" },
        { status: 500, headers: NO_STORE },
      );
    }

    /* 7. Session đã active → 409 */
    if (!result.created) {
      return NextResponse.json(
        {
          success: false,
          message: "You already have an active RW test",
          code: "ACTIVE_SESSION_EXISTS",
          data: {
            sessionId: result.sessionId,
            status: result.status,
            currentSectionOrder: result.currentSectionOrder,
          },
        },
        { status: 409, headers: NO_STORE },
      );
    }

    const examQuestions = await prisma.examQuestion.findMany({
      where: { examSectionId: m1.id },
      orderBy: { order: "asc" },
      select: {
        questionId: true,
        order: true,
        question: {
          select: {
            id: true,
            prompt: true,
            passage: true,
            type: true,
            difficulty: true,
            domain: true,
            subtopic: true,
            options: {
              orderBy: { label: "asc" },
              select: { id: true, label: true, content: true },
            },
          },
        },
      },
    });

    return NextResponse.json(
      {
        success: true,
        data: {
          sessionId: result.sessionId,
          examId: exam.id,
          status: result.status,
          currentSectionOrder: m1.order,
          startedAt: now,
          exam: {
            id: exam.id,
            title: exam.title,
            duration: exam.duration,
            totalQuestions: exam.totalQuestions,
          },
          currentSection: {
            id: m1.id,
            moduleNumber: m1.moduleNumber,
            subject: m1.subject,
            title: m1.title,
            order: m1.order,
            duration: m1.duration,
            durationSeconds: m1.duration * 60,
          },
          questions: examQuestions.map((eq) => ({
            questionId: eq.questionId,
            order: eq.order,
            prompt: eq.question.prompt,
            passage: eq.question.passage,
            type: eq.question.type,
            difficulty: eq.question.difficulty,
            domain: eq.question.domain,
            subtopic: eq.question.subtopic,
            options: eq.question.options,
          })),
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
    console.error("[RwStart] Error:", error);
    return NextResponse.json(
      { success: false, message: "Failed to start RW test" },
      { status: 500, headers: NO_STORE },
    );
  }
}
