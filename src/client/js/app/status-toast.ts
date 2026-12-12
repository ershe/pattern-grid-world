const DEFAULT_DISMISS_MS = 3000;
const ERROR_DISMISS_MS = 4500;

export interface StatusToastOptions {
  toastElement: HTMLElement;
  messageElement: HTMLElement;
  defaultDurationMs?: number;
  errorDurationMs?: number;
}

export interface StatusToastController {
  show: (message: string, isError?: boolean) => void;
  hide: () => void;
}

/**
 * Displays transient status/error messages in a floating alert box that
 * automatically disappears after a short delay.
 */
export function createStatusToast({
  toastElement,
  messageElement,
  defaultDurationMs = DEFAULT_DISMISS_MS,
  errorDurationMs = ERROR_DISMISS_MS,
}: StatusToastOptions): StatusToastController {
  let hideTimerId: ReturnType<typeof setTimeout> | null = null;

  function hide(): void {
    if (hideTimerId !== null) {
      clearTimeout(hideTimerId);
      hideTimerId = null;
    }
    toastElement.classList.add("hidden");
  }

  function show(message: string, isError = false): void {
    if (hideTimerId !== null) {
      clearTimeout(hideTimerId);
      hideTimerId = null;
    }

    messageElement.textContent = message;
    toastElement.setAttribute("role", isError ? "alert" : "status");
    toastElement.classList.toggle("border-red-400/30", isError);
    toastElement.classList.toggle("bg-red-950/90", isError);
    toastElement.classList.toggle("text-red-200", isError);
    toastElement.classList.toggle("border-white/[0.08]", !isError);
    toastElement.classList.toggle("bg-[#080c16]/95", !isError);
    toastElement.classList.toggle("text-white/85", !isError);
    toastElement.classList.remove("hidden");

    const delay = isError ? errorDurationMs : defaultDurationMs;
    hideTimerId = setTimeout(() => {
      hideTimerId = null;
      toastElement.classList.add("hidden");
    }, delay);
  }

  return { show, hide };
}
