import argparse
import copy
import json
import os
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from collections import defaultdict
from torch.utils.data import DataLoader, Dataset, Sampler
from symmetry_oracle import MAP_C4, MAP_RV

MIN_PAIR_CELL_DIFF = 2
TRIVIAL_UNIFORM_PROB = 0.3


class PatternRewardNet(nn.Module):
    """Grid-size-invariant CNN with Spatial Pyramid Pooling (1x1, 2x2, 4x4) for macro-structure."""

    def __init__(self):
        super().__init__()
        self.conv = nn.Sequential(
            nn.Conv2d(4, 32, kernel_size=3, padding=1),
            nn.GELU(),
            nn.Conv2d(32, 64, kernel_size=3, padding=1),
            nn.GELU(),
            nn.Conv2d(64, 64, kernel_size=3, padding=1),
            nn.GELU(),
        )
        # 64 * (1*1 + 2*2 + 4*4) = 64 * 21 = 1344 features on any grid >= 4x4
        self.head = nn.Sequential(
            nn.Linear(64 * 21, 64),
            nn.GELU(),
            nn.Dropout(0.2),
            nn.Linear(64, 1),
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        feat = self.conv(x)
        p1 = F.adaptive_avg_pool2d(feat, 1).flatten(1)
        p2 = F.adaptive_avg_pool2d(feat, 2).flatten(1)
        p4 = F.adaptive_avg_pool2d(feat, 4).flatten(1)
        return self.head(torch.cat([p1, p2, p4], dim=1)).squeeze(-1)  # Shape: (B,)


def apply_d4(grid: np.ndarray, k_cw: int, flip_lr: bool) -> np.ndarray:
    """Applies k_cw 90-degree clockwise rotations and optional horizontal flip, updating triangle orientations."""
    out = grid
    for _ in range(k_cw % 4):
        out = MAP_C4[np.rot90(out, -1)]
    if flip_lr:
        out = MAP_RV[np.fliplr(out)]
    return np.ascontiguousarray(out)


def to_one_hot(grid_2d: np.ndarray) -> torch.Tensor:
    t = torch.from_numpy(grid_2d).long()
    return F.one_hot(t, num_classes=4).permute(2, 0, 1).float()  # (4, N, N)


def make_trivial_negative(grid_size: int, rng: np.random.Generator) -> np.ndarray:
    """Generates a boring 2x2 repeating tile or uniform board as a negative anchor."""
    if rng.random() < TRIVIAL_UNIFORM_PROB:
        return np.full((grid_size, grid_size), int(rng.integers(0, 4)), dtype=np.int64)
    tile = rng.integers(0, 4, size=(2, 2), dtype=np.int64)
    return np.tile(tile, (grid_size // 2 + 1, grid_size // 2 + 1))[:grid_size, :grid_size]


class PairwiseDataset(Dataset):
    def __init__(
        self,
        pairs: list[tuple[np.ndarray, np.ndarray | None]],
        augment_d4: bool = True,
        seed: int | None = None,
    ):
        self.pairs = pairs
        self.grid_sizes: list[int] = [int(win.shape[0]) for win, _ in pairs]
        self.augment_d4 = augment_d4
        self.rng = np.random.default_rng(seed)

    def __len__(self):
        return len(self.pairs)

    def __getitem__(self, idx):
        win, lose = self.pairs[idx]
        if lose is None:
            lose = make_trivial_negative(win.shape[0], self.rng)
        if self.augment_d4:
            k_cw = int(self.rng.integers(0, 4))
            flip_lr = bool(self.rng.integers(0, 2))
            win = apply_d4(win, k_cw, flip_lr)
            lose = apply_d4(lose, k_cw, flip_lr)
        return to_one_hot(win), to_one_hot(lose)


class GroupedSizeBatchSampler(Sampler[list[int]]):
    """Batches samples of identical grid_size together so variable-size datasets train in mini-batches."""

    def __init__(self, grid_sizes: list[int], batch_size: int = 8, shuffle: bool = True, seed: int = 42):
        if batch_size < 1:
            raise ValueError("batch_size must be >= 1.")
        self.batch_size = batch_size
        self.shuffle = shuffle
        self.rng = np.random.default_rng(seed)
        self.buckets: dict[int, list[int]] = defaultdict(list)
        for idx, size in enumerate(grid_sizes):
            self.buckets[size].append(idx)

    def __iter__(self):
        batches: list[list[int]] = []
        for size in sorted(self.buckets):
            indices = list(self.buckets[size])
            if self.shuffle:
                self.rng.shuffle(indices)
            for start in range(0, len(indices), self.batch_size):
                batches.append(indices[start : start + self.batch_size])
        if self.shuffle:
            self.rng.shuffle(batches)
        yield from batches

    def __len__(self) -> int:
        return sum((len(idxs) + self.batch_size - 1) // self.batch_size for idxs in self.buckets.values())


def parse_feedback_rows(rows: list) -> list[tuple[np.ndarray, np.ndarray]]:
    """Parses ml_feedback rows into clean (win, lose) pairs, skipping invalid or near-identical pairs."""
    pairs: list[tuple[np.ndarray, np.ndarray]] = []
    for grid_size, cand_a, cand_b, winner in rows:
        size = int(grid_size)
        win_code = str(winner).strip().upper() if winner is not None else ""
        if win_code not in ("A", "B"):
            continue
        if len(cand_a) != size * size or len(cand_b) != size * size:
            continue
        a = np.array(cand_a, dtype=np.int64).reshape(size, size)
        b = np.array(cand_b, dtype=np.int64).reshape(size, size)
        # Skip near-identical pairs so single-cell fallback flips don't add label noise.
        if int(np.sum(a != b)) <= MIN_PAIR_CELL_DIFF:
            continue
        pairs.append((a, b) if win_code == "A" else (b, a))
    return pairs


def load_statetb_anchors(cur, grid_sizes: list[int] | None = None) -> list[tuple[np.ndarray, None]]:
    """Loads human-solved grids from statetb as positive anchors (negatives sampled dynamically)."""
    anchors: list[tuple[np.ndarray, None]] = []
    try:
        if grid_sizes:
            cur.execute(
                """
                SELECT grid_size, state FROM statetb
                WHERE grid_size BETWEEN 4 AND 16 AND grid_size = ANY(%s)
                ORDER BY id DESC LIMIT 500;
                """,
                (grid_sizes,),
            )
        else:
            cur.execute(
                "SELECT grid_size, state FROM statetb WHERE grid_size BETWEEN 4 AND 16 ORDER BY id DESC LIMIT 500;"
            )
        for grid_size, raw_state in cur.fetchall():
            size = int(grid_size)
            arr = json.loads(raw_state) if isinstance(raw_state, str) else raw_state
            if not isinstance(arr, list) or len(arr) != size * size:
                continue
            # statetb stores 1..4; convert to 0..3
            human_grid = np.clip(np.array(arr, dtype=np.int64) - 1, 0, 3).reshape(size, size)
            anchors.append((human_grid, None))
    except Exception as exc:
        cur.connection.rollback()
        print(f"Skipping statetb anchors ({exc})")
    return anchors


def split_rows_stratified(
    pairs: list[tuple[np.ndarray, np.ndarray]],
    val_split: float,
    seed: int,
) -> tuple[list[tuple[np.ndarray, np.ndarray]], list[tuple[np.ndarray, np.ndarray]]]:
    """Splits preference pairs into train/val while keeping each grid_size represented proportionally."""
    if val_split <= 0.0:
        return list(pairs), []

    rng = np.random.default_rng(seed)
    by_size: dict[int, list[tuple[np.ndarray, np.ndarray]]] = defaultdict(list)
    for pair in pairs:
        by_size[int(pair[0].shape[0])].append(pair)

    train_pairs: list[tuple[np.ndarray, np.ndarray]] = []
    val_pairs: list[tuple[np.ndarray, np.ndarray]] = []
    for size in sorted(by_size):
        group = list(by_size[size])
        perm = rng.permutation(len(group))
        if len(group) == 1:
            train_pairs.append(group[0])
            continue
        n_val = max(1, min(len(group) - 1, int(round(len(group) * val_split))))
        for idx in perm[:n_val]:
            val_pairs.append(group[int(idx)])
        for idx in perm[n_val:]:
            train_pairs.append(group[int(idx)])

    return train_pairs, val_pairs


def evaluate_reward_model(
    model: PatternRewardNet,
    loader: DataLoader,
    device: str,
) -> tuple[float, float, dict[int, tuple[int, int]]]:
    model.eval()
    total_loss, correct, count = 0.0, 0, 0
    per_size: dict[int, list[int]] = defaultdict(lambda: [0, 0])
    with torch.no_grad():
        for win_x, lose_x in loader:
            win_x, lose_x = win_x.to(device), lose_x.to(device)
            r_win = model(win_x)
            r_lose = model(lose_x)
            loss = F.softplus(-(r_win - r_lose)).mean()
            batch_n = win_x.shape[0]
            batch_correct = int((r_win > r_lose).sum().item())
            total_loss += loss.item() * batch_n
            correct += batch_correct
            count += batch_n
            size = int(win_x.shape[-1])
            per_size[size][0] += batch_correct
            per_size[size][1] += batch_n
    model.train()
    size_stats = {size: (stats[0], stats[1]) for size, stats in sorted(per_size.items())}
    return total_loss / max(1, count), correct / max(1, count), size_stats


def train_reward_model(
    conn_str: str,
    epochs: int = 25,
    out_path: str = "ml/checkpoints/reward_stage1.pt",
    val_split: float = 0.15,
    batch_size: int = 8,
    grad_accum: int = 4,
    grid_sizes: list[int] | None = None,
    seed: int = 42,
    include_statetb: bool = True,
):
    import psycopg

    if not 0.0 <= val_split < 0.5:
        raise ValueError("val_split must be in [0.0, 0.5).")
    if batch_size < 1:
        raise ValueError("batch_size must be >= 1.")
    if grad_accum < 1:
        raise ValueError("grad_accum must be >= 1.")

    with psycopg.connect(conn_str) as conn:
        with conn.cursor() as cur:
            if grid_sizes:
                cur.execute(
                    """
                    SELECT grid_size, candidate_a, candidate_b, winner
                    FROM ml_feedback
                    WHERE stage = 1 AND grid_size = ANY(%s)
                    ORDER BY id DESC
                    LIMIT 10000;
                    """,
                    (grid_sizes,),
                )
            else:
                cur.execute("""
                    SELECT grid_size, candidate_a, candidate_b, winner
                    FROM ml_feedback
                    WHERE stage = 1
                    ORDER BY id DESC
                    LIMIT 10000;
                """)
            rows = cur.fetchall()
            anchors = load_statetb_anchors(cur, grid_sizes=grid_sizes) if include_statetb else []

    fb_pairs = parse_feedback_rows(rows)
    total_clean = len(fb_pairs) + len(anchors)
    size_counts: dict[int, int] = defaultdict(int)
    for win_grid, _ in fb_pairs:
        size_counts[int(win_grid.shape[0])] += 1
    size_summary = ", ".join(f"{s}x{s}:{c}" for s, c in sorted(size_counts.items()))
    print(
        f"Loaded {len(rows)} ml_feedback rows ({len(fb_pairs)} clean: {size_summary})"
        f" + {len(anchors)} statetb anchors ({total_clean} total train/val pairs)."
    )
    if total_clean < 20:
        raise ValueError(f"Only {total_clean} clean pairs available; need at least 20 to train.")

    torch.manual_seed(seed)
    train_fb_pairs, val_pairs = split_rows_stratified(fb_pairs, val_split=val_split, seed=seed)
    # Keep statetb anchors in train only so val metrics reflect real ml_feedback generalization.
    train_pairs: list[tuple[np.ndarray, np.ndarray | None]] = list(train_fb_pairs) + list(anchors)

    train_dataset = PairwiseDataset(train_pairs, augment_d4=True, seed=seed)
    train_sampler = GroupedSizeBatchSampler(
        train_dataset.grid_sizes, batch_size=batch_size, shuffle=True, seed=seed
    )
    train_loader = DataLoader(train_dataset, batch_sampler=train_sampler)

    val_loader = None
    if val_pairs:
        val_dataset = PairwiseDataset(list(val_pairs), augment_d4=False)
        val_sampler = GroupedSizeBatchSampler(
            val_dataset.grid_sizes, batch_size=batch_size, shuffle=False, seed=seed
        )
        val_loader = DataLoader(val_dataset, batch_sampler=val_sampler)

    device = "cuda" if torch.cuda.is_available() else "cpu"
    model = PatternRewardNet().to(device)
    model.train()
    optimizer = torch.optim.AdamW(model.parameters(), lr=5e-4, weight_decay=2e-2)

    best_val_loss = float("inf")
    best_state = copy.deepcopy(model.state_dict())

    for epoch in range(epochs):
        total_loss, correct, total_samples = 0.0, 0, 0
        optimizer.zero_grad()
        num_batches = len(train_loader)

        for step_idx, (win_x, lose_x) in enumerate(train_loader, start=1):
            win_x, lose_x = win_x.to(device), lose_x.to(device)
            r_win = model(win_x)
            r_lose = model(lose_x)

            # Bradley-Terry loss: -log(sigmoid(r_win - r_lose))
            loss = F.softplus(-(r_win - r_lose)).mean()
            accum_denom = (
                grad_accum
                if (num_batches - step_idx) >= (num_batches % grad_accum)
                else max(1, num_batches % grad_accum)
            )
            (loss / accum_denom).backward()

            if step_idx % grad_accum == 0 or step_idx == num_batches:
                optimizer.step()
                optimizer.zero_grad()

            batch_n = win_x.shape[0]
            total_loss += loss.item() * batch_n
            correct += int((r_win > r_lose).sum().item())
            total_samples += batch_n

        train_loss = total_loss / max(1, total_samples)
        train_acc = correct / max(1, total_samples)

        if val_loader is not None:
            val_loss, val_acc, size_stats = evaluate_reward_model(model, val_loader, device)
            if val_loss < best_val_loss:
                best_val_loss = val_loss
                best_state = copy.deepcopy(model.state_dict())
            if (epoch + 1) % 5 == 0:
                per_size_str = " ".join(
                    f"{sz}x{sz}:{c}/{t}" for sz, (c, t) in size_stats.items()
                )
                print(
                    f"Epoch {epoch+1:2d} | Train Loss: {train_loss:.4f} Acc: {train_acc:.1%}"
                    f" | Val Loss: {val_loss:.4f} Acc: {val_acc:.1%} [{per_size_str}]"
                )
        else:
            best_state = copy.deepcopy(model.state_dict())
            if (epoch + 1) % 5 == 0:
                print(f"Epoch {epoch+1:2d} | Train Loss: {train_loss:.4f} | Pairwise Acc: {train_acc:.1%}")

    out_dir = os.path.dirname(out_path)
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)
    torch.save(best_state, out_path)
    print(f"Saved reward model to {out_path}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--conn-str", type=str, default=os.environ.get("DATABASE_URL", ""))
    parser.add_argument("--epochs", type=int, default=25)
    parser.add_argument("--out", type=str, default="ml/checkpoints/reward_stage1.pt")
    parser.add_argument("--val-split", type=float, default=0.15)
    parser.add_argument("--batch-size", type=int, default=8)
    parser.add_argument("--grad-accum", type=int, default=4)
    parser.add_argument("--grid-sizes", type=int, nargs="+", default=None)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--no-statetb", action="store_true")
    args = parser.parse_args()

    if not args.conn_str:
        raise SystemExit("DATABASE_URL or --conn-str is required.")
    train_reward_model(
        args.conn_str,
        epochs=args.epochs,
        out_path=args.out,
        val_split=args.val_split,
        batch_size=args.batch_size,
        grad_accum=args.grad_accum,
        grid_sizes=args.grid_sizes,
        seed=args.seed,
        include_statetb=not args.no_statetb,
    )
