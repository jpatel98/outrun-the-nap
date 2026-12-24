// Build ./dist from the sources. NODE_DEPS=/path/to/node_modules node tools/build.mjs
// three, esbuild, @fontsource/baloo-2 and @mediapipe/tasks-vision@0.10.21 (pinned: newer ones report usage to Google).
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..'), out = join(root, 'dist'), deps = process.env.NODE_DEPS || join(root, 'node_modules');
const pose = process.env.POSE_PKG || join(deps, '@mediapipe/tasks-vision'), models = process.env.POSE_MODELS;
if (JSON.parse(readFileSync(join(pose, 'package.json'))).version !== '0.10.21') throw new Error('wrong tasks-vision version');
rmSync(out, { recursive: true, force: true }); for (const d of ['js', 'pose/wasm', 'fonts']) mkdirSync(join(out, d), { recursive: true });
const o = { bundle: true, minify: true, target: ['es2020', 'safari15'], legalComments: 'none', logLevel: 'warning', nodePaths: [deps], alias: { '@mediapipe/tasks-vision': join(pose, 'vision_bundle.mjs') } };
await build({ ...o, entryPoints: [join(root, 'js/main.js')], format: 'esm', outfile: join(out, 'js/game.js') });
await build({ ...o, entryPoints: [join(root, 'js/cam/poseWorker.js')], format: 'iife', outfile: join(out, 'js/pose-worker.js') });
for (const f of ['index.html', 'style.css', 'manifest.webmanifest', 'vercel.json', 'icons']) cpSync(join(root, f), join(out, f), { recursive: true });
for (const w of [600, 800]) cpSync(join(deps, `@fontsource/baloo-2/files/baloo-2-latin-${w}-normal.woff2`), join(out, `fonts/baloo-${w}.woff2`));
for (const n of ['vision_wasm_internal', 'vision_wasm_nosimd_internal']) for (const e of ['js', 'wasm']) cpSync(join(pose, 'wasm', `${n}.${e}`), join(out, 'pose/wasm', `${n}.${e}`));
const SHA = { lite: '59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a', full: '5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1' };
for (const m of ['lite', 'full']) {
  const f = `pose_landmarker_${m}.task`;
  const b = models ? readFileSync(join(models, f)) : Buffer.from(await (await fetch(`https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_${m}/float16/1/${f}`)).arrayBuffer());
  if (createHash('sha256').update(b).digest('hex') !== SHA[m]) throw new Error('model changed: ' + f);
  writeFileSync(join(out, 'pose', f), b);
}
for (const f of ['js/game.js', 'js/pose-worker.js']) { const s = readFileSync(join(out, f), 'utf8'); if (/odml\.pa|play\.google|clearcut/.test(s)) throw new Error('telemetry found in ' + f); console.log(f, (s.length / 1024).toFixed(0) + ' KB'); }
