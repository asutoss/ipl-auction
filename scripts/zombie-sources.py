#!/usr/bin/env python3
"""
Write public/packs/zombie/SOURCES.md from the fetch metadata (one <id>.json per survivor).

  /workspace/lsenv/bin/python scripts/zombie-sources.py RAW_DIR OUT_MD [PACK_ID TITLE GLOW_NAME GLOW_HEX NOUN]

Defaults write the Zombie file; Movie Cast passes: movie "Movie Cast cast" gold e9b949 actor
"""
import json, os, sys

raw, out = sys.argv[1], sys.argv[2]
pack_id, title, glow_name, glow_hex, noun = (sys.argv[3:8] + [None] * 5)[:5]
pack_id = pack_id or "zombie"
title = title or "Zombie Apocalypse survivor"
glow_name = glow_name or "orange"
glow_hex = glow_hex or "ff7a1a"
noun = noun or "survivor"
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

extra = "" if pack_id == "zombie" else f"\n\nThis is a starter list: to swap an {noun}, edit `scripts/build-movie-items.js`, fetch and cut out a replacement photo, and regenerate this file (see `packs/{pack_id}/README.md`)."
head = f"""# {title} sources

Processed locally to 256×256 WebP head cut-outs (`scripts/pack-cutouts.py`): background removed with rembg `isnet-general-use`, cropped tightly around the head, centred, and saved with a soft {glow_name} (`#{glow_hex}`) theme glow. Served from `/packs/{pack_id}/`. No hotlinking.

Each photo is the best clear, front-facing headshot found on Wikimedia Commons, chosen by a face detector (largest, most frontal, single face) and checked by eye. Licence and author are copied from the Commons file page.

The project owner explicitly accepted the copyright and likeness risk of using photographs of real people in this private friends game.{extra}

| Id | Subject | Source | License | Author | Page |
| --- | --- | --- | --- | --- | --- |
"""
lines = [f"| {i} | {n} | Wikimedia Commons `{t}` (960px thumb) | {l} | {a} | {p} |" for i, n, t, l, a, p, _ in rows]
text = head + "\n".join(lines) + "\n"

# Fictional survivors (original artwork drawn by scripts/zombie-avatars.js, not photos).
items_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "packs", pack_id, "items.json")
fict = [p for p in json.load(open(items_path)).get("players", []) if p.get("fictional")] if os.path.exists(items_path) else []
if fict:
    text += """
## Fictional survivors

These %d survivors are original fictional characters (no real people, no film or TV characters). Their portraits are original flat illustrations drawn from code by `scripts/zombie-avatars.js` (vector sources in `art/zombie-fictional/<id>.svg`), rendered with headless Chrome and finished by `scripts/avatar-glow.py` into the same 256×256 WebP frame and orange glow as the photo cut-outs. No photographs, no AI image model, no third-party assets; the artwork is original to this project.

| Id | Subject | Source | License | Author | Page |
| --- | --- | --- | --- | --- | --- |
""" % len(fict)
    text += "\n".join(f"| {p['id']} | {p['name']} | Original illustration `art/zombie-fictional/{p['id']}.svg` | Original work, project-owned | Grok Bot | n/a |" for p in fict) + "\n"
open(out, "w").write(text)
print(len(rows), "rows")
