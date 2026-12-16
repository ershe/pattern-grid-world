import {
  fetchLeaderboard,
  type PointsLeaderboardEntry,
} from "./api.ts";
import { createPatternThumbnailSvg } from "./pattern-thumbnail.ts";

const EMPTY_MESSAGE = "No ranked players yet — set a nickname to appear on the board.";

export interface LeaderboardControllerOptions {
  dialog: HTMLDialogElement;
  openButton: HTMLButtonElement;
  closeButton: HTMLButtonElement;
  tableHead: HTMLTableSectionElement;
  tableBody: HTMLTableSectionElement;
  statusElement: HTMLElement;
  getCurrentNickname: () => string | null;
}

export interface LeaderboardController {
  open: () => Promise<void>;
  close: () => void;
  isOpen: () => boolean;
  refresh: () => Promise<void>;
}

function createHeaderCell(label: string, widthClass: string, alignRight = false): HTMLTableCellElement {
  const th = document.createElement("th");
  th.scope = "col";
  th.className = `py-2 px-2.5 text-[11px] font-semibold uppercase tracking-wider text-white/50 ${widthClass} ${
    alignRight ? "text-right" : "text-left"
  }`;
  th.textContent = label;
  return th;
}

function createBodyCell(text: string, className: string): HTMLTableCellElement {
  const td = document.createElement("td");
  td.className = className;
  td.textContent = text;
  return td;
}

/**
 * Manages the Points Leaderboard modal ranked by primary score.
 */
export function createLeaderboardController({
  dialog,
  openButton,
  closeButton,
  tableHead,
  tableBody,
  statusElement,
  getCurrentNickname,
}: LeaderboardControllerOptions): LeaderboardController {
  let requestCounter = 0;

  function renderTableHeader(): void {
    const row = document.createElement("tr");
    row.className = "border-b border-white/[0.08]";
    row.append(
      createHeaderCell("#", "w-10"),
      createHeaderCell("Top", "w-14 sm:w-16"),
      createHeaderCell("Player", "w-auto"),
      createHeaderCell("Score", "w-24 sm:w-28", true),
    );
    tableHead.replaceChildren(row);
  }

  function renderEmptyOrMessage(message: string, isError = false): void {
    statusElement.textContent = message;
    statusElement.classList.remove("hidden", "text-red-400", "text-white/55");
    statusElement.classList.add(isError ? "text-red-400" : "text-white/55");
    tableBody.replaceChildren();
  }

  function renderRows(rows: PointsLeaderboardEntry[]): void {
    if (rows.length === 0) {
      renderEmptyOrMessage(EMPTY_MESSAGE);
      return;
    }

    statusElement.classList.add("hidden");
    statusElement.textContent = "";

    const currentNick = getCurrentNickname()?.trim().toLowerCase() ?? null;
    const fragment = document.createDocumentFragment();

    rows.forEach((entry, index) => {
      const tr = document.createElement("tr");
      const isCurrentUser =
        currentNick !== null && entry.nickname.trim().toLowerCase() === currentNick;

      tr.className = isCurrentUser
        ? "border-b border-white/[0.05] bg-amber-400/[0.1] text-amber-100"
        : "border-b border-white/[0.05] hover:bg-white/[0.03] text-white/85";

      const rankCell = createBodyCell(
        String(index + 1),
        "py-2 px-2.5 text-xs font-semibold tabular-nums text-white/55",
      );

      const thumbnailCell = document.createElement("td");
      thumbnailCell.className = "py-2 px-2.5";
      if (entry.top_pattern_state) {
        const thumb = createPatternThumbnailSvg(entry.top_pattern_state, [
          "h-9",
          "w-9",
          "sm:h-10",
          "sm:w-10",
        ]);
        thumbnailCell.title = "Top scoring pattern";
        thumbnailCell.appendChild(thumb);
      } else {
        const placeholder = document.createElement("div");
        placeholder.className =
          "h-9 w-9 sm:h-10 sm:w-10 rounded-md bg-black/40 border border-white/[0.06] flex items-center justify-center text-white/25 text-xs";
        placeholder.setAttribute("aria-hidden", "true");
        placeholder.textContent = "—";
        thumbnailCell.appendChild(placeholder);
      }

      const playerCell = document.createElement("td");
      playerCell.className = "py-2 px-2.5 text-sm font-medium max-w-[14rem] truncate";
      playerCell.textContent = entry.nickname;
      if (isCurrentUser) {
        const youBadge = document.createElement("span");
        youBadge.className =
          "ml-2 inline-block rounded-full bg-amber-400/20 border border-amber-400/35 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-200 align-middle";
        youBadge.textContent = "You";
        playerCell.appendChild(youBadge);
      }

      const scoreCell = createBodyCell(
        entry.total_score.toLocaleString(),
        "py-2 px-2.5 text-sm text-right font-semibold tabular-nums text-amber-300",
      );
      tr.append(rankCell, thumbnailCell, playerCell, scoreCell);

      fragment.appendChild(tr);
    });

    tableBody.replaceChildren(fragment);
  }

  async function refresh(): Promise<void> {
    const requestId = ++requestCounter;
    renderTableHeader();
    renderEmptyOrMessage("Loading leaderboard...");

    try {
      const response = await fetchLeaderboard({ board: "points" });
      if (requestId !== requestCounter) return;
      renderRows(response.leaderboard as PointsLeaderboardEntry[]);
    } catch (err) {
      if (requestId !== requestCounter) return;
      renderEmptyOrMessage(
        err instanceof Error ? err.message : "Failed to load leaderboard.",
        true,
      );
    }
  }

  function isOpen(): boolean {
    return dialog.open;
  }

  async function open(): Promise<void> {
    if (!dialog.open) {
      dialog.showModal();
    }
    await refresh();
  }

  function close(): void {
    if (dialog.open) {
      dialog.close();
      openButton.focus();
    }
  }

  openButton.addEventListener("click", () => {
    void open();
  });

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
    refresh,
  };
}
