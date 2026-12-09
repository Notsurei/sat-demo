import { Button } from "@heroui/react";
import React from "react";

export interface BreakState {
  endsAtMs: number;
  durationSeconds: number;
  nextSectionSessionId: string;
  nextExamSectionId: string;
  nextSectionTitle: string;
  nextSectionOrder: number;
}

export default function BreakScreen({
  breakState,
  breakRemaining,
  isSubmitting,
  onSkip,
}: {
  breakState: BreakState;
  breakRemaining: number;
  isSubmitting: boolean;
  onSkip: () => void;
}) {
  const frozenRef = React.useRef(breakRemaining);

  React.useEffect(() => {
    if (!isSubmitting) {
      frozenRef.current = breakRemaining;
    }
  }, [breakRemaining, isSubmitting]);

  const displayRemaining = isSubmitting ? frozenRef.current : breakRemaining;

  const isAutoStarting = breakRemaining <= 0 && !isSubmitting;
  const busy = isSubmitting || isAutoStarting;

  const formatCountdown = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  };

  const progress =
    breakState.durationSeconds > 0
      ? Math.min(
        100,
        Math.max(
          0,
          ((breakState.durationSeconds - displayRemaining) /
            breakState.durationSeconds) *
          100,
        ),
      )
      : 0;

  return (
    <main className="flex min-h-screen items-center justify-center bg-default-50 px-5 py-10 dark:bg-default-900">
      <div className="w-full max-w-sm text-center">
        <div className="mb-6 text-5xl">{busy ? "⏳" : "☕"}</div>

        <h1 className="mb-2 text-2xl font-bold text-foreground">
          {busy ? "Starting next section…" : "Break time"}
        </h1>

        <p className="mb-8 text-sm text-default-500">
          {busy
            ? "Please wait a moment."
            : "Relax before starting the next section."}
        </p>

        <div className="mb-2 font-mono text-7xl font-bold tabular-nums text-foreground">
          {formatCountdown(displayRemaining)}
        </div>

        <div className="mb-8 h-1.5 overflow-hidden rounded-full bg-default-200 dark:bg-default-700">
          <div
            className={`h-full rounded-full bg-primary ${busy ? "" : "transition-all duration-1000 ease-linear"
              }`}
            style={{ width: `${busy ? 100 : progress}%` }}
          />
        </div>

        {!busy && (
          <p className="mb-6 text-sm text-default-500">
            Next: <span className="font-semibold text-foreground">{breakState.nextSectionTitle}</span>
          </p>
        )}

        <Button
          onPress={onSkip}
          isDisabled={busy}
          className="h-12 w-full rounded-xl bg-primary text-base font-semibold text-white disabled:opacity-60"
          size="lg"
        >
          {busy ? (
            <span className="flex items-center justify-center gap-2">
              <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
              Starting…
            </span>
          ) : (
            "Skip break"
          )}
        </Button>

        {!busy && (
          <p className="mt-4 text-xs text-default-400">
            Starts automatically when timer ends
          </p>
        )}
      </div>
    </main>
  );
}