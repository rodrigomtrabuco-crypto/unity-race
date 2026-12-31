# Unity Race — integration contract

Build: `python3 build.py` concatenates `src/NN_*.js` (sorted) into `dist/index.html`
(single self-contained file; only Three.js comes from a CDN). Every file shares one
module scope: earlier files can define globals that later files use.

## Module slots (specialist teams)

- `src/10_collision.js` — collision team (car vs traffic/props, impulse, road edges)
- `src/11_damage.js` — vehicle damage team (vertex deformation, detached parts, sparks/smoke, handling loss)
- `src/12_lighting.js` — lighting team (sky/light rig/post)
- `src/13_animation.js` — animation team (car/wheel/pedestrian/camera animation)

Rules: no edits to 01–06; add one new file in your slot; read `window.UnityRace`
at runtime (not at import time) and register with `UnityRace.on(event, fn)`.

## Events

- `collision` {kind:'wall'|'traffic', x, z, impact, normalX, speed, otherX?, otherZ?, oncoming?}
- `level` {level, index} — emitted after a level's look/world is applied
- `frame` {dt, speed, x, z, heading} — every rendered frame
- `quality` {tier, dpr, reflection, bloom}

## Public surface (`window.UnityRace`)

`THREE, renderer, scene, camera, composer, bloom, cc, car, city, state, input,
LEVELS, LEVEL_COUNT, q, hooks, applyLevel(i, keepPosition), startRun(i), toast(title, sub), on(event, fn), level`

`car.group` is the player car; `city.cars` is the traffic array ({x,z,v,oncoming}).
`state` = {speed, x, z, heading, slipX, slipZ, distance, ...} (metres, m/s, radians).
