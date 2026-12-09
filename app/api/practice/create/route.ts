"use server";

import { NextRequest, NextResponse } from "next/server";
import { PracticeMode, Subject } from "@prisma/client";

import { prisma } from "@/app/api/util/prisma";
import { getUserFromRequest } from "@/app/api/util/auth";
import { UnauthorizedError } from "@/app/api/util/permission";

const NO_STORE = {
  "Cache-Control": "no-store, max-age=0, must-revalidate",
} as const;

const MAX_BODY_BYTES = 5_000;
const MIN_QUESTIONS = 1;
const MAX_QUESTIONS = 100;

const VALID_SUBJECTS = new Set<string>([
  Subject.SAT_MATH,
  Subject.SAT_RW,
  Subject.SAT_PRECALCULUS,
]);

const VALID_DIFFICULTIES = new Set<string>(["EASY", "MEDIUM", "HARD"]);

const rlBuckets = new Map<string, { count: number; resetAt: number }>();
const RL_LIMIT = 10;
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

function shuffle<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function asStringArray(value: unknown): string[] | null {
  if (Array.isArray(value)) {
    return value.filter(
      (v): v is string => typeof v === "string" && !!v.trim(),
    );
  }
  if (typeof value === "string" && value.trim()) {
    return [value.trim()];
  }
  return null;
}

const SAFE_QUESTION_SELECT = {
  id: true,
  externalId: true,
  prompt: true,
  passage: true,
  domain: true,
  subtopic: true,
  difficulty: true,
  type: true,
  order: true,
  options: {
    orderBy: { label: "asc" as const },
    select: {
      id: true,
      label: true,
      content: true,
    },
  },
} as const;

