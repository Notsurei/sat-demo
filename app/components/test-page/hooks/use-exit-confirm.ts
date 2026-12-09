"use client";

import { useState } from "react";
import type { ConfirmConfig } from "@/types/test-page";

export function useExitConfirm() {
  const [confirmConfig, setConfirmConfig] = useState<ConfirmConfig | null>(
    null,
  );

  const askConfirm = (config: ConfirmConfig) => setConfirmConfig(config);
  const closeConfirm = () => setConfirmConfig(null);

  return { confirmConfig, askConfirm, closeConfirm };
}