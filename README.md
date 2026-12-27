# Little Wander

![Little Wander gameplay in the forest](docs/cover.jpg)

A small purple triangle, a quiet forest, and nowhere to be.

**Play:** run `npm ci` and `npm run build`, then open `dist/index.html` in a WebGL 2 browser (it is one self-contained file).

| | Keyboard and mouse | Touch | Gamepad |
|---|---|---|---|
| Walk | WASD / arrows | left thumb | left stick |
| Look | mouse (click to capture, Esc to release) | right thumb | right stick |
| Run | Shift | push the stick to its edge | RT / B |
| Hop | Space | tap on the right | A |
| Zoom | wheel | pinch | |

`M` toggles sound, `H` hides the interface for screenshots.

`C` or the button beside the sound button opens the character picker: 13 shapes and 10 colors, purely
for looks. During a walk it pauses you, not the forest. Your choice is remembered in this browser.

## Develop

    npm install
    npm run dev      # live reload
    npm run build    # writes dist/index.html

Where to tweak: `src/character.js` (shapes, colors, saved choice), `src/terrain.js` (lake, cliff, hill, meadow, paths, ground colours),
`src/scatter.js` (trees, rocks, bridge, plants), `src/foliage.js` (leafy canopies),
`src/textures.js` (painted textures), `src/waterfall.js`, `src/atmosphere.js` (sky, clouds, lake),
`src/drift.js` (grass, falling leaves), `src/flora.js` (musical plants and melodies),
`src/audio.js` (all sound is synthesised), `src/post.js` (brushwork filter, sunbeams, grading).
