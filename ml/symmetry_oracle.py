import numpy as np

# Orientation lookup tables matching docs/symmetry-engine-spec.md
# 0: TL, 1: TR, 2: BR, 3: BL
MAP_RV  = np.array([1, 0, 3, 2])  # Vertical-axis reflection
MAP_RH  = np.array([3, 2, 1, 0])  # Horizontal-axis reflection
MAP_RMD = np.array([0, 3, 2, 1])  # Main-diagonal reflection
MAP_RAD = np.array([2, 1, 0, 3])  # Anti-diagonal reflection
MAP_C2  = np.array([2, 3, 0, 1])  # 180-deg rotation
MAP_C4  = np.array([1, 2, 3, 0])  # 90-deg CW rotation

# Diode vectors for 2x2 spin-ice vertex balance
DIODE_DX = np.array([-1,  1,  1, -1], dtype=np.float32)
DIODE_DY = np.array([-1, -1,  1,  1], dtype=np.float32)

def sym_score(grid: np.ndarray, transformed: np.ndarray, orient_map: np.ndarray) -> float:
    """Returns fraction of cells [0.0, 1.0] satisfying exact symmetry invariance."""
    return float(np.mean(transformed == orient_map[grid]))

def evaluate_grid(grid: np.ndarray) -> dict:
    """
    Evaluates an (N, N) integer grid (values 0..3).
    Returns fitness, exact symmetry class, and structural texture descriptors.
    """
    rv  = sym_score(grid, np.fliplr(grid), MAP_RV)
    rh  = sym_score(grid, np.flipud(grid), MAP_RH)
    rmd = sym_score(grid, grid.T, MAP_RMD)
    rad = sym_score(grid, np.rot90(grid.T, 2), MAP_RAD)
    c2  = sym_score(grid, np.rot90(grid, 2), MAP_C2)
    c4  = sym_score(grid, np.rot90(grid, -1), MAP_C4)

    # 1. Determine highest symmetry tier (0=None .. 5=D4)
    if rv == 1.0 and rmd == 1.0:
        sym_class = 5  # Quad-Axis (D4)
    elif (rv == 1.0 and rh == 1.0) or (rmd == 1.0 and rad == 1.0):
        sym_class = 4  # Dual-Axis (D2)
    elif c4 == 1.0:
        sym_class = 3  # 4-Fold Rotational (C4)
    elif c2 == 1.0:
        sym_class = 2  # 2-Fold Rotational (C2)
    elif max(rv, rh, rmd, rad) == 1.0:
        sym_class = 1  # Single-Axis (D1)
    else:
        sym_class = 0  # Partial / Asymmetric

    # Continuous symmetry reward so evolution has a smooth gradient toward exact symmetry
    continuous_sym = max(
        0.5 * (rv + rmd),       # D4 pressure
        0.5 * (rv + rh),        # Orth D2 pressure
        0.5 * (rmd + rad),      # Diag D2 pressure
        c4, c2, rv, rh, rmd, rad
    )

    # 2. Anti-triviality: orientation entropy (0.0 = uniform, 1.0 = all 4 states balanced)
    counts = np.bincount(grid.ravel(), minlength=4) / grid.size
    probs = counts[counts > 0]
    entropy = float(-np.sum(probs * np.log2(probs)) / 2.0)

    # Penalize trivial 2x2 periodic tiling or quadrant copy-paste repetition
    is_2x2 = bool(
        np.all(
            grid
            == grid[
                np.arange(grid.shape[0])[:, None] % 2,
                np.arange(grid.shape[1])[None, :] % 2,
            ]
        )
    )
    n_rows, n_cols = grid.shape
    is_quadrant_copy = False
    if n_rows >= 4 and n_rows == n_cols and n_rows % 2 == 0:
        half = n_rows // 2
        q_tl = grid[:half, :half]
        is_quadrant_copy = bool(
            np.array_equal(q_tl, grid[:half, half:])
            and np.array_equal(q_tl, grid[half:, :half])
        )
    tiling_penalty = 0.35 if (is_2x2 or is_quadrant_copy) else 0.0

    # Macro-cohesion: fraction of adjacent pairs joining cleanly along shared flat edges
    if n_cols > 1:
        right_facing = (grid[:, :-1] == 1) | (grid[:, :-1] == 2)  # TR or BR
        left_facing = (grid[:, 1:] == 0) | (grid[:, 1:] == 3)    # TL or BL
        horiz_joins = float(np.mean(right_facing & left_facing))
    else:
        horiz_joins = 0.0

    if n_rows > 1:
        bottom_facing = (grid[:-1, :] == 2) | (grid[:-1, :] == 3)  # BR or BL
        top_facing = (grid[1:, :] == 0) | (grid[1:, :] == 1)       # TL or TR
        vert_joins = float(np.mean(bottom_facing & top_facing))
    else:
        vert_joins = 0.0

    macro_cohesion = 0.5 * (horiz_joins + vert_joins)

    # 3. Behavioral Descriptor: fraction of balanced 2x2 spin-ice vertices (pinwheels/diamonds)
    dx = DIODE_DX[grid]
    dy = DIODE_DY[grid]
    vx = dx[:-1, :-1] + dx[:-1, 1:] + dx[1:, :-1] + dx[1:, 1:]
    vy = dy[:-1, :-1] + dy[:-1, 1:] + dy[1:, :-1] + dy[1:, 1:]
    vertex_balance = float(np.mean((vx == 0) & (vy == 0)))

    fitness = (
        (0.50 * continuous_sym)
        + (0.25 * entropy)
        + (0.25 * macro_cohesion)
        + (0.15 * (sym_class > 0))
        - tiling_penalty
    )

    return {
        "fitness": fitness,
        "sym_class": sym_class,            # Axis 1 of MAP-Elites (0..5)
        "vertex_balance": vertex_balance,  # Axis 2 of MAP-Elites (0.0..1.0)
        "entropy": entropy,
        "macro_cohesion": macro_cohesion,
    }