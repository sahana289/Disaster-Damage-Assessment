"""PyTorch dataset over the .npz files produced by download.py."""
from __future__ import annotations

import glob
import os
import random

import numpy as np
import torch
from torch.utils.data import Dataset

CLASS_NAMES = ["background", "no damage", "minor", "major", "destroyed"]
N_CLASSES = 5


def list_npz(root: str, split_csv: str | None = None) -> list[str]:
    files = sorted(glob.glob(os.path.join(root, "*.npz")))
    if not files:
        raise FileNotFoundError(f"no .npz files in {root} - run download.py first")
    return files


def train_val_split(files: list[str], val_frac: float = 0.2, seed: int = 0) -> tuple[list[str], list[str]]:
    rnd = random.Random(seed)
    shuffled = files[:]
    rnd.shuffle(shuffled)
    n_val = max(1, int(len(shuffled) * val_frac))
    return shuffled[n_val:], shuffled[:n_val]


class XBDDataset(Dataset):
    def __init__(self, files: list[str], augment: bool = False, crop: int = 0):
        self.files = files
        self.augment = augment
        self.crop = crop

    def __len__(self) -> int:
        return len(self.files)

    def __getitem__(self, idx: int) -> tuple[torch.Tensor, torch.Tensor]:
        d = np.load(self.files[idx])
        pre = d["pre"].astype(np.float32) / 255.0     # H,W,3
        post = d["post"].astype(np.float32) / 255.0
        target = d["dmg_mask"].astype(np.int64)       # H,W in {0..4}
        if self.crop:
            h, w = target.shape
            s = min(self.crop, h, w)
            y0 = random.randint(0, h - s)
            x0 = random.randint(0, w - s)
            pre = pre[y0:y0 + s, x0:x0 + s]
            post = post[y0:y0 + s, x0:x0 + s]
            target = target[y0:y0 + s, x0:x0 + s]
        if self.augment:
            if random.random() < 0.5:
                pre = np.fliplr(pre)
                post = np.fliplr(post)
                target = np.fliplr(target)
            if random.random() < 0.5:
                pre = np.flipud(pre)
                post = np.flipud(post)
                target = np.flipud(target)
        x = np.concatenate([pre, post], axis=-1).transpose(2, 0, 1)  # 6,H,W
        return torch.from_numpy(np.ascontiguousarray(x)), torch.from_numpy(np.ascontiguousarray(target))


def damage_presence_score(file: str) -> float:
    """Weight higher for images that contain rare damage classes (minor/major/destroyed)."""
    d = np.load(file)
    m = d["dmg_mask"]
    present = int(m.max() >= 2) + int(m.max() >= 3) + int(m.max() >= 4)
    return 1.0 + 3.0 * present


def class_weights(labels: list[str]) -> torch.Tensor:
    counts = np.zeros(N_CLASSES, dtype=np.int64)
    for f in labels:
        d = np.load(f)
        vals, c = np.unique(d["dmg_mask"], return_counts=True)
        counts[vals] += c
    inv = 1.0 / np.sqrt(np.maximum(counts, 1))
    w = inv / inv.sum() * N_CLASSES
    return torch.from_numpy(w).float()