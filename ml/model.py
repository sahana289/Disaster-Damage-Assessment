"""Compact U-Net for per-pixel damage segmentation (input = pre||post RGB, 6 channels)."""
from __future__ import annotations

import torch
import torch.nn as nn
import torch.nn.functional as F


def conv_block(cin: int, cout: int) -> nn.Sequential:
    return nn.Sequential(
        nn.Conv2d(cin, cout, 3, padding=1, bias=False),
        nn.BatchNorm2d(cout),
        nn.ReLU(inplace=True),
        nn.Conv2d(cout, cout, 3, padding=1, bias=False),
        nn.BatchNorm2d(cout),
        nn.ReLU(inplace=True),
    )


class DamageUNet(nn.Module):
    def __init__(self, in_ch: int = 6, base: int = 32, num_classes: int = 5):
        super().__init__()
        b = base
        self.e1 = conv_block(in_ch, b)
        self.e2 = conv_block(b, b * 2)
        self.e3 = conv_block(b * 2, b * 4)
        self.e4 = conv_block(b * 4, b * 8)
        self.pool = nn.MaxPool2d(2)
        self.bottleneck = conv_block(b * 8, b * 16)
        self.up4 = nn.ConvTranspose2d(b * 16, b * 8, 2, stride=2)
        self.d4 = conv_block(b * 16, b * 8)
        self.up3 = nn.ConvTranspose2d(b * 8, b * 4, 2, stride=2)
        self.d3 = conv_block(b * 8, b * 4)
        self.up2 = nn.ConvTranspose2d(b * 4, b * 2, 2, stride=2)
        self.d2 = conv_block(b * 4, b * 2)
        self.up1 = nn.ConvTranspose2d(b * 2, b, 2, stride=2)
        self.d1 = conv_block(b * 2, b)
        self.head = nn.Conv2d(b, num_classes, 1)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        e1 = self.e1(x)
        e2 = self.e2(self.pool(e1))
        e3 = self.e3(self.pool(e2))
        e4 = self.e4(self.pool(e3))
        bn = self.bottleneck(self.pool(e4))
        d4 = self.d4(torch.cat([self.up4(bn), e4], dim=1))
        d3 = self.d3(torch.cat([self.up3(d4), e3], dim=1))
        d2 = self.d2(torch.cat([self.up2(d3), e2], dim=1))
        d1 = self.d1(torch.cat([self.up1(d2), e1], dim=1))
        return self.head(d1)


def dice_ce_loss(logits: torch.Tensor, target: torch.Tensor, weights: torch.Tensor | None = None) -> torch.Tensor:
    ce = F.cross_entropy(logits, target, weight=weights, ignore_index=0)
    probs = torch.softmax(logits, dim=1)[:, 1:, ...]          # damage classes only
    tgt = F.one_hot(target, num_classes=logits.shape[1]).permute(0, 3, 1, 2)[:, 1:, ...].float()
    dims = (0, 2, 3)
    inter = (probs * tgt).sum(dims)
    denom = probs.sum(dims) + tgt.sum(dims)
    dice = (2 * inter + 1.0) / (denom + 1.0)                  # 1.0 smooths empty-class batches
    return ce + (1.0 - dice.mean())