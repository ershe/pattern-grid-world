import argparse
import os
import numpy as np
import torch
from stage1_nca import PatternNCA, STYLE_DIM, load_reward_model, make_seed, mutate_model
from symmetry_oracle import evaluate_grid
from train_reward import PatternRewardNet, to_one_hot

ARCHIVE_FILENAME = "stage1_archive.pt"
BEST_WEIGHTS_FILENAME = "stage1_nca_best.pt"
TOTAL_NICHES = 30
NUM_STYLE_SAMPLES = 3
STYLE_DIVERSITY_WEIGHT = 0.45
MIN_STYLE_DIVERSITY = 0.15
STYLE_COLLAPSE_PENALTY = 0.35
INITIAL_SEED_SIGMA = 0.05
FINE_MUTATION_SIGMA = 0.015
COARSE_MUTATION_SIGMA = 0.055
RESTART_PROB = 0.15
STAGNATION_THRESHOLD = 400
STAGNATION_BOOST = 1.75
NOVELTY_TIE_TOLERANCE = 1e-3


def mutate_in_place(model: PatternNCA, sigma: float) -> PatternNCA:
    """Perturbs model parameters in-place with Gaussian noise."""
    with torch.no_grad():
        for param in model.parameters():
            param.add_(torch.randn_like(param) * sigma)
    return model


def compute_novelty(grid: np.ndarray, archive: dict) -> float:
    """Mean cell disagreement against existing archive elites of the same shape [0.0..1.0]."""
    if not archive:
        return 1.0
    diffs = [
        float(np.mean(grid != entry["grid"]))
        for entry in archive.values()
        if entry["grid"].shape == grid.shape
    ]
    return float(np.mean(diffs)) if diffs else 1.0


def evaluate_multiscale(
    model: PatternNCA,
    grid_sizes: list[int],
    steps: int,
    archive: dict,
    device: str,
    rng: np.random.Generator,
    reward_model: PatternRewardNet | None = None,
) -> tuple[float, float, int, float, float, np.ndarray]:
    """
    Evaluates the NCA across multiple grid sizes and 3 random latent style vectors z,
    blending mathematical fitness with optional RLHF preference and a style-diversity bonus.
    """
    per_run_fitness: list[float] = []
    primary_size = grid_sizes[0]
    primary_runs: list[tuple[dict, np.ndarray]] = []

    z_vectors = [
        torch.from_numpy(rng.uniform(-1.0, 1.0, size=STYLE_DIM).astype(np.float32)).to(device)
        for _ in range(NUM_STYLE_SAMPLES)
    ]

    with torch.no_grad():
        for z in z_vectors:
            for size in grid_sizes:
                seed = make_seed(size, device=device, z=z)
                # Give larger grids slightly more growth steps so signals reach the edges.
                run_steps = steps if size <= 8 else steps + 8
                logits = model(seed, steps=run_steps)
                grid = logits.argmax(dim=1).squeeze(0).cpu().numpy()
                metrics = evaluate_grid(grid)
                per_run_fitness.append(metrics["fitness"])

                if size == primary_size:
                    primary_runs.append((metrics, grid))

        mean_math_fitness = float(np.mean(per_run_fitness))
        best_primary_metrics, best_primary_grid = max(
            primary_runs, key=lambda item: item[0]["fitness"]
        )
        primary_grids = [grid for _, grid in primary_runs]

        pair_diffs = [
            float(np.mean(primary_grids[i] != primary_grids[j]))
            for i in range(len(primary_grids))
            for j in range(i + 1, len(primary_grids))
        ]
        style_diversity = float(np.mean(pair_diffs)) if pair_diffs else 0.0

        if reward_model is not None:
            one_hots = torch.stack([to_one_hot(g) for g in primary_grids]).to(device)
            mean_human_score = float(torch.sigmoid(reward_model(one_hots)).mean().item())
            blended_fitness = 0.5 * mean_math_fitness + 0.5 * mean_human_score
        else:
            blended_fitness = mean_math_fitness

    collapse_penalty = STYLE_COLLAPSE_PENALTY if style_diversity < MIN_STYLE_DIVERSITY else 0.0
    total_fitness = blended_fitness + (STYLE_DIVERSITY_WEIGHT * style_diversity) - collapse_penalty
    novelty = compute_novelty(best_primary_grid, archive)

    return (
        total_fitness,
        novelty,
        best_primary_metrics["sym_class"],
        best_primary_metrics["vertex_balance"],
        style_diversity,
        best_primary_grid,
    )


def save_checkpoint(
    save_dir: str,
    archive: dict,
    total_gens: int,
    stagnant_gens: int,
    best_seen: float,
) -> tuple[tuple[int, int], float, float]:
    if not archive:
        raise ValueError("Cannot save checkpoint with an empty archive.")

    os.makedirs(save_dir, exist_ok=True)
    archive_path = os.path.join(save_dir, ARCHIVE_FILENAME)
    torch.save(
        {
            "total_gens": total_gens,
            "stagnant_gens": stagnant_gens,
            "best_seen": best_seen,
            "archive": archive,
        },
        archive_path,
    )

    best_key = max(archive, key=lambda k: archive[k]["fitness"])
    best_path = os.path.join(save_dir, BEST_WEIGHTS_FILENAME)
    torch.save(archive[best_key]["weights"], best_path)
    return best_key, archive[best_key]["fitness"], archive[best_key].get("style_diversity", 0.0)


