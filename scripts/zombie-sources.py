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

# Fictional survivors (film / TV / game / cartoon characters; images from Wikipedia and Commons).
items_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "packs", pack_id, "items.json")
fict = [p for p in json.load(open(items_path)).get("players", []) if p.get("fictional")] if os.path.exists(items_path) else []
if fict:
    meta = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "zombie-fictional-sources.json")))
    text += """
## Fictional survivors

These %d survivors are well-known fictional characters from films, TV, games and cartoons. Each portrait is the character image on the character's English Wikipedia article (the article's lead image), cut out locally with the same pipeline as the photos above (rembg `isnet-general-use`, cropped around the head, 256×256 WebP, orange glow). Cartoon and animated characters use official artwork; live-action characters use a promotional still or a set photo of the actor in character, except Munna Bhai, where Wikimedia only has a plain photo of the actor who played him.

Most of these images are non-free, fair-use images hosted on English Wikipedia (the character's copyright holder owns them). The project owner explicitly accepted the copyright and likeness risk for this private friends game; the images are not hotlinked and the characters are not for any public or commercial use. Three are free files on Wikimedia Commons (John Rambo, Jack Sparrow, Munna Bhai); see the file page for their author and licence.

| Id | Subject | Source work | Source image | License | Page |
| --- | --- | --- | --- | --- | --- |
""" % len(fict)
    rows2 = []
    for p in fict:
        m = meta[p["id"]]
        commons = "/commons/" in m["file"]
        lic = "Free file on Wikimedia Commons (see file page)" if commons else "Non-free, fair-use image on English Wikipedia; copyright risk accepted by the owner"
        rows2.append(f"| {p['id']} | {p['name']} | {p.get('work','')} | `{m['fileName']}` | {lic} | {m['page']} |")
    text += "\n".join(rows2) + "\n"
open(out, "w").write(text)
print(len(rows), "rows")
