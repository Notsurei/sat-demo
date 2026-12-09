"use server";

import { NextRequest, NextResponse } from "next/server";

import { prisma } from "../../../../util/prisma";
import { getUserFromRequest } from "@/app/api/util/auth";
import { UnauthorizedError } from "@/app/api/util/permission";

interface RouteContext {
  params: Promise<{ sessionId: string }>;
}

const NO_STORE = {
  "Cache-Control": "no-store, max-age=0, must-revalidate",
} as const;

const SUBMITTABLE_STATUSES = new Set(["IN_PROGRESS", "BREAK", "EXPIRED"]);

const SAT_RW_MAX_RAW = 54;
const SAT_MATH_MAX_RAW = 44;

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

interface QForIrt {
  difficulty: string | null;
  isCorrect: boolean | null;
}

function irtMod(questions: QForIrt[], isHard: boolean): number {
  let mod = 0;
  for (const q of questions) {
    const lvl = (q.difficulty ?? "MEDIUM").toUpperCase();
    const ok = q.isCorrect === true;
    if (!ok && lvl === "EASY") mod -= 10;
    if (ok && lvl === "HARD" && isHard) mod += 10;
  }
  return Math.max(-30, Math.min(30, mod));
}

function subjectScaled(
  subject: "RW" | "MATH",
  correct: number,
  total: number,
  questions: QForIrt[],
  isHard: boolean,
): number | null {
  if (total === 0) return null;
  const maxRaw = subject === "RW" ? SAT_RW_MAX_RAW : SAT_MATH_MAX_RAW;
  const norm =
    total === maxRaw ? correct : Math.round((correct / total) * maxRaw);
  const table =
    subject === "RW"
      ? isHard
        ? RW_SCALE_HARD
        : RW_SCALE_EASY
      : isHard
        ? MATH_SCALE_HARD
        : MATH_SCALE_EASY;
  const base = rawToScaled(norm, table);
  const irt = irtMod(questions, isHard);
  const clamped = Math.max(200, Math.min(800, base + irt));
  return Math.round(clamped / 10) * 10;
}

const isRwSubject = (s?: string | null) => {
  const u = (s ?? "").toUpperCase();
  return u === "SAT_RW" || u.includes("RW") || u.includes("READING");
};
const isMathSubject = (s?: string | null) => {
  const u = (s ?? "").toUpperCase();
  return u === "SAT_MATH" || u.includes("MATH");
};
const isHardPath = (titles: string[]) =>
  titles.some((t) => {
    const s = (t ?? "").toLowerCase();
    return s.includes("hard") || s.includes("advanced");
  });

export async function POST(request: NextRequest, context: RouteContext) {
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

    const session = await prisma.fullTestSession.findFirst({
      where: { id: sessionId, userId },
      select: {
        id: true,
        status: true,
        startedAt: true,
        examId: true,
        exam: { select: { id: true, totalQuestions: true } },
        sections: {
          orderBy: { examSection: { order: "asc" } },
          select: {
            id: true,
            status: true,
            startedAt: true,
            completedAt: true,
            timeSpent: true,
            examSection: {
              select: {
                id: true,
                subject: true,
                title: true,
                order: true,
                duration: true,
                questions: {
                  select: {
                    questionId: true,
                    question: { select: { difficulty: true } },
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
                timeSpent: true,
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

    if (session.status === "COMPLETED") {
      return NextResponse.json(
        {
          success: true,
          message: "Already submitted",
          data: {
            sessionId: session.id,
            status: "COMPLETED",
            alreadySubmitted: true,
          },
        },
        { status: 200, headers: NO_STORE },
      );
    }

    if (!SUBMITTABLE_STATUSES.has(session.status)) {
      return NextResponse.json(
        { success: false, message: "This test session cannot be submitted" },
        { status: 409, headers: NO_STORE },
      );
    }

    const allAnswers = session.sections.flatMap((s) => s.answers);

    const isAnswered = (a: {
      selectedOptionId: string | null;
      textAnswer: string | null;
    }) =>
      a.selectedOptionId !== null ||
      (a.textAnswer !== null && a.textAnswer.trim() !== "");

    const answeredAnswers = allAnswers.filter(isAnswered);
    const totalQuestions = session.exam.totalQuestions;
    const correctAnswers = allAnswers.filter(
      (a) => a.isCorrect === true,
    ).length;
    const wrongAnswers = allAnswers.filter((a) => a.isCorrect === false).length;
    const skippedAnswers = Math.max(totalQuestions - answeredAnswers.length, 0);
    const rawScore = correctAnswers;

    type SectionWithQ = (typeof session.sections)[number];

    const scoreFor = (predicate: (s: SectionWithQ) => boolean) => {
      const sections = session.sections.filter(predicate);
      const correct = sections.reduce(
        (sum, s) => sum + s.answers.filter((a) => a.isCorrect === true).length,
        0,
      );
      const total = sections.reduce(
        (sum, s) => sum + s.examSection.questions.length,
        0,
      );
      const qForIrt: QForIrt[] = sections.flatMap((s) =>
        s.examSection.questions.map((eq) => {
          const a = s.answers.find((x) => x.questionId === eq.questionId);
          return {
            difficulty: eq.question.difficulty ?? null,
            isCorrect: a?.isCorrect ?? null,
          };
        }),
      );
      const isHard = isHardPath(sections.map((s) => s.examSection.title));
      return { correct, total, qForIrt, isHard };
    };

    const rw = scoreFor((s) => isRwSubject(s.examSection.subject));
    const math = scoreFor((s) => isMathSubject(s.examSection.subject));

    const rwScaled = subjectScaled(
      "RW",
      rw.correct,
      rw.total,
      rw.qForIrt,
      rw.isHard,
    );
    const mathScaled = subjectScaled(
      "MATH",
      math.correct,
      math.total,
      math.qForIrt,
      math.isHard,
    );

    let scaledScore: number | null = null;
    if (rwScaled !== null && mathScaled !== null)
      scaledScore = rwScaled + mathScaled;
    else if (rwScaled !== null) scaledScore = rwScaled;
    else if (mathScaled !== null) scaledScore = mathScaled;

    const now = new Date();
    const totalTimeSpent = Math.max(
      Math.floor((now.getTime() - session.startedAt.getTime()) / 1000),
      0,
    );

    const result = await prisma.$transaction(async (tx) => {
      const completed = await tx.fullTestSession.update({
        where: { id: session.id },
        data: {
          status: "COMPLETED",
          completedAt: now,
          totalTimeSpent,
          totalCorrect: correctAnswers,
          totalWrong: wrongAnswers,
          totalSkipped: skippedAnswers,
          rawScore,
          scaledScore,
        },
        select: {
          id: true,
          status: true,
          startedAt: true,
          completedAt: true,
          totalTimeSpent: true,
          totalCorrect: true,
          totalWrong: true,
          totalSkipped: true,
          rawScore: true,
          scaledScore: true,
        },
      });

      for (const section of session.sections) {
        if (section.status === "COMPLETED") continue;

        const startMs = section.startedAt?.getTime();
        const sectionDurationSec = section.examSection.duration * 60;
        const elapsed = startMs
          ? Math.min(
              Math.floor((now.getTime() - startMs) / 1000),
              sectionDurationSec,
            )
          : 0;

        await tx.fullTestSectionSession.update({
          where: { id: section.id },
          data: {
            status: "COMPLETED",
            completedAt: now,
            timeSpent: elapsed,
          },
        });
      }

      return completed;
    });

    const sections = session.sections.map((section) => {
      const sectionTotal = section.examSection.questions.length;
      const answered = section.answers.filter(isAnswered).length;
      const correct = section.answers.filter(
        (a) => a.isCorrect === true,
      ).length;
      const wrong = section.answers.filter((a) => a.isCorrect === false).length;
      const skipped = Math.max(sectionTotal - answered, 0);

      return {
        sectionId: section.examSection.id,
        order: section.examSection.order,
        totalQuestions: sectionTotal,
        answeredQuestions: answered,
        correctAnswers: correct,
        wrongAnswers: wrong,
        skippedAnswers: skipped,
        accuracy:
          answered > 0 ? Number(((correct / answered) * 100).toFixed(2)) : 0,
        timeSpent: section.timeSpent,
      };
    });

    return NextResponse.json(
      {
        success: true,
        message: "Full test submitted successfully",
        data: {
          sessionId: result.id,
          status: result.status,
          summary: {
            totalQuestions,
            answeredQuestions: answeredAnswers.length,
            correctAnswers: result.totalCorrect,
            wrongAnswers: result.totalWrong,
            skippedAnswers: result.totalSkipped,
            rawScore: result.rawScore,
            scaledScore: result.scaledScore,
            totalTimeSpent: result.totalTimeSpent,
            startedAt: result.startedAt,
            completedAt: result.completedAt,
          },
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
      "POST /api/full-test/sessions/[sessionId]/submit error:",
      error,
    );
    return NextResponse.json(
      { success: false, message: "Failed to submit full test" },
      { status: 500, headers: NO_STORE },
    );
  }
}
