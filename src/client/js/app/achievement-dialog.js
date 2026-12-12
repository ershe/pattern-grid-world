import { formatDuration } from "./stats.js";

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
}) {
  closeButton.addEventListener("click", () => {
    dialog.close();
    onClose();
  });

  return {
    show({ kind, elapsedMs, triggers, reward, totalScore, gridSide }) {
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
