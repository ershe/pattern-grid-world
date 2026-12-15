import type { RarityTier, SymmetryKind, SymmetryRewardResult } from "./types.ts";

interface RewardSpec {
  readonly basePoints: number;
  readonly tier: RarityTier;
}

// Base points and rarity tiers ordered by mathematical constraint difficulty.
export const SYMMETRY_REWARDS: Readonly<Record<SymmetryKind, RewardSpec>> = {
  "Horizontal Symmetry": { basePoints: 100, tier: "Common" },
  "Vertical Symmetry": { basePoints: 100, tier: "Common" },
  "Diagonal Symmetry": { basePoints: 120, tier: "Uncommon" },
  "Anti-Diagonal Symmetry": { basePoints: 120, tier: "Uncommon" },
  "Rotational Symmetry": { basePoints: 150, tier: "Uncommon" },
  "Mosaic Tessellation": { basePoints: 250, tier: "Rare" },
  "Orthogonal Dual-Axis Symmetry": { basePoints: 280, tier: "Rare" },
  "Diagonal Dual-Axis Symmetry": { basePoints: 300, tier: "Rare" },
  "4-Fold Pinwheel Symmetry": { basePoints: 350, tier: "Mythic" },
  "Quad-Axis Mandala": { basePoints: 400, tier: "Mythic" },
};

export const GRID_SIZE_MULTIPLIERS: Readonly<Record<number, number>> = {
  4: 1,
  6: 1.5,
  8: 2,
  12: 3,
  16: 4,
  24: 6,
  64: 16,
  128: 32,
};

/**
 * Computes points and rarity metadata for a completed symmetry on an N×N grid.
 */
export function calculateSymmetryPoints(kind: string, cols: number): SymmetryRewardResult {
  const reward = SYMMETRY_REWARDS[kind as SymmetryKind];
  if (!reward) {
    return { points: 0, basePoints: 0, multiplier: 1, tier: "Common" };
  }
  const multiplier = GRID_SIZE_MULTIPLIERS[cols] || (cols >= 4 ? cols / 4 : 1);
  return {
    points: Math.round(reward.basePoints * multiplier),
    basePoints: reward.basePoints,
    multiplier,
    tier: reward.tier,
  };
}
