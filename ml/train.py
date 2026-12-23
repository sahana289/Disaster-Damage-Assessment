"""Train the damage U-Net on real xBD data.

Usage:
    python train.py --data data/xbd --epochs 8 --batch 8 --crop 256 --out outputs
"""
from __future__ import annotations

import argparse
import json
import math
import os
import sys

import torch
from torch.utils.data import DataLoader, WeightedRandomSampler

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from dataset import (  # noqa: E402
    XBDDataset, class_weights, damage_presence_score, list_npz, train_val_split,
)
from model import DamageUNet, dice_ce_loss  # noqa: E402


def iou_f1(pred: torch.Tensor, target: torch.Tensor, cls: int) -> tuple[float, float]:
    p = (pred == cls)
    t = (target == cls)
    tp = (p & t).sum().item()
    fp = (p & ~t).sum().item()
    fn = (~p & t).sum().item()
    iou = tp / (tp + fp + fn) if (tp + fp + fn) else 0.0
    prec, rec = (tp / (tp + fp) if tp + fp else 0.0), (tp / (tp + fn) if tp + fn else 0.0)
    f1 = 2 * prec * rec / (prec + rec) if (prec + rec) else 0.0
    return iou, f1


@torch.no_grad()
def evaluate(model, loader, device) -> dict:
    model.eval()
    acc, seen = 0.0, 0
    ious, f1s = {}, {}
    for x, y in loader:
        x, y = x.to(device), y.to(device)
        logits = model(x)
        pred = logits.argmax(dim=1)
        acc += ((pred == y) & (y != 0)).sum().item()
        seen += (y != 0).sum().item()
        for cls in range(1, 5):
            i, f = iou_f1(pred, y, cls)
            ious[cls] = ious.get(cls, 0.0) + i
            f1s[cls] = f1s.get(cls, 0.0) + f
    n = len(loader)
    return {
        "pixel_acc_buildings": round(acc / seen if seen else 0.0, 4),
        "iou": {str(c): round(ious[c] / n, 4) for c in ious},
        "f1": {str(c): round(f1s[c] / n, 4) for c in f1s},
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="data/xbd")
    ap.add_argument("--epochs", type=int, default=8)
    ap.add_argument("--batch", type=int, default=8)
    ap.add_argument("--crop", type=int, default=256, help="train on random square crops of this size; 0 = full image")
    ap.add_argument("--lr", type=float, default=6e-4)
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--out", default="outputs")
    ap.add_argument("--device", default="auto")
    ap.add_argument("--workers", type=int, default=0)
    args = ap.parse_args()

    device = "cuda" if args.device == "auto" and torch.cuda.is_available() else ("cpu" if args.device == "auto" else args.device)
    os.makedirs(args.out, exist_ok=True)

    files = list_npz(args.data)
    train, val = train_val_split(files, val_frac=0.2, seed=args.seed)
    print(f"files {len(files)} | train {len(train)} | val {len(val)} | device {device}")

    tr_ds = XBDDataset(train, augment=True, crop=args.crop)
    va_ds = XBDDataset(val, crop=0)
    weights = [damage_presence_score(f) for f in train]
    sampler = WeightedRandomSampler(weights, num_samples=len(train) * 2, replacement=True)
    tr_dl = DataLoader(tr_ds, batch_size=args.batch, sampler=sampler, num_workers=2, persistent_workers=True)
    va_dl = DataLoader(va_ds, batch_size=args.batch, shuffle=False, num_workers=2, persistent_workers=True)

    torch.manual_seed(args.seed)
    w = class_weights(train)
    model = DamageUNet().to(device)
    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-5)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=args.epochs)
    steps = len(tr_dl)

    history: list[dict] = []
    best_f1, best_path = 0.0, None
    for ep in range(1, args.epochs + 1):
        model.train()
        running, nseen = 0.0, 0
        for i, (x, y) in enumerate(tr_dl, 1):
            x, y = x.to(device), y.to(device)
            opt.zero_grad(set_to_none=True)
            logits = model(x)
            loss = dice_ce_loss(logits, y, w.to(device))
            if not math.isfinite(loss.item()):
                raise RuntimeError(f"NaN loss at epoch {ep} step {i} - check data / LR")
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 5.0)
            opt.step()
            running += loss.item()
            nseen += 1
        sched.step()
        val_metrics = evaluate(model, va_dl, device)
        row = {"epoch": ep, "train_loss": round(running / nseen, 4), **val_metrics,
               "mean_dmg_f1": round(sum(val_metrics["f1"].values()) / 4, 4)}
        history.append(row)
        print(json.dumps(row))
        torch.save(model.state_dict(), os.path.join(args.out, "last.pt"))
        if row["mean_dmg_f1"] > best_f1:
            best_f1 = row["mean_dmg_f1"]
            best_path = os.path.join(args.out, "best.pt")
            torch.save(model.state_dict(), best_path)
    with open(os.path.join(args.out, "train_history.json"), "w") as fh:
        json.dump(history, fh, indent=2)
    print(f"done. best mean damage F1 {best_f1:.4f} -> {best_path}")


if __name__ == "__main__":
    main()