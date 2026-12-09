"use client";

import { useEffect, useRef } from "react";

export function useQuestionTimer(currentQuestionId: string | null | undefined) {
  const questionStartRef = useRef<number>(Date.now());
  const prevQuestionIdRef = useRef<string | null>(null);
  const questionTimeMapRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    const prevId = prevQuestionIdRef.current;
    const newId = currentQuestionId ?? null;

    if (prevId && prevId !== newId) {
      const elapsed = Math.floor(
        (Date.now() - questionStartRef.current) / 1000,
      );
      const acc = questionTimeMapRef.current.get(prevId) ?? 0;
      questionTimeMapRef.current.set(prevId, acc + elapsed);
    }

    questionStartRef.current = Date.now();
    prevQuestionIdRef.current = newId;
  }, [currentQuestionId]);

  /** Cộng dồn thời gian cho 1 question cụ thể (dùng khi leave / complete). */
  const accumulate = (questionId: string) => {
    const elapsed = Math.floor(
      (Date.now() - questionStartRef.current) / 1000,
    );
    const acc = questionTimeMapRef.current.get(questionId) ?? 0;
    questionTimeMapRef.current.set(questionId, acc + elapsed);
    questionStartRef.current = Date.now();
  };

  /** Tổng thời gian đã làm 1 question (lưu + lượt hiện tại nếu đang xem). */
  const getTimeSpent = (questionId: string) => {
    const accumulated = questionTimeMapRef.current.get(questionId) ?? 0;
    const elapsedThisRound =
      questionId === prevQuestionIdRef.current
        ? Math.floor((Date.now() - questionStartRef.current) / 1000)
        : 0;
    return accumulated + elapsedThisRound;
  };

  const reset = () => {
    questionTimeMapRef.current.clear();
    prevQuestionIdRef.current = null;
    questionStartRef.current = Date.now();
  };

  return { accumulate, getTimeSpent, reset, questionTimeMapRef };
}