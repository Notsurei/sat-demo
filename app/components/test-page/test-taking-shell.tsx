"use client";

import React from "react";

import FullTestHeader from "@/app/components/test-page/TestHeader";
import FullTestMain from "@/app/components/test-page/TestBody";
import FullTestFooter from "@/app/components/test-page/TestFooter";
import ConfirmModal from "@/app/components/test-page/confirm-modal";
import TestToolModals from "@/app/components/test-page/test-tools-modal";
import {
  TestLoadingState,
  TestErrorState,
} from "@/app/components/test-page/test-state-display";

import type { ConfirmConfig } from "@/types/test-page";

export interface TestTakingShellProps {
  loading: boolean;
  loadingLabel: string;
  error: string | null;
  hasCurrentModule: boolean;
  hasCurrentQuestion: boolean;

  headerProps: React.ComponentProps<typeof FullTestHeader>;

  mainProps: React.ComponentProps<typeof FullTestMain>;

  footerProps: React.ComponentProps<typeof FullTestFooter>;

  showCalculator: boolean;
  onCalculatorClose: () => void;
  showReference: boolean;
  onReferenceChange: (open: boolean) => void;

  confirmConfig: ConfirmConfig | null;
  onConfirmClose: () => void;

  extra?: React.ReactNode;
}

export function TestTakingShell({
  loading,
  loadingLabel,
  error,
  hasCurrentModule,
  hasCurrentQuestion,
  headerProps,
  mainProps,
  footerProps,
  showCalculator,
  onCalculatorClose,
  showReference,
  onReferenceChange,
  confirmConfig,
  onConfirmClose,
  extra,
}: TestTakingShellProps) {
  if (loading) return <TestLoadingState label={loadingLabel} />;

  if (error || !hasCurrentModule || !hasCurrentQuestion) {
    return <TestErrorState message={error || "Session not found"} />;
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden">
      <FullTestHeader {...headerProps} />
      <FullTestMain {...mainProps} />
      <FullTestFooter {...footerProps} />

      {extra}

      <TestToolModals
        showCalculator={showCalculator}
        onCalculatorClose={onCalculatorClose}
        showReference={showReference}
        onReferenceChange={onReferenceChange}
      />

      <ConfirmModal config={confirmConfig} onClose={onConfirmClose} />
    </div>
  );
}