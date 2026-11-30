# Movie Cast pack

"Cast a film. Win the opening weekend." Each co-owner is a studio. The auction signs real actors; the finale is a seeded opening-weekend scorecard (opening day, critics, the weekend, final gross) with one genre card drawn per game.

## Files

| File | What it is |
| --- | --- |
| `pack.json` | Manifest: roles, modes, stats, themed wording, themed power copy, finale config, genre cards, release-week events |
| `items.json` | The cast. **Generated** by `scripts/build-movie-items.js`, so don't edit it by hand |
| `../../public/packs/movie/*.webp` | 256×256 cut-outs, with `SOURCES.md` listing where each photo came from |
| `../../server/finale/scorecard.js` | The resolver (pure, seeded, order-independent) |
| `../../public/scorecard.js`, `theme-movie.css` | The reveal screens and the theme |

## Swapping the cast

The cast list is a single table at the top of `scripts/build-movie-items.js`. Each row is
`[id, name, role, tier, [star, acting, action, comedy, boxoffice], industry]`.

1. Edit, add or remove rows. Roles are `LED` Lead, `COL` Co-lead, `VIL` Villain, `CMD` Comic Relief, `SUP` Supporting and `CAM` Cameo (the flex role). Keep at least six of every role that a mode needs, or a six-studio ensemble room runs short.
2. Run `node scripts/build-movie-items.js`. It rewrites `items.json`, which makes the new actor playable (the pool is checked against the modes by `test/movie.test.js`).
   Meme picks and unhinged wildcards live in the `QUIRKY` table just below it: `[id, name, role, kind ("bad" or "unhinged"), industry, [star, acting, action, comedy, boxoffice], blurb]`, with hand-written stats and a one-line blurb shown on the lot card. Keep their jokes on screen work and public personas.
3. Photo: put the Commons title in `/workspace/movie-art/cast.py` (or drop a raw image in the raw dir), run `fetch.py` (or `webingest.py` for a web image; the SOURCES table labels those "Web image"), then
   `/workspace/lsenv/bin/python scripts/pack-cutouts.py RAW OUT --glow e9b949 <id>` and copy `<id>.webp` into `public/packs/movie/`.
4. Regenerate the licence table:
   `/workspace/lsenv/bin/python scripts/zombie-sources.py RAW public/packs/movie/SOURCES.md movie "Movie Cast cast" gold e9b949 actor`
5. `npm test`.

Rules of thumb: no co-owners and no IPL players in the cast (the tests check this); living actors preferred; stat totals should differ by role, not by who you like. `node scripts/movie-balance.js feature 4 200` prints the gross, rating and verdict spread for random casts, so you can check a new list hasn't tipped the balance.
