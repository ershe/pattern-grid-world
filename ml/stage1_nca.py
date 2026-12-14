import argparse
import os
import copy
import numpy as np
import torch
import torch.nn as nn
from symmetry_oracle import evaluate_grid
from train_reward import PatternRewardNet, to_one_hot

class PatternNCA(nn.Module):
    """Tiny convolutional NCA: 4 orientation logits + 12 hidden memory channels."""
    def __init__(self, channels: int = 16, hidden: int = 48):
        super().__init__()
        self.channels = channels
        # Depthwise 3x3 perception (learns local neighbor interactions)
        self.perceive = nn.Conv2d(channels, channels * 3, kernel_size=3, padding=1, groups=channels, bias=False)
        self.fc1 = nn.Conv2d(channels * 3, hidden, kernel_size=1)
        self.fc2 = nn.Conv2d(hidden, channels, kernel_size=1)
        nn.init.zeros_(self.fc2.weight)
        nn.init.zeros_(self.fc2.bias)

    def step(self, x: torch.Tensor) -> torch.Tensor:
        y = self.perceive(x)
        y = torch.relu(self.fc1(y))
        dx = self.fc2(y)
        return torch.tanh(x + dx)

    def forward(self, x: torch.Tensor, steps: int = 24) -> torch.Tensor:
        for _ in range(steps):
            x = self.step(x)
        return x[:, :4, :, :]  # Return the 4 HST orientation logits


def make_seed(grid_size: int, channels: int = 16, device: str = "cpu") -> torch.Tensor:
    """Starts with a deterministic center impulse so the NCA grows outward."""
    x = torch.zeros((1, channels, grid_size, grid_size), device=device)
    mid = grid_size // 2
    x[:, :, mid - 1 : mid + 1, mid - 1 : mid + 1] = 1.0
    return x


def mutate_model(model: PatternNCA, sigma: float = 0.05) -> PatternNCA:
    child = copy.deepcopy(model)
    with torch.no_grad():
        for p in child.parameters():
            p.add_(torch.randn_like(p) * sigma)
    return child


def load_reward_model(reward_weights: str | None, device: str) -> PatternRewardNet | None:
    if not reward_weights or not os.path.exists(reward_weights):
        return None
    reward_model = PatternRewardNet().to(device)
    reward_model.load_state_dict(torch.load(reward_weights, map_location=device, weights_only=True))
    reward_model.eval()
    return reward_model


def run_map_elites(
    generations: int,
    grid_size: int,
    steps: int,
    device: str,
    save_dir: str,
    reward_weights: str | None = None,
    seed: int | None = None,
):
    if generations <= 0:
        raise ValueError("generations must be > 0")

    if seed is not None:
        torch.manual_seed(seed)
    rng = np.random.default_rng(seed)

    os.makedirs(save_dir, exist_ok=True)
    seed_tensor = make_seed(grid_size, device=device)
    reward_model = load_reward_model(reward_weights, device)
    if reward_model is not None:
        print(f"Loaded reward model from {reward_weights}")

    # Archive keyed by (sym_class: 0..5, texture_bin: 0..4) -> (fitness, state_dict, grid)
    archive = {}

    for gen in range(generations):
        if len(archive) < 6 or rng.random() < 0.2:
            # Perturb fc2 (zero-initialized for residual stability) so fresh candidates have non-trivial dynamics.
            candidate = mutate_model(PatternNCA().to(device), sigma=0.05)
        else:
            # Mutate a random elite from the archive
            keys = list(archive.keys())
            parent_key = keys[int(rng.integers(len(keys)))]
            parent = PatternNCA().to(device)
            parent.load_state_dict(archive[parent_key][1])
            candidate = mutate_model(parent, sigma=0.04)

        with torch.no_grad():
            logits = candidate(seed_tensor, steps=steps)
            grid = logits.argmax(dim=1).squeeze(0).cpu().numpy()

        metrics = evaluate_grid(grid)
        math_fitness = metrics["fitness"]

        if reward_model is not None:
            with torch.no_grad():
                x_oh = to_one_hot(grid).unsqueeze(0).to(device)
                # Squash raw Bradley-Terry reward into [0, 1] via sigmoid
                human_score = torch.sigmoid(reward_model(x_oh)).item()
            total_fitness = (0.55 * math_fitness) + (0.45 * human_score)
        else:
            total_fitness = math_fitness

        texture_bin = min(4, int(metrics["vertex_balance"] * 5))
        cell_key = (metrics["sym_class"], texture_bin)

        if cell_key not in archive or total_fitness > archive[cell_key][0]:
            archive[cell_key] = (total_fitness, copy.deepcopy(candidate.state_dict()), grid)

        if (gen + 1) % 200 == 0:
            best_fit = max(v[0] for v in archive.values())
            print(f"Gen {gen+1:4d} | Archive niches filled: {len(archive):2d}/30 | Best fitness: {best_fit:.3f}")

    # Save the highest-fitness elite overall (plus full archive for inspection)
    best_key = max(archive, key=lambda k: archive[k][0])
    best_fit, best_weights, best_grid = archive[best_key]
    torch.save(best_weights, os.path.join(save_dir, "stage1_nca_best.pt"))
    print(f"\nSaved best elite {best_key} (fitness={best_fit:.3f}) to {save_dir}/stage1_nca_best.pt")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--generations", type=int, default=2000)
    parser.add_argument("--grid-size", type=int, default=8)
    parser.add_argument("--steps", type=int, default=24)
    parser.add_argument("--device", type=str, default="cuda" if torch.cuda.is_available() else "cpu")
    parser.add_argument("--save-dir", type=str, default="ml/checkpoints")
    parser.add_argument("--reward-weights", type=str, default=None)
    parser.add_argument("--seed", type=int, default=None)
    args = parser.parse_args()

    run_map_elites(
        args.generations,
        args.grid_size,
        args.steps,
        args.device,
        args.save_dir,
        args.reward_weights,
        args.seed,
    )