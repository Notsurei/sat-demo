"use client";

import { useParams } from "next/navigation";

import { useTestHeaderAdapter } from "@/config/use-test-header-adapter";
import { useRouter } from "@/i18n/navigation";
import { useFullTestStore } from "@/zustand/full-test-store";
import { useFullTestTimerStore } from "@/zustand/full-test-timer";

import { useTestSessionEngine } from "@/app/components/test-page/hooks/use-test-session-engine";
import { TestTakingShell } from "@/app/components/test-page/test-taking-shell";
import type { MathSessionPayload } from "@/app/components/test-page/types/module-session";

const API_BASE = "/api/math-module-test";

const mathAdapter = (raw: unknown): MathSessionPayload =>
  raw as MathSessionPayload;

type MathPhase = "MATH_M1" | "MATH_M2";

export default function MathModuleTestPage() {
  const params = useParams<{ sessionId: string }>();
  const sessionId = params?.sessionId;
  const router = useRouter();

  const store = useFullTestStore();
  const timerStore = useFullTestTimerStore();

  const engine = useTestSessionEngine<MathSessionPayload, MathPhase>({
    sessionId,
    apiBase: API_BASE,
    reportPath: (sid) => `/pages/math-module-report/${sid}`,

    adapter: mathAdapter,

    buildModules: (p) =>
      p.sections.map((s) => ({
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
      })),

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
      const activeIdx = p.sections.findIndex(
        (s) => s.status === "IN_PROGRESS",
      );
      const idx =
        activeIdx >= 0
          ? activeIdx
          : p.sections.findIndex(
            (s) => s.section.order === p.currentSectionOrder,
          );
      if (idx < 0) return null;

      const active = p.sections[idx];
      const phase: MathPhase =
        active.section.moduleNumber === 1 ? "MATH_M1" : "MATH_M2";

      return {
        index: idx,
        phase,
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
        phase: s.phase as "MATH_M1" | "MATH_M2",
      }),
    router,

    labels: {
      loadingLabel: "Loading math module...",
      exitTitle: "Exit math module?",
      exitDescription:
        "Your progress will be saved. You can resume later from your dashboard.",
      completeConfirmTitle: (t) => `Submit "${t}"?`,
      completeConfirmDescWithUnanswered: (n) =>
        `You still have ${n} unanswered question${n > 1 ? "s" : ""}. You won't be able to change answers after submitting.`,
      completeConfirmDescAllAnswered:
        "You've answered all questions. You won't be able to change answers after submitting.",
      completeConfirmText: "Submit Module",
      completeConfirmCancelText: "Keep Working",
      autoSubmitToast: "Time's up!",
    },
  });

  const { answeredSet, flaggedSet } = useTestHeaderAdapter({
    answers: store.answers,
    flaggedQuestions: store.flaggedQuestions,
  });

  return (
    <TestTakingShell
      loading={engine.loading}
      loadingLabel="Loading math module..."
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
        exitTitle: "Exit math module?",
        exitDescription: "Your progress will be saved.",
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