// Decode meshopt/quantized GLB into plain GLB (float positions, PNG-free webp kept) for Blender import.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';
const [inp, out] = process.argv.slice(2);
await MeshoptDecoder.ready; await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(inp);
for (const e of doc.getRoot().listExtensionsUsed()) {
  if (['EXT_meshopt_compression','KHR_mesh_quantization','EXT_texture_webp'].includes(e.extensionName)) e.dispose();
}
for (const t of doc.getRoot().listTextures()) {
  if (t.getMimeType() === 'image/webp') { t.setImage(await sharp(Buffer.from(t.getImage())).png().toBuffer()); t.setMimeType('image/png'); t.setURI(t.getURI().replace(/\.webp$/,'.png')); }
}
// dequantize positions/normals/uvs to float
for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) for (const sem of p.listSemantics()) {
  const a = p.getAttribute(sem);
  if (a.getComponentType() !== 5126) {
    const n = a.getCount(), sz = a.getElementSize(), f = new Float32Array(n*sz), el = [];
    for (let i=0;i<n;i++){ a.getElement(i, el); f.set(el, i*sz); }
    a.setArray(f).setNormalized(false);
  }
}
for (const t of doc.getRoot().listMaterials()) {}
await io.write(out, doc);
console.log('wrote', out);
