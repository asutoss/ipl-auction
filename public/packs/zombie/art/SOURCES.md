# Zombie theme art: sources and licences

Everything here is referenced from `packs/zombie/pack.json` (`ui.art`). Files were downloaded 2026-11-30 and
every source page below loaded when checked. Attribution that the licences require is also shown to players
under **Rules > Credits** (`ui.art.credits`).

CC BY 3.0 / CC BY 4.0 items **require** that credit. CC0, MIT and the Lottie Simple License do not (credit is given anyway).

## Animations (Lottie JSON, `lottie/`)

Re-saved as minified JSON (numbers rounded to 3 decimals, layer names dropped); artwork unchanged.

| File | What | Author | Licence | Source page |
| --- | --- | --- | --- | --- |
| `night-moon.json` | Starry night with moon, looping | Prasil Lakshmanan (LottieFiles) | Lottie Simple License (free, no attribution required) | https://lottiefiles.com/free-animation/its-sleeptime-DlGpjEPhS4 |
| `campfire-tent.json` | Tent with campfire lighted on | Anna (LottieFiles) | Lottie Simple License | https://lottiefiles.com/free-animation/tent-with-campfire-lighted-on-icon-o5YHV4j1iS |
| `alarm.json` | Police car light (alarm light), emoji 1F6A8 | Google, Noto Emoji Animation | CC BY 4.0 (credit required) | https://googlefonts.github.io/noto-emoji-animation/ |
| `radioactive.json` | Radioactive sign, emoji 2622 | Google, Noto Emoji Animation | CC BY 4.0 (credit required) | https://googlefonts.github.io/noto-emoji-animation/ |
| `biohazard.json` | Biohazard sign, emoji 2623 | Google, Noto Emoji Animation | CC BY 4.0 (credit required) | https://googlefonts.github.io/noto-emoji-animation/ |
| `sunrise.json` | Sunrise, emoji 1F305 | Google, Noto Emoji Animation | CC BY 4.0 (credit required) | https://googlefonts.github.io/noto-emoji-animation/ |
| `trophy.json` | Trophy, emoji 1F3C6 | Google, Noto Emoji Animation | CC BY 4.0 (credit required) | https://googlefonts.github.io/noto-emoji-animation/ |

Noto files were fetched from `https://fonts.gstatic.com/s/e/notoemoji/latest/<codepoint>/lottie.json`; licence terms: https://googlefonts.github.io/noto-emoji-files/ (FAQ).
Credit line: "Animated emoji: Noto Emoji Animation by Google, CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/)".

## Icons (SVG masks, `icons/`)

From https://github.com/game-icons/icons (licence text: https://github.com/game-icons/icons/blob/master/license.txt). The black background square was removed; the shapes are unchanged. Drawn as CSS masks, so the theme colours them.

| File | Author | Licence | Source page |
| --- | --- | --- | --- |
| `raise-zombie.svg` | Skoll | CC BY 3.0 (credit required) | https://game-icons.net/1x1/skoll/raise-zombie.html |
| `wooden-fence.svg` | Lorc | CC BY 3.0 (credit required) | https://game-icons.net/1x1/lorc/wooden-fence.html |
| `barricade.svg` | Delapouite | CC BY 3.0 (credit required) | https://game-icons.net/1x1/delapouite/barricade.html |
| `bunker.svg` | Quoting | CC BY 3.0 (credit required) | https://game-icons.net/1x1/quoting/bunker.html |
| `death-skull.svg` | Sbed | CC BY 3.0 (credit required) | https://game-icons.net/1x1/sbed/death-skull.html |
| `first-aid-kit.svg` | Delapouite | CC BY 3.0 (credit required) | https://game-icons.net/1x1/delapouite/first-aid-kit.html |
| `radio-tower.svg` | Delapouite | CC BY 3.0 (credit required) | https://game-icons.net/1x1/delapouite/radio-tower.html |

## Emoji (`emoji/`)

| File | Author | Licence | Source page |
| --- | --- | --- | --- |
| `fluent-person-zombie.svg` | Microsoft, Fluent UI Emoji (Flat) | MIT (copyright notice: Copyright (c) Microsoft Corporation) | https://icon-sets.iconify.design/fluent-emoji-flat/person-zombie/ (upstream https://github.com/microsoft/fluentui-emoji) |

## Pictures (`img/`)

All re-encoded to WebP and resized for 360px phones (darkened, cropped, tinted where noted).

| File | What | Author | Licence | Source page |
| --- | --- | --- | --- | --- |
| `night-sky.webp` | Moon on cloudy sky, cropped to a banner, slightly darkened | Moon on cloudy sky, Maastricht (Wikimedia Commons, Unsplash origin) | CC0 | https://commons.wikimedia.org/wiki/File:Moon_on_cloudy_sky,_Maastricht_(Unsplash).jpg |
| `skyline.webp` | Colombo skyline at night, cropped, desaturated, warm-tinted and darkened | Colombo city skyline at night (Wikimedia Commons) | CC0 | https://commons.wikimedia.org/wiki/File:Colombo_city_skyline_at_night.png |
| `fog.webp` | Tileable fog, halved to 512x256 | LFA (OpenGameArt, "Thick Fog") | CC0 | https://opengameart.org/content/thick-fog |
| `zombie-walk1.webp` | Zombie walk frame 1, cropped, 96 px tall | Kenney, Platformer Characters 1 | CC0 | https://opengameart.org/content/platformer-characters-1-5-characters |
| `zombie-walk2.webp` | Zombie walk frame 2, cropped, 96 px tall | Kenney, Platformer Characters 1 | CC0 | https://opengameart.org/content/platformer-characters-1-5-characters |

## Animation player (`public/vendor/lottie_light.min.js`)

lottie-web 5.13.0, light build, MIT, https://github.com/airbnb/lottie-web (licence copy: `public/vendor/lottie-web-LICENSE.md`).
Loaded only by the Zombie finale (see `public/pack-art.js`).

## Considered and dropped

Unsplash photos (bot-challenge page, could not be fetched), the 18.6 MB "Zombie - Fully Animated" sheet (too heavy for mobile),
Noto's skull/ghost/crown Lotties (200 KB and up), OpenMoji (CC BY-SA), and a pixel-art city (clashes with the photo look).
