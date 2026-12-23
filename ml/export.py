"""Export the trained model to TorchScript and ONNX.

Usage:
    python export.py --weights outputs/best.pt --out outputs
"""
from __future__ import annotations

import argparse
import os
import sys

import torch

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from model import DamageUNet  # noqa: E402


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--weights", default="outputs/best.pt")
    ap.add_argument("--out", default="outputs")
    args = ap.parse_args()

    os.makedirs(args.out, exist_ok=True)
    model = DamageUNet()
    model.load_state_dict(torch.load(args.weights, map_location="cpu"))
    model.eval()
    example = torch.rand(1, 6, 512, 512)

    ts_path = os.path.join(args.out, "damage_unet.pt")
    traced = torch.jit.trace(model.cpu(), example)
    traced.save(ts_path)
    print("TorchScript ->", ts_path)

    try:
        import onnx
    except ImportError:
        print("onnx not installed; skipping ONNX export (pip install onnx)")
        return
    onnx_path = os.path.join(args.out, "damage_unet.onnx")
    torch.onnx.export(model, example, onnx_path, opset_version=17,
                      input_names=["pre_post"], output_names=["damage_logits"], do_constant_folding=True)
    m = onnx.load(onnx_path)
    onnx.checker.check_model(m)
    print("ONNX ->", onnx_path)


if __name__ == "__main__":
    main()