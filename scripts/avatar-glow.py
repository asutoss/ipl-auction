#!/usr/bin/env python3
"""
Turn rendered avatar PNGs into 256x256 WebP portraits with the same theme glow and
soft bottom fade as the photo cut-outs (scripts/pack-cutouts.py).

  /workspace/lsenv/bin/python scripts/avatar-glow.py PNG_DIR OUT_DIR [--glow RRGGBB]
"""
import os, sys
import numpy as np
from PIL import Image, ImageFilter

args = sys.argv[1:]
glow_hex = "ff7a1a"
if "--glow" in args:
    i = args.index("--glow"); glow_hex = args[i + 1]; del args[i:i + 2]
src, out = args[0], args[1]
os.makedirs(out, exist_ok=True)
GLOW = tuple(int(glow_hex[i:i + 2], 16) for i in (0, 2, 4))
SIZE = 256
for f in sorted(os.listdir(src)):
    if not f.endswith(".png"):
        continue
    img = Image.open(os.path.join(src, f)).convert("RGBA")
    # Fit the figure inside the same 14px margin the photo cut-outs use.
    bbox = img.getchannel("A").point(lambda v: 255 if v > 20 else 0).getbbox()
    img = img.crop(bbox)
    scale = min((SIZE - 28) / img.width, (SIZE - 28) / img.height)
    img = img.resize((round(img.width * scale), round(img.height * scale)), Image.LANCZOS)
    layer = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    layer.paste(img, ((SIZE - img.width) // 2, SIZE - 14 - img.height if img.height < SIZE - 28 else 14))
    a = np.array(layer)
    ys = np.arange(SIZE)[:, None]
    fade = np.clip(1 - (ys - 214) / 28.0, 0, 1)
    a[..., 3] = (a[..., 3] * fade).astype(np.uint8)
    layer = Image.fromarray(a)
    glow_a = layer.getchannel("A").filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.GaussianBlur(11)).point(lambda v: int(v * 0.62))
    glow = Image.new("RGBA", (SIZE, SIZE), GLOW + (0,)); glow.putalpha(glow_a)
    canvas = Image.alpha_composite(Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0)), glow)
    canvas = Image.alpha_composite(canvas, layer)
    canvas.save(os.path.join(out, f[:-4] + ".webp"), "WEBP", quality=90, method=6)
    print(f[:-4], "ok")
