#!/usr/bin/env python3
"""Turn one local FLUX portrait on a neutral gray plate into transparent WebP.

This is a head-only generator stage. It reads the generated RGB frame, never an
avatar reference or target .p/.queen. Failure to find a gray plate is fatal.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import resource
import time
from pathlib import Path

import cv2
import numpy as np
from PIL import Image
from pymatting import estimate_alpha_cf, estimate_foreground_ml


def smoothstep(low: float, high: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - low) / (high - low), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def gray_plate(image: np.ndarray) -> tuple[np.ndarray, dict]:
    """Estimate the flat studio background from unobstructed side margins."""
    lab = cv2.cvtColor(image, cv2.COLOR_BGR2LAB).astype(np.float32)
    hsv = cv2.cvtColor(image, cv2.COLOR_BGR2HSV)
    sides = np.concatenate((image[:600, :48], image[:600, -48:]), axis=1)
    side_hsv = cv2.cvtColor(sides, cv2.COLOR_BGR2HSV)
    saturation_p95 = float(np.percentile(side_hsv[:, :, 1], 95))
    value_median = float(np.median(side_hsv[:, :, 2]))
    if saturation_p95 > 30 or not 100 <= value_median <= 225:
        raise ValueError(f"background margins are not medium neutral gray "
                         f"(S p95={saturation_p95:.1f}, V median={value_median:.1f})")
    samples = np.concatenate((lab[:600, :48], lab[:600, -48:]), axis=1)
    row_plate = np.median(samples, axis=1)
    for channel in range(3):
        row_plate[:, channel] = cv2.GaussianBlur(row_plate[:, channel], (1, 71), 0)[:, 0]
    plate = np.repeat(row_plate[-1:, None, :], image.shape[0], axis=0)
    plate[:600] = row_plate[:, None, :]
    distance = np.sqrt(np.sum((lab - plate) ** 2, axis=2))
    return distance, {
        "margin_saturation_p95": saturation_p95,
        "margin_value_median": value_median,
        "margin_bgr_median": np.median(sides.reshape(-1, 3), axis=0).astype(int).tolist(),
        "plate_distance_p50": round(float(np.median(distance[:450, :32])), 2),
    }


def coarse_subject(image: np.ndarray, distance: np.ndarray) -> tuple[np.ndarray, dict]:
    h, w = image.shape[:2]
    hsv = cv2.cvtColor(image, cv2.COLOR_BGR2HSV)
    evidence = (distance > 15) | (hsv[:, :, 1] > 23) | (hsv[:, :, 2] < 113)
    evidence[:45] = False
    evidence[:, :5] &= np.arange(h)[:, None] > 650
    evidence[:, -5:] &= np.arange(h)[:, None] > 650
    evidence = cv2.morphologyEx(evidence.astype(np.uint8), cv2.MORPH_CLOSE,
                                cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (11, 11)))
    n, labels, counts, _ = cv2.connectedComponentsWithStats(evidence, 8)
    keep = np.zeros((h, w), np.uint8)
    for index in range(1, n):
        x, y, cw, ch, area = counts[index]
        if area > 200 and x < w * .7 and x + cw > w * .3 and (y < h * .5 or y + ch > h * .9):
            keep[labels == index] = 1
    keep = cv2.morphologyEx(keep, cv2.MORPH_CLOSE,
                            cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (17, 17)))
    near = cv2.dilate(keep, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (71, 71))) > 0
    core = cv2.erode(keep, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (19, 19))) > 0
    gc = np.full((h, w), cv2.GC_PR_BGD, dtype=np.uint8)
    gc[near] = cv2.GC_PR_FGD
    gc[core] = cv2.GC_FGD
    gc[(distance < 11) & (hsv[:, :, 1] < 16) & ~near] = cv2.GC_BGD
    gc[:34] = cv2.GC_BGD
    gc[:600, :24] = cv2.GC_BGD
    gc[:600, -24:] = cv2.GC_BGD
    cv2.grabCut(image, gc, None, np.zeros((1, 65), np.float64),
                np.zeros((1, 65), np.float64), 5, cv2.GC_INIT_WITH_MASK)
    coarse = ((gc == cv2.GC_FGD) | (gc == cv2.GC_PR_FGD)).astype(np.uint8)
    n, labels, counts, _ = cv2.connectedComponentsWithStats(coarse, 8)
    if n < 2:
        raise ValueError("no connected person component found")
    main = 1 + np.argmax(counts[1:, cv2.CC_STAT_AREA])
    coarse = (labels == main).astype(np.uint8)
    coarse = cv2.morphologyEx(coarse, cv2.MORPH_CLOSE,
                              cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7)))
    return coarse, {"coarse_foreground_pixels": int(coarse.sum()),
                    "grabcut_core_pixels": int(core.sum())}


def recover_alpha_and_color(image: np.ndarray, coarse: np.ndarray) -> tuple[np.ndarray, np.ndarray, dict]:
    h, w = coarse.shape
    fg = cv2.erode(coarse, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (13, 13))) > 0
    near = cv2.dilate(coarse, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (51, 51))) > 0
    hsv = cv2.cvtColor(image, cv2.COLOR_BGR2HSV)
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    local = cv2.medianBlur(gray, 13)
    strand = gray.astype(np.int16) + 7 < local.astype(np.int16)
    material = (hsv[:, :, 2] < 112) | (hsv[:, :, 1] > 18) | strand
    high_hair = np.arange(h)[:, None] < 560
    shadow = (coarse == 0) & high_hair & ~material
    depth = cv2.distanceTransform(coarse, cv2.DIST_L2, 3)
    gray_gap = high_hair & (coarse > 0) & (depth < 28) & (hsv[:, :, 1] < 12) & (hsv[:, :, 2] > 125)
    fg &= ~gray_gap
    trimap = np.full((h, w), .5, dtype=np.float64)
    trimap[~near] = 0
    trimap[fg] = 1
    trimap[shadow] = 0
    trimap[gray_gap] = 0
    rgb = image[:, :, ::-1].astype(np.float64) / 255.0
    alpha = estimate_alpha_cf(rgb, trimap, cg_kwargs={"maxiter": 500}).astype(np.float32)
    alpha = np.clip(alpha, 0, 1)
    alpha[~near] = 0
    alpha[fg] = 1
    alpha[shadow] = 0
    alpha[gray_gap] = 0
    foreground = estimate_foreground_ml(rgb, alpha.astype(np.float64))
    foreground_bgr = np.uint8(np.clip(np.rint(foreground[:, :, ::-1] * 255), 0, 255))

    # Gray softbox shadows behind lower curls are often incorrectly kept by
    # the first matte. Near the silhouette, suppress low-chroma medium-light
    # pixels while preserving dark or chromatic hair and skin.
    saturation = hsv[:, :, 1].astype(np.float32)
    value = hsv[:, :, 2].astype(np.float32)
    support = np.maximum(smoothstep(8, 34, saturation),
                         1.0 - smoothstep(60, 105, value))
    support = cv2.GaussianBlur(support, (0, 0), 1.2)
    interior = cv2.distanceTransform((alpha > .05).astype(np.uint8), cv2.DIST_L2, 3)
    boundary = 1.0 - smoothstep(20, 65, interior)
    height = 1.0 - smoothstep(715, 755, np.arange(h, dtype=np.float32)[:, None])
    refined = np.clip(alpha * (1.0 - boundary * height * (1.0 - support)), 0, 1)
    return refined, foreground_bgr, {
        "unknown_pixels": int((trimap == .5).sum()),
        "soft_alpha_pixels": int(((refined > .05) & (refined < .95)).sum()),
        "foreground_pixels": int((refined > .5).sum()),
        "gray_shadow_alpha_mass_removed": round(float((alpha - refined).sum()), 1),
    }


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True, help="Transparent .webp")
    parser.add_argument("--quality", type=int, default=85)
    parser.add_argument("--receipt", type=Path)
    parser.add_argument("--preview", type=Path, help="Optional transparent .png for review")
    args = parser.parse_args()
    if not 1 <= args.quality <= 100:
        parser.error("quality must be 1..100")
    if args.output.suffix.lower() != ".webp":
        parser.error("--output must end in .webp")
    if args.preview and args.preview.suffix.lower() != ".png":
        parser.error("--preview must end in .png")
    if args.output.exists() or (args.preview and args.preview.exists()):
        parser.error("output already exists; choose a new path")
    if args.receipt and args.receipt.exists():
        parser.error("receipt already exists; choose a new path")
    image = cv2.imread(str(args.input), cv2.IMREAD_COLOR)
    if image is None:
        parser.error("input RGB image is missing or unreadable")
    if image.shape[:2] != (768, 768):
        parser.error("this validated head-only matte requires a 768x768 FLUX frame")
    started = time.perf_counter()
    distance, plate_stats = gray_plate(image)
    coarse, coarse_stats = coarse_subject(image, distance)
    alpha, foreground, matte_stats = recover_alpha_and_color(image, coarse)
    rgba = cv2.cvtColor(np.dstack((foreground, np.uint8(np.rint(alpha * 255)))),
                        cv2.COLOR_BGRA2RGBA)
    if int(rgba[0, 0, 3]) != 0 or int(rgba[384, 384, 3]) == 0:
        raise ValueError("invalid alpha: background or central face classification failed")
    args.output.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(rgba, "RGBA").save(args.output, "WEBP", quality=args.quality,
                                       method=6, exact=True)
    if args.preview:
        args.preview.parent.mkdir(parents=True, exist_ok=True)
        Image.fromarray(rgba, "RGBA").save(args.preview, "PNG")
    decoded = np.asarray(Image.open(args.output).convert("RGBA"))
    alpha_error = np.abs(decoded[:, :, 3].astype(np.int16) - rgba[:, :, 3].astype(np.int16))
    if int(alpha_error.max()) != 0:
        raise ValueError(f"encoded WebP changed alpha (max error {alpha_error.max()})")
    solid = rgba[:, :, 3] > 128
    rgb_error = np.abs(decoded[:, :, :3].astype(np.int16) - rgba[:, :, :3].astype(np.int16))
    receipt = {
        "input": str(args.input.resolve()), "input_sha256": sha(args.input),
        "output": str(args.output.resolve()), "output_sha256": sha(args.output),
        "size": [768, 768], "format": "WebP RGBA", "quality": args.quality,
        "output_bytes": args.output.stat().st_size,
        "alpha_min_max": [int(decoded[:, :, 3].min()), int(decoded[:, :, 3].max())],
        "alpha_max_abs_error": int(alpha_error.max()),
        "solid_rgb_mean_abs_error": round(float(rgb_error[solid].mean()), 3),
        "solid_rgb_p95_abs_error": round(float(np.percentile(rgb_error[solid], 95)), 3),
        "seconds": round(time.perf_counter() - started, 3),
        "max_rss_bytes": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
        **plate_stats, **coarse_stats, **matte_stats,
    }
    if args.receipt:
        args.receipt.parent.mkdir(parents=True, exist_ok=True)
        args.receipt.write_text(json.dumps(receipt, indent=2) + "\n")
    print(json.dumps(receipt, indent=2))


if __name__ == "__main__":
    main()
