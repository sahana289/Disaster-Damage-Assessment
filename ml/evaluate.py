"""Evaluate a trained model: per-class F1/IoU, confusion matrix, sample predictions.

Usage:
    python evaluate.py --data data/xbd --weights outputs/best.pt --out outputs
"""
from __future__ import annotations

import argparse
import json
import os
import sys

import numpy as np
import torch
from PIL import Image
from torch.utils.data import DataLoader

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from dataset import CLASS_NAMES, XBDDataset, list_npz, train_val_split  # noqa: E402
from model import DamageUNet  # noqa: E402

SEV_COLOR = {0: (0, 0, 0), 1: (66, 196, 84), 2: (255, 210, 63), 3: (255, 140, 33), 4: (214, 40, 40)}


@torch.no_grad()
def run(model, loader, device):
    model.eval()
    cm = np.zeros((5, 5), dtype=np.int64)
    acc, seen = 0, 0
    for x, y in loader:
        x, y = x.to(device), y.to(device)
        pred = model(x).argmax(dim=1)
        acc += ((pred == y) & (y != 0)).sum().item()
        seen += (y != 0).sum().item()
        for b in range(y.size(0)):
            t, p = y[b], pred[b]
            for i in range(5):
                ti = t == i
                for j in range(5):
                    cm[i, j] += int((ti & (p == j)).sum())
    return cm, (acc / seen if seen else 0.0)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="data/xbd")
    ap.add_argument("--weights", default="outputs/best.pt")
    ap.add_argument("--split", choices=["train_fraction", "hold"], default="train_fraction")
    ap.add_argument("--out", default="outputs")
    ap.add_argument("--device", default="auto")
    ap.add_argument("--save-samples", type=int, default=4)
    args = ap.parse_args()

    device = "cuda" if args.device == "auto" and torch.cuda.is_available() else ("cpu" if args.device == "auto" else args.device)
    files = list_npz(args.data)

    if args.split == "hold":
        import glob, re
        held = [f for f in files if "hold" in os.path.basename(f)] or files
        eval_files = held
    else:
        _, eval_files = train_val_split(files, val_frac=0.2, seed=0)

    ds = XBDDataset(eval_files)
    dl = DataLoader(ds, batch_size=4, shuffle=False, num_workers=2)
    model = DamageUNet().to(device)
    model.load_state_dict(torch.load(args.weights, map_location=device))
    print(f"evaluating on {len(eval_files)} held-out images")

    cm, acc = run(model, dl, device)
    per = {}
    for c in range(1, 5):
        tp = cm[c, c]
        fp = cm[:, c].sum() - tp
        fn = cm[c, :].sum() - tp
        prec = tp / (tp + fp) if tp + fp else 0.0
        rec = tp / (tp + fn) if tp + fn else 0.0
        f1 = 2 * prec * rec / (prec + rec) if prec + rec else 0.0
        iou = tp / (tp + fp + fn) if (tp + fp + fn) else 0.0
        per[CLASS_NAMES[c]] = {"precision": round(prec, 4), "recall": round(rec, 4),
                               "f1": round(f1, 4), "iou": round(iou, 4), "n": int(cm[c, :].sum())}
    report = {"images": len(eval_files), "building_pixel_accuracy": round(acc, 4),
              "macro_f1": round(sum(v["f1"] for v in per.values()) / 4, 4), "per_class": per,
              "confusion_matrix": cm.tolist(), "class_names": CLASS_NAMES}
    path = os.path.join(args.out, "evaluation.json")
    with open(path, "w") as fh:
        json.dump(report, fh, indent=2)
    print(json.dumps(report, indent=2))
    print("saved", path)

    for b in range(min(args.save_samples, len(eval_files))):
        d = np.load(eval_files[b])
        x = torch.from_numpy(np.concatenate([d["pre"] / 255.0, d["post"] / 255.0], axis=-1).transpose(2, 0, 1)).unsqueeze(0).float()
        with torch.no_grad():
            pr = model(x.to(device)).argmax(dim=1)[0].cpu().numpy()
        img = d["post"].astype(np.uint8)
        gt = render_mask(d["dmg_mask"])
        pd = render_mask(pr)
        Image.fromarray(np.concatenate([img, gt, pd], axis=1)).save(
            os.path.join(args.out, f"sample_{b}.png"))
    print(f"saved {args.save_samples} sample overlays to {args.out}")


def render_mask(mask: np.ndarray) -> np.ndarray:
    h, w = mask.shape
    out = np.zeros((h, w, 3), dtype=np.uint8)
    for v, col in SEV_COLOR.items():
        out[mask == v] = col
    return out


if __name__ == "__main__":
    main()