export interface ActionsMenuOptions {
  menuElement: HTMLElement;
  toggleButton: HTMLButtonElement;
}

export interface ActionsMenuController {
  isOpen: () => boolean;
  open: () => void;
  close: () => void;
  toggle: () => void;
}

/**
 * Controls the mobile-only kebab dropdown for Save, Erase, and Clear actions.
 * On `sm:` and wider viewports, `sm:flex` keeps the actions inline.
 */
export function createActionsMenuController({
  menuElement,
  toggleButton,
}: ActionsMenuOptions): ActionsMenuController {
  let openState = false;

  function applyState(): void {
    menuElement.classList.toggle("hidden", !openState);
    menuElement.classList.toggle("flex", openState);
    toggleButton.setAttribute("aria-expanded", String(openState));
  }

  function open(): void {
    if (openState) return;
    openState = true;
    applyState();
  }

  function close(): void {
    if (!openState) return;
    if (menuElement.contains(document.activeElement)) {
      toggleButton.focus();
    }
    openState = false;
    applyState();
  }

  function toggle(): void {
    if (openState) {
      close();
    } else {
      open();
    }
  }

  applyState();

  toggleButton.addEventListener("click", (event) => {
    event.stopPropagation();
    toggle();
  });

  document.addEventListener("click", (event) => {
    if (!openState) return;
    const target = event.target as Node | null;
    if (target && (menuElement.contains(target) || toggleButton.contains(target))) {
      return;
    }
    close();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && openState) {
      close();
    }
  });

  return {
    isOpen: () => openState,
    open,
    close,
    toggle,
  };
}
