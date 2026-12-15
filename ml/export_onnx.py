import argparse
import os
import torch
import onnx
import onnxruntime as ort
import numpy as np
from stage1_nca import PatternNCA

class SingleStepWrapper(torch.nn.Module):
    def __init__(self, nca: PatternNCA):
        super().__init__()
        self.nca = nca

    def forward(self, state: torch.Tensor) -> torch.Tensor:
        return self.nca.step(state)

def export(weights_path: str, out_path: str):
    out_dir = os.path.dirname(out_path)
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)
    nca = PatternNCA()
    nca.load_state_dict(torch.load(weights_path, map_location="cpu", weights_only=True))
    nca.eval()

    wrapper = SingleStepWrapper(nca)
    dummy_state = torch.zeros((1, 16, 8, 8), dtype=torch.float32)

    torch.onnx.export(
        wrapper,
        dummy_state,
        out_path,
        input_names=["state"],
        output_names=["next_state"],
        dynamic_axes={
            "state": {2: "height", 3: "width"},
            "next_state": {2: "height", 3: "width"},
        },
        opset_version=17,
    )

    # Ensure weights are embedded inline (no sidecar .onnx.data file)
    model = onnx.load(out_path, load_external_data=True)
    onnx.save_model(model, out_path, save_as_external_data=False)
    data_path = out_path + ".data"
    if os.path.exists(data_path):
        os.remove(data_path)

    # Verify from raw bytes on a 12x12 grid so we know it works in onnxruntime-web without external files
    with open(out_path, "rb") as f:
        sess = ort.InferenceSession(f.read())

    test_in = np.zeros((1, 16, 12, 12), dtype=np.float32)
    out = sess.run(None, {"state": test_in})[0]
    size_kb = os.path.getsize(out_path) / 1024
    print(f"Exported {out_path} ({size_kb:.1f} KB) | Verified 12x12 output shape: {out.shape}")

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--weights", type=str, default="ml/checkpoints/stage1_nca_best.pt")
    parser.add_argument("--out", type=str, default="src/client/public/models/stage1_nca.onnx")
    args = parser.parse_args()
    export(args.weights, args.out)