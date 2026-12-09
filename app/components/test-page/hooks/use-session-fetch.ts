"use client";

import { useCallback } from "react";
import axios from "axios";

export function useSessionFetch<T>(params: {
  sessionId: string | null | undefined;
  apiBase: string;
  adapter: (raw: any, sessionId: string) => T;
}) {
  const { sessionId, apiBase, adapter } = params;

  return useCallback(async (): Promise<T | null> => {
    if (!sessionId) return null;
    try {
      const res = await axios.get(`${apiBase}/sessions/${sessionId}`, {
        withCredentials: true,
      });
      if (!res.data?.success) return null;
      return adapter(res.data.data, sessionId);
    } catch {
      return null;
    }
  }, [sessionId, apiBase, adapter]);
}