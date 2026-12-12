import type { SymmetryRewardResult } from "../symmetry/index.ts";
import { formatDuration } from "./stats.ts";

export interface AchievementDialogOptions {
  dialog: HTMLDialogElement;
  rarityEl: HTMLElement;
  headingEl: HTMLElement;
  pointsEl: HTMLElement;
  totalScoreEl: HTMLElement;
  gridSizeEl: HTMLElement;
  durationEl: HTMLElement;
  triggersEl: HTMLElement;
  closeButton: HTMLButtonElement;
  onClose: () => void;
}

export interface AchievementShowPayload {
  kind: string;
  elapsedMs: number;
  triggers: number;
  reward: SymmetryRewardResult;
  totalScore: number;
  gridSide: number;
}

export interface AchievementDialog {
  show: (payload: AchievementShowPayload) => void;
}

export function createAchievementDialog({
  dialog,
  rarityEl,
  headingEl,
  pointsEl,
  totalScoreEl,
  gridSizeEl,
  durationEl,
  triggersEl,
  closeButton,
  onClose,
}: AchievementDialogOptions): AchievementDialog {
  closeButton.addEventListener("click", () => {
    dialog.close();
    onClose();
  });

  return {
    show({ kind, elapsedMs, triggers, reward, totalScore, gridSide }: AchievementShowPayload): void {
      rarityEl.textContent = reward.tier;
      headingEl.textContent = kind;
      pointsEl.textContent = `+${reward.points.toLocaleString()} pts (${reward.basePoints} × ${reward.multiplier}×)`;
      totalScoreEl.textContent = `${totalScore.toLocaleString()} pts`;
      gridSizeEl.textContent = `${gridSide}×${gridSide} (${gridSide * gridSide} cells)`;
      durationEl.textContent = formatDuration(elapsedMs);
      triggersEl.textContent = String(triggers);

      if (typeof dialog.showModal === "function" && !dialog.open) {
        dialog.showModal();
      }
    },
  };
}
