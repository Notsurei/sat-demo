"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import axios from "axios";
import { toast } from "@heroui/react";

import { useQuestionTimer } from "./use-question-timer";
import { useAnswerSaver } from "./use-answer-saver";
import { useAutoSubmit } from "./use-auto-submit";
import { useTimerTick } from "./use-timer-tick";
import { useSessionFetch } from "./use-session-fetch";
import { useExitConfirm } from "./use-exit-confirm";

export interface TestStoreAPI {
  modules: any[];
  currentModuleIndex: number;
  currentQuestionIndex: number;

  answers: Record<
    string,
    { optionId?: string | null; textAnswer?: string | null }
  >;

  flaggedQuestions: Record<string, boolean>;
  loadFromSession: (payload: {
    examId: string;
    title: string;
    sections: any[];
  }) => void;
  setCurrentModule: (idx: number) => void;
  nextQuestion: () => void;
  prevQuestion: () => void;
  goToQuestion: (idx: number) => void;
  setOptionAnswer: (qid: string, optionId: string) => void;
  setTextAnswer: (qid: string, text: string) => void;
  toggleFlagQuestion: (qid: string) => void;
  flagQuestion: (qid: string) => void;
  reset: () => void;
}

export interface TimerStoreAPI {
  remainingTime: number;
  initialTime: number;
  isRunning: boolean;
  tick: () => void;
  pause: () => void;
  resume: () => void;
}

export interface ActiveSectionInfo<TPhase extends string = string> {
  index: number;
  phase: TPhase;
  remainingTime: number;
  initialTime: number;
  isRunning: boolean;
}

export interface TestSessionEngineConfig<
  TPayload,
  TPhase extends string = string,
> {
  sessionId: string | undefined;
  apiBase: string;
  reportPath: (sessionId: string) => string;

  adapter: (raw: any, sessionId: string) => TPayload;
  buildModules: (payload: TPayload) => any[];
  extractExamInfo: (payload: TPayload) => { examId: string; title: string };
  applyAnswers: (payload: TPayload, store: TestStoreAPI) => void;
  findActiveSection: (payload: TPayload) => ActiveSectionInfo<TPhase> | null;
  isSessionCompleted: (payload: TPayload) => boolean;

  store: TestStoreAPI;
  timerStore: TimerStoreAPI;
  setTimerState: (state: {
    phase: TPhase;
    remainingTime: number;
    initialTime: number;
    isRunning: boolean;
    isPaused: boolean;
  }) => void;
  router: { replace: (path: string) => void; push: (path: string) => void };

  onNonLastModuleComplete?: (responseData: any) => void | Promise<void>;
  autoSubmitPaused?: boolean;

  labels: {
    loadingLabel: string;
    exitTitle: string;
    exitDescription: string;
    completeConfirmTitle: (moduleTitle: string) => string;
    completeConfirmDescWithUnanswered: (count: number) => string;
    completeConfirmDescAllAnswered: string;
    completeConfirmText: string;
    completeConfirmCancelText: string;
    autoSubmitToast: string;
  };
}

export function useTestSessionEngine<
  TPayload,
  TPhase extends string = string,