export async function POST(request: NextRequest) {
  try {
    const user = getUserFromRequest(request);
    const userId = user.id;

    const contentLength = Number(request.headers.get("content-length") ?? 0);
    if (contentLength > MAX_BODY_BYTES) {
      return NextResponse.json(
        { success: false, error: "Payload too large" },
        { status: 413, headers: NO_STORE },
      );
    }

    const rl = checkRateLimit(userId);
    if (!rl.ok) {
      return NextResponse.json(
        {
          success: false,
          error: "Too many practice requests. Please try again later.",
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

    const body = await request.json().catch(() => ({}));
    const { subject, domain, subtopic, questionCount = 10, mode } = body;

    const count = Number(questionCount);
    if (!Number.isInteger(count) || count < MIN_QUESTIONS) {
      return NextResponse.json(
        { success: false, error: "questionCount must be a positive integer" },
        { status: 400, headers: NO_STORE },
      );
    }
    if (count > MAX_QUESTIONS) {
      return NextResponse.json(
        {
          success: false,
          error: `questionCount cannot exceed ${MAX_QUESTIONS}`,
        },
        { status: 400, headers: NO_STORE },
      );
    }

    if (
      subject !== undefined &&
      subject !== null &&
      (typeof subject !== "string" || !VALID_SUBJECTS.has(subject))
    ) {
      return NextResponse.json(
        { success: false, error: "Invalid subject" },
        { status: 400, headers: NO_STORE },
      );
    }
    const domainList = asStringArray(domain);
    const subtopicList = asStringArray(subtopic);

    if (domain !== undefined && domain !== null && domainList === null) {
      return NextResponse.json(
        { success: false, error: "Invalid domain format" },
        { status: 400, headers: NO_STORE },
      );
    }
    if (subtopic !== undefined && subtopic !== null && subtopicList === null) {
      return NextResponse.json(
        { success: false, error: "Invalid subtopic format" },
        { status: 400, headers: NO_STORE },
      );
    }

    let validDifficultyFilter: string[] | null = null;
    let modeToSave: PracticeMode = PracticeMode.ALL_LEVEL;

    if (mode !== undefined && mode !== null) {
      if (Array.isArray(mode)) {
        if (
          !mode.every((m) => typeof m === "string" && VALID_DIFFICULTIES.has(m))
        ) {
          return NextResponse.json(
            { success: false, error: "Invalid difficulty in mode array" },
            { status: 400, headers: NO_STORE },
          );
        }
        if (mode.length > 0) {
          validDifficultyFilter = mode as string[];
          modeToSave =
            mode.length === 1
              ? (mode[0] as PracticeMode)
              : PracticeMode.ALL_LEVEL;
        }
      } else if (typeof mode === "string") {
        if (mode !== "ALL_LEVEL" && !VALID_DIFFICULTIES.has(mode)) {
          return NextResponse.json(
            { success: false, error: "Invalid mode" },
            { status: 400, headers: NO_STORE },
          );
        }
        if (mode !== "ALL_LEVEL") {
          validDifficultyFilter = [mode];
          modeToSave = mode as PracticeMode;
        }
      } else {
        return NextResponse.json(
          { success: false, error: "Invalid mode format" },
          { status: 400, headers: NO_STORE },
        );
      }
    }

    const dbUser = await prisma.user.findUnique({
      where: { id: userId },
      select: { subscriptionPlan: true },
    });
    if (!dbUser) {
      return NextResponse.json(
        { success: false, error: "User not found" },
        { status: 404, headers: NO_STORE },
      );
    }

    const where: any = {
      bankPurpose: { in: ["PRACTICE"] },
    };
    if (subject) {
      where.bankModule = { section: { subject: subject as Subject } };
    }
    if (domainList && domainList.length > 0) {
      where.domain = { in: domainList };
    }
    if (subtopicList && subtopicList.length > 0) {
      where.subtopic = { in: subtopicList };
    }
    if (validDifficultyFilter) {
      where.difficulty = { in: validDifficultyFilter };
    }

    const totalMatchingQuestions = await prisma.question.count({ where });

    if (totalMatchingQuestions === 0) {
      return NextResponse.json(
        {
          success: false,
          error: "No questions found matching the selected criteria.",
          code: "NO_QUESTIONS",
        },
        { status: 404, headers: NO_STORE },
      );
    }

    if (totalMatchingQuestions < count) {
      return NextResponse.json(
        {
          success: false,
          error: `Only ${totalMatchingQuestions} questions are available for the selected criteria.`,
          availableQuestions: totalMatchingQuestions,
          requestedQuestions: count,
          code: "NOT_ENOUGH_QUESTIONS",
        },
        { status: 400, headers: NO_STORE },
      );
    }

    let candidates = await prisma.question.findMany({
      where: {
        ...where,
        smartMemories: { none: { userId } },
      },
      select: SAFE_QUESTION_SELECT,
    });

    let smartMemoryReset = false;

    if (candidates.length < count) {
      const matchingQuestions = await prisma.question.findMany({
        where,
        select: { id: true },
      });
      const questionIds = matchingQuestions.map((q) => q.id);

      await prisma.smartMemory.deleteMany({
        where: { userId, questionId: { in: questionIds } },
      });
      smartMemoryReset = true;

      candidates = await prisma.question.findMany({
        where,
        select: SAFE_QUESTION_SELECT,
      });
    }

    const selectedQuestions = shuffle(candidates).slice(0, count);

    const practice = await prisma.$transaction(async (tx) => {
      const created = await tx.practice.create({
        data: {
          userId,
          subject: subject as Subject,
          domain:
            domainList && domainList.length > 0 ? domainList.join(",") : null,
          subtopic:
            subtopicList && subtopicList.length > 0
              ? subtopicList.join(",")
              : null,
          totalQuestions: selectedQuestions.length,
          mode: modeToSave,
        },
      });

      await tx.practiceAnswer.createMany({
        data: selectedQuestions.map((q) => ({
          practiceId: created.id,
          questionId: q.id,
          isCorrect: null,
          timeSpent: 0,
        })),
        skipDuplicates: true,
      });

      await tx.smartMemory.createMany({
        data: selectedQuestions.map((q) => ({
          userId,
          questionId: q.id,
        })),
        skipDuplicates: true,
      });

      return created;
    });

    if (dbUser.subscriptionPlan === "FREE") {
      const allPractices = await prisma.practice.findMany({
        where: { userId },
        orderBy: { startedAt: "desc" },
        select: { id: true },
      });
      if (allPractices.length > 5) {
        const toDelete = allPractices.slice(5).map((p) => p.id);
        await prisma.practice.deleteMany({
          where: { id: { in: toDelete } },
        });
      }
    }

    return NextResponse.json(
      {
        success: true,
        practiceId: practice.id,
        totalQuestions: selectedQuestions.length,
        questions: selectedQuestions,
        smartMemoryReset,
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
    console.error("Create practice error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to create practice" },
      { status: 500, headers: NO_STORE },
    );
  }
}