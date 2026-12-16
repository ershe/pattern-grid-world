import { evaluateGridSynergy } from "../symmetry/index.ts";
import { MAX_STATE } from "./constants.ts";

const SVG_NS = "http://www.w3.org/2000/svg";
const BASE_THUMBNAIL_CLASSES = [
  "shrink-0",
  "rounded-md",
  "bg-black/60",
  "border",
  "border-white/[0.06]",
] as const;

/**
 * Renders an SVG thumbnail for a saved grid state string with synergy colors.
 */
export function createPatternThumbnailSvg(
  stateString: string,
  sizeClasses: readonly string[] = ["h-12", "w-12"],
): SVGSVGElement {
  const tokens = String(stateString).trim().split(/\s+/).map(Number);
  const side = Math.sqrt(tokens.length);
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${side} ${side}`);
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add(...sizeClasses, ...BASE_THUMBNAIL_CLASSES);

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

    const fillColor = themes[idx]?.color || "#94a3b8";
    const poly = document.createElementNS(SVG_NS, "polygon");
    poly.setAttribute("points", points);
    poly.setAttribute("fill", fillColor);
    poly.setAttribute("stroke", fillColor);
    poly.setAttribute("stroke-width", "0.02");
    poly.setAttribute("stroke-linejoin", "round");
    svg.appendChild(poly);
  });

  return svg;
}