>(config: TestSessionEngineConfig<TPayload, TPhase>) {
  const configRef = useRef(config);
  configRef.current = config;

  const { sessionId, apiBase, store, timerStore, router } = config;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showAnnotator, setShowAnnotator] = useState(false);
  const [showCalculator, setShowCalculator] = useState(false);
  const [showReference, setShowReference] = useState(false);

  const { confirmConfig, askConfirm, closeConfirm } = useExitConfirm();

  const currentModule = store.modules[store.currentModuleIndex];
  const currentQuestions: any[] = currentModule?.questions ?? [];
  const currentQuestion = currentQuestions[store.currentQuestionIndex];
  const totalQuestions = currentQuestions.length;
  const isFirstQuestion = store.currentQuestionIndex === 0;
  const isLastQuestion = store.currentQuestionIndex === totalQuestions - 1;
  const isModuleCompleted = isLastQuestion;

  const unansweredCount = currentQuestions.filter((q) => {
    const a = store.answers[q.id];
    return !a?.optionId && !a?.textAnswer?.trim();
  }).length;

  const questionTimer = useQuestionTimer(currentQuestion?.id);
  const { saveAnswer, flushPending, clearPending } = useAnswerSaver({
    sessionId,
    apiBase,
    getTimeSpent: questionTimer.getTimeSpent,
  });

  const adapterRef = useRef(config.adapter);
  adapterRef.current = config.adapter;

  const fetchSession = useSessionFetch<TPayload>({
    sessionId,
    apiBase,
    adapter: adapterRef.current,
  });

  useTimerTick(timerStore.isRunning, timerStore.tick);

  const applyPayload = useCallback((payload: TPayload) => {
    const cfg = configRef.current;
    const s = cfg.store;
    const { examId, title } = cfg.extractExamInfo(payload);

    s.loadFromSession({
      examId,
      title,
      sections: cfg.buildModules(payload),
    });
    cfg.applyAnswers(payload, s);

    const active = cfg.findActiveSection(payload);
    if (active) {
      s.setCurrentModule(active.index);
      s.goToQuestion(0);
      cfg.setTimerState({
        phase: active.phase,
        remainingTime: active.remainingTime,
        initialTime: active.initialTime,
        isRunning: active.isRunning,
        isPaused: false,
      });
    }
  }, []);

  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;

    (async () => {
      const cfg = configRef.current;
      setLoading(true);
      setError(null);
      cfg.store.reset();

      const payload = await fetchSession();
      if (cancelled) return;

      if (!payload) {
        setError("Failed to load session");
        setLoading(false);
        return;
      }

      if (cfg.isSessionCompleted(payload)) {
        cfg.router.replace(cfg.reportPath(sessionId));
        return;
      }

      applyPayload(payload);
      if (!cancelled) setLoading(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  const handleOptionSelect = (optionId: string) => {
    if (!currentQuestion) return;
    store.setOptionAnswer(currentQuestion.id, optionId);
    void saveAnswer(currentQuestion.id, { optionId });
  };

  const handleTextChange = (value: string) => {
    if (!currentQuestion) return;
    store.setTextAnswer(currentQuestion.id, value);
  };

  const handleTextBlur = () => {
    if (!currentQuestion || currentQuestion.type !== "GRID_IN") return;
    const text = store.answers[currentQuestion.id]?.textAnswer?.trim();
    if (!text) return;
    void saveAnswer(currentQuestion.id, { textAnswer: text });
  };

  const handleToggleFlag = () => {
    if (!currentQuestion) return;
    store.toggleFlagQuestion(currentQuestion.id);
    const next = !store.flaggedQuestions[currentQuestion.id];
    void saveAnswer(currentQuestion.id, { isFlagged: next });
  };

  const flushCurrentText = async () => {
    if (!currentQuestion || currentQuestion.type !== "GRID_IN") return;
    const text = store.answers[currentQuestion.id]?.textAnswer?.trim();
    if (!text) return;
    await saveAnswer(currentQuestion.id, { textAnswer: text });
  };

  const handleNext = () => {
    void flushCurrentText();
    store.nextQuestion();
  };

  const handlePrev = () => {
    void flushCurrentText();
    store.prevQuestion();
  };

  const doCompleteSection = async () => {
    if (!currentModule || !sessionId) return;

    await flushCurrentText();
    await flushPending();

    if (currentQuestion?.id) questionTimer.accumulate(currentQuestion.id);

    const cfg = configRef.current;
    const ts = cfg.timerStore;
    const wasRunning = ts.isRunning;
    const sectionTimeSpent = Math.max(0, ts.initialTime - ts.remainingTime);

    try {
      setIsSubmitting(true);
      if (wasRunning) ts.pause();

      const res = await axios.post(
        `${cfg.apiBase}/sessions/sections/${currentModule.id}/complete`,
        { timeSpent: sectionTimeSpent },
        { withCredentials: true },
      );

      if (!res.data?.success) {
        throw new Error(res.data?.message || "Complete failed");
      }

      const responseData = res.data.data;

      const isLast = responseData.isLastModule === true;

      if (isLast) {
        cfg.store.reset();
        clearPending();
        questionTimer.reset();

        toast.success("Module completed!", {
          description:
            responseData.result?.scaledScore != null
              ? `Scaled score: ${responseData.result.scaledScore}`
              : undefined,
        });

        cfg.router.replace(cfg.reportPath(sessionId));
        return;
      }

      if (cfg.onNonLastModuleComplete) {
        await cfg.onNonLastModuleComplete(responseData);
        questionTimer.reset();
        return;
      }

      const payload = await fetchSession();
      if (!payload) throw new Error("Failed to refresh session");

      applyPayload(payload);
      questionTimer.reset();

      toast.success("Module 1 done!", {
        description: responseData.adaptive
          ? `Adaptive ${responseData.adaptive.variant} — ${(
              responseData.adaptive.weightedPct * 100
            ).toFixed(0)}% weighted (${responseData.adaptive.filledCount} questions)`
          : undefined,
      });
    } catch (err: any) {
      console.error("Section complete failed:", err);
      toast.danger("Failed to complete section", {
        description:
          err.response?.data?.message ||
          err.message ||
          "Please try again.",
      });
      if (wasRunning) ts.resume();
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCompleteCurrentSection = (auto = false) => {
    if (!currentModule) return;
    if (auto) {
      void doCompleteSection();
      return;
    }

    const cfg = configRef.current;
    const hasUnanswered = unansweredCount > 0;

    askConfirm({
      title: cfg.labels.completeConfirmTitle(currentModule.title),
      description: hasUnanswered
        ? cfg.labels.completeConfirmDescWithUnanswered(unansweredCount)
        : cfg.labels.completeConfirmDescAllAnswered,
      confirmText: cfg.labels.completeConfirmText,
      cancelText: cfg.labels.completeConfirmCancelText,
      variant: hasUnanswered ? "danger" : "primary",
      onConfirm: doCompleteSection,
    });
  };

  useAutoSubmit({
    remainingTime: timerStore.remainingTime,
    loading,
    modulesLength: store.modules.length,
    isPaused: config.autoSubmitPaused,
    resetKey: currentModule?.id,
    onSubmit: () => handleCompleteCurrentSection(true),
  });

  const handleExit = () => {
    const cfg = configRef.current;
    askConfirm({
      title: cfg.labels.exitTitle,
      description: cfg.labels.exitDescription,
      confirmText: "Exit",
      cancelText: "Stay",
      variant: "warning",
      onConfirm: () => {
        cfg.store.reset();
        clearPending();
        questionTimer.reset();
        cfg.router.push("/pages/home");
      },
    });
  };

  return {
    loading,
    error,
    isSubmitting,
    showAnnotator,
    setShowAnnotator,
    showCalculator,
    setShowCalculator,
    showReference,
    setShowReference,
    confirmConfig,
    closeConfirm,

    currentModule,
    currentQuestion,
    currentQuestions,
    totalQuestions,
    isFirstQuestion,
    isLastQuestion,
    isModuleCompleted,
    unansweredCount,

    handleOptionSelect,
    handleTextChange,
    handleTextBlur,
    handleToggleFlag,
    handleNext,
    handlePrev,
    handleCompleteCurrentSection,
    handleExit,

    refetchSession: fetchSession,
    applyPayload,
    doCompleteSection,
    clearPending,
    questionTimer,
  };
}