"use server";

import { NextRequest, NextResponse } from "next/server";
import { Prisma, Subject } from "@prisma/client";

import { prisma } from "../../../../util/prisma";
import { getUserFromRequest } from "@/app/api/util/auth";
import { UnauthorizedError } from "@/app/api/util/permission";

interface RouteContext {
  params: Promise<{ sessionId: string }>;
}

const NO_STORE = {
  "Cache-Control": "no-store, max-age=0, must-revalidate",
} as const;

const ADAPTIVE_CONFIG = {
  questionsPerModule: 27,
  weightedThreshold: 0.58,
  maxPerSubtopic: 2,
  blueprint: {
    "craft and structure": 7,
    "information and ideas": 7,
    "standard english conventions": 7,
    "expression of ideas": 6,
  } as Record<string, number>,
} as const;

const RW_DISPLAY_ORDER = [
  "craft and structure",
  "information and ideas",
  "standard english conventions",
  "expression of ideas",
] as const;

const SAT_RW_MAX_RAW = 54;

const RW_SCALE_HARD: ReadonlyArray<readonly [number, number]> = [
  [0, 200],
  [3, 230],
  [6, 260],
  [9, 290],
  [12, 320],
  [15, 360],
  [18, 390],
  [21, 420],
  [24, 460],
  [27, 490],
  [30, 520],
  [33, 550],
  [36, 580],
  [39, 610],
  [42, 640],
  [44, 660],
  [46, 680],
  [48, 710],
  [50, 740],
  [52, 770],
  [53, 790],
  [54, 800],
];

const RW_SCALE_EASY: ReadonlyArray<readonly [number, number]> = [
  [0, 200],
  [3, 220],
  [6, 250],
  [9, 270],
  [12, 300],
  [15, 330],
  [18, 360],
  [21, 390],
  [24, 410],
  [27, 430],
  [30, 450],
  [33, 470],
  [36, 490],
  [39, 510],
  [42, 530],
  [44, 550],
  [46, 570],
  [48, 590],
  [50, 610],
  [52, 630],
  [54, 650],
];

type TxResult =
  | {
    alreadySubmitted: true;
  }
  | {
    alreadySubmitted: false;
    completedAt: Date;
    adaptive: {
      variant: "EASY" | "HARD";
      weightedPct: number;
      filledCount: number;
      nextSectionId: string;
    } | null;
  };

function diffWeight(difficulty: string | null | undefined): number {
  const s = (difficulty || "medium").trim().toLowerCase();
  if (s === "easy") return 1;
  if (s === "hard") return 3;
  return 2;
}

function normalizeDomain(value: string | null | undefined): string {
  return (value || "").trim().toLowerCase();
}

function normalizeSubtopic(value: string | null | undefined): string {
  return (value || "default").trim().toLowerCase();
}

function shuffle<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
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
      const t = (raw - x0) / (x1 - x0);
      return Math.round(y0 + t * (y1 - y0));
    }
  }
  return last[1];
}

function computeScaled(
  correct: number,
  total: number,
  isHard: boolean,
): number {
  if (total === 0) return 200;
  const normalizedRaw = Math.round((correct / total) * SAT_RW_MAX_RAW);
  const table = isHard ? RW_SCALE_HARD : RW_SCALE_EASY;
  const scaled = rawToScaled(normalizedRaw, table);
  const clamped = Math.max(200, Math.min(800, scaled));
  return Math.round(clamped / 10) * 10;
}

interface QuestionStub {
  id: string;
  difficulty: string;
  domain: string | null;
  subtopic: string | null;
}

function selectByBlueprint(
  pool: QuestionStub[],
  blueprint: Record<string, number>,
  targetCount: number,
): QuestionStub[] {
  const subtopicCounts: Record<string, number> = {};
  const selected: QuestionStub[] = [];

  for (const [dom, targetPerDom] of Object.entries(blueprint)) {
    const domQs = shuffle(
      pool.filter((q) => normalizeDomain(q.domain) === dom),
    );

    let addedFromDom = 0;
    for (const q of domQs) {
      if (addedFromDom >= targetPerDom) break;

      const sub = normalizeSubtopic(q.subtopic);
      if (!subtopicCounts[sub]) subtopicCounts[sub] = 0;

      if (
        subtopicCounts[sub] < ADAPTIVE_CONFIG.maxPerSubtopic ||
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

function sortRwForDisplay(qs: QuestionStub[]): QuestionStub[] {
  return [...qs].sort((a, b) => {
    let idxA = RW_DISPLAY_ORDER.indexOf(
      normalizeDomain(a.domain) as (typeof RW_DISPLAY_ORDER)[number],
    );
    let idxB = RW_DISPLAY_ORDER.indexOf(
      normalizeDomain(b.domain) as (typeof RW_DISPLAY_ORDER)[number],
    );
    if (idxA === -1) idxA = 99;
    if (idxB === -1) idxB = 99;
    if (idxA !== idxB) return idxA - idxB;
    return diffWeight(a.difficulty) - diffWeight(b.difficulty);
  });
}

async function fillAdaptiveM2Tx(params: {
  tx: Prisma.TransactionClient;
  examSectionId: string;
  variant: "EASY" | "HARD";
  usedQuestionIds: string[];
}): Promise<number> {
  const { tx, examSectionId, variant, usedQuestionIds } = params;
  const targetCount = ADAPTIVE_CONFIG.questionsPerModule;

  const pool = (await tx.question.findMany({
    where: {
      bankPurpose: { in: ["FULL_TEST", "MIXED"] },
      bankModule: { section: { subject: Subject.SAT_RW } },
      id: { notIn: usedQuestionIds },
      difficulty:
        variant === "HARD"
          ? { in: ["MEDIUM", "HARD"] }
          : { in: ["EASY", "MEDIUM"] },
    },
    select: {
      id: true,
      difficulty: true,
      domain: true,
      subtopic: true,
    },
  })) as QuestionStub[];

  if (pool.length === 0) {
    throw new Error(`[RW Adaptive] Empty pool for variant ${variant}`);
  }

  const primaryDifficulty = variant === "HARD" ? "HARD" : "EASY";
  const primaryPool = pool.filter((q) => q.difficulty === primaryDifficulty);

  let selected = selectByBlueprint(
    primaryPool,
    ADAPTIVE_CONFIG.blueprint,
    targetCount,
  );

  if (selected.length < targetCount) {
    const usedIds = new Set(selected.map((q) => q.id));
    const fallbackPool = shuffle(pool.filter((q) => !usedIds.has(q.id)));

    const extra = selectByBlueprint(
      fallbackPool,
      ADAPTIVE_CONFIG.blueprint,
      targetCount - selected.length,
    );

    const seen = new Set(selected.map((q) => q.id));
    for (const q of extra) {
      if (selected.length >= targetCount) break;
      if (seen.has(q.id)) continue;
      selected.push(q);
      seen.add(q.id);
    }
  }

  selected = sortRwForDisplay(selected);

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
  // const t0 = performance.now();

  try {
    const user = getUserFromRequest(request);
    const userId = user.id;

    const { sessionId } = await context.params;
    if (!sessionId) {
      return NextResponse.json(
        { success: false, message: "Session ID is required" },
        { status: 400, headers: NO_STORE },
      );
    }

    const sectionSession = await prisma.rwModuleSectionSession.findFirst({
      where: {
        id: sessionId,
        rwModuleSession: { userId },
      },
      select: {
        id: true,
        status: true,
        startedAt: true,
        examSectionId: true,
        examSection: {
          select: {
            id: true,
            examId: true,
            subject: true,
            order: true,
            duration: true,
            moduleNumber: true,
            variant: true,
            title: true,
            questions: {
              select: {
                questionId: true,
                question: {
                  select: { id: true, difficulty: true },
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
            isCorrect: true,
          },
        },
        rwModuleSession: {
          select: {
            id: true,
            userId: true,
            examId: true,
            status: true,
            startedAt: true,
            completedAt: true,
            currentSectionOrder: true,
          },
        },
      },
    });

    if (!sectionSession) {
      return NextResponse.json(
        { success: false, message: "Session not found" },
        { status: 404, headers: NO_STORE },
      );
    }

    if (sectionSession.examSection.subject !== Subject.SAT_RW) {
      return NextResponse.json(
        {
          success: false,
          message: "This session is not an RW module session",
        },
        { status: 400, headers: NO_STORE },
      );
    }

    if (sectionSession.status === "COMPLETED") {
      return NextResponse.json(
        {
          success: true,
          message: "Section already submitted",
          data: {
            sessionId: sectionSession.rwModuleSession.id,
            sectionSessionId: sectionSession.id,
            examSectionId: sectionSession.examSectionId,
            alreadySubmitted: true,
          },
        },
        { status: 200, headers: NO_STORE },
      );
    }

    if (sectionSession.status !== "IN_PROGRESS") {
      return NextResponse.json(
        { success: false, message: "This session cannot be submitted" },
        { status: 409, headers: NO_STORE },
      );
    }

    // const t1 = performance.now();
    // console.log(`[RwSubmit] load: ${(t1 - t0).toFixed(0)}ms`);

    const allAnswers = sectionSession.answers;
    const totalQuestions = sectionSession.examSection.questions.length;

    const answerByQid = new Map(allAnswers.map((a) => [a.questionId, a]));

    let answeredCount = 0;
    let correctCount = 0;
    let wrongCount = 0;

    for (const a of allAnswers) {
      const wasAnswered =
        a.selectedOptionId !== null ||
        (a.textAnswer !== null && a.textAnswer.trim() !== "");
      if (wasAnswered) answeredCount++;
      if (a.isCorrect === true) correctCount++;
      else if (a.isCorrect === false) wrongCount++;
    }

    const skippedAnswers = Math.max(totalQuestions - answeredCount, 0);
    const rawScore = correctCount;

    const now = new Date();
    const startMs = sectionSession.startedAt?.getTime() ?? now.getTime();
    const timeSpent = Math.max(Math.floor((now.getTime() - startMs) / 1000), 0);

    const isM1 = sectionSession.examSection.moduleNumber === 1;
    const currentVariantIsHard =
      sectionSession.examSection.variant === "HARD" ||
      sectionSession.examSection.title.toLowerCase().includes("hard");

    const sectionScaled = computeScaled(
      correctCount,
      totalQuestions,
      isM1 ? false : currentVariantIsHard,
    );

    let weightedPct = 0;
    if (isM1 && totalQuestions > 0) {
      let earned = 0;
      let total = 0;

      for (const eq of sectionSession.examSection.questions) {
        const answer = answerByQid.get(eq.questionId);
        if (!answer) continue;

        const w = diffWeight(eq.question.difficulty);
        total += w;
        if (answer.isCorrect === true) earned += w;
      }

      weightedPct = total > 0 ? earned / total : 0;
    }

    const txResult: TxResult = await prisma.$transaction(
      async (tx): Promise<TxResult> => {
        const claim = await tx.rwModuleSectionSession.updateMany({
          where: {
            id: sectionSession.id,
            status: "IN_PROGRESS",
          },
          data: {
            status: "COMPLETED",
            completedAt: now,
            timeSpent,
          },
        });

        if (claim.count === 0) {
          return { alreadySubmitted: true };
        }

        if (!isM1) {
          const allSections = await tx.rwModuleSectionSession.findMany({
            where: { rwModuleSessionId: sectionSession.rwModuleSession.id },
            select: {
              examSection: {
                select: {
                  questions: { select: { questionId: true } },
                  variant: true,
                  title: true,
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

          let combinedTotal = 0;
          let combinedCorrect = 0;
          let combinedWrong = 0;
          let combinedAnswered = 0;
          let hasHardSection = false;

          for (const s of allSections) {
            combinedTotal += s.examSection.questions.length;
            if (
              s.examSection.variant === "HARD" ||
              s.examSection.title.toLowerCase().includes("hard")
            ) {
              hasHardSection = true;
            }
            for (const a of s.answers) {
              const wasAnswered =
                a.selectedOptionId !== null ||
                (a.textAnswer !== null && a.textAnswer.trim() !== "");
              if (wasAnswered) combinedAnswered++;
              if (a.isCorrect === true) combinedCorrect++;
              else if (a.isCorrect === false) combinedWrong++;
            }
          }

          const combinedSkipped = Math.max(combinedTotal - combinedAnswered, 0);
          const combinedScaled = computeScaled(
            combinedCorrect,
            combinedTotal,
            hasHardSection,
          );

          await tx.rwModuleSession.update({
            where: { id: sectionSession.rwModuleSession.id },
            data: {
              status: "COMPLETED",
              completedAt: now,
              lastActivityAt: now,
              scaledScore: combinedScaled,
              rawScore: combinedCorrect,
              totalCorrect: combinedCorrect,
              totalWrong: combinedWrong,
              totalSkipped: combinedSkipped,
            },
          });

          return {
            alreadySubmitted: false,
            completedAt: now,
            adaptive: null,
          };
        }

        await tx.rwModuleSession.update({
          where: { id: sectionSession.rwModuleSession.id },
          data: {
            currentSectionOrder: 2,
            lastActivityAt: now,
          },
        });

        const variant: "EASY" | "HARD" =
          weightedPct >= ADAPTIVE_CONFIG.weightedThreshold ? "HARD" : "EASY";

        let m2Section = await tx.examSection.findFirst({
          where: {
            examId: sectionSession.examSection.examId,
            subject: Subject.SAT_RW,
            moduleNumber: 2,
          },
          select: { id: true },
        });

        if (!m2Section) {
          m2Section = await tx.examSection.findFirst({
            where: {
              examId: sectionSession.examSection.examId,
              subject: Subject.SAT_RW,
              order: { gt: sectionSession.examSection.order },
            },
            orderBy: { order: "asc" },
            select: { id: true },
          });
          // console.warn("[RW Adaptive] M2 found via order fallback");
        }

        if (!m2Section) {
          throw new Error(
            `M2 section not found for exam ${sectionSession.examSection.examId}`,
          );
        }

        const usedQuestionIds = sectionSession.examSection.questions.map(
          (q) => q.questionId,
        );

        const filledCount = await fillAdaptiveM2Tx({
          tx,
          examSectionId: m2Section.id,
          variant,
          usedQuestionIds,
        });

        console.info("[RW Adaptive] M2 filled", {
          variant,
          weightedPct: weightedPct.toFixed(4),
          filledCount,
          expected: ADAPTIVE_CONFIG.questionsPerModule,
          m2SectionId: m2Section.id,
        });

        return {
          alreadySubmitted: false,
          completedAt: now,
          adaptive: {
            variant,
            weightedPct: Number(weightedPct.toFixed(4)),
            filledCount,
            nextSectionId: m2Section.id,
          },
        };
      },
      { maxWait: 10_000, timeout: 20_000 },
    );

    // const t3 = performance.now();
    // console.log(`[RwSubmit] transaction: ${(t3 - t1).toFixed(0)}ms`);
    // console.log(`[RwSubmit] TOTAL: ${(t3 - t0).toFixed(0)}ms`);

    if (txResult.alreadySubmitted) {
      return NextResponse.json(
        {
          success: true,
          message: "Section already submitted",
          data: {
            sessionId: sectionSession.rwModuleSession.id,
            sectionSessionId: sectionSession.id,
            examSectionId: sectionSession.examSectionId,
            alreadySubmitted: true,
          },
        },
        { status: 200, headers: NO_STORE },
      );
    }

    return NextResponse.json(
      {
        success: true,
        message: "RW module submitted successfully",
        data: {
          sessionId: sectionSession.rwModuleSession.id,
          sectionSessionId: sectionSession.id,
          examId: sectionSession.examSection.examId,
          examSectionId: sectionSession.examSectionId,
          status: "COMPLETED",
          moduleNumber: sectionSession.examSection.moduleNumber,
          isLastModule: !isM1,

          summary: {
            totalQuestions,
            answeredQuestions: answeredCount,
            correctAnswers: correctCount,
            wrongAnswers: wrongCount,
            skippedAnswers,
            accuracy:
              answeredCount > 0
                ? Number(((correctCount / answeredCount) * 100).toFixed(2))
                : 0,
            rawScore,
            scaledScore: sectionScaled,
            totalTimeSpent: timeSpent,
            startedAt: sectionSession.startedAt,
            completedAt: txResult.completedAt,
          },

          adaptive: txResult.adaptive,
          nextSectionId: txResult.adaptive?.nextSectionId ?? null,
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
    console.error("POST /api/rw-module/[sessionId]/submit error:", error);
    return NextResponse.json(
      { success: false, message: "Failed to submit RW module" },
      { status: 500, headers: NO_STORE },
    );
  }
}
