"use server";

import { NextRequest, NextResponse } from "next/server";
import { Prisma, Subject } from "@prisma/client";

import { prisma } from "@/app/api/util/prisma";
import { getUserFromRequest } from "@/app/api/util/auth";
import { UnauthorizedError } from "@/app/api/util/permission";

interface RouteContext {
  params: Promise<{ sessionId: string }>;
}

const NO_STORE = {
  "Cache-Control": "no-store, max-age=0, must-revalidate",
} as const;

const ADAPTIVE_CONFIG = {
  questionsPerModule: 22,
  weightedThreshold: 0.58,
  maxPerSubtopic: 2,
  blueprint: {
    algebra: 6,
    "advanced math": 6,
    "problem solving and data analysis": 5,
    geometry: 5,
  } as Record<string, number>,
} as const;

const SAT_MATH_MAX_RAW = 44;

const MATH_SCALE_HARD: ReadonlyArray<readonly [number, number]> = [
  [0, 200],
  [2, 230],
  [4, 260],
  [6, 290],
  [8, 320],
  [10, 350],
  [12, 380],
  [14, 410],
  [16, 440],
  [18, 470],
  [20, 500],
  [22, 530],
  [24, 560],
  [26, 590],
  [28, 620],
  [30, 650],
  [32, 680],
  [34, 710],
  [36, 740],
  [38, 760],
  [40, 780],
  [42, 790],
  [43, 795],
  [44, 800],
];

const MATH_SCALE_EASY: ReadonlyArray<readonly [number, number]> = [
  [0, 200],
  [2, 220],
  [4, 240],
  [6, 260],
  [8, 280],
  [10, 300],
  [12, 325],
  [14, 350],
  [16, 375],
  [18, 400],
  [20, 420],
  [22, 445],
  [24, 465],
  [26, 480],
  [28, 500],
  [30, 515],
  [32, 530],
  [34, 545],
  [36, 560],
  [38, 575],
  [40, 590],
  [42, 610],
  [44, 630],
];

type AdaptiveResult = {
  variant: "EASY" | "HARD";
  weightedPct: number;
  filledCount: number;
};

type NextSectionPayload = {
  id: string;
  sectionSessionId: string;
  examSectionId: string;
  moduleNumber: number;
  title: string;
  order: number;
  duration: number;
  durationSeconds: number;
  variant: string | null;
  questionCount: number;
};

interface TxResult {
  adaptive: AdaptiveResult | null;
  nextSectionPayload: NextSectionPayload | null;
  isLastModule: boolean;
}

function diffWeight(d: string | null | undefined): number {
  const s = (d || "medium").toLowerCase();
  if (s === "easy") return 1;
  if (s === "hard") return 3;
  return 2;
}

function nDom(v: string | null | undefined) {
  return (v || "").toLowerCase().trim();
}

function nSub(v: string | null | undefined) {
  return (v || "default").toLowerCase().trim();
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function rawToScaled(
  raw: number,
  table: ReadonlyArray<readonly [number, number]>,
): number {
  if (raw <= table[0][0]) return table[0][1];
  const last = table[table.length - 1];
  if (raw >= last[0]) return last[1];
  for (let i = 1; i < table.length; i++) {
    if (raw <= table[i][0]) {
      const [x0, y0] = table[i - 1];
      const [x1, y1] = table[i];
      return Math.round(y0 + ((raw - x0) / (x1 - x0)) * (y1 - y0));
    }
  }
  return last[1];
}

function computeScaled(c: number, t: number, h: boolean): number {
  if (t === 0) return 200;
  const n = Math.round((c / t) * SAT_MATH_MAX_RAW);
  const s = rawToScaled(n, h ? MATH_SCALE_HARD : MATH_SCALE_EASY);
  return Math.round(Math.max(200, Math.min(800, s)) / 10) * 10;
}

interface Stub {
  id: string;
  difficulty: string;
  domain: string | null;
  subtopic: string | null;
}

function selectByBlueprint(
  pool: Stub[],
  blueprint: Record<string, number>,
  targetCount: number,
): Stub[] {
  const subCounts: Record<string, number> = {};
  const selected: Stub[] = [];

  for (const [dom, targetPerDom] of Object.entries(blueprint)) {
    const domQs = shuffle(pool.filter((q) => nDom(q.domain) === dom));
    let added = 0;
    for (const q of domQs) {
      if (added >= targetPerDom) break;
      const sub = nSub(q.subtopic);
      if (!subCounts[sub]) subCounts[sub] = 0;
      if (
        subCounts[sub] < ADAPTIVE_CONFIG.maxPerSubtopic ||
        domQs.length <= targetPerDom
      ) {
        selected.push(q);
        subCounts[sub]++;
        added++;
      }
    }
  }

  if (selected.length < targetCount) {
    const used = new Set(selected.map((q) => q.id));
    const left = shuffle(pool.filter((q) => !used.has(q.id)));
    while (selected.length < targetCount && left.length > 0) {
      selected.push(left.shift()!);
    }
  }

  return selected.slice(0, targetCount);
}

async function fillAdaptiveM2Tx(params: {
  tx: Prisma.TransactionClient;
  examSectionId: string;
  variant: "EASY" | "HARD";
  usedQuestionIds: string[];
}): Promise<number> {
  const { tx, examSectionId, variant, usedQuestionIds } = params;
  const target = ADAPTIVE_CONFIG.questionsPerModule;

  const allowed: Array<"EASY" | "MEDIUM" | "HARD"> =
    variant === "HARD" ? ["MEDIUM", "HARD"] : ["EASY", "MEDIUM"];

  const rawPool = await tx.question.findMany({
    where: {
      bankPurpose: { in: ["FULL_TEST", "MIXED"] },
      bankModule: { section: { subject: Subject.SAT_MATH } },
      id: { notIn: usedQuestionIds },
      difficulty: { in: allowed },
    },
    select: { id: true, difficulty: true, domain: true, subtopic: true },
  });

  const pool: Stub[] = rawPool.map((q) => ({
    id: q.id,
    difficulty: (q.difficulty ?? "").trim().toUpperCase(),
    domain: q.domain,
    subtopic: q.subtopic,
  }));

  if (pool.length === 0) {
    throw new Error(`[Math Adaptive] Empty pool for ${variant}`);
  }

  const primary = pool.filter(
    (q) => q.difficulty === (variant === "HARD" ? "HARD" : "EASY"),
  );

  let selected = selectByBlueprint(primary, ADAPTIVE_CONFIG.blueprint, target);

  if (selected.length < target) {
    const used = new Set(selected.map((q) => q.id));
    const fallback = shuffle(pool.filter((q) => !used.has(q.id)));
    const extra = selectByBlueprint(
      fallback,
      ADAPTIVE_CONFIG.blueprint,
      target - selected.length,
    );
    const seen = new Set(selected.map((q) => q.id));
    for (const q of extra) {
      if (selected.length >= target) break;
      if (seen.has(q.id)) continue;
      selected.push(q);
      seen.add(q.id);
    }
  }

  selected.sort((a, b) => diffWeight(a.difficulty) - diffWeight(b.difficulty));

  await tx.examQuestion.deleteMany({ where: { examSectionId } });
  if (selected.length > 0) {
    await tx.examQuestion.createMany({
      data: selected.map((q, i) => ({
        examSectionId,
        questionId: q.id,
        order: i + 1,
      })),
    });
  }
  await tx.examSection.update({
    where: { id: examSectionId },
    data: { variant },
  });

  return selected.length;
}

export async function POST(request: NextRequest, context: RouteContext) {
  const t0 = performance.now();

  try {
    const user = getUserFromRequest(request);
    const userId = user.id;

    const { sessionId } = await context.params;
    if (!sessionId) {
      return NextResponse.json(
        { success: false, message: "Session ID required" },
        { status: 400, headers: NO_STORE },
      );
    }

    const body = await request.json().catch(() => ({}));
    const clientTimeSpent =
      typeof body.timeSpent === "number" && body.timeSpent >= 0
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
            status: true,
            examSection: {
              select: { id: true, order: true, moduleNumber: true },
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
        { success: false, message: "Session not active" },
        { status: 409, headers: NO_STORE },
      );
    }

    const current = session.sections.find(
      (s) => s.examSection.order === session.currentSectionOrder,
    );

    if (!current) {
      return NextResponse.json(
        { success: false, message: "Current section not found" },
        { status: 404, headers: NO_STORE },
      );
    }

    if (current.status === "COMPLETED") {
      return NextResponse.json(
        {
          success: true,
          message: "Section already submitted",
          data: {
            sessionId: session.id,
            examSectionId: current.examSection.id,
            alreadySubmitted: true,
          },
        },
        { status: 200, headers: NO_STORE },
      );
    }

    const t1 = performance.now();
    // console.log(`[MathSubmit] load session: ${(t1 - t0).toFixed(0)}ms`);

    const sectionSession = await prisma.mathModuleSectionSession.findUnique({
      where: { id: current.id },
      select: {
        id: true,
        startedAt: true,
        examSectionId: true,
        examSection: {
          select: {
            id: true,
            title: true,
            order: true,
            duration: true,
            moduleNumber: true,
            variant: true,
            questions: {
              orderBy: { order: "asc" },
              select: {
                questionId: true,
                question: {
                  select: {
                    id: true,
                    type: true,
                    difficulty: true,
                    correctAnswer: true,
                    correctTextAnswer: true,
                    options: {
                      select: { id: true, isCorrect: true },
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
          },
        },
      },
    });

    if (!sectionSession) {
      return NextResponse.json(
        { success: false, message: "Section data not found" },
        { status: 404, headers: NO_STORE },
      );
    }

    const t2 = performance.now();
    // console.log(`[MathSubmit] load section: ${(t2 - t1).toFixed(0)}ms`);

    const examQuestions = sectionSession.examSection.questions;
    const totalQuestions = examQuestions.length;

    const answerByQid = new Map(
      sectionSession.answers.map((a) => [a.questionId, a]),
    );

    let answered = 0;
    let correct = 0;
    let earnedWeight = 0;
    let totalWeight = 0;

    const correctIds: string[] = [];
    const incorrectIds: string[] = [];

    for (const eq of examQuestions) {
      const q = eq.question;
      const ans = answerByQid.get(q.id);
      if (!ans) continue;

      let isCorrect = false;

      if (q.type === "MCQ" && ans.selectedOptionId) {
        const opt = q.options.find((o) => o.id === ans.selectedOptionId);
        isCorrect = opt?.isCorrect === true;
      }

      if (q.type === "GRID_IN" && ans.textAnswer) {
        const exp = q.correctTextAnswer ?? q.correctAnswer ?? "";
        isCorrect =
          ans.textAnswer.trim().toLowerCase() === exp.trim().toLowerCase();
      }

      const wasAnswered =
        ans.selectedOptionId !== null ||
        (ans.textAnswer !== null && ans.textAnswer.trim() !== "");

      if (wasAnswered) answered++;

      if (isCorrect) {
        correct++;
        correctIds.push(ans.id);
      } else {
        incorrectIds.push(ans.id);
      }

      const w = diffWeight(q.difficulty);
      totalWeight += w;
      if (isCorrect) earnedWeight += w;
    }

    const wrong = answered - correct;
    const skipped = totalQuestions - answered;
    const weightedPct = totalWeight > 0 ? earnedWeight / totalWeight : 0;

    const isM1 = sectionSession.examSection.moduleNumber === 1;
    const isHard = sectionSession.examSection.variant === "HARD";

    const sectionScaled = computeScaled(
      correct,
      totalQuestions,
      isM1 ? false : isHard,
    );

    const now = new Date();
    const sectionTime =
      clientTimeSpent ??
      Math.max(
        Math.floor(
          (now.getTime() -
            (sectionSession.startedAt?.getTime() ?? now.getTime())) /
            1000,
        ),
        0,
      );

    const txResult = await prisma.$transaction(
      async (tx): Promise<TxResult | { alreadySubmitted: true }> => {
        let adaptive: AdaptiveResult | null = null;
        let nextSectionPayload: NextSectionPayload | null = null;
        let isLastModule = false;

        const claim = await tx.mathModuleSectionSession.updateMany({
          where: {
            id: sectionSession.id,
            status: "IN_PROGRESS",
          },
          data: {
            status: "COMPLETED",
            completedAt: now,
            lastActivityAt: now,
            remainingTime: 0,
            timeSpent: sectionTime,
          },
        });

        if (claim.count === 0) {
          return { alreadySubmitted: true };
        }

        if (correctIds.length > 0) {
          await tx.mathModuleAnswer.updateMany({
            where: {
              mathModuleSectionSessionId: sectionSession.id,
              id: { in: correctIds },
            },
            data: { isCorrect: true },
          });
        }

        if (incorrectIds.length > 0) {
          await tx.mathModuleAnswer.updateMany({
            where: {
              mathModuleSectionSessionId: sectionSession.id,
              id: { in: incorrectIds },
            },
            data: { isCorrect: false },
          });
        }

        if (isM1) {
          const variant: "EASY" | "HARD" =
            weightedPct >= ADAPTIVE_CONFIG.weightedThreshold ? "HARD" : "EASY";

          const m2 = await tx.mathModuleSectionSession.findFirst({
            where: {
              mathModuleSessionId: session.id,
              examSection: { moduleNumber: 2 },
            },
            select: {
              id: true,
              examSectionId: true,
              examSection: {
                select: {
                  id: true,
                  duration: true,
                  title: true,
                  order: true,
                  moduleNumber: true,
                },
              },
            },
          });

          if (!m2) throw new Error("M2 section session not found");

          const usedIds = examQuestions.map((q) => q.questionId);

          const filled = await fillAdaptiveM2Tx({
            tx,
            examSectionId: m2.examSectionId,
            variant,
            usedQuestionIds: usedIds,
          });

          adaptive = {
            variant,
            weightedPct: Number(weightedPct.toFixed(4)),
            filledCount: filled,
          };

          await tx.mathModuleSectionSession.update({
            where: { id: m2.id },
            data: {
              status: "IN_PROGRESS",
              startedAt: now,
              lastActivityAt: now,
              remainingTime: m2.examSection.duration * 60,
            },
          });

          await tx.mathModuleSession.update({
            where: { id: session.id },
            data: { currentSectionOrder: 2, lastActivityAt: now },
          });

          nextSectionPayload = {
            id: m2.examSectionId,
            sectionSessionId: m2.id,
            examSectionId: m2.examSectionId,
            moduleNumber: m2.examSection.moduleNumber,
            title: m2.examSection.title,
            order: m2.examSection.order,
            duration: m2.examSection.duration,
            durationSeconds: m2.examSection.duration * 60,
            variant,
            questionCount: filled,
          };

          return { adaptive, nextSectionPayload, isLastModule };
        }

        isLastModule = true;

        const allSections = await tx.mathModuleSectionSession.findMany({
          where: { mathModuleSessionId: session.id },
          select: {
            examSection: {
              select: {
                questions: { select: { questionId: true } },
                variant: true,
              },
            },
            answers: {
              select: {
                selectedOptionId: true,
                textAnswer: true,
                isCorrect: true,
              },
            },
          },
        });

        let totQ = 0;
        let totC = 0;
        let totW = 0;
        let totAns = 0;
        let hasHardSection = false;

        for (const s of allSections) {
          totQ += s.examSection.questions.length;
          if (s.examSection.variant === "HARD") hasHardSection = true;

          for (const a of s.answers) {
            const wasAnswered =
              a.selectedOptionId !== null ||
              (a.textAnswer !== null && a.textAnswer.trim() !== "");
            if (wasAnswered) totAns++;
            if (a.isCorrect === true) totC++;
            else if (a.isCorrect === false) totW++;
          }
        }

        const totSkip = Math.max(totQ - totAns, 0);
        const sessionScaled = computeScaled(totC, totQ, hasHardSection);

        await tx.mathModuleSession.update({
          where: { id: session.id },
          data: {
            status: "COMPLETED",
            completedAt: now,
            lastActivityAt: now,
            totalCorrect: totC,
            totalWrong: totW,
            totalSkipped: totSkip,
            rawScore: totC,
            scaledScore: sessionScaled,
          },
        });

        return { adaptive, nextSectionPayload, isLastModule };
      },
      { maxWait: 10_000, timeout: 20_000 },
    );

    if ("alreadySubmitted" in txResult) {
      const t3 = performance.now();
      // console.log(
      //   `[MathSubmit] already-submitted early return: ${(t3 - t0).toFixed(0)}ms`,
      // );

      return NextResponse.json(
        {
          success: true,
          message: "Section already submitted",
          data: {
            sessionId: session.id,
            examSectionId: sectionSession.examSectionId,
            alreadySubmitted: true,
          },
        },
        { status: 200, headers: NO_STORE },
      );
    }

    const t3 = performance.now();
    // console.log(`[MathSubmit] transaction: ${(t3 - t2).toFixed(0)}ms`);
    // console.log(`[MathSubmit] TOTAL: ${(t3 - t0).toFixed(0)}ms`);

    return NextResponse.json(
      {
        success: true,
        message: "Math module submitted successfully",
        data: {
          sessionId: session.id,
          examId: sectionSession.examSection.id,
          examSectionId: sectionSession.examSectionId,
          status: "COMPLETED",
          moduleNumber: sectionSession.examSection.moduleNumber,
          isLastModule: txResult.isLastModule,

          summary: {
            totalQuestions,
            answeredQuestions: answered,
            correctAnswers: correct,
            wrongAnswers: wrong,
            skippedAnswers: skipped,
            accuracy:
              answered > 0
                ? Number(((correct / answered) * 100).toFixed(2))
                : 0,
            rawScore: correct,
            scaledScore: sectionScaled,
            totalTimeSpent: sectionTime,
            startedAt: sectionSession.startedAt,
            completedAt: now,
          },

          adaptive: txResult.adaptive,
          nextSection: txResult.nextSectionPayload,
          nextSectionId: txResult.nextSectionPayload?.sectionSessionId ?? null,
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
    console.error("[MathSubmit] Error:", error);
    return NextResponse.json(
      { success: false, message: "Failed to submit" },
      { status: 500, headers: NO_STORE },
    );
  }
}
