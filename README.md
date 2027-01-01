# Outrun the Nap

A browser game you play with your body. Run on the spot, jump and squat in front of your camera to stay ahead of a giant sleepy cloud, all the way to the sunrise. Your real pace sets the runner's speed.

Play it at [outrun-the-nap.vercel.app](https://outrun-the-nap.vercel.app).

## Controls

**With a camera:** prop up your device, step back until your whole body is in the picture, and follow the short setup.

| Move | What it does |
| --- | --- |
| Run or hop on the spot | Runs; a faster pace is a faster run |
| Jump, on the orange arrow | Clears obstacles on the ground and streams |
| Squat, on the blue arrow | Ducks under low-hanging obstacles |
| Hold both hands above your head | Pauses, and carries on again |

**With keys:** the runner jogs by himself.

| Key | What it does |
| --- | --- |
| Space, Up or W | Jump |
| Down or S (hold) | Squat |
| Right, D or Shift | Sprint |
| Left or A | Walk |
| Esc or P | Pause |

On a touch screen, tap the top half of the screen to jump and hold the bottom half to squat.

### Two players

Choose "2 players" on the title screen to race each other on a split screen, over the same course, each with your own Nap. Whoever gets further in the time wins, and if the Nap catches one of you, the other one wins.

- **With a camera:** stand side by side in front of one camera, on either side of the line. Whoever is on the left of the screen is player 1. There are no practice moves: the game learns how each of you moves while you play.
- **With keys:** player 1 has W, A, S, D (and Space and the left Shift), player 2 has the arrows (and the right Shift).
- **With taps:** each player has their own half of the screen.

If one of you leaves the picture, or raises both hands, the race pauses for both.

Clear about two metres of floor first, and stop if anything hurts.

## Privacy

- The camera picture is read on your device. The game never uploads or records it, and it doesn't ask for the microphone.
- The body tracker (about 15 MB) is downloaded from the game's own site when you choose the camera, not from Google.
- There are no accounts, analytics or ads. Settings, your movement setup and your best run are kept in this browser's local storage. "Forget my movement setup" in Settings clears the setup.
- `vercel.json` sets a content security policy that stops the page from connecting to any other site. It only applies where those headers are served, as on Vercel.

`@mediapipe/tasks-vision` is **pinned to 0.10.21** on purpose: newer versions report usage to Google. The build stops if it finds another version, or known reporting addresses in the bundled code. Please don't upgrade it.

## Build and run

You need Node 20 or newer.

```sh
npm install
npm run build
python3 -m http.server 8000 -d dist
```

Then open `http://localhost:8000`. Browsers only allow the camera on `localhost` or over `https`.

The build writes the whole site to `dist/`. It also downloads the two pose models from Google's public storage and checks each against a fixed SHA-256, so it needs a connection.

Handy addresses: `?demo=1` plays with a simulated body, `?demo=2` with two, `?gfx=low`, `med` or `high` sets the graphics, and `?nogl=1` shows the page without 3D.

## Test

```sh
npm test
npm run test:e2e
```

Run the build first: the test of the real body tracker uses the models in `dist/` and is skipped without them. `test:e2e` plays the whole page in Node with a simulated player. The `tests/*.look.mjs` scripts draw pictures into `/tmp` for checking by eye.

## Layout

- `js/motion/`: turns body positions into steps, jumps and squats, plus a simulated body for testing
- `js/cam/`: camera, body tracker and the mirror overlay
- `js/sim/`: the course, physics and stats
- `js/gfx/`: the runner, the Nap, scenery and effects
- `js/audio.js`: all sound and music, made in the browser
- `tools/`: build, simulated players and a small software renderer

## Third-party parts

None of these are stored in this repository. `npm install` and the build fetch them.

- [three.js](https://threejs.org) (MIT)
- [MediaPipe Tasks Vision](https://www.npmjs.com/package/@mediapipe/tasks-vision) (Apache 2.0) and Google's pose landmarker models
- [Baloo 2](https://www.npmjs.com/package/@fontsource/baloo-2) font (SIL Open Font License 1.1)
- [esbuild](https://esbuild.github.io) (MIT), used only to build
