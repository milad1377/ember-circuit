# Ember Circuit — Volcanic Grand Prix

A top-down arcade racer built for make.fun's **best-racing-game-20261202-2000**
bounty. Six cars, three volcanic circuits, three laps, one finish line.

## How to play

Open `game/index.html` in a desktop browser (or run `node serve.ts` and open
http://localhost:8080). Pick a track and a car, hit **START RACE**, and drive:

- **↑ / W** accelerate · **↓ / S** brake & reverse · **← → / A D** steer
- **SPACE** handbrake drift · **P** pause · **M** sound · **R** restart

Brake early for the hairpins, drift the S-curves, ride the cyan boost pads,
and stay on the asphalt — the ash fields slow you down. First across the line
after 3 laps wins.

## Tracks

| Track | Feel |
| --- | --- |
| Ember Circuit | Balanced — a fast sweep, a hairpin, an S through the ash fields |
| Cinder Loop | Twisty — tight corners reward braking early and drifting late |
| Ash Speedway | Flat out — long straights and one nasty kink |

## Cars

| Car | Feel |
| --- | --- |
| Falcon GT | Balanced |
| Viper S | Fastest top speed, slides in corners |
| Boulder X | Plants itself in hairpins, slower up top |

Five AI rivals (Ash, Blaze, Cinder, Flint, Magma) race their own lines with a
little rubber-banding, so the field stays close for the whole race.

## Tech

- Pure static files under `game/` — no build step, no network requests, all
  sound synthesized live with WebAudio (engine, skid, boost, music).
- `main.ts` (Node 22, standard library only) copies `game/` and `screenshots/`
  to `/output` and writes `dossier.json` with the kit's `buildDossier`.
- Screenshots in `screenshots/` are real renders of the game in Chrome:
  `1-cover.jpg` mid-race, `2-start.jpg` the start lights, `3-menu.jpg` the
  menu, `4-finish.jpg` the results screen.

## License

MIT — see `LICENSE`.
