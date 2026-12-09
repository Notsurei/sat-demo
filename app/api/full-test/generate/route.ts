"use server";

import { NextRequest, NextResponse } from "next/server";
import { Subject } from "@prisma/client";

import { prisma } from "@/app/api/util/prisma";
import {
  getFullTestLimit,
  isFullTestUnlimited,
  type PlanType,
} from "@/app/api/util/plan-limit";
import { resolveUserSubscription } from "@/app/api/util/subscription";
import { getUserFromRequest } from "@/app/api/util/auth";
import { UnauthorizedError } from "@/app/api/util/permission";

const NO_STORE = {
  "Cache-Control": "no-store, max-age=0, must-revalidate",
} as const;

const SAT_CONFIG = {
  RW: {
    moduleCount: 2,
    questionsPerModule: 27,
    duration: 32,
    blueprint: {
      "craft and structure": 7,
      "information and ideas": 7,
      "standard english conventions": 7,
      "expression of ideas": 6,
    },
    displayOrder: [
      "craft and structure",
      "information and ideas",
      "standard english conventions",
      "expression of ideas",
    ],
  },
  MATH: {
    moduleCount: 2,
    questionsPerModule: 22,
    duration: 35,
    blueprint: {
      algebra: 6,
      "advanced math": 6,
      "problem solving and data analysis": 5,
      geometry: 5,
    },
    displayOrder: null,
  },
  BREAK_DURATION: 10,
} as const;

const MAX_PER_SUBTOPIC = 2;
const MAX_TITLE_LEN = 200;

const genBuckets = new Map<string, { count: number; resetAt: number }>();
const GEN_LIMIT = 3;
const GEN_WINDOW_MS = 10 * 60_000;

function checkGenLimit(userId: string) {
  const now = Date.now();
  const bucket = genBuckets.get(userId);
  if (!bucket || bucket.resetAt <= now) {
    genBuckets.set(userId, { count: 1, resetAt: now + GEN_WINDOW_MS });
    return { ok: true as const };
  }
  if (bucket.count >= GEN_LIMIT) {
    return {
      ok: false as const,
      retryAfterSec: Math.ceil((bucket.resetAt - now) / 1000),
    };
  }
  bucket.count++;
  return { ok: true as const };
}

interface QuestionStub {
  id: string;
  difficulty: string;
  domain: string | null;
  subtopic: string | null;
}

function getMonthStart(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
}

function shuffle<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

const normalizeDomain = (v: string | null | undefined) =>
  (v || "").trim().toLowerCase();
const normalizeSubtopic = (v: string | null | undefined) =>
  (v || "default").trim().toLowerCase();
const diffWeight = (d: string | null | undefined) => {
  const s = (d || "medium").trim().toLowerCase();
  return s === "easy" ? 1 : s === "hard" ? 3 : 2;
};

function interleaveByDifficulty(qs: QuestionStub[]): QuestionStub[] {
  const easy = shuffle(qs.filter((q) => q.difficulty === "EASY"));
  const medium = shuffle(qs.filter((q) => q.difficulty === "MEDIUM"));
  const hard = shuffle(qs.filter((q) => q.difficulty === "HARD"));
  const other = shuffle(
    qs.filter((q) => !["EASY", "MEDIUM", "HARD"].includes(q.difficulty)),
  );
  const result: QuestionStub[] = [];
  while (easy.length || medium.length || hard.length || other.length) {
    if (easy.length) result.push(easy.shift()!);
    if (medium.length) result.push(medium.shift()!);
    if (hard.length) result.push(hard.shift()!);
    if (other.length) result.push(other.shift()!);
  }
  return result;
}

function selectByBlueprint(
  pool: QuestionStub[],
  blueprint: Record<string, number>,
  targetCount: number,
  balanceDifficulty = false,
): QuestionStub[] {
  const subtopicCounts: Record<string, number> = {};
  const selected: QuestionStub[] = [];

  for (const [dom, targetPerDom] of Object.entries(blueprint)) {
    const domQs = shuffle(
      pool.filter((q) => normalizeDomain(q.domain) === dom),
    );
    const ordered = balanceDifficulty ? interleaveByDifficulty(domQs) : domQs;

    let addedFromDom = 0;
    for (const q of ordered) {
      if (addedFromDom >= targetPerDom) break;
      const sub = normalizeSubtopic(q.subtopic);
      if (!subtopicCounts[sub]) subtopicCounts[sub] = 0;
      if (
        subtopicCounts[sub] < MAX_PER_SUBTOPIC ||
        domQs.length <= targetPerDom
      ) {
        selected.push(q);
        subtopicCounts[sub]++;
        addedFromDom++;
      }
    }
  }

  if (selected.length < targetCount) {
    const usedIds = new Set(selected.map((q) => q.id));
    const leftovers = shuffle(pool.filter((q) => !usedIds.has(q.id)));
    while (selected.length < targetCount && leftovers.length > 0) {
      selected.push(leftovers.shift()!);
    }
  }
  return selected.slice(0, targetCount);
}

function sortForDisplay(
  questions: QuestionStub[],
  subject: "RW" | "MATH",
): QuestionStub[] {
  const arr = [...questions];
  if (subject === "RW") {
    const order = SAT_CONFIG.RW.displayOrder as readonly string[];
    arr.sort((a, b) => {
      let idxA = order.indexOf(normalizeDomain(a.domain));
      let idxB = order.indexOf(normalizeDomain(b.domain));
      if (idxA === -1) idxA = 99;
      if (idxB === -1) idxB = 99;
      if (idxA !== idxB) return idxA - idxB;
      return diffWeight(a.difficulty) - diffWeight(b.difficulty);
    });
  } else {
    arr.sort((a, b) => diffWeight(a.difficulty) - diffWeight(b.difficulty));
  }
  return arr;
}

function buildModule(
  pool: QuestionStub[],
  subject: "RW" | "MATH",
  targetCount: number,
): QuestionStub[] {
  const blueprint = SAT_CONFIG[subject].blueprint as Record<string, number>;
  return sortForDisplay(
    selectByBlueprint(pool, blueprint, targetCount, true),
    subject,
  );
}

