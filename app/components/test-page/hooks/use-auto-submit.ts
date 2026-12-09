"use client";

import { useEffect, useRef } from "react";
import { toast } from "@heroui/react";

export function useAutoSubmit(params: {
  remainingTime: number;
  loading: boolean;
  modulesLength: number;
  isPaused?: boolean;
  resetKey? : string | number;
  onSubmit: () => void | Promise<void>;
}) {
  const hasSubmittedRef = useRef(false);

  useEffect(() => {
    hasSubmittedRef.current = false;
  }, [params.resetKey]);

  useEffect(() => {
    if (params.isPaused) return;

    if (
      params.remainingTime === 0 &&
      !params.loading &&
      params.modulesLength > 0 &&
      !hasSubmittedRef.current
    ) {
      hasSubmittedRef.current = true;
      toast.warning("Time's up!", {
        description: "Submitting module...",
      });
      void params.onSubmit();
    }
  }, [
    params.remainingTime,
    params.loading,
    params.modulesLength,
    params.isPaused,
  ]);

  return {
    reset: () => {
      hasSubmittedRef.current = false;
    },
  };
}