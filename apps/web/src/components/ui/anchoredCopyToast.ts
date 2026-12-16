import type { RefObject } from "react";
import { type M, msg } from "gt-react";

import { anchoredToastManager } from "./toast";

export const ANCHORED_COPY_TOAST_TIMEOUT_MS = 1000;

// Only inline-code click-to-copy uses this: it has no button state to show the copy.
export function showAnchoredCopySuccessToast(ref: RefObject<HTMLElement | null>, m: M) {
  if (!ref.current) return;
  anchoredToastManager.add({
    data: {
      tooltipStyle: true,
    },
    positionerProps: {
      anchor: ref.current,
    },
    timeout: ANCHORED_COPY_TOAST_TIMEOUT_MS,
    title: m(msg("Copied!")),
  });
}

export function showAnchoredCopyErrorToast(ref: RefObject<HTMLElement | null>, error: Error, m: M) {
  if (!ref.current) return;
  anchoredToastManager.add({
    type: "error",
    positionerProps: {
      anchor: ref.current,
    },
    title: m(msg("Failed to copy")),
    description: error.message,
  });
}
