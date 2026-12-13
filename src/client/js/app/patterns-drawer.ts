import { evaluateGridSynergy } from "../symmetry/index.ts";
import {
  fetchNickname,
  fetchSavedPatterns,
  generateRecoveryCode,
  restoreSession,
  saveNickname,
  type PatternEntry,
} from "./api.ts";
import { MAX_STATE } from "./constants.ts";
import { formatDuration } from "./stats.ts";
import { getEntryPoints } from "./storage.ts";

const SVG_NS = "http://www.w3.org/2000/svg";
const COPY_FEEDBACK_MS = 1500;
const CUSTOM_GROUP_LABEL = "Custom Patterns";

export interface PatternsDrawerOptions {
  drawer: HTMLElement;
  backdrop: HTMLElement;
  listElement: HTMLElement;
  toggleButton: HTMLButtonElement;
  closeButton: HTMLButtonElement;
  nicknameForm?: HTMLFormElement | null;
  nicknameInput?: HTMLInputElement | null;
  nicknameClearButton?: HTMLButtonElement | null;
  nicknameStatusElement?: HTMLElement | null;
  onSelectPattern: (entry: PatternEntry) => void;
  onRestored?: () => Promise<void> | void;
  onError: (message: string) => void;
}

export interface PatternsDrawer {
  open: () => void;
  close: () => void;
  isOpen: () => boolean;
  refresh: () => Promise<void>;
  toggle: () => Promise<void>;
  syncNickname: () => Promise<void>;
}

function getErrorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

function createCopyIconSvg(copied = false): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.75");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "h-4 w-4");

  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  path.setAttribute(
    "d",
    copied
      ? "M4.5 10.5l3.5 3.5 7.5-8"
      : "M7 6V4.5A1.5 1.5 0 0 1 8.5 3h7A1.5 1.5 0 0 1 17 4.5v7a1.5 1.5 0 0 1-1.5 1.5H14M4.5 7h7A1.5 1.5 0 0 1 13 8.5v7a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 3 15.5v-7A1.5 1.5 0 0 1 4.5 7z",
  );
  svg.appendChild(path);
  return svg;
}

function createCopySequenceButton(state: string, onError: (message: string) => void): HTMLButtonElement {
  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.className =
    "shrink-0 flex h-8 w-8 items-center justify-center rounded-lg text-white/40 hover:text-white hover:bg-white/10 focus-visible:outline focus-visible:outline-1 focus-visible:outline-white/40 transition-colors";
  copyBtn.setAttribute("aria-label", "Copy state sequence");
  copyBtn.title = "Copy state sequence";
  copyBtn.appendChild(createCopyIconSvg(false));

  let resetTimerId: ReturnType<typeof setTimeout> | null = null;
  copyBtn.addEventListener("click", async () => {
    const sequence = String(state ?? "").trim();
    if (!sequence) return;
    try {
      await navigator.clipboard.writeText(sequence);
      if (resetTimerId) clearTimeout(resetTimerId);
      copyBtn.replaceChildren(createCopyIconSvg(true));
      copyBtn.classList.remove("text-white/40");
      copyBtn.classList.add("text-emerald-400");
      copyBtn.title = "Copied";
      resetTimerId = setTimeout(() => {
        copyBtn.replaceChildren(createCopyIconSvg(false));
        copyBtn.classList.remove("text-emerald-400");
        copyBtn.classList.add("text-white/40");
        copyBtn.title = "Copy state sequence";
        resetTimerId = null;
      }, COPY_FEEDBACK_MS);
    } catch {
      onError("Copy failed. Please copy the state sequence manually.");
    }
  });

  return copyBtn;
}

function createPatternThumbnailSvg(stateString: string): SVGSVGElement {
  const tokens = String(stateString).trim().split(/\s+/).map(Number);
  const side = Math.sqrt(tokens.length);
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${side} ${side}`);
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add(
    "h-12",
    "w-12",
    "shrink-0",
    "rounded-md",
    "bg-black/60",
    "border",
    "border-white/[0.06]",
  );

  if (!Number.isInteger(side) || side <= 0) return svg;

  const themes = evaluateGridSynergy(tokens, side);

  tokens.forEach((state, idx) => {
    if (!state || state < 1 || state > MAX_STATE) return;
    const x = idx % side;
    const y = Math.floor(idx / side);
    let points = "";
    if (state === 1) points = `${x},${y} ${x},${y + 1} ${x + 1},${y}`;
    else if (state === 2) points = `${x + 1},${y} ${x},${y} ${x + 1},${y + 1}`;
    else if (state === 3) points = `${x + 1},${y + 1} ${x},${y + 1} ${x + 1},${y}`;
    else points = `${x},${y + 1} ${x},${y} ${x + 1},${y + 1}`;

    const poly = document.createElementNS(SVG_NS, "polygon");
    poly.setAttribute("points", points);
    poly.setAttribute("fill", themes[idx]?.color || "#94a3b8");
    svg.appendChild(poly);
  });

  return svg;
}

export function sortAndGroupPatterns(states: readonly PatternEntry[]): Map<string, PatternEntry[]> {
  const sorted = [...states].sort((a, b) => {
    const typeA = a.achievement || "";
    const typeB = b.achievement || "";
    if (typeA !== typeB) {
      if (!typeA) return 1;
      if (!typeB) return -1;
      return typeA.localeCompare(typeB);
    }

    const dateA = a.date_created || "";
    const dateB = b.date_created || "";
    if (dateA !== dateB) {
      return dateB.localeCompare(dateA);
    }
    return (b.id || 0) - (a.id || 0);
  });

  const groups = new Map<string, PatternEntry[]>();
  for (const entry of sorted) {
    const groupName = entry.achievement || CUSTOM_GROUP_LABEL;
    let groupEntries = groups.get(groupName);
    if (!groupEntries) {
      groupEntries = [];
      groups.set(groupName, groupEntries);
    }
    groupEntries.push(entry);
  }
  return groups;
}

export function createPatternsDrawer({
  drawer,
  backdrop,
  listElement,
  toggleButton,
  closeButton,
  nicknameForm = null,
  nicknameInput = null,
  nicknameClearButton = null,
  nicknameStatusElement = null,
  onSelectPattern,
  onRestored,
  onError,
}: PatternsDrawerOptions): PatternsDrawer {
  function open(): void {
    backdrop.classList.remove("hidden");
    drawer.classList.remove("hidden");
    drawer.classList.add("flex");
    drawer.inert = false;
    toggleButton.setAttribute("aria-expanded", "true");
    closeButton.focus();
  }

  function close(): void {
    if (drawer.contains(document.activeElement)) {
      toggleButton.focus();
    }
    backdrop.classList.add("hidden");
    drawer.classList.add("hidden");
    drawer.classList.remove("flex");
    drawer.inert = true;
    toggleButton.setAttribute("aria-expanded", "false");
  }

  function isOpen(): boolean {
    return !drawer.classList.contains("hidden");
  }

  async function refresh(): Promise<void> {
    const states = await fetchSavedPatterns();
    listElement.innerHTML = "";

    if (states.length === 0) {
      const emptyItem = document.createElement("li");
      emptyItem.className =
        "p-4 text-center text-sm text-white/50 border border-dashed border-white/[0.07] rounded-xl";
      emptyItem.textContent = "No saved patterns yet. Place triangles and tap Save.";
      listElement.appendChild(emptyItem);
      return;
    }

    const groups = sortAndGroupPatterns(states);
    groups.forEach((entries, groupName) => {
      const header = document.createElement("li");
      header.className =
        "px-2 pt-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-white/50 flex items-center justify-between";
      const headerTitle = document.createElement("span");
      headerTitle.textContent = groupName;
      const headerCount = document.createElement("span");
      headerCount.className = "tabular-nums text-white/35";
      headerCount.textContent = String(entries.length);
      header.appendChild(headerTitle);
      header.appendChild(headerCount);
      listElement.appendChild(header);

      entries.forEach((entry) => {
        const item = document.createElement("li");
        item.className = "flex items-center gap-1.5";
        const button = document.createElement("button");
        button.type = "button";
        button.className =
          "min-w-0 flex-1 flex items-center gap-3 text-left p-2.5 rounded-xl bg-white/[0.02] hover:bg-white/[0.06] active:bg-white/[0.1] border border-white/[0.06] hover:border-white/[0.14] focus-visible:outline focus-visible:outline-1 focus-visible:outline-white/40 transition-colors";

        button.appendChild(createPatternThumbnailSvg(entry.state));

        const details = document.createElement("div");
        details.className = "min-w-0 flex-1 flex flex-col gap-1";

        const titleRow = document.createElement("div");
        titleRow.className = "flex items-center gap-2 min-w-0";

        const tokens = String(entry.state).trim().split(/\s+/);
        const side = Math.sqrt(tokens.length);
        const gridLabel = Number.isInteger(side) ? `${side}×${side}` : "Grid";

        const title = document.createElement("span");
        title.className = "text-sm font-semibold text-white truncate";
        title.textContent = entry.achievement || `${gridLabel} Pattern #${entry.id}`;
        titleRow.appendChild(title);

        if (entry.achievement) {
          const badge = document.createElement("span");
          badge.className =
            "shrink-0 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider rounded bg-amber-400/15 text-amber-300 border border-amber-400/25";
          badge.textContent = gridLabel;
          titleRow.appendChild(badge);
        }

        details.appendChild(titleRow);

        const metaRow = document.createElement("div");
        metaRow.className =
          "flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-white/55 tabular-nums";
        const metaParts: string[] = [];
        const entryPoints = getEntryPoints(entry);
        if (entryPoints > 0) metaParts.push(`+${entryPoints.toLocaleString()} pts`);
        if (typeof entry.duration_ms === "number") metaParts.push(formatDuration(entry.duration_ms));
        if (typeof entry.triggers === "number") metaParts.push(`${entry.triggers} triggers`);
        if (entry.date_created) metaParts.push(entry.date_created);
        metaRow.textContent = metaParts.join(" · ");
        details.appendChild(metaRow);

        button.appendChild(details);
        button.addEventListener("click", () => {
          onSelectPattern(entry);
          close();
        });

        item.appendChild(button);
        item.appendChild(createCopySequenceButton(entry.state, onError));
        listElement.appendChild(item);
      });
    });
  }

  async function toggle(): Promise<void> {
    if (isOpen()) {
      close();
      return;
    }

    try {
      await refresh();
      open();
    } catch (err) {
      onError(getErrorMessage(err, "Failed to load saved patterns."));
    }
  }

  function createBackupSyncSection(): void {
    const section = document.createElement("section");
    section.className = "mt-auto border-t border-white/[0.06] pt-3 flex flex-col gap-2 text-xs";

    const heading = document.createElement("h3");
    heading.className = "font-semibold uppercase tracking-wider text-white/60";
    heading.textContent = "Backup / Sync";
    section.appendChild(heading);

    const backupRow = document.createElement("div");
    backupRow.className = "flex items-center gap-2";

    const getCodeBtn = document.createElement("button");
    getCodeBtn.type = "button";
    getCodeBtn.className =
      "px-2.5 py-1.5 rounded bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.07] text-white/90 font-medium transition-colors";
    getCodeBtn.textContent = "Get Recovery Code";
    backupRow.appendChild(getCodeBtn);
    section.appendChild(backupRow);

    const codeBox = document.createElement("div");
    codeBox.className = "hidden flex-col gap-1.5 rounded bg-black/50 border border-white/[0.06] p-2";

    const codeRow = document.createElement("div");
    codeRow.className = "flex items-center justify-between gap-2";

    const codeText = document.createElement("code");
    codeText.className = "font-mono text-[11px] text-emerald-300 break-all select-all";

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className =
      "shrink-0 px-2 py-1 rounded bg-white/10 hover:bg-white/20 text-white/90 text-[11px]";
    copyBtn.textContent = "Copy";

    codeRow.append(codeText, copyBtn);

    const codeNote = document.createElement("p");
    codeNote.className = "text-[11px] text-white/50";
    codeNote.textContent = "Shown once. Generating a new code replaces the old one.";

    codeBox.append(codeRow, codeNote);
    section.appendChild(codeBox);

    const restoreForm = document.createElement("form");
    restoreForm.className = "flex items-center gap-2";

    const restoreInput = document.createElement("input");
    restoreInput.type = "text";
    restoreInput.placeholder = "XXXX-XXXX-...";
    restoreInput.setAttribute("aria-label", "Recovery code");
    restoreInput.className =
      "min-w-0 flex-1 px-2 py-1.5 rounded bg-black/50 border border-white/[0.08] text-white placeholder:text-white/25 font-mono text-[11px]";

    const restoreBtn = document.createElement("button");
    restoreBtn.type = "submit";
    restoreBtn.className =
      "shrink-0 px-2.5 py-1.5 rounded bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.07] text-white/90 font-medium transition-colors";
    restoreBtn.textContent = "Restore Patterns";

    restoreForm.append(restoreInput, restoreBtn);
    section.appendChild(restoreForm);

    const feedbackEl = document.createElement("p");
    feedbackEl.className = "hidden text-[11px]";
    section.appendChild(feedbackEl);

    function setFeedback(message: string, isError = false): void {
      feedbackEl.textContent = message;
      feedbackEl.classList.remove("hidden", "text-red-400", "text-emerald-300");
      feedbackEl.classList.add(isError ? "text-red-400" : "text-emerald-300");
    }

    getCodeBtn.addEventListener("click", async () => {
      getCodeBtn.disabled = true;
      feedbackEl.classList.add("hidden");
      try {
        const code = await generateRecoveryCode();
        codeText.textContent = code;
        codeBox.classList.remove("hidden");
        codeBox.classList.add("flex");
      } catch (err) {
        setFeedback(getErrorMessage(err, "Failed to generate recovery code."), true);
      } finally {
        getCodeBtn.disabled = false;
      }
    });

    copyBtn.addEventListener("click", async () => {
      if (!codeText.textContent) return;
      try {
        await navigator.clipboard.writeText(codeText.textContent);
        copyBtn.textContent = "Copied";
        setTimeout(() => {
          copyBtn.textContent = "Copy";
        }, 1500);
      } catch {
        setFeedback("Copy failed. Please copy the code manually.", true);
      }
    });

    restoreForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const code = restoreInput.value.trim();
      if (!code) {
        setFeedback("Enter a recovery code.", true);
        return;
      }
      restoreBtn.disabled = true;
      feedbackEl.classList.add("hidden");
      try {
        await restoreSession(code);
        restoreInput.value = "";
        await refresh();
        if (onRestored) {
          await onRestored();
        }
        setFeedback("Patterns restored.");
      } catch (err) {
        setFeedback(getErrorMessage(err, "Failed to restore session."), true);
      } finally {
        restoreBtn.disabled = false;
      }
    });

    drawer.appendChild(section);
  }

  function setNicknameStatus(message: string, isError = false): void {
    if (!nicknameStatusElement) return;
    nicknameStatusElement.textContent = message;
    nicknameStatusElement.classList.remove("text-red-400", "text-emerald-300", "text-white/50");
    if (!message) {
      nicknameStatusElement.classList.add("text-white/50");
    } else {
      nicknameStatusElement.classList.add(isError ? "text-red-400" : "text-emerald-300");
    }
  }

  async function syncNickname(): Promise<void> {
    if (!nicknameInput) return;
    try {
      const nickname = await fetchNickname();
      nicknameInput.value = nickname ?? "";
      setNicknameStatus("");
    } catch {
      // Keep current input state if nickname lookup is temporarily unreachable.
    }
  }

  function setupNicknameControls(): void {
    if (!nicknameForm || !nicknameInput) return;

    const submitButton = nicknameForm.querySelector<HTMLButtonElement>('button[type="submit"]');
    const setBusy = (busy: boolean): void => {
      if (submitButton) submitButton.disabled = busy;
      if (nicknameClearButton) nicknameClearButton.disabled = busy;
    };

    const submitNickname = async (rawValue: string, cleared: boolean): Promise<void> => {
      setBusy(true);
      setNicknameStatus("");
      try {
        const saved = await saveNickname(rawValue);
        nicknameInput.value = saved ?? "";
        setNicknameStatus(
          cleared || saved === null ? "Nickname cleared." : `Saved as ${saved}.`,
        );
      } catch (err) {
        setNicknameStatus(getErrorMessage(err, "Failed to update nickname."), true);
      } finally {
        setBusy(false);
      }
    };

    nicknameForm.addEventListener("submit", (event) => {
      event.preventDefault();
      void submitNickname(nicknameInput.value, false);
    });

    nicknameClearButton?.addEventListener("click", () => {
      void submitNickname("", true);
    });
  }

  setupNicknameControls();
  createBackupSyncSection();

  toggleButton.addEventListener("click", () => {
    void toggle();
  });
  closeButton.addEventListener("click", close);
  backdrop.addEventListener("click", close);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && isOpen()) {
      close();
      toggleButton.focus();
    }
  });

  return {
    open,
    close,
    isOpen,
    refresh,
    toggle,
    syncNickname,
  };
}
