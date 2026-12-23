"""Stream a real subset of the xBD/xView2 dataset from the Hugging Face mirror
    (kshitijrajsharma/xview2-xbd, CC BY-NC-SA 4.0) and save training-ready .npz files.

Usage:
    python download.py --split train --limit 120 --out data/xbd --resize 512
"""
from __future__ import annotations

import argparse
import csv
import os

import numpy as np
from datasets import load_dataset
from PIL import Image

REPO = "kshitijrajsharma/xview2-xbd"
CLASSES = ["background", "no damage", "minor", "major", "destroyed"]


def main() -> None:
    ap = argparse.ArgumentParser(description="Download a real xBD subset.")
    ap.add_argument("--split", default="train", choices=["train", "test", "hold", "tier3"])
    ap.add_argument("--limit", type=int, default=120, help="how many image pairs to fetch")
    ap.add_argument("--out", default="data/xbd")
    ap.add_argument("--resize", type=int, default=512, help="square side to resize to (512 or 1024)")
    args = ap.parse_args()

    os.makedirs(args.out, exist_ok=True)
    manifest = os.path.join(args.out, f"manifest_{args.split}.csv")
    with open(manifest, "w", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(["id", "disaster", "image_name"])

    ds = load_dataset(REPO, streaming=True)
    done, saved = 0, 0
    for row in ds[args.split]:
        if done >= args.limit:
            break
        done += 1
        name = row["image_name"]  # e.g. train/images/socal-fire_00000106
        img1 = to_rgb(row["t1_image"], args.resize)
        img2 = to_rgb(row["t2_image"], args.resize)
        m1 = to_mask(row["t1_mask"], args.resize)
        m2 = to_mask(row["t2_mask"], args.resize)
        if m2.max() > 4:  # sanity: xBD damage encodes 0..4
            print(f"skip {name}: unexpected mask max {int(m2.max())}")
            continue
        ident = name.replace("/", "__").replace(".png", "")
        disaster = name.split("/")[2].split("-")[0]
        np.savez_compressed(
            os.path.join(args.out, f"{ident}.npz"),
            pre=img1, post=img2, pre_mask=m1, dmg_mask=m2, name=name.encode("utf-8"),
        )
        with open(manifest, "a", newline="") as fh:
            csv.writer(fh).writerow([ident, disaster, name])
        saved += 1
        if saved % 20 == 0:
            print(f"downloaded {saved}/{args.limit} ...")
    print(f"done: {saved} pairs -> {os.path.abspath(args.out)}")


def to_rgb(item, side: int) -> np.ndarray:
    arr = np.asarray(item).astype(np.uint8)
    if arr.ndim == 2:
        arr = np.stack([arr] * 3, axis=-1)
    im = Image.fromarray(arr)
    if arr.shape[0] != side:
        im = im.resize((side, side), Image.BILINEAR)
    return np.asarray(im).astype(np.uint8)


def to_mask(item, side: int) -> np.ndarray:
    arr = np.asarray(item).astype(np.int64)
    if arr.shape[0] != side:
        im = Image.fromarray(arr.astype(np.uint8))
        im = im.resize((side, side), Image.NEAREST)
        arr = np.asarray(im).astype(np.int64)
    return arr


if __name__ == "__main__":
    main()