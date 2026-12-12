#!/usr/bin/env node
// Resize a GLB's textures and re-encode them as WebP (keeps meshopt geometry compression).
// Separate from toy-hq.mjs on purpose: this uses the project's sharp, which must not share a
// process with @gltf-transform/functions (it bundles a different sharp/libvips).
// Usage: node toy-tex.mjs <in.glb> <out.glb> [--tex 1024] [--quality 90]
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTTextureWebP, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? Number(args[i + 1]) : def; };
const [inp, out] = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
const TEX = opt('--tex', 1024), Q = opt('--quality', 90);
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(inp);
for (const t of doc.getRoot().listTextures()) {
  const img = t.getImage();
  if (!img) continue;
  const buf = await sharp(Buffer.from(img)).resize(TEX, TEX, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: Q }).toBuffer();
  t.setImage(new Uint8Array(buf)).setMimeType('image/webp');
  if (t.getURI()) t.setURI(t.getURI().replace(/\.\w+$/, '.webp'));
}
doc.createExtension(EXTTextureWebP).setRequired(true);
const mo = doc.getRoot().listExtensionsUsed().find(e => e.extensionName === 'EXT_meshopt_compression')
  || doc.createExtension(EXTMeshoptCompression).setRequired(true);
await io.write(out, doc);
console.log('TEX', out.split(/[\/]/).pop(), `${TEX}px q${Q}`);
