"use client";

import { useEffect } from "react";

export function useTimerTick(isRunning: boolean, tick: () => void) {
  useEffect(() => {
    if (!isRunning) return;
    const id = window.setInterval(() => tick(), 1000);
    return () => window.clearInterval(id);
  }, [isRunning, tick]);
}