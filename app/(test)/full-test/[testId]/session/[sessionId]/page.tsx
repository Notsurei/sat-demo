"use client";

import { useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import axios from "axios";
import { toast } from "@heroui/react";

import { useTestHeaderAdapter } from "@/config/use-test-header-adapter";
import { useRouter } from "@/i18n/navigation";
import { useFullTestStore } from "@/zustand/full-test-store";
import { useFullTestTimerStore } from "@/zustand/full-test-timer";

import { useTestSessionEngine } from "@/app/components/test-page/hooks/use-test-session-engine";
import { TestTakingShell } from "@/app/components/test-page/test-taking-shell";
import BreakScreen, { BreakState } from "../../../components/break-screen";
import type { ModuleSessionPayload } from "@/app/components/test-page/types/module-session";

const API_BASE = "/api/full-test";

type Phase = "RW_M1" | "RW_M2" | "MATH_M1" | "MATH_M2";

const fullAdapter = (raw: unknown): ModuleSessionPayload =>
  raw as ModuleSessionPayload;

function phaseFromOrder(order: number): Phase {
  if (order === 1) return "RW_M1";
  if (order === 2) return "RW_M2";
  if (order === 3) return "MATH_M1";
  return "MATH_M2";
}

export default function FullTestPage() {
  const params = useParams<{ testId: string; sessionId: string }>();
  const sessionId = params?.sessionId;
  const router = useRouter();

  const store = useFullTestStore();
  const timerStore = useFullTestTimerStore();

  const [breakState, setBreakState] = useState<BreakState | null>(null);
  const [breakRemaining, setBreakRemaining] = useState(0);

  const engine = useTestSessionEngine<ModuleSessionPayload, Phase>({
    sessionId,
    apiBase: API_BASE,
    reportPath: (sid) => `/pages/full-test-report/${sid}`,

    adapter: fullAdapter,

    buildModules: (p) => {
      const sorted = [...p.sections].sort(
        (a, b) => a.section.order - b.section.order,
      );

      return sorted.map((s) => ({
        id: s.id,
        section: {
          order: s.section.order,
          subject: s.section.subject,
          title: s.section.title,
          duration: s.section.duration,
          breakAfter: null,
          variant: s.section.variant,
        },
        questions: s.questions.map((q) => ({
          question: {
            id: q.question.id,
            prompt: q.question.prompt,
            type: q.question.type,
            passage: q.question.passage,
            explanation: null,
            options: q.question.options,
            difficulty: q.question.difficulty,
            domain: q.question.domain,
            subtopic: q.question.subtopic,
          },
        })),
      }));
    },

    extractExamInfo: (p) => ({ examId: p.examId, title: p.exam.title }),

    applyAnswers: (p, s) => {
      p.sections.forEach((sec) =>
        sec.questions.forEach((q) => {
          if (q.answer?.selectedOptionId) {
            s.setOptionAnswer(q.question.id, q.answer.selectedOptionId);
          } else if (q.answer?.textAnswer) {
            s.setTextAnswer(q.question.id, q.answer.textAnswer);
          }
          if (q.answer?.isFlagged) s.flagQuestion(q.question.id);
        }),
      );
    },

    findActiveSection: (p) => {
      const sorted = [...p.sections].sort(
        (a, b) => a.section.order - b.section.order,
      );

      const activeIdx = sorted.findIndex(
        (s) => s.status === "IN_PROGRESS",
      );
      const idx =
        activeIdx >= 0
          ? activeIdx
          : sorted.findIndex(
              (s) => s.section.order === p.currentSectionOrder,
            );
      if (idx < 0) return null;

      const active = sorted[idx];

      return {
        index: idx,
        phase: phaseFromOrder(active.section.order),
        remainingTime:
          active.remainingTime ?? active.section.durationSeconds,
        initialTime: active.section.durationSeconds,
        isRunning: active.status === "IN_PROGRESS",
      };
    },

    isSessionCompleted: (p) => p.status === "COMPLETED",

    store,
    timerStore,
    setTimerState: (s) =>
      useFullTestTimerStore.setState({
        ...s,
        phase: s.phase as Phase,
      }),

    router: {
      replace: (path) => router.replace(path),
      push: (path) => router.push(path),
    },

    autoSubmitPaused: !!breakState,

    onNonLastModuleComplete: async (responseData) => {
      const { breakInfo, nextSection, adaptive } = responseData;

      if (breakInfo) {
        setBreakState({
          endsAtMs: new Date(breakInfo.endsAt).getTime(),
          durationSeconds: breakInfo.durationSeconds,
          nextSectionSessionId: breakInfo.nextSectionSessionId,
          nextExamSectionId: breakInfo.nextExamSectionId,
          nextSectionTitle: nextSection.title,
          nextSectionOrder: nextSection.order,
        });
        setBreakRemaining(
          Math.max(
            0,
            Math.floor(
              (new Date(breakInfo.endsAt).getTime() - Date.now()) / 1000,
            ),
          ),
        );
        return;
      }

      const payload = await engine.refetchSession();
      if (!payload) throw new Error("Failed to refresh session");

      engine.applyPayload(payload);
      engine.questionTimer.reset();

      toast.success(`Starting ${nextSection.title}`, {
        description: adaptive
          ? `Adaptive ${adaptive.variant} — ${(
              adaptive.weightedPct * 100
            ).toFixed(0)}% weighted (${adaptive.filledCount} questions)`
          : undefined,
      });
    },

    labels: {
      loadingLabel: "Loading test...",
      exitTitle: "Exit full test?",
      exitDescription:
        "Your progress will be saved, but the test won't be submitted. You can resume later from your dashboard.",
      completeConfirmTitle: (t) => `Complete "${t}"?`,
      completeConfirmDescWithUnanswered: (n) =>
        `You still have ${n} unanswered question${n > 1 ? "s" : ""}. You won't be able to change answers after completing.`,
      completeConfirmDescAllAnswered:
        "You've answered all questions. You won't be able to change answers after completing.",
      completeConfirmText: "Complete Module",
      completeConfirmCancelText: "Keep Working",
      autoSubmitToast: "Time's up!",
    },
  });

  const handleStartNextSection = async () => {
    if (!breakState) return;

    try {
      await axios.post(
        `${API_BASE}/sessions/sections/${breakState.nextSectionSessionId}/start`,
        {},
        { withCredentials: true },
      );

      const payload = await engine.refetchSession();
      if (!payload) throw new Error("Failed to refresh session");

      engine.applyPayload(payload);
      engine.questionTimer.reset();

      const title = breakState.nextSectionTitle;
      setBreakState(null);
      setBreakRemaining(0);

      toast.success(`Starting ${title}`, {
        description: "Good luck!",
      });
    } catch (err: any) {
      console.error("Start next section failed:", err);
      toast.danger("Failed to start next section", {
        description:
          err.response?.data?.message || err.message || "Please try again.",
      });
    }
  };

  const advancingRef = useRef(false);
  const startNextRef = useRef(handleStartNextSection);
  startNextRef.current = handleStartNextSection;

  useEffect(() => {
    if (!breakState) return;

    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;

    const tick = () => {
      if (cancelled) return;

      const remaining = Math.max(
        0,
        Math.floor((breakState.endsAtMs - Date.now()) / 1000),
      );
      setBreakRemaining(remaining);

      if (remaining <= 0) {
        if (!advancingRef.current) {
          advancingRef.current = true;
          void startNextRef.current().finally(() => {
            advancingRef.current = false;
          });
        }
        return;
      }

      const msToNext =
        breakState.endsAtMs - Date.now() - (remaining - 1) * 1000;
      timeoutId = setTimeout(tick, Math.max(100, msToNext));
    };

    tick();

    return () => {
      cancelled = true;
      if (timeoutId !== undefined) clearTimeout(timeoutId);
    };
  }, [breakState]);

  if (breakState) {
    return (
      <BreakScreen
        breakState={breakState}
        breakRemaining={breakRemaining}
        isSubmitting={engine.isSubmitting}
        onSkip={handleStartNextSection}
      />
    );
  }

  const { answeredSet, flaggedSet } = useTestHeaderAdapter({
    answers: store.answers,
    flaggedQuestions: store.flaggedQuestions,
  });

  return (
    <TestTakingShell
      loading={engine.loading}
      loadingLabel="Loading test..."
      error={engine.error}
      hasCurrentModule={!!engine.currentModule}
      hasCurrentQuestion={!!engine.currentQuestion}
      headerProps={{
        title: engine.currentModule?.title ?? "",
        totalQuestions: engine.totalQuestions,
        remainingTime: timerStore.remainingTime,
        currentQuestionIndex: store.currentQuestionIndex,
        currentModule: engine.currentModule
          ? {
              moduleNumber: engine.currentModule.moduleNumber,
              variant: engine.currentModule.variant,
              subject: engine.currentModule.subject,
            }
          : { moduleNumber: 1, variant: null, subject: "" },
        currentQuestions: engine.currentQuestions,
        answeredSet,
        flaggedSet,
        goToQuestion: store.goToQuestion,
        onHome: engine.handleExit,
        onAnnotate: () => engine.setShowAnnotator((v) => !v),
        onCalculator: () => engine.setShowCalculator((v) => !v),
        onReference: () => engine.setShowReference((v) => !v),
        exitTitle: "Exit full test?",
        exitDescription:
          "Your progress will be saved, but the test won't be submitted.",
      }}
      mainProps={{
        questionId: engine.currentQuestion?.id ?? "",
        passageContent: engine.currentQuestion?.passage ?? null,
        showAnnotator: engine.showAnnotator,
        onToggleAnnotator: () => engine.setShowAnnotator((v) => !v),
        currentQuestion: store.currentQuestionIndex,
        totalQuestions: engine.totalQuestions,
        prompt: engine.currentQuestion?.prompt ?? "",
        type: engine.currentQuestion?.type === "GRID_IN" ? "GRID_IN" : "MCQ",
        options: engine.currentQuestion?.options,
        selectedOption: engine.currentQuestion
          ? (store.answers[engine.currentQuestion.id]?.optionId ?? undefined)
          : undefined,
        textAnswer: engine.currentQuestion
          ? (store.answers[engine.currentQuestion.id]?.textAnswer ?? undefined)
          : undefined,
        flagged: engine.currentQuestion
          ? flaggedSet.has(engine.currentQuestion.id)
          : false,
        onOptionSelect: engine.handleOptionSelect,
        onTextChange: engine.handleTextChange,
        onTextBlur: engine.handleTextBlur,
        onToggleFlag: engine.handleToggleFlag,
        disabled: engine.isSubmitting,
      }}
      footerProps={{
        onPrev: engine.handlePrev,
        onNext: engine.handleNext,
        onSubmitSection: () => engine.handleCompleteCurrentSection(false),
        isPrevDisabled: engine.isFirstQuestion,
        isNextDisabled: engine.isLastQuestion,
        isModuleCompleted: engine.isModuleCompleted,
        isFlagged: engine.currentQuestion
          ? flaggedSet.has(engine.currentQuestion.id)
          : false,
        onToggleFlag: engine.handleToggleFlag,
        isSubmitting: engine.isSubmitting,
        unansweredCount: engine.unansweredCount,
      }}
      showCalculator={engine.showCalculator}
      onCalculatorClose={() => engine.setShowCalculator(false)}
      showReference={engine.showReference}
      onReferenceChange={engine.setShowReference}
      confirmConfig={engine.confirmConfig}
      onConfirmClose={engine.closeConfirm}
    />
  );
}