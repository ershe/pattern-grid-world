// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAchievementDialog } from "../src/client/js/app/achievement-dialog.ts";
import { createGridController } from "../src/client/js/app/grid.ts";
import { createMobileNavController } from "../src/client/js/app/mobile-nav.ts";
import { createStatsController } from "../src/client/js/app/stats.ts";

describe("createStatsController (jsdom)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.body.innerHTML = `
      <div id="live-stats" class="hidden">
        <span id="live-clock">0.0s</span>
        <span id="live-triggers">0 triggers</span>
      </div>
      <span id="total-score">0 pts</span>
    `;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("restores saved elapsed time and triggers and resumes from where it left off", () => {
    vi.useFakeTimers();
    const liveStatsElement = document.getElementById("live-stats")!;
    const liveClockElement = document.getElementById("live-clock")!;
    const liveTriggersElement = document.getElementById("live-triggers")!;
    const totalScoreElement = document.getElementById("total-score")!;

    const stats = createStatsController({
      liveStatsElement,
      liveClockElement,
      liveTriggersElement,
      totalScoreElement,
      initialScore: 0,
    });

    stats.restoreAttempt(12_400, 17);
    expect(stats.getElapsedMs()).toBe(12_400);
    expect(stats.getTriggerCount()).toBe(17);
    expect(liveStatsElement.classList.contains("hidden")).toBe(false);
    expect(liveClockElement.textContent).toBe("12.4s");
    expect(liveTriggersElement.textContent).toBe("17 triggers");

    stats.startClock();
    vi.advanceTimersByTime(500);
    stats.stopClock(false);

    expect(stats.getElapsedMs()).toBe(12_900);
    expect(liveClockElement.textContent).toBe("12.9s");

    stats.resetAttempt();
    expect(stats.getElapsedMs()).toBe(0);
    expect(stats.getTriggerCount()).toBe(0);
  });
});

describe("createGridController (jsdom)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.body.innerHTML = `
      <div id="live-stats" class="hidden">
        <span id="live-clock">0.0s</span>
        <span id="live-triggers">0 triggers</span>
      </div>
      <span id="total-score">0 pts</span>
      <button id="toggle-erase-mode" type="button">Erase</button>
      <button class="grid-size-btn" data-grid-side="4" type="button">4x4</button>
      <div id="triangle-grid"></div>
    `;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("loads an ongoing pattern with saved clock and continues ticking on interaction", () => {
    vi.useFakeTimers();
    const liveStatsElement = document.getElementById("live-stats")!;
    const liveClockElement = document.getElementById("live-clock")!;
    const liveTriggersElement = document.getElementById("live-triggers")!;
    const totalScoreElement = document.getElementById("total-score")!;

    const stats = createStatsController({
      liveStatsElement,
      liveClockElement,
      liveTriggersElement,
      totalScoreElement,
      initialScore: 0,
    });

    const onStatus = vi.fn();
    const onCohesionAchieved = vi.fn();
    const grid = createGridController({
      gridElement: document.getElementById("triangle-grid")!,
      gridSizeButtons: Array.from(document.querySelectorAll<HTMLButtonElement>(".grid-size-btn")),
      toggleEraseButton: document.getElementById("toggle-erase-mode") as HTMLButtonElement,
      stats,
      onStatus,
      onCohesionAchieved,
    });

    grid.buildGrid(4);
    const ongoingState = "1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0";
    grid.applyPatternString(ongoingState, null, { durationMs: 8500, triggers: 5 });

    expect(grid.isReadOnly()).toBe(false);
    expect(stats.getElapsedMs()).toBe(8500);
    expect(stats.getTriggerCount()).toBe(5);
    expect(liveStatsElement.classList.contains("hidden")).toBe(false);
    expect(liveClockElement.textContent).toBe("8.5s");
    expect(liveTriggersElement.textContent).toBe("5 triggers");

    // Simulate clicking cell 1 to resume editing
    const cell1 = grid.getCells()[1];
    cell1.click();

    vi.advanceTimersByTime(1000);
    expect(stats.getElapsedMs()).toBe(9500);
    expect(stats.getTriggerCount()).toBe(6);
    expect(liveClockElement.textContent).toBe("9.5s");
  });

  it("marks completed patterns as read-only and does not restore attempt clock", () => {
    const liveStatsElement = document.getElementById("live-stats")!;
    const stats = createStatsController({
      liveStatsElement,
      liveClockElement: document.getElementById("live-clock")!,
      liveTriggersElement: document.getElementById("live-triggers")!,
      totalScoreElement: document.getElementById("total-score")!,
      initialScore: 0,
    });

    const grid = createGridController({
      gridElement: document.getElementById("triangle-grid")!,
      gridSizeButtons: Array.from(document.querySelectorAll<HTMLButtonElement>(".grid-size-btn")),
      toggleEraseButton: document.getElementById("toggle-erase-mode") as HTMLButtonElement,
      stats,
      onStatus: vi.fn(),
      onCohesionAchieved: vi.fn(),
    });

    grid.buildGrid(4);
    const pinwheelState = "1 1 1 2 4 1 2 2 4 4 3 2 4 3 3 3";
    grid.applyPatternString(pinwheelState, "4-Fold Pinwheel Symmetry", {
      durationMs: 14_250,
      triggers: 28,
    });

    expect(grid.isReadOnly()).toBe(true);
    expect(stats.getElapsedMs()).toBe(0);
    expect(stats.getTriggerCount()).toBe(0);
    expect(liveStatsElement.classList.contains("hidden")).toBe(true);
  });
});

describe("createAchievementDialog (jsdom)", () => {
  it("populates fields, opens modal, and triggers onClose", () => {
    document.body.innerHTML = `
      <dialog id="achievement-dialog">
        <span id="achievement-rarity"></span>
        <h2 id="achievement-heading"></h2>
        <dd id="achievement-points"></dd>
        <dd id="achievement-total-score"></dd>
        <dd id="achievement-grid-size"></dd>
        <dd id="achievement-duration"></dd>
        <dd id="achievement-triggers"></dd>
        <button id="close-achievement-dialog" type="button">Close</button>
      </dialog>
    `;

    const dialog = document.getElementById("achievement-dialog") as HTMLDialogElement;
    dialog.showModal = vi.fn(() => {
      dialog.setAttribute("open", "");
    });
    dialog.close = vi.fn(() => {
      dialog.removeAttribute("open");
    });

    const onClose = vi.fn();
    const closeButton = document.getElementById("close-achievement-dialog") as HTMLButtonElement;
    const controller = createAchievementDialog({
      dialog,
      rarityEl: document.getElementById("achievement-rarity")!,
      headingEl: document.getElementById("achievement-heading")!,
      pointsEl: document.getElementById("achievement-points")!,
      totalScoreEl: document.getElementById("achievement-total-score")!,
      gridSizeEl: document.getElementById("achievement-grid-size")!,
      durationEl: document.getElementById("achievement-duration")!,
      triggersEl: document.getElementById("achievement-triggers")!,
      closeButton,
      onClose,
    });

    controller.show({
      kind: "4-Fold Pinwheel Symmetry",
      elapsedMs: 14_250,
      triggers: 28,
      reward: { points: 350, basePoints: 350, multiplier: 1, tier: "Mythic" },
      totalScore: 700,
      gridSide: 4,
    });

    expect(dialog.showModal).toHaveBeenCalledOnce();
    expect(document.getElementById("achievement-rarity")?.textContent).toBe("Mythic");
    expect(document.getElementById("achievement-heading")?.textContent).toBe(
      "4-Fold Pinwheel Symmetry",
    );
    expect(document.getElementById("achievement-duration")?.textContent).toBe("14.3s");

    closeButton.click();
    expect(dialog.close).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe("createMobileNavController (jsdom)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.body.innerHTML = `
      <button id="toggle-header-nav" type="button" aria-expanded="true" aria-controls="header-nav">
        <svg id="toggle-header-nav-icon"></svg>
      </button>
      <nav id="header-nav" class="flex sm:flex"></nav>
    `;
  });

  it("toggles mobile nav visibility, aria attributes, icon rotation, and persists state", () => {
    const navElement = document.getElementById("header-nav")!;
    const toggleButton = document.getElementById("toggle-header-nav") as HTMLButtonElement;
    const toggleIcon = document.getElementById("toggle-header-nav-icon") as unknown as SVGElement;

    const controller = createMobileNavController({
      navElement,
      toggleButton,
      toggleIcon,
    });

    expect(controller.isMinimized()).toBe(false);
    expect(navElement.classList.contains("hidden")).toBe(false);
    expect(navElement.classList.contains("flex")).toBe(true);
    expect(toggleButton.getAttribute("aria-expanded")).toBe("true");
    expect(toggleIcon.classList.contains("rotate-180")).toBe(false);

    toggleButton.click();

    expect(controller.isMinimized()).toBe(true);
    expect(navElement.classList.contains("hidden")).toBe(true);
    expect(navElement.classList.contains("flex")).toBe(false);
    expect(toggleButton.getAttribute("aria-expanded")).toBe("false");
    expect(toggleButton.getAttribute("aria-label")).toBe("Expand navigation");
    expect(toggleIcon.classList.contains("rotate-180")).toBe(true);

    const restoredController = createMobileNavController({
      navElement,
      toggleButton,
      toggleIcon,
    });
    expect(restoredController.isMinimized()).toBe(true);
  });
});
