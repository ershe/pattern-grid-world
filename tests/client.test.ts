// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAchievementDialog } from "../src/client/js/app/achievement-dialog.ts";
import { createActionsMenuController } from "../src/client/js/app/actions-menu.ts";
import { createClearConfirmHandler } from "../src/client/js/app/clear-confirm.ts";
import {
  easeOutCubic,
  interpolateRgba,
  parseCssColor,
  rgbaEquals,
  rgbaToCss,
} from "../src/client/js/app/color-tween.ts";
import { createGridController } from "../src/client/js/app/grid.ts";
import { createLeaderboardController } from "../src/client/js/app/leaderboard.ts";
import { createMobileNavController } from "../src/client/js/app/mobile-nav.ts";
import { createPatternThumbnailSvg } from "../src/client/js/app/pattern-thumbnail.ts";
import { createStatsController } from "../src/client/js/app/stats.ts";
import { createStatusToast } from "../src/client/js/app/status-toast.ts";
import { getDailyProgress, recordDailyCompletion } from "../src/client/js/app/storage.ts";
import { createDefaultPairGenerator, createMlArena, renderMonochromeGridSvg } from "../src/client/js/ml/arena.ts";
import { generatePuzzle } from "../src/client/js/ml/daily-puzzle.ts";
import { createSeedState, decodeStateToGrid, growPattern } from "../src/client/js/ml/generator-nca.ts";
import { loadSession } from "../src/client/js/ml/runtime.ts";
import { createScreensaver } from "../src/client/js/ml/screensaver.ts";
import { detectGridCohesion, isTransformInvariant } from "../src/client/js/symmetry/index.ts";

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
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    window.localStorage.clear();
    document.body.innerHTML = `
      <div id="live-stats" class="hidden">
        <span id="live-clock">0.0s</span>
        <span id="live-triggers">0 triggers</span>
      </div>
      <span id="total-score">0 pts</span>
      <button id="toggle-erase-mode" type="button">Erase</button>
      <button class="grid-size-btn" data-grid-side="4" type="button">4x4</button>
      <button class="grid-size-btn" data-grid-side="8" type="button">8x8</button>
      <div id="triangle-grid"></div>
    `;
  });

  afterEach(() => {
    vi.restoreAllMocks();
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

  it("moves focus with keyboard arrow keys and does not steal focus on pointer drag", () => {
    const stats = createStatsController({
      liveStatsElement: document.getElementById("live-stats")!,
      liveClockElement: document.getElementById("live-clock")!,
      liveTriggersElement: document.getElementById("live-triggers")!,
      totalScoreElement: document.getElementById("total-score")!,
      initialScore: 0,
    });

    const gridElement = document.getElementById("triangle-grid")!;
    vi.spyOn(gridElement, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 400,
      height: 400,
      right: 400,
      bottom: 400,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    const grid = createGridController({
      gridElement,
      gridSizeButtons: Array.from(document.querySelectorAll<HTMLButtonElement>(".grid-size-btn")),
      toggleEraseButton: document.getElementById("toggle-erase-mode") as HTMLButtonElement,
      stats,
      onStatus: vi.fn(),
      onCohesionAchieved: vi.fn(),
    });

    grid.buildGrid(4);
    const cells = grid.getCells();
    cells[0].focus();
    cells[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(document.activeElement).toBe(cells[1]);

    // Pointer drag should not programmatically focus cells[6]
    cells[0].dispatchEvent(new Event("pointerdown", { bubbles: true }));
    const moveEvent = new Event("pointermove", { bubbles: true }) as Event & {
      clientX: number;
      clientY: number;
    };
    Object.defineProperty(moveEvent, "clientX", { value: 250 });
    Object.defineProperty(moveEvent, "clientY", { value: 150 });
    window.dispatchEvent(moveEvent);
    expect(document.activeElement).not.toBe(cells[6]);
    window.dispatchEvent(new Event("pointerup"));
  });

  it("does not trigger win state when completing an already-achieved grid sequence", () => {
    const stats = createStatsController({
      liveStatsElement: document.getElementById("live-stats")!,
      liveClockElement: document.getElementById("live-clock")!,
      liveTriggersElement: document.getElementById("live-triggers")!,
      totalScoreElement: document.getElementById("total-score")!,
      initialScore: 0,
    });

    const onStatus = vi.fn();
    const onCohesionAchieved = vi.fn();
    const pinwheelState = "1 1 1 2 4 1 2 2 4 4 3 2 4 3 3 3";

    const grid = createGridController({
      gridElement: document.getElementById("triangle-grid")!,
      gridSizeButtons: Array.from(document.querySelectorAll<HTMLButtonElement>(".grid-size-btn")),
      toggleEraseButton: document.getElementById("toggle-erase-mode") as HTMLButtonElement,
      stats,
      onStatus,
      onCohesionAchieved,
      isAlreadyAchieved: (state) => state === pinwheelState,
    });

    grid.buildGrid(4);
    // Load one cell away from pinwheelState (cell 0 is 0 instead of 1)
    const almostPinwheel = "0 1 1 2 4 1 2 2 4 4 3 2 4 3 3 3";
    grid.applyPatternString(almostPinwheel);
    expect(grid.isReadOnly()).toBe(false);

    // Click cell 0 to complete the exact same pinwheelState sequence
    grid.getCells()[0].click();

    expect(grid.serializeState()).toBe(pinwheelState);
    expect(onCohesionAchieved).not.toHaveBeenCalled();
    expect(onStatus).toHaveBeenCalledWith(
      "Pattern sequence already achieved — try a different variation.",
    );
  });

  it("focuses the upper-left grid cell when switching grid sizes", () => {
    const stats = createStatsController({
      liveStatsElement: document.getElementById("live-stats")!,
      liveClockElement: document.getElementById("live-clock")!,
      liveTriggersElement: document.getElementById("live-triggers")!,
      totalScoreElement: document.getElementById("total-score")!,
      initialScore: 0,
    });

    const size8Button = document.querySelector<HTMLButtonElement>('[data-grid-side="8"]')!;
    const grid = createGridController({
      gridElement: document.getElementById("triangle-grid")!,
      gridSizeButtons: Array.from(document.querySelectorAll<HTMLButtonElement>(".grid-size-btn")),
      toggleEraseButton: document.getElementById("toggle-erase-mode") as HTMLButtonElement,
      stats,
      onStatus: vi.fn(),
      onCohesionAchieved: vi.fn(),
    });

    grid.buildGrid(4);
    size8Button.focus();
    size8Button.click();

    expect(grid.getCurrentSide()).toBe(8);
    expect(document.activeElement).toBe(grid.getCells()[0]);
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

describe("color-tween helpers", () => {
  it("parses hex, hsl, and hsla colors and interpolates smoothly", () => {
    expect(parseCssColor("#94a3b8")).toEqual({ r: 148, g: 163, b: 184, a: 1 });
    expect(parseCssColor("hsl(0, 100%, 50%)")).toEqual({ r: 255, g: 0, b: 0, a: 1 });
    expect(parseCssColor("hsla(240, 100%, 50%, 0.5)")).toEqual({ r: 0, g: 0, b: 255, a: 0.5 });

    const mid = interpolateRgba(
      { r: 0, g: 0, b: 0, a: 0 },
      { r: 200, g: 100, b: 50, a: 1 },
      0.5,
    );
    expect(mid).toEqual({ r: 100, g: 50, b: 25, a: 0.5 });
    expect(rgbaToCss(mid)).toBe("rgba(100, 50, 25, 0.5)");
    expect(rgbaEquals(mid, { r: 100, g: 50, b: 25, a: 0.5 })).toBe(true);
    expect(easeOutCubic(0)).toBe(0);
    expect(easeOutCubic(1)).toBe(1);
    expect(easeOutCubic(0.5)).toBeGreaterThan(0.5);
  });
});

describe("createStatusToast (jsdom)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows status and error alerts and auto-dismisses after timeout", () => {
    vi.useFakeTimers();
    document.body.innerHTML = `
      <div id="status-toast" class="hidden" role="status">
        <p id="status-message"></p>
      </div>
    `;

    const toastElement = document.getElementById("status-toast")!;
    const messageElement = document.getElementById("status-message")!;
    const toast = createStatusToast({
      toastElement,
      messageElement,
      defaultDurationMs: 2000,
      errorDurationMs: 4000,
    });

    toast.show("Pattern saved.");
    expect(toastElement.classList.contains("hidden")).toBe(false);
    expect(toastElement.getAttribute("role")).toBe("status");
    expect(messageElement.textContent).toBe("Pattern saved.");

    vi.advanceTimersByTime(1999);
    expect(toastElement.classList.contains("hidden")).toBe(false);

    vi.advanceTimersByTime(1);
    expect(toastElement.classList.contains("hidden")).toBe(true);

    toast.show("Failed to save pattern.", true);
    expect(toastElement.classList.contains("hidden")).toBe(false);
    expect(toastElement.getAttribute("role")).toBe("alert");
    expect(toastElement.classList.contains("text-red-200")).toBe(true);

    vi.advanceTimersByTime(4000);
    expect(toastElement.classList.contains("hidden")).toBe(true);
  });
});

describe("createClearConfirmHandler", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("warns on first click and confirms on second click within the window", () => {
    vi.useFakeTimers();
    const onWarn = vi.fn();
    const onConfirm = vi.fn();
    const handler = createClearConfirmHandler({ onWarn, onConfirm, windowMs: 4000 });

    handler.trigger();
    expect(onWarn).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();

    vi.advanceTimersByTime(2000);
    handler.trigger();
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onWarn).toHaveBeenCalledTimes(1);
  });

  it("resets confirmation state after the timeout expires", () => {
    vi.useFakeTimers();
    const onWarn = vi.fn();
    const onConfirm = vi.fn();
    const handler = createClearConfirmHandler({ onWarn, onConfirm, windowMs: 4000 });

    handler.trigger();
    expect(onWarn).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(4000);
    handler.trigger();
    expect(onWarn).toHaveBeenCalledTimes(2);
    expect(onConfirm).not.toHaveBeenCalled();
  });
});

describe("createActionsMenuController (jsdom)", () => {
  it("toggles menu visibility and closes on outside click or Escape", () => {
    document.body.innerHTML = `
      <button id="toggle-actions-menu" type="button" aria-expanded="false">More</button>
      <div id="actions-menu" class="hidden">
        <button id="save-pattern" type="button">Save</button>
      </div>
      <div id="outside">Outside</div>
    `;

    const toggleButton = document.getElementById("toggle-actions-menu") as HTMLButtonElement;
    const menuElement = document.getElementById("actions-menu")!;
    const outside = document.getElementById("outside")!;

    const menu = createActionsMenuController({ menuElement, toggleButton });
    expect(menu.isOpen()).toBe(false);
    expect(menuElement.classList.contains("hidden")).toBe(true);

    toggleButton.click();
    expect(menu.isOpen()).toBe(true);
    expect(menuElement.classList.contains("hidden")).toBe(false);
    expect(toggleButton.getAttribute("aria-expanded")).toBe("true");

    outside.click();
    expect(menu.isOpen()).toBe(false);
    expect(menuElement.classList.contains("hidden")).toBe(true);
    expect(toggleButton.getAttribute("aria-expanded")).toBe("false");

    toggleButton.click();
    expect(menu.isOpen()).toBe(true);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(menu.isOpen()).toBe(false);
  });
});

describe("createMlArena (jsdom)", () => {
  it("renders pure white monochrome SVG triangles, submits A/B votes via click or arrow keys, and skips without saving", async () => {
    document.body.innerHTML = `
      <button id="open-arena" type="button">Arena</button>
      <dialog id="ml-arena-dialog">
        <span id="ml-arena-counter">0 rated</span>
        <p id="ml-arena-status"></p>
        <button id="close-ml-arena" type="button">Close</button>
        <button id="ml-arena-vote-a" type="button"><div id="ml-arena-board-a"></div></button>
        <button id="ml-arena-vote-b" type="button"><div id="ml-arena-board-b"></div></button>
        <button id="ml-arena-skip" type="button">Skip</button>
      </dialog>
    `;

    const svg = renderMonochromeGridSvg([0, 1, 2, 3], 2);
    const path = svg.querySelector("path");
    expect(path).not.toBeNull();
    expect(path?.getAttribute("fill")).toBe("#ffffff");
    expect(path?.getAttribute("d")?.match(/Z/g)).toHaveLength(4);

    const submitFeedback = vi.fn().mockResolvedValue({ ok: true, id: 1 });
    let pairCounter = 0;
    const generatePair = vi.fn(async () => {
      pairCounter++;
      const a = new Array<number>(16).fill(pairCounter % 4);
      const b = new Array<number>(16).fill((pairCounter + 1) % 4);
      return [a, b] as [number[], number[]];
    });

    const onStatus = vi.fn();
    const statusElement = document.getElementById("ml-arena-status")!;
    const arena = createMlArena({
      dialog: document.getElementById("ml-arena-dialog") as HTMLDialogElement,
      openButton: document.getElementById("open-arena") as HTMLButtonElement,
      closeButton: document.getElementById("close-ml-arena") as HTMLButtonElement,
      candidateAButton: document.getElementById("ml-arena-vote-a") as HTMLButtonElement,
      candidateBButton: document.getElementById("ml-arena-vote-b") as HTMLButtonElement,
      candidateAContainer: document.getElementById("ml-arena-board-a")!,
      candidateBContainer: document.getElementById("ml-arena-board-b")!,
      skipButton: document.getElementById("ml-arena-skip") as HTMLButtonElement,
      counterElement: document.getElementById("ml-arena-counter")!,
      statusElement,
      getGridSize: () => 4,
      onStatus,
      submitFeedback,
      generatePair,
    });

    await arena.open();
    expect(generatePair).toHaveBeenCalledTimes(1);
    const boardAPath = document.getElementById("ml-arena-board-a")?.querySelector("path");
    expect(boardAPath).not.toBeNull();
    expect(boardAPath?.getAttribute("d")?.match(/Z/g)).toHaveLength(16);

    // Click Candidate A -> submits vote A and immediately loads next pair
    (document.getElementById("ml-arena-vote-a") as HTMLButtonElement).click();
    await Promise.resolve();
    expect(submitFeedback).toHaveBeenCalledTimes(1);
    expect(submitFeedback).toHaveBeenLastCalledWith(
      expect.objectContaining({ stage: 1, gridSize: 4, winner: "A" }),
    );
    expect(arena.getRatedCount()).toBe(1);
    expect(document.getElementById("ml-arena-counter")?.textContent).toBe("1 rated");
    expect(generatePair).toHaveBeenCalledTimes(2);

    // ArrowRight -> submits vote B and immediately loads next pair
    document
      .getElementById("ml-arena-dialog")!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    await Promise.resolve();
    expect(submitFeedback).toHaveBeenCalledTimes(2);
    expect(submitFeedback).toHaveBeenLastCalledWith(
      expect.objectContaining({ stage: 1, gridSize: 4, winner: "B" }),
    );
    expect(arena.getRatedCount()).toBe(2);
    expect(generatePair).toHaveBeenCalledTimes(3);

    // Skip -> loads new pair without calling submitFeedback
    (document.getElementById("ml-arena-skip") as HTMLButtonElement).click();
    await Promise.resolve();
    expect(submitFeedback).toHaveBeenCalledTimes(2);
    expect(generatePair).toHaveBeenCalledTimes(4);

    // Feedback submission errors surface inline inside the dialog status element
    submitFeedback.mockRejectedValueOnce(new Error("Rate limit exceeded"));
    (document.getElementById("ml-arena-vote-a") as HTMLButtonElement).click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(statusElement.textContent).toBe("Rate limit exceeded");
    expect(statusElement.classList.contains("text-red-400")).toBe(true);
  });

  it("reveals secret 64x64 and 128x128 ML grid sizes on Shift+M or title dblclick and switches arena generation", async () => {
    document.body.innerHTML = `
      <button id="open-arena" type="button">Arena</button>
      <dialog id="ml-arena-dialog">
        <h2 id="ml-arena-title">Form Arena</h2>
        <span id="ml-arena-size-badge">4×4</span>
        <span id="ml-arena-counter">0 rated</span>
        <div id="ml-arena-secret-sizes" class="hidden">
          <button type="button" data-ml-grid-size="" aria-pressed="true" class="ml-secret-size-btn">Grid</button>
          <button type="button" data-ml-grid-size="64" aria-pressed="false" class="ml-secret-size-btn">64×64</button>
          <button type="button" data-ml-grid-size="128" aria-pressed="false" class="ml-secret-size-btn">128×128</button>
        </div>
        <p id="ml-arena-status"></p>
        <button id="close-ml-arena" type="button">Close</button>
        <button id="ml-arena-vote-a" type="button"><div id="ml-arena-board-a"></div></button>
        <button id="ml-arena-vote-b" type="button"><div id="ml-arena-board-b"></div></button>
        <button id="ml-arena-skip" type="button">Skip</button>
      </dialog>
    `;

    const submitFeedback = vi.fn().mockResolvedValue({ ok: true, id: 1 });
    const generatePair = vi.fn(async (gridSize: number) => {
      const len = gridSize * gridSize;
      return [new Array<number>(len).fill(0), new Array<number>(len).fill(1)] as [number[], number[]];
    });

    const dialog = document.getElementById("ml-arena-dialog") as HTMLDialogElement;
    const secretSizes = document.getElementById("ml-arena-secret-sizes")!;
    const arena = createMlArena({
      dialog,
      openButton: document.getElementById("open-arena") as HTMLButtonElement,
      closeButton: document.getElementById("close-ml-arena") as HTMLButtonElement,
      candidateAButton: document.getElementById("ml-arena-vote-a") as HTMLButtonElement,
      candidateBButton: document.getElementById("ml-arena-vote-b") as HTMLButtonElement,
      candidateAContainer: document.getElementById("ml-arena-board-a")!,
      candidateBContainer: document.getElementById("ml-arena-board-b")!,
      skipButton: document.getElementById("ml-arena-skip") as HTMLButtonElement,
      counterElement: document.getElementById("ml-arena-counter")!,
      sizeBadgeElement: document.getElementById("ml-arena-size-badge"),
      statusElement: document.getElementById("ml-arena-status")!,
      secretSizesContainer: secretSizes,
      secretSizeButtons: Array.from(document.querySelectorAll<HTMLButtonElement>(".ml-secret-size-btn")),
      secretToggleTrigger: document.getElementById("ml-arena-title"),
      getGridSize: () => 24,
      submitFeedback,
      generatePair,
    });

    await arena.open();
    expect(generatePair).toHaveBeenLastCalledWith(24);
    expect(document.getElementById("ml-arena-size-badge")?.textContent).toBe("24×24");
    expect(dialog.classList.contains("max-w-4xl")).toBe(true);
    expect(secretSizes.classList.contains("hidden")).toBe(true);

    dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "M", shiftKey: true }));
    expect(secretSizes.classList.contains("hidden")).toBe(false);

    (document.querySelector('[data-ml-grid-size="64"]') as HTMLButtonElement).click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(generatePair).toHaveBeenLastCalledWith(64);
    expect(document.getElementById("ml-arena-size-badge")?.textContent).toBe("64×64");
    expect(dialog.classList.contains("max-w-6xl")).toBe(true);

    (document.getElementById("ml-arena-vote-a") as HTMLButtonElement).click();
    await Promise.resolve();
    expect(submitFeedback).toHaveBeenLastCalledWith(
      expect.objectContaining({ stage: 1, gridSize: 64, winner: "A" }),
    );

    (document.querySelector('[data-ml-grid-size="128"]') as HTMLButtonElement).click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(generatePair).toHaveBeenLastCalledWith(128);
  });

  it("creates 16-channel seed tensors and decodes 0..3 logits to 1..4 app states", () => {
    const seed = createSeedState(4, "center");
    expect(seed).toBeInstanceOf(Float32Array);
    expect(seed.length).toBe(16 * 16);
    // Center 2x2 cells in 4x4 are indices 5, 6, 9, 10
    expect(seed[5]).toBe(1.0);
    expect(seed[0]).toBe(0);
    expect(seed[12 * 16 + 5]).toBeCloseTo(0.5);
    expect(seed[13 * 16 + 5]).toBeCloseTo(-0.5);
    expect(seed[14 * 16 + 5]).toBeCloseTo(0.5);
    expect(seed[15 * 16 + 5]).toBeCloseTo(-0.5);

    const logits = new Float32Array(16 * 4);
    // Cell 0 -> channel 0 (state 1), Cell 1 -> channel 1 (state 2), Cell 2 -> channel 2 (state 3), Cell 3 -> channel 3 (state 4)
    logits[0 * 4 + 0] = 0.9;
    logits[1 * 4 + 1] = 0.9;
    logits[2 * 4 + 2] = 0.9;
    logits[3 * 4 + 3] = 0.9;
    expect(decodeStateToGrid(logits, 2)).toEqual([1, 2, 3, 4]);
  });

  it("aborts growPattern immediately when signal is already aborted and rejects HTML model responses", async () => {
    const controller = new AbortController();
    controller.abort();

    const result = await growPattern({
      gridSize: 4,
      steps: 4,
      signal: controller.signal,
    });
    expect(result.aborted).toBe(true);
    expect(result.grid).toHaveLength(16);

    // Zero steps should return immediately without calling fetch/loadSession
    const zeroStepResult = await growPattern({
      gridSize: 4,
      steps: 0,
      seedMode: "random",
      rng: () => 1.0,
      noiseScale: 0.25,
    });
    expect(zeroStepResult.aborted).toBe(false);
    expect(zeroStepResult.grid).toHaveLength(16);

    const styleSamples = [0.0, 0.25, 0.75, 1.0];
    let sampleIdx = 0;
    const deterministicRandomSeed = createSeedState(
      4,
      "random",
      () => styleSamples[sampleIdx++ % styleSamples.length],
      0.25,
    );
    expect(deterministicRandomSeed[5]).toBeCloseTo(1.0);
    expect(deterministicRandomSeed[12 * 16 + 5]).toBeCloseTo(-1.0);
    expect(deterministicRandomSeed[13 * 16 + 5]).toBeCloseTo(-0.5);
    expect(deterministicRandomSeed[14 * 16 + 5]).toBeCloseTo(0.5);
    expect(deterministicRandomSeed[15 * 16 + 5]).toBeCloseTo(1.0);
    expect(() => createSeedState(0)).toThrow(RangeError);
    expect(() => createSeedState(4, "random", Math.random, -0.1)).toThrow(RangeError);
    expect(() => decodeStateToGrid(new Float32Array(4), 2)).toThrow(RangeError);
    await expect(growPattern({ gridSize: 4, steps: -1 })).rejects.toThrow(RangeError);

    const generatePair = createDefaultPairGenerator();
    const [candA, candB] = await generatePair(8);
    expect(candA).toHaveLength(64);
    expect(candB).toHaveLength(64);
    const diffCount = candA.reduce((acc, cell, i) => acc + (cell !== candB[i] ? 1 : 0), 0);
    expect(diffCount).toBeGreaterThan(1);

    // Collapsed ONNX model: returns identical grid for all seeds -> both A and B fall back symmetrically
    const collapsedGrid = new Array(64).fill(0);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const collapsedGen = createDefaultPairGenerator(undefined, {
      runNca: async () => [...collapsedGrid],
    });
    const [colA, colB] = await collapsedGen(8);
    expect(colA).toHaveLength(64);
    expect(colB).toHaveLength(64);
    expect(colA).not.toEqual(collapsedGrid);
    expect(colB).not.toEqual(collapsedGrid);
    expect(colA).not.toEqual(colB);
    await collapsedGen(8);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    warnSpy.mockRestore();

    // Healthy ONNX model: distinct outputs per seed pass through without fallback
    let healthyIdx = 0;
    const healthyGen = createDefaultPairGenerator(undefined, {
      runNca: async (size) => {
        const val = (healthyIdx++) % 4;
        return new Array(size * size).fill(val);
      },
    });
    const [okA, okB] = await healthyGen(6);
    expect(okA).toEqual(new Array(36).fill(0));
    expect(okB).toEqual(new Array(36).fill(1));

    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(
        new Response("<!doctype html><html></html>", {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(new Uint8Array(0), {
          status: 200,
          headers: { "content-type": "application/octet-stream" },
        }),
      );
    vi.stubGlobal("fetch", fetchSpy);
    try {
      await expect(loadSession("/models/missing.onnx")).rejects.toThrow(/ML model not found/);
      await expect(loadSession("/models/empty.onnx")).rejects.toThrow(/is empty/);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("createScreensaver (jsdom)", () => {
  afterEach(() => {
    document.body.style.overflow = "";
    vi.restoreAllMocks();
  });

  it("mounts a single-path 16x16 SVG overlay, locks scroll, evolves, and closes via X or Escape", async () => {
    document.body.innerHTML = `<button id="launch-screensaver" type="button">Launch</button>`;
    document.body.style.overflow = "auto";

    const returnFocusTo = document.getElementById("launch-screensaver") as HTMLButtonElement;
    const stepRunner = vi.fn(async (state: Float32Array) => new Float32Array(state));
    const screensaver = createScreensaver({
      gridSize: 16,
      stepIntervalMs: 10,
      returnFocusTo,
      stepRunner,
    });

    expect(screensaver.isOpen()).toBe(false);
    await screensaver.open();
    expect(screensaver.isOpen()).toBe(true);
    expect(document.body.style.overflow).toBe("hidden");

    const overlay = document.getElementById("ml-screensaver-overlay")!;
    expect(overlay).not.toBeNull();
    const svg = overlay.querySelector("svg[viewBox='0 0 16 16']");
    expect(svg).not.toBeNull();
    const path = svg?.querySelector("path");
    expect(path?.getAttribute("d")?.match(/Z/g)).toHaveLength(256);

    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(stepRunner).toHaveBeenCalled();

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(screensaver.isOpen()).toBe(false);
    expect(document.getElementById("ml-screensaver-overlay")).toBeNull();
    expect(document.body.style.overflow).toBe("auto");
    expect(document.activeElement).toBe(returnFocusTo);

    await screensaver.open();
    (document.getElementById("close-ml-screensaver") as HTMLButtonElement).click();
    expect(screensaver.isOpen()).toBe(false);
    screensaver.destroy();
  });
});

describe("daily-puzzle & puzzle mode (jsdom)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("generates deterministic daily puzzles per UTC date and distinct puzzles across dates", async () => {
    const failingRunner = async () => {
      throw new Error("ONNX unavailable");
    };
    const dec15 = new Date("2026-12-15T10:00:00Z");
    const dec15Later = new Date("2026-12-15T23:59:59Z");
    const dec16 = new Date("2026-12-16T00:00:00Z");

    const p1 = await generatePuzzle({
      mode: "daily",
      gridSize: 6,
      date: dec15,
      ncaStepRunner: failingRunner,
    });
    const p2 = await generatePuzzle({
      mode: "daily",
      gridSize: 6,
      date: dec15Later,
      ncaStepRunner: failingRunner,
    });
    const p3 = await generatePuzzle({
      mode: "daily",
      gridSize: 6,
      date: dec16,
      ncaStepRunner: failingRunner,
    });

    expect(p1.usedFallback).toBe(true);
    expect(p1.solution).toEqual(p2.solution);
    expect(p1.initialStates).toEqual(p2.initialStates);
    expect(p1.lockedMask).toEqual(p2.lockedMask);
    expect(p1.solution).not.toEqual(p3.solution);
    expect(detectGridCohesion(p1.solution, 6).achieved).toBe(true);
  });

  it("supports odd grids with diagonal-only symmetry and verifies missing-tiles and scrambled-quadrant masks", async () => {
    const failingRunner = async () => {
      throw new Error("ONNX unavailable");
    };

    const oddPuzzle = await generatePuzzle({
      mode: "infinite",
      gridSize: 5,
      seed: 12345,
      maskMode: "missing-tiles",
      ncaStepRunner: failingRunner,
    });
    expect(["Diagonal Symmetry", "Anti-Diagonal Symmetry"]).toContain(oddPuzzle.targetSymmetry);
    const hasDiag =
      isTransformInvariant(oddPuzzle.solution, 5, "RMD") ||
      isTransformInvariant(oddPuzzle.solution, 5, "RAD");
    expect(hasDiag).toBe(true);

    const missingPuzzle = await generatePuzzle({
      mode: "infinite",
      gridSize: 8,
      seed: 99,
      maskMode: "missing-tiles",
      ncaStepRunner: failingRunner,
    });
    const clearedCount = missingPuzzle.lockedMask.filter((locked) => !locked).length;
    const ratio = clearedCount / 64;
    expect(ratio).toBeGreaterThanOrEqual(0.4);
    expect(ratio).toBeLessThanOrEqual(0.6);
    missingPuzzle.lockedMask.forEach((locked, i) => {
      if (!locked) expect(missingPuzzle.initialStates[i]).toBe(0);
      else expect(missingPuzzle.initialStates[i]).toBe(missingPuzzle.solution[i]);
    });

    const quadPuzzle = await generatePuzzle({
      mode: "infinite",
      gridSize: 6,
      seed: 777,
      maskMode: "scrambled-quadrant",
      ncaStepRunner: failingRunner,
    });
    const unlockedCount = quadPuzzle.lockedMask.filter((locked) => !locked).length;
    expect(unlockedCount).toBe(9);
    quadPuzzle.lockedMask.forEach((locked, i) => {
      if (locked) expect(quadPuzzle.initialStates[i]).toBe(quadPuzzle.solution[i]);
      else expect(quadPuzzle.initialStates[i]).not.toBe(quadPuzzle.solution[i]);
    });
  });

  it("enforces locked clue cells in createGridController and unlocks on exitPuzzleMode", () => {
    document.body.innerHTML = `
      <div id="live-stats" class="hidden">
        <span id="live-clock">0.0s</span>
        <span id="live-triggers">0 triggers</span>
      </div>
      <span id="total-score">0 pts</span>
      <button id="toggle-erase-mode" type="button">Erase</button>
      <div id="triangle-grid"></div>
    `;

    const stats = createStatsController({
      liveStatsElement: document.getElementById("live-stats")!,
      liveClockElement: document.getElementById("live-clock")!,
      liveTriggersElement: document.getElementById("live-triggers")!,
      totalScoreElement: document.getElementById("total-score")!,
      initialScore: 0,
    });

    const onSolved = vi.fn();
    const grid = createGridController({
      gridElement: document.getElementById("triangle-grid")!,
      gridSizeButtons: [],
      toggleEraseButton: document.getElementById("toggle-erase-mode") as HTMLButtonElement,
      stats,
      onStatus: vi.fn(),
      onCohesionAchieved: vi.fn(),
    });

    const mandala = [
      1, 1, 2, 2,
      1, 1, 2, 2,
      4, 4, 3, 3,
      4, 4, 3, 3,
    ];
    const initial = [...mandala];
    initial[0] = 0; // Only cell 0 is unlocked
    const lockedMask = mandala.map((_, idx) => idx !== 0);

    grid.startPuzzle(4, initial, lockedMask, "Quad-Axis Mandala", onSolved);
    expect(grid.isPuzzleMode()).toBe(true);

    const cells = grid.getCells();
    expect(cells[1].classList.contains("puzzle-clue")).toBe(true);
    expect(cells[0].classList.contains("puzzle-clue")).toBe(false);

    // Locked cell 1 must ignore click and Space
    cells[1].click();
    cells[1].dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
    expect(grid.getStates()[1]).toBe(1);

    // Unlocked cell 0 can be solved to state 1 via Space
    cells[0].dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
    expect(grid.getStates()[0]).toBe(1);
    expect(onSolved).toHaveBeenCalledWith("Quad-Axis Mandala");
    expect(grid.isReadOnly()).toBe(true);

    grid.exitPuzzleMode();
    expect(grid.isPuzzleMode()).toBe(false);
    expect(cells[1].classList.contains("puzzle-clue")).toBe(false);
  });

  it("tracks consecutive daily challenge streaks in localStorage", () => {
    const day1 = recordDailyCompletion({
      dateKey: "2026-12-14",
      gridSize: 4,
      symmetry: "Quad-Axis Mandala",
      durationMs: 5000,
      triggers: 8,
    });
    expect(day1.currentStreak).toBe(1);

    const day2 = recordDailyCompletion({
      dateKey: "2026-12-15",
      gridSize: 4,
      symmetry: "4-Fold Pinwheel Symmetry",
      durationMs: 4200,
      triggers: 7,
    });
    expect(day2.currentStreak).toBe(2);
    expect(day2.longestStreak).toBe(2);
    expect(getDailyProgress().completed["2026-12-15"].durationMs).toBe(4200);
  });
});

describe("createLeaderboardController & createPatternThumbnailSvg (jsdom)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("renders SVG thumbnails for each player's top scoring pattern and placeholder when absent", async () => {
    document.body.innerHTML = `
      <button id="open-leaderboard" type="button">Open</button>
      <dialog id="leaderboard-dialog">
        <button id="close-leaderboard" type="button">Close</button>
        <table>
          <thead id="leaderboard-table-head"></thead>
          <tbody id="leaderboard-table-body"></tbody>
        </table>
        <p id="leaderboard-status"></p>
      </dialog>
    `;

    const dialog = document.getElementById("leaderboard-dialog") as HTMLDialogElement;
    dialog.showModal = vi.fn(() => {
      dialog.setAttribute("open", "");
    });
    dialog.close = vi.fn(() => {
      dialog.removeAttribute("open");
    });

    const sampleState = "1 2 3 4 1 2 3 4 1 2 3 4 1 2 3 4";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            board: "points",
            leaderboard: [
              {
                nickname: "Alice",
                total_score: 400,
                pattern_count: 1,
                top_pattern_state: sampleState,
              },
              {
                nickname: "Bob",
                total_score: 0,
                pattern_count: 0,
                top_pattern_state: null,
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );

    const controller = createLeaderboardController({
      dialog,
      openButton: document.getElementById("open-leaderboard") as HTMLButtonElement,
      closeButton: document.getElementById("close-leaderboard") as HTMLButtonElement,
      tableHead: document.getElementById("leaderboard-table-head") as HTMLTableSectionElement,
      tableBody: document.getElementById("leaderboard-table-body") as HTMLTableSectionElement,
      statusElement: document.getElementById("leaderboard-status") as HTMLElement,
      getCurrentNickname: () => "Alice",
    });

    await controller.open();

    const headers = Array.from(document.querySelectorAll("#leaderboard-table-head th")).map(
      (th) => th.textContent,
    );
    expect(headers).toEqual(["#", "Top", "Player", "Score"]);

    const rows = Array.from(document.querySelectorAll("#leaderboard-table-body tr"));
    expect(rows).toHaveLength(2);

    const aliceThumb = rows[0].querySelector("svg");
    expect(aliceThumb).not.toBeNull();
    expect(aliceThumb?.getAttribute("viewBox")).toBe("0 0 4 4");
    expect(aliceThumb?.querySelectorAll("polygon")).toHaveLength(16);

    const bobThumb = rows[1].querySelector("svg");
    expect(bobThumb).toBeNull();
    expect(rows[1].children[1].textContent).toBe("—");

    const standaloneThumb = createPatternThumbnailSvg(sampleState);
    expect(standaloneThumb.classList.contains("h-12")).toBe(true);
    expect(standaloneThumb.querySelectorAll("polygon")).toHaveLength(16);
  });
});
