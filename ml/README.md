# ML Pattern Generator (`ml/`)

Evolutionary Neural Cellular Automata (NCA) pipeline for generating $D_4$-symmetric right-triangle grids and exporting single-step ONNX weights for browser inference.

## Files

- [`symmetry_oracle.py`](symmetry_oracle.py) — Evaluates `(N, N)` grids (`0..3`) for $D_4$ symmetry invariance (`sym_class` `0..5`), orientation Shannon `entropy`, `2x2` periodic tiling penalty, and `2x2` spin-ice `vertex_balance`.
- [`stage1_nca.py`](stage1_nca.py) — Defines `PatternNCA` (16-channel residual conv NCA) and trains a `6 × 5` MAP-Elites archive, saving the best checkpoint to `ml/checkpoints/stage1_nca_best.pt`.
- [`stage1_self_evolve.py`](stage1_self_evolve.py) — Resumable multiscale MAP-Elites loop with adaptive stagnation restarts and novelty tie-breaking, saving `stage1_archive.pt` and `stage1_nca_best.pt`.
- [`train_reward.py`](train_reward.py) — Trains `PatternRewardNet` on pairwise votes from `ml_feedback` using Bradley-Terry loss with $D_4$ augmentation and a holdout validation split.
- [`export_onnx.py`](export_onnx.py) — Wraps `PatternNCA.step` in `SingleStepWrapper` and exports `src/client/public/models/stage1_nca.onnx` with dynamic `height` and `width` axes, verified via `onnxruntime`.
- [`requirements.txt`](requirements.txt) — Python dependencies for training and ONNX export.

## Usage

```bash
pip install -r ml/requirements.txt

# Train MAP-Elites NCA (default: 2000 generations, 8x8 grid, 24 steps)
python ml/stage1_nca.py

# Train reward model from Postgres ml_feedback rows
python ml/train_reward.py

# Export single-step ONNX model for client inference
python ml/export_onnx.py
```

## State Indexing Contract (`0..3` vs `1..4`)

The ML pipeline and the web app use different cell-state indexing:

| Value | `ml/` (`symmetry_oracle.py`, `PatternNCA`) | App (`src/client/js/symmetry/`) |
| :---: | :--- | :--- |
| `0` | `TL` (Top-Left) | Empty cell |
| `1` | `TR` (Top-Right) | `TL` (Top-Left) |
| `2` | `BR` (Bottom-Right) | `TR` (Top-Right) |
| `3` | `BL` (Bottom-Left) | `BR` (Bottom-Right) |
| `4` | — | `BL` (Bottom-Left) |

### Boundary Conversion Rules

Keep `PatternNCA` 4-channel (`0..3`) and convert at the TypeScript inference boundary:

1. **Seeding from an app board (`0..4` → `(1, 16, H, W)` tensor):**
   - Empty cell (`0`) → `0.0` across channels `0..3`
   - Active cell (`1..4`) → `+1.0` in channel `state - 1`
2. **Decoding after `N` ONNX steps (`(1, 16, H, W)` → `1..4`):**
   - Take `argmax` over channels `0..3` at each `(r, c)` and add `1` (`argmax + 1`) to produce `ActiveCellState` (`1 | 2 | 3 | 4`).

Why not bake `+1` into `export_onnx.py`? `SingleStepWrapper` exports the continuous 16-channel `tanh` recurrent state so the client can loop `step(state)` for `N` iterations; discrete `argmax + 1` only happens once after the rollout finishes.
