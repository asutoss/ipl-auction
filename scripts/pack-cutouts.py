#!/usr/bin/env python3
"""
Make 256x256 WebP head cut-outs for a theme pack, the same way the IPL co-owner
logos were made: rembg isnet-general-use, tight head crop, soft theme glow.

  /workspace/lsenv/bin/python scripts/pack-cutouts.py RAW_DIR OUT_DIR [--glow RRGGBB] [ids...]

RAW_DIR holds <id>.jpg (a downloaded photo) and <id>.json (its metadata, with a
`face` box from a face detector). Writes OUT_DIR/<id>.webp. Optional
RAW_DIR/<id>.crop.json {"x","y","w","h"} overrides the face box by hand.
"""
import json, os, sys
import numpy as np
from PIL import Image, ImageFilter
from rembg import new_session, remove

args = [a for a in sys.argv[1:]]
glow_hex = "ff7a1a"
if "--glow" in args:
    i = args.index("--glow"); glow_hex = args[i + 1]; del args[i:i + 2]
raw_dir, out_dir, only = args[0], args[1], set(args[2:])
os.makedirs(out_dir, exist_ok=True)
GLOW = tuple(int(glow_hex[i:i + 2], 16) for i in (0, 2, 4))
session = new_session("isnet-general-use")
SIZE, MARGIN = 256, 14


def largest_component_alpha(alpha, cx, cy):
    """Keep only the matte blob that contains (or is nearest to) the face centre."""
    import cv2
    mask = (alpha > 24).astype(np.uint8)
    n, labels, stats, _ = cv2.connectedComponentsWithStats(mask, 8)
    if n <= 1:
        return alpha
    lab = labels[min(max(int(cy), 0), labels.shape[0] - 1), min(max(int(cx), 0), labels.shape[1] - 1)]
    if lab == 0:
        lab = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
    keep = (labels == lab)
    keep = cv2.dilate(keep.astype(np.uint8), np.ones((3, 3), np.uint8)).astype(bool)
    return np.where(keep, alpha, 0)


def make(pid):
    meta = json.load(open(f"{raw_dir}/{pid}.json"))
    if meta.get("missing"):
        return "no source"
    img = Image.open(f"{raw_dir}/{pid}.jpg").convert("RGB")
    crop_path = f"{raw_dir}/{pid}.crop.json"
    if os.path.exists(crop_path):
        x, y, w, h = (json.load(open(crop_path))[k] for k in "xywh")
    else:
        x, y, w, h = meta["face"]["box"]
    cx, cy = x + w / 2, y + h / 2
    left, right = max(0, cx - 1.45 * h), min(img.width, cx + 1.45 * h)
    top, bottom = max(0, y - 1.1 * h), min(img.height, y + h + 1.0 * h)
    region = img.crop((int(left), int(top), int(right), int(bottom)))
    out = remove(region, session=session)
    a = np.array(out)
    fcx, fcy = cx - left, cy - top
    a[..., 3] = largest_component_alpha(a[..., 3], fcx, fcy)
    # trim below the chin so only a stub of neck/shoulders remains
    chin = (y + h) - top
    ys = np.arange(a.shape[0])[:, None]
    fade = np.clip(1 - (ys - (chin + 0.22 * h)) / (0.16 * h), 0, 1)
    a[..., 3] = (a[..., 3] * fade).astype(np.uint8)
    subject = Image.fromarray(a)
    bbox = subject.getchannel("A").point(lambda v: 255 if v > 20 else 0).getbbox()
    if not bbox:
        return "empty matte"
    subject = subject.crop(bbox)
    scale = min((SIZE - 2 * MARGIN) / subject.width, (SIZE - 2 * MARGIN) / subject.height)
    subject = subject.resize((max(1, round(subject.width * scale)), max(1, round(subject.height * scale))), Image.LANCZOS)
    canvas = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    ox, oy = (SIZE - subject.width) // 2, (SIZE - subject.height) // 2
    layer = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    layer.paste(subject, (ox, oy))
    glow_a = layer.getchannel("A").filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.GaussianBlur(11)).point(lambda v: int(v * 0.62))
    glow = Image.new("RGBA", (SIZE, SIZE), GLOW + (0,))
    glow.putalpha(glow_a)
    canvas = Image.alpha_composite(canvas, glow)
    canvas = Image.alpha_composite(canvas, layer)
    canvas.save(f"{out_dir}/{pid}.webp", "WEBP", quality=88, method=6)
    cover = float((np.array(layer.getchannel("A")) > 20).mean())
    return f"ok cover={cover:.2f}"


ids = sorted({f[:-5] for f in os.listdir(raw_dir) if f.endswith(".json") and not f.endswith(".crop.json")})
for pid in ids:
    if only and pid not in only:
        continue
    if not os.path.exists(f"{raw_dir}/{pid}.jpg"):
        print(pid, "no source", flush=True); continue
    try:
        print(pid, make(pid), flush=True)
    except Exception as e:
        print(pid, "ERROR", e, flush=True)
