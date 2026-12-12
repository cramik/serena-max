#!/usr/bin/env node
// Make a game-ready prop from a scanned GLB without tearing holes in it.
//   - meshoptimizer simplification with LOCKED BORDERS: open edges of the scan stay put, so
//     reducing detail can't open new gaps (Blender's collapse decimation did).
//   - textures are left as-is here; toy-tex.mjs resizes them in a separate process (gltf-transform's
//     'functions' package ships its own sharp/libvips, and two libvips builds can't share a process)
//   - centred on x/z, sitting on y=0, scaled to 1 unit tall (what the game expects)
//   - meshopt-compressed for the web
// Usage: node toy-hq.mjs <in.glb> <out.glb> [--tris 80000]   then: node toy-tex.mjs <out.glb> <final.glb> [--tex 1024]
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dequantize, weld, simplify, center, getBounds, meshopt, prune } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder, MeshoptSimplifier } from 'meshoptimizer';

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? Number(args[i + 1]) : def; };
const [inp, out] = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
const TRIS = opt('--tris', 80000);

await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(inp);
const tris = () => doc.getRoot().listMeshes().flatMap(m => m.listPrimitives())
  .reduce((n, p) => n + (p.getIndices() ? p.getIndices().getCount() : p.getAttribute('POSITION').getCount()) / 3, 0);
const before = tris();

await doc.transform(dequantize(), weld());
const ratio = Math.min(1, TRIS / tris());
if (ratio < 1) await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio, error: 0.004, lockBorder: true }));
const after = tris();

// centre + base on the floor, then scale to 1 unit tall under one wrapper node
await doc.transform(center({ pivot: 'below' }));
const scene = doc.getRoot().getDefaultScene() || doc.getRoot().listScenes()[0];
const b = getBounds(scene);
const h = b.max[1] - b.min[1];
const wrap = doc.createNode('toy').setScale([1 / h, 1 / h, 1 / h]);
for (const n of scene.listChildren()) { scene.removeChild(n); wrap.addChild(n); }
scene.addChild(wrap);

await doc.transform(prune(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
await io.write(out, doc);
const size = (b.max[0] - b.min[0]) / h, depth = (b.max[2] - b.min[2]) / h;
console.log(`TOY ${out.split(/[\\/]/).pop()}: ${Math.round(before)} -> ${Math.round(after)} tris` +
  `${after > TRIS * 1.2 ? ' (locked borders limited the reduction)' : ''}, w ${size.toFixed(2)} d ${depth.toFixed(2)} h 1`);
