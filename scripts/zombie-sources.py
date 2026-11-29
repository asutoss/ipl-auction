#!/usr/bin/env python3
"""
Write public/packs/zombie/SOURCES.md from the fetch metadata (one <id>.json per survivor).

  /workspace/lsenv/bin/python scripts/zombie-sources.py RAW_DIR OUT_MD
"""
import json, os, sys

raw, out = sys.argv[1], sys.argv[2]
rows = []
for f in sorted(os.listdir(raw)):
    if not f.endswith(".json") or f.endswith(".crop.json"):
        continue
    d = json.load(open(os.path.join(raw, f)))
    if d.get("missing") or "title" not in d:
        continue
    artist = " ".join((d.get("artist") or "").replace("|", "/").split()) or "unknown"
    lic = (d.get("license") or "").strip() or "see page"
    rows.append((d["id"], d["name"], d["title"], lic, artist, d["page"], d.get("manual")))

head = """# Zombie Apocalypse survivor sources

Processed locally to 256×256 WebP head cut-outs (`scripts/pack-cutouts.py`): background removed with rembg `isnet-general-use`, cropped tightly around the head, centred, and saved with a soft orange (`#ff7a1a`) theme glow. Served from `/packs/zombie/`. No hotlinking.

Each photo is the best clear, front-facing headshot found on Wikimedia Commons, chosen by a face detector (largest, most frontal, single face) and checked by eye. Licence and author are copied from the Commons file page.

The project owner explicitly accepted the copyright and likeness risk of using photographs of real people in this private friends game.

| Id | Subject | Source | License | Author | Page |
| --- | --- | --- | --- | --- | --- |
"""
lines = [f"| {i} | {n} | Wikimedia Commons `{t}` (960px thumb) | {l} | {a} | {p} |" for i, n, t, l, a, p, _ in rows]
open(out, "w").write(head + "\n".join(lines) + "\n")
print(len(rows), "rows")
