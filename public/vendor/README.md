# Vendored front-end libraries

## canvas-confetti

- File: `confetti.browser.min.js`
- Version: 1.9.4
- License: ISC (https://github.com/catdad/canvas-confetti)
- Source: https://www.npmjs.com/package/canvas-confetti
- Vendored locally so celebratory bursts never depend on a CDN.

## lottie-web (light build)

- File: `lottie_light.min.js` (SVG renderer only, no expressions/effects)
- Version: 5.13.0
- License: MIT (https://github.com/airbnb/lottie-web), see `lottie-web-LICENSE.md`
- Source: https://www.npmjs.com/package/lottie-web (`build/player/lottie_light.min.js`)
- Vendored locally and loaded lazily, only by themes that ship Lottie art (Zombie finale). IPL and Movie never request it.
