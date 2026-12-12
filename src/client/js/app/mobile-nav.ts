import { getSavedMobileNavMinimized, persistMobileNavMinimized } from "./storage.ts";

export interface MobileNavControllerOptions {
  navElement: HTMLElement;
  toggleButton: HTMLButtonElement;
  toggleIcon?: SVGElement | null;
  initialMinimized?: boolean;
}

export interface MobileNavController {
  isMinimized: () => boolean;
  setMinimized: (minimized: boolean) => void;
  toggle: () => void;
}

/**
 * Controls mobile-only collapsing of the header navigation bar while keeping
 * it always visible on `sm:` and wider viewports via `sm:flex`.
 */
export function createMobileNavController({
  navElement,
  toggleButton,
  toggleIcon = null,
  initialMinimized = getSavedMobileNavMinimized(),
}: MobileNavControllerOptions): MobileNavController {
  let minimized = initialMinimized;

  function applyState(): void {
    navElement.classList.toggle("hidden", minimized);
    navElement.classList.toggle("flex", !minimized);
    toggleButton.setAttribute("aria-expanded", String(!minimized));
    toggleButton.setAttribute(
      "aria-label",
      minimized ? "Expand navigation" : "Minimize navigation",
    );
    toggleButton.title = minimized ? "Expand controls" : "Minimize controls";
    if (toggleIcon) {
      toggleIcon.classList.toggle("rotate-180", minimized);
    }
  }

  function setMinimized(nextMinimized: boolean): void {
    minimized = nextMinimized;
    persistMobileNavMinimized(minimized);
    applyState();
  }

  function toggle(): void {
    setMinimized(!minimized);
  }

  applyState();
  toggleButton.addEventListener("click", toggle);

  return {
    isMinimized: () => minimized,
    setMinimized,
    toggle,
  };
}
