import { evaluateGridSynergy } from "../symmetry/index.js";
import { fetchSavedPatterns } from "./api.js";
import { MAX_STATE } from "./constants.js";
import { formatDuration } from "./stats.js";
import { getEntryPoints } from "./storage.js";

function createPatternThumbnailSvg(stateString) {
  const tokens = String(stateString).trim().split(/\s+/).map(Number);
  const side = Math.sqrt(tokens.length);
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", `0 0 ${side} ${side}`);
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add(
    "h-12",
    "w-12",
    "shrink-0",
    "rounded-md",
    "bg-black/60",
    "border",
    "border-white/10"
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

    const poly = document.createElementNS(ns, "polygon");
    poly.setAttribute("points", points);
    poly.setAttribute("fill", themes[idx]?.color || "#94a3b8");
    svg.appendChild(poly);
  });

  return svg;
}

const CUSTOM_GROUP_LABEL = "Custom Patterns";

export function sortAndGroupPatterns(states) {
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

  const groups = new Map();
  for (const entry of sorted) {
    const groupName = entry.achievement || CUSTOM_GROUP_LABEL;
    if (!groups.has(groupName)) {
      groups.set(groupName, []);
    }
    groups.get(groupName).push(entry);
  }
  return groups;
}

export function createPatternsDrawer({
  drawer,
  backdrop,
  listElement,
  toggleButton,
  closeButton,
  onSelectPattern,
  onError,
}) {
  function open() {
    backdrop.classList.remove("hidden");
    drawer.classList.remove("hidden");
    drawer.classList.add("flex");
    drawer.setAttribute("aria-hidden", "false");
    toggleButton.setAttribute("aria-expanded", "true");
    closeButton.focus();
  }

  function close() {
    backdrop.classList.add("hidden");
    drawer.classList.add("hidden");
    drawer.classList.remove("flex");
    drawer.setAttribute("aria-hidden", "true");
    toggleButton.setAttribute("aria-expanded", "false");
  }

  function isOpen() {
    return !drawer.classList.contains("hidden");
  }

  async function refresh() {
    const states = await fetchSavedPatterns();
    listElement.innerHTML = "";

    if (states.length === 0) {
      const emptyItem = document.createElement("li");
      emptyItem.className =
        "p-4 text-center text-sm text-white/60 border border-dashed border-white/10 rounded-xl";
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
      const button = document.createElement("button");
      button.type = "button";
      button.className =
        "w-full flex items-center gap-3 text-left p-2.5 rounded-xl bg-white/[0.03] hover:bg-white/[0.09] active:bg-white/[0.12] border border-white/10 hover:border-white/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white transition-colors";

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
      const metaParts = [];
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
      listElement.appendChild(item);
      });
    });
  }

  async function toggle() {
    if (isOpen()) {
      close();
      return;
    }

    try {
      await refresh();
      open();
    } catch (err) {
      onError(err.message);
    }
  }

  toggleButton.addEventListener("click", toggle);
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
  };
}
