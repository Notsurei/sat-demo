import type { ApiOption } from "@/types/test-page";

export interface ModuleApiQuestion {
  questionId: string;
  order: number;
  question: {
    id: string;
    prompt: string;
    passage: string | null;
    domain: string | null;
    subtopic: string | null;
    difficulty: string | null;
    type: string;
    options: ApiOption[];
  };
  answer: {
    selectedOptionId: string | null;
    textAnswer: string | null;
    isFlagged: boolean;
    timeSpent: number;
    answeredAt: string | null;
  } | null;
}

export interface ModuleApiSection {
  id: string;
  examSectionId: string;
  status: "NOT_STARTED" | "IN_PROGRESS" | "COMPLETED" | "EXPIRED";
  startedAt: string | null;
  completedAt: string | null;
  timeSpent: number;
  remainingTime: number | null;
  lastActivityAt: string;
  section: {
    id: string;
    subject: string;
    title: string;
    order: number;
    duration: number;
    durationSeconds: number;
    moduleNumber: number;
    variant: string | null;
  };
  questions: ModuleApiQuestion[];
}

export interface ModuleSessionPayload {
  sessionId: string;
  examId: string;
  status: string;
  currentSectionOrder: number;
  startedAt: string;
  completedAt: string | null;
  lastActivityAt: string;
  totals: {
    correct: number | null;
    wrong: number | null;
    skipped: number | null;
    rawScore: number | null;
    scaledScore: number | null;
  };
  exam: {
    id: string;
    title: string;
    duration: number;
    totalQuestions: number;
  };
  sections: ModuleApiSection[];
}

export interface ModuleCompleteResponse {
  success: boolean;
  message?: string;
  data: {
    sessionId: string;
    sectionSessionId: string;
    examSectionId: string;

    status: "COMPLETED";
    moduleNumber: number;
    isLastModule: boolean;

    summary: {
      totalQuestions: number;
      answeredQuestions: number;
      correctAnswers: number;
      wrongAnswers: number;
      skippedAnswers: number;
      accuracy: number;
      rawScore: number;
      scaledScore: number;
      totalTimeSpent: number;
      startedAt: string;
      completedAt: string;
    };

    adaptive: {
      variant: "EASY" | "HARD";
      weightedPct: number;
      filledCount: number;
      nextSectionId?: string;
    } | null;

    nextSection?: {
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
    } | null;

    nextSectionId: string | null;

    breakInfo?: {
      durationSeconds: number;
      startedAt: string;
      endsAt: string;
      nextSectionSessionId: string;
      nextExamSectionId: string;
    } | null;
  };
}

export type RwSessionPayload = ModuleSessionPayload;
export type MathSessionPayload = ModuleSessionPayload;