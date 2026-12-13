import {
  fetchNickname,
  generateRecoveryCode,
  restoreSession,
  saveNickname,
} from "./api.ts";

const COPY_FEEDBACK_MS = 1500;

export interface AccountDialogOptions {
  dialog: HTMLDialogElement;
  openButton: HTMLButtonElement;
  closeButton: HTMLButtonElement;
  nicknameForm: HTMLFormElement;
  nicknameInput: HTMLInputElement;
  nicknameClearButton: HTMLButtonElement;
  nicknameStatusElement: HTMLElement;
  getCodeButton: HTMLButtonElement;
  codeBox: HTMLElement;
  codeText: HTMLElement;
  copyCodeButton: HTMLButtonElement;
  restoreForm: HTMLFormElement;
  restoreInput: HTMLInputElement;
  restoreButton: HTMLButtonElement;
  restoreFeedbackElement: HTMLElement;
  onRestored?: () => Promise<void> | void;
  onNicknameChange?: (nickname: string | null) => void;
}

export interface AccountDialogController {
  open: () => void;
  close: () => void;
  isOpen: () => boolean;
  syncNickname: () => Promise<void>;
}

function getErrorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

/**
 * Manages the Player & Sync modal (opt-in nickname, recovery code backup, and session restore).
 */
export function createAccountDialog({
  dialog,
  openButton,
  closeButton,
  nicknameForm,
  nicknameInput,
  nicknameClearButton,
  nicknameStatusElement,
  getCodeButton,
  codeBox,
  codeText,
  copyCodeButton,
  restoreForm,
  restoreInput,
  restoreButton,
  restoreFeedbackElement,
  onRestored,
  onNicknameChange,
}: AccountDialogOptions): AccountDialogController {
  function setNicknameStatus(message: string, isError = false): void {
    nicknameStatusElement.textContent = message;
    nicknameStatusElement.classList.remove("text-red-400", "text-emerald-300", "text-white/50");
    if (!message) {
      nicknameStatusElement.classList.add("text-white/50");
    } else {
      nicknameStatusElement.classList.add(isError ? "text-red-400" : "text-emerald-300");
    }
  }

  function setRestoreFeedback(message: string, isError = false): void {
    restoreFeedbackElement.textContent = message;
    restoreFeedbackElement.classList.remove("hidden", "text-red-400", "text-emerald-300");
    restoreFeedbackElement.classList.add(isError ? "text-red-400" : "text-emerald-300");
  }

  async function syncNickname(): Promise<void> {
    try {
      const nickname = await fetchNickname();
      nicknameInput.value = nickname ?? "";
      setNicknameStatus("");
      onNicknameChange?.(nickname);
    } catch {
      // Keep current input state if nickname lookup is temporarily unreachable.
    }
  }

  const nicknameSubmitButton = nicknameForm.querySelector<HTMLButtonElement>('button[type="submit"]');
  const setNicknameBusy = (busy: boolean): void => {
    if (nicknameSubmitButton) nicknameSubmitButton.disabled = busy;
    nicknameClearButton.disabled = busy;
  };

  async function submitNickname(rawValue: string, cleared: boolean): Promise<void> {
    setNicknameBusy(true);
    setNicknameStatus("");
    try {
      const saved = await saveNickname(rawValue);
      nicknameInput.value = saved ?? "";
      onNicknameChange?.(saved);
      setNicknameStatus(
        cleared || saved === null ? "Nickname cleared." : `Saved as ${saved}.`,
      );
    } catch (err) {
      setNicknameStatus(getErrorMessage(err, "Failed to update nickname."), true);
    } finally {
      setNicknameBusy(false);
    }
  }

  nicknameForm.addEventListener("submit", (event) => {
    event.preventDefault();
    void submitNickname(nicknameInput.value, false);
  });

  nicknameClearButton.addEventListener("click", () => {
    void submitNickname("", true);
  });

  getCodeButton.addEventListener("click", async () => {
    getCodeButton.disabled = true;
    restoreFeedbackElement.classList.add("hidden");
    try {
      const code = await generateRecoveryCode();
      codeText.textContent = code;
      codeBox.classList.remove("hidden");
      codeBox.classList.add("flex");
    } catch (err) {
      setRestoreFeedback(getErrorMessage(err, "Failed to generate recovery code."), true);
    } finally {
      getCodeButton.disabled = false;
    }
  });

  copyCodeButton.addEventListener("click", async () => {
    if (!codeText.textContent) return;
    try {
      await navigator.clipboard.writeText(codeText.textContent);
      copyCodeButton.textContent = "Copied";
      setTimeout(() => {
        copyCodeButton.textContent = "Copy";
      }, COPY_FEEDBACK_MS);
    } catch {
      setRestoreFeedback("Copy failed. Please copy the code manually.", true);
    }
  });

  restoreForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const code = restoreInput.value.trim();
    if (!code) {
      setRestoreFeedback("Enter a recovery code.", true);
      return;
    }
    restoreButton.disabled = true;
    restoreFeedbackElement.classList.add("hidden");
    try {
      await restoreSession(code);
      restoreInput.value = "";
      if (onRestored) {
        await onRestored();
      }
      setRestoreFeedback("Patterns restored.");
    } catch (err) {
      setRestoreFeedback(getErrorMessage(err, "Failed to restore session."), true);
    } finally {
      restoreButton.disabled = false;
    }
  });

  function isOpen(): boolean {
    return dialog.open;
  }

  function open(): void {
    if (!dialog.open) {
      dialog.showModal();
    }
  }

  function close(): void {
    if (dialog.open) {
      dialog.close();
      openButton.focus();
    }
  }

  openButton.addEventListener("click", open);
  closeButton.addEventListener("click", close);
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) {
      close();
    }
  });

  return {
    open,
    close,
    isOpen,
    syncNickname,
  };
}