def run_self_evolution(
    generations: int,
    grid_sizes: list[int],
    steps: int,
    device: str,
    save_dir: str,
    checkpoint_every: int = 500,
    seed: int | None = None,
    reward_weights: str | None = None,
) -> None:
    if generations <= 0:
        raise ValueError("generations must be > 0")
    if steps <= 0:
        raise ValueError("steps must be > 0")
    if checkpoint_every <= 0:
        raise ValueError("checkpoint_every must be > 0")
    if not grid_sizes or any(size < 2 for size in grid_sizes):
        raise ValueError("grid_sizes must be a non-empty list of integers >= 2")

    if seed is not None:
        torch.manual_seed(seed)
    rng = np.random.default_rng(seed)

    reward_model = load_reward_model(reward_weights, device)
    if reward_model is not None:
        print(f"Loaded RLHF reward model from {reward_weights} (50/50 blend).")
    elif reward_weights:
        print(f"Reward weights not found at {reward_weights}; running unguided evolution.")

    archive_path = os.path.join(save_dir, ARCHIVE_FILENAME)
    if os.path.exists(archive_path):
        ckpt = torch.load(archive_path, map_location="cpu", weights_only=False)
        archive = ckpt["archive"]
        start_gen = ckpt["total_gens"]
        best_seen = ckpt.get("best_seen", max((v["fitness"] for v in archive.values()), default=-1.0))
        stagnant_gens = ckpt.get("stagnant_gens", 0)
        print(f"Resumed archive with {len(archive)}/{TOTAL_NICHES} niches at generation {start_gen}.")
    else:
        archive = {}
        start_gen = 0
        best_seen = -1.0
        stagnant_gens = 0
        print("Starting fresh self-contained evolutionary archive.")

    for i in range(1, generations + 1):
        gen = start_gen + i
        stagnation_boost = STAGNATION_BOOST if stagnant_gens > STAGNATION_THRESHOLD else 1.0

        if len(archive) < 6 or rng.random() < (RESTART_PROB * stagnation_boost):
            # Perturb fc2 (zero-initialized for residual stability) so fresh candidates have non-trivial dynamics.
            candidate = mutate_model(PatternNCA().to(device), sigma=INITIAL_SEED_SIGMA)
        else:
            keys = list(archive.keys())
            # Sample uniformly across filled niches so all behavioral regions keep exploring.
            parent_key = keys[int(rng.integers(len(keys)))]

            parent = PatternNCA().to(device)
            parent.load_state_dict(archive[parent_key]["weights"])

            base_sigma = FINE_MUTATION_SIGMA if rng.random() < 0.5 else COARSE_MUTATION_SIGMA
            candidate = mutate_in_place(parent, sigma=base_sigma * stagnation_boost)

        base_fitness, novelty, sym_class, vertex_balance, style_diversity, grid = evaluate_multiscale(
            candidate, grid_sizes, steps, archive, device, rng, reward_model=reward_model
        )
        texture_bin = min(4, int(vertex_balance * 5))
        cell_key = (sym_class, texture_bin)

        existing = archive.get(cell_key)
        is_better = existing is None or base_fitness > existing["fitness"]
        is_novel_tie = (
            existing is not None
            and abs(base_fitness - existing["fitness"]) <= NOVELTY_TIE_TOLERANCE
            and novelty > existing.get("novelty", 0.0)
        )

        if is_better or is_novel_tie:
            cpu_weights = {k: v.detach().cpu().clone() for k, v in candidate.state_dict().items()}
            archive[cell_key] = {
                "fitness": base_fitness,
                "novelty": novelty,
                "style_diversity": style_diversity,
                "weights": cpu_weights,
                "grid": grid,
            }

        current_best = max(v["fitness"] for v in archive.values())
        if current_best > best_seen + 1e-4:
            best_seen = current_best
            stagnant_gens = 0
        else:
            stagnant_gens += 1

        if i % checkpoint_every == 0 or i == generations:
            best_key, best_fit, best_zdiv = save_checkpoint(save_dir, archive, gen, stagnant_gens, best_seen)
            print(
                f"Gen {gen:6d} | Niches: {len(archive):2d}/{TOTAL_NICHES} | "
                f"Best: {best_fit:.3f} {best_key} | zDiv: {best_zdiv:.3f} | Stagnant: {stagnant_gens}"
            )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--generations", type=int, default=5000)
    parser.add_argument("--grid-sizes", type=int, nargs="+", default=[8, 12])
    parser.add_argument("--steps", type=int, default=24)
    parser.add_argument("--device", type=str, default="cuda" if torch.cuda.is_available() else "cpu")
    parser.add_argument("--save-dir", type=str, default="ml/checkpoints")
    parser.add_argument("--checkpoint-every", type=int, default=500)
    parser.add_argument("--seed", type=int, default=None)
    parser.add_argument("--reward-weights", type=str, default=None)
    args = parser.parse_args()

    run_self_evolution(
        args.generations,
        args.grid_sizes,
        args.steps,
        args.device,
        args.save_dir,
        args.checkpoint_every,
        args.seed,
        args.reward_weights,
    )
