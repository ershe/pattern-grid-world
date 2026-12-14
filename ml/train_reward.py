import argparse
import os
import numpy as np
import psycopg
import torch
import torch.nn as nn
import torch.nn.functional as F
from torch.utils.data import DataLoader, Dataset
from symmetry_oracle import MAP_C4, MAP_RV


class PatternRewardNet(nn.Module):
    """Maps any (B, 4, N, N) one-hot HST grid to a single scalar beauty score."""

    def __init__(self):
        super().__init__()
        self.net = nn.Sequential(
            nn.Conv2d(4, 32, kernel_size=3, padding=1),
            nn.GELU(),
            nn.Conv2d(32, 64, kernel_size=3, padding=1),
            nn.GELU(),
            nn.Conv2d(64, 64, kernel_size=3, padding=1),
            nn.GELU(),
            nn.AdaptiveAvgPool2d(1),  # Works on any grid size 4x4 .. 16x16
            nn.Flatten(),
            nn.Linear(64, 1),
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.net(x).squeeze(-1)  # Shape: (B,)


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


class PairwiseDataset(Dataset):
    def __init__(self, rows, augment_d4: bool = True, seed: int | None = None):
        self.pairs = []
        self.augment_d4 = augment_d4
        self.rng = np.random.default_rng(seed)
        for grid_size, cand_a, cand_b, winner in rows:
            a = np.array(cand_a, dtype=np.int64).reshape(grid_size, grid_size)
            b = np.array(cand_b, dtype=np.int64).reshape(grid_size, grid_size)
            win_code = str(winner).strip().upper()
            self.pairs.append((a, b) if win_code == "A" else (b, a))

    def __len__(self):
        return len(self.pairs)

    def __getitem__(self, idx):
        win, lose = self.pairs[idx]
        if self.augment_d4:
            k_cw = int(self.rng.integers(0, 4))
            flip_lr = bool(self.rng.integers(0, 2))
            win = apply_d4(win, k_cw, flip_lr)
            lose = apply_d4(lose, k_cw, flip_lr)
        return to_one_hot(win), to_one_hot(lose)


def train_reward_model(
    conn_str: str,
    epochs: int = 25,
    out_path: str = "ml/checkpoints/reward_stage1.pt",
):
    with psycopg.connect(conn_str) as conn:
        with conn.cursor() as cur:
            cur.execute("""
                SELECT grid_size, candidate_a, candidate_b, winner
                FROM ml_feedback
                WHERE stage = 1
                ORDER BY id DESC
                LIMIT 10000;
            """)
            rows = cur.fetchall()

    print(f"Loaded {len(rows)} Stage 1 preference pairs from Neon.")
    if len(rows) < 20:
        raise ValueError("Collect at least 20 pairs before training.")

    # batch_size=1 supports mixed grid sizes (4x4..16x16) in the same training loop.
    dataset = PairwiseDataset(rows, augment_d4=True)
    loader = DataLoader(dataset, batch_size=1, shuffle=True)

    device = "cuda" if torch.cuda.is_available() else "cpu"
    model = PatternRewardNet().to(device)
    model.train()
    optimizer = torch.optim.AdamW(model.parameters(), lr=1e-3, weight_decay=1e-2)

    for epoch in range(epochs):
        total_loss, correct = 0.0, 0
        for win_x, lose_x in loader:
            win_x, lose_x = win_x.to(device), lose_x.to(device)
            r_win = model(win_x)
            r_lose = model(lose_x)

            # Bradley-Terry loss: -log(sigmoid(r_win - r_lose))
            loss = F.softplus(-(r_win - r_lose)).mean()

            optimizer.zero_grad()
            loss.backward()
            optimizer.step()

            total_loss += loss.item()
            correct += int((r_win > r_lose).sum().item())

        if (epoch + 1) % 5 == 0:
            acc = correct / len(dataset)
            print(f"Epoch {epoch+1:2d} | Loss: {total_loss/len(loader):.4f} | Pairwise Acc: {acc:.1%}")

    out_dir = os.path.dirname(out_path)
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)
    torch.save(model.state_dict(), out_path)
    print(f"Saved reward model to {out_path}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--conn-str", type=str, default=os.environ.get("DATABASE_URL", ""))
    parser.add_argument("--epochs", type=int, default=25)
    parser.add_argument("--out", type=str, default="ml/checkpoints/reward_stage1.pt")
    args = parser.parse_args()

    if not args.conn_str:
        raise SystemExit("DATABASE_URL or --conn-str is required.")
    train_reward_model(args.conn_str, epochs=args.epochs, out_path=args.out)
