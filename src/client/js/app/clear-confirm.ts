export const CLEAR_CONFIRM_WINDOW_MS = 4500;

export interface ClearConfirmOptions {
  onWarn: () => void;
  onConfirm: () => void;
  windowMs?: number;
}

export interface ClearConfirmController {
  trigger: () => void;
  reset: () => void;
}

/**
 * Requires two consecutive triggers within a short window before confirming a destructive clear.
 */
export function createClearConfirmHandler({
  onWarn,
  onConfirm,
  windowMs = CLEAR_CONFIRM_WINDOW_MS,
}: ClearConfirmOptions): ClearConfirmController {
  let pending = false;
  let timerId: ReturnType<typeof setTimeout> | null = null;

  function reset(): void {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
    pending = false;
  }

  function trigger(): void {
    if (pending) {
      reset();
      onConfirm();
      return;
    }

    pending = true;
    timerId = setTimeout(() => {
      timerId = null;
      pending = false;
    }, windowMs);
    onWarn();
  }

  return { trigger, reset };
}
