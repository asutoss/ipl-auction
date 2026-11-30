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
_ip = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "packs", pack_id, "items.json")
_keep = {p["id"] for p in json.load(open(_ip)).get("players", [])} if os.path.exists(_ip) else None
rows = []
for f in sorted(os.listdir(raw)):
    if not f.endswith(".json") or f.endswith(".crop.json"):
        continue
    d = json.load(open(os.path.join(raw, f)))
    if d.get("missing") or "title" not in d:
        continue
    if _keep is not None and d["id"] not in _keep:
        continue
    artist = " ".join((d.get("artist") or "").replace("|", "/").split()) or "unknown"
    lic = (d.get("license") or "").strip() or "see page"
    rows.append((d["id"], d["name"], d["title"], lic, artist, d["page"], d.get("manual"), d.get("web")))

extra = "" if pack_id == "zombie" else f"\n\nThis is a starter list: to swap an {noun}, edit `scripts/build-movie-items.js`, fetch and cut out a replacement photo, and regenerate this file (see `packs/{pack_id}/README.md`)."
head = f"""# {title} sources

Processed locally to 256×256 WebP head cut-outs (`scripts/pack-cutouts.py`): background removed with rembg `isnet-general-use`, cropped tightly around the head, centred, and saved with a soft {glow_name} (`#{glow_hex}`) theme glow. Served from `/packs/{pack_id}/`. No hotlinking.

Each photo is the best clear, front-facing headshot found on Wikimedia Commons, chosen by a face detector (largest, most frontal, single face) and checked by eye. Licence and author are copied from the Commons file page.

The project owner explicitly accepted the copyright and likeness risk of using photographs of real people in this private friends game.{extra}

| Id | Subject | Source | License | Author | Page |
| --- | --- | --- | --- | --- | --- |
"""
lines = [(f"| {i} | {n} | Web image: {t.replace('|', '/')} | {l} | {a} | {p} |" if w else f"| {i} | {n} | Wikimedia Commons `{t}` (960px thumb) | {l} | {a} | {p} |") for i, n, t, l, a, p, _, w in rows]
if any(r[7] for r in rows):
    head = head.replace("| Id | Subject |", "A few people have no free photo on Commons; their rows say \"Web image\" and link the page the picture came from (identified by image search and checked by eye). Those images belong to their rights holders; the owner accepted that risk.\n\n| Id | Subject |",1)
text = head + "\n".join(lines) + "\n"

# Fictional survivors (film / TV / game / cartoon characters; images from Wikipedia and Commons).
items_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "packs", pack_id, "items.json")
fict = [p for p in json.load(open(items_path)).get("players", []) if p.get("fictional")] if os.path.exists(items_path) else []
if fict:
    meta = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "zombie-fictional-sources.json")))
    text += """
## Fictional survivors

These %d survivors are well-known fictional characters from films, TV, games and cartoons. Each portrait is a character image (a film or TV still, promo art, game render or official cartoon artwork) cut out locally with the same pipeline as the photos above (rembg `isnet-general-use`, cropped around the head, 256×256 WebP, orange glow). Cartoon and animated characters use official artwork; live-action characters use a still or promo shot of the actor in character.

The first batch uses the lead image of the character's English Wikipedia article (mostly non-free, fair-use images; Rambo and Jack Sparrow are free Commons files). The second batch could not use Wikipedia for most characters (its lead images were posters or back views), so those images come from the web pages listed in the Page column (studio and press stills, wallpaper and fan-wiki images, stock-photo previews), identified by image search and checked by eye against the named character. The character images belong to their rights holders; the project owner explicitly accepted the copyright and likeness risk for this private friends game. Nothing is hotlinked and none of it is for public or commercial use.

Image resolution varies: several sources are small (200 to 450 px) and were upscaled. Where an image shows the actor rather than the costume, it is the actor in character, except Baymax (head only, no costume) and the Joel Miller still (a 3/4 view).

| Id | Subject | Source work | Source image | License | Page |
| --- | --- | --- | --- | --- | --- |
""" % len(fict)
    rows2 = []
    for p in fict:
        m = meta[p["id"]]
        commons = "/commons/" in m["file"]
        if m.get("web"):
            lic = "Web image owned by the film/TV/game rights holder; copyright risk accepted by the owner"
        elif commons:
            lic = "Free file on Wikimedia Commons (see file page)"
        else:
            lic = "Non-free, fair-use image on English Wikipedia; copyright risk accepted by the owner"
        rows2.append(f"| {p['id']} | {p['name']} | {p.get('work','')} | `{m['fileName']}` | {lic} | {m['page']} |")
    text += "\n".join(rows2) + "\n"
open(out, "w").write(text)
print(len(rows), "rows")