export async function POST(request: NextRequest) {
  try {
    const user = getUserFromRequest(request);
    const userId = user.id;

    const rl = checkGenLimit(userId);
    if (!rl.ok) {
      return NextResponse.json(
        {
          success: false,
          code: "RATE_LIMITED",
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

    const body = await request.json().catch(() => ({}));
    const rawTitle = typeof body.title === "string" ? body.title.trim() : "";
    const title = rawTitle
      ? rawTitle.slice(0, MAX_TITLE_LEN)
      : `SAT Full Test ${Date.now()}`;

    const sub = await resolveUserSubscription(userId);
    const plan = sub.plan as PlanType;
    const limit = getFullTestLimit(plan);
    const unlimited = isFullTestUnlimited(plan);

    if (!unlimited) {
      const used = await prisma.fullTestSession.count({
        where: {
          userId,
          status: { in: ["IN_PROGRESS", "BREAK", "COMPLETED"] },
          createdAt: { gte: getMonthStart() },
        },
      });
      if (used >= limit) {
        return NextResponse.json(
          {
            success: false,
            code: "QUOTA_EXCEEDED",
            error:
              plan === "FREE"
                ? "Full test is not available on your plan. Please upgrade."
                : `You've reached your limit (${limit} attempts this month).`,
            data: { plan, limit, used, remaining: 0 },
          },
          { status: 403, headers: NO_STORE },
        );
      }
    }

    const [rwPool, mathPool] = await Promise.all([
      prisma.question.findMany({
        where: {
          bankPurpose: { in: ["FULL_TEST", "MIXED"] },
          bankModule: { section: { subject: Subject.SAT_RW } },
        },
        select: { id: true, difficulty: true, domain: true, subtopic: true },
      }),
      prisma.question.findMany({
        where: {
          bankPurpose: { in: ["FULL_TEST", "MIXED"] },
          bankModule: { section: { subject: Subject.SAT_MATH } },
        },
        select: { id: true, difficulty: true, domain: true, subtopic: true },
      }),
    ]);

    const RW_REQUIRED = SAT_CONFIG.RW.questionsPerModule * 2;
    const MATH_REQUIRED = SAT_CONFIG.MATH.questionsPerModule * 2;

    if (rwPool.length < RW_REQUIRED || mathPool.length < MATH_REQUIRED) {
      console.error("[GenerateFullTest] Not enough questions", {
        rw: { required: RW_REQUIRED, available: rwPool.length },
        math: { required: MATH_REQUIRED, available: mathPool.length },
      });
      return NextResponse.json(
        {
          success: false,
          code: "BANK_UNAVAILABLE",
          error: "Test bank is being updated. Please try again later.",
        },
        { status: 503, headers: NO_STORE },
      );
    }

    const rwM1 = buildModule(rwPool, "RW", SAT_CONFIG.RW.questionsPerModule);
    const mathM1 = buildModule(
      mathPool,
      "MATH",
      SAT_CONFIG.MATH.questionsPerModule,
    );

    const TOTAL_QUESTIONS =
      SAT_CONFIG.RW.questionsPerModule * SAT_CONFIG.RW.moduleCount +
      SAT_CONFIG.MATH.questionsPerModule * SAT_CONFIG.MATH.moduleCount;

    const TOTAL_DURATION =
      SAT_CONFIG.RW.duration * SAT_CONFIG.RW.moduleCount +
      SAT_CONFIG.BREAK_DURATION +
      SAT_CONFIG.MATH.duration * SAT_CONFIG.MATH.moduleCount;

    const exam = await prisma.$transaction(
      async (tx) =>
        tx.exam.create({
          data: {
            title,
            description: "Generated Digital SAT full test (adaptive)",
            version: "SAT26-ADAPTIVE",
            duration: TOTAL_DURATION,
            totalQuestions: TOTAL_QUESTIONS,
            sections: {
              create: [
                {
                  subject: Subject.SAT_RW,
                  title: "Reading and Writing — Module 1",
                  order: 1,
                  duration: SAT_CONFIG.RW.duration,
                  breakAfter: null,
                  moduleNumber: 1,
                  variant: null,
                  questions: {
                    create: rwM1.map((q, i) => ({
                      questionId: q.id,
                      order: i + 1,
                    })),
                  },
                },
                {
                  subject: Subject.SAT_RW,
                  title: "Reading and Writing — Module 2",
                  order: 2,
                  duration: SAT_CONFIG.RW.duration,
                  breakAfter: SAT_CONFIG.BREAK_DURATION,
                  moduleNumber: 2,
                  variant: null,
                  questions: { create: [] },
                },
                {
                  subject: Subject.SAT_MATH,
                  title: "Math — Module 1",
                  order: 3,
                  duration: SAT_CONFIG.MATH.duration,
                  breakAfter: null,
                  moduleNumber: 1,
                  variant: null,
                  questions: {
                    create: mathM1.map((q, i) => ({
                      questionId: q.id,
                      order: i + 1,
                    })),
                  },
                },
                {
                  subject: Subject.SAT_MATH,
                  title: "Math — Module 2",
                  order: 4,
                  duration: SAT_CONFIG.MATH.duration,
                  breakAfter: null,
                  moduleNumber: 2,
                  variant: null,
                  questions: { create: [] },
                },
              ],
            },
          },
          include: { sections: { orderBy: { order: "asc" } } },
        }),
      { maxWait: 10_000, timeout: 15_000 },
    );

    const sectionsPayload = exam.sections.map((s) => ({
      id: s.id,
      subject: s.subject,
      title: s.title,
      order: s.order,
      duration: s.duration,
      breakAfter: s.breakAfter,
      moduleNumber: s.moduleNumber,
      variant: s.variant,
      questionCount:
        s.subject === Subject.SAT_RW
          ? SAT_CONFIG.RW.questionsPerModule
          : SAT_CONFIG.MATH.questionsPerModule,
    }));

    return NextResponse.json(
      {
        success: true,
        examId: exam.id,
        data: {
          examId: exam.id,
          title: exam.title,
          totalQuestions: exam.totalQuestions,
          duration: exam.duration,
          sections: sectionsPayload,
        },
      },
      { status: 201, headers: NO_STORE },
    );
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return NextResponse.json(
        { success: false, error: "Unauthorized" },
        { status: 401, headers: NO_STORE },
      );
    }
    console.error("[GenerateFullTest] Error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to generate test. Please try again." },
      { status: 500, headers: NO_STORE },
    );
  }
}
