"use client";

import { useCallback, useRef } from "react";
import axios from "axios";

export interface SaveAnswerPayload {
  optionId?: string | null;
  textAnswer?: string | null;
  isFlagged?: boolean;
}

export function useAnswerSaver(params: {
  sessionId: string | null | undefined;
  apiBase: string;
  getTimeSpent: (questionId: string) => number;
}) {
  const { sessionId, apiBase, getTimeSpent } = params;
  const pendingAnswersRef = useRef<Set<Promise<unknown>>>(new Set());

  const saveAnswer = useCallback(
    async (questionId: string, payload: SaveAnswerPayload) => {
      if (!sessionId) return;

      const timeSpent = getTimeSpent(questionId);

      const promise = axios
        .put(
          `${apiBase}/sessions/${sessionId}/answers/${questionId}`,
          {
            selectedOptionId: payload.optionId ?? null,
            textAnswer: payload.textAnswer ?? null,
            isFlagged: payload.isFlagged,
            timeSpent,
          },
          { withCredentials: true },
        )
        .catch((err) => {
          console.warn("Save answer failed (ignored):", err);
        })
        .finally(() => {
          pendingAnswersRef.current.delete(promise);
        });

      pendingAnswersRef.current.add(promise);
      await promise;
    },
    [sessionId, apiBase, getTimeSpent],
  );

  const flushPending = useCallback(async () => {
    if (pendingAnswersRef.current.size > 0) {
      await Promise.allSettled(Array.from(pendingAnswersRef.current));
    }
  }, []);

  const clearPending = () => pendingAnswersRef.current.clear();

  return { saveAnswer, flushPending, clearPending, pendingAnswersRef };
}