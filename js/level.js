// Living-room level: furniture is described as axis-aligned boxes (used for walking/collision)
// and turned into simple, soft-looking meshes. Units: Serena is ~1 unit tall.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

export const ROOM = { x: 9, z: 7.5, h: 12 };   // half-width, half-depth, height
const CUSHION = 0.4;                             // couch seat cushion thickness
const TOYBOX_WALL = 0.12;                        // toy box wall thickness
const TOYBOX_OPEN = '+z';                        // which side of the toy box is open: '+x' | '-x' | '+z' | '-z'

// Rectangles [minX, maxX, minZ, maxZ] for the toy box's three walls (or rims, with a different
// thickness). z-walls span the full width and x-walls fit between them, so nothing overlaps.
function toyBoxRects(tb, t) {
  const sides = ['-x', '+x', '-z', '+z'].filter(s => s !== TOYBOX_OPEN);
  return sides.map(s => {
    if (s[1] === 'z') return s === '-z' ? [tb.minX, tb.maxX, tb.minZ, tb.minZ + t] : [tb.minX, tb.maxX, tb.maxZ - t, tb.maxZ];
    const z0 = tb.minZ + (sides.includes('-z') ? t : 0), z1 = tb.maxZ - (sides.includes('+z') ? t : 0);
    return s === '-x' ? [tb.minX, tb.minX + t, z0, z1] : [tb.maxX - t, tb.maxX, z0, z1];
  });
}

// [name, kind, cx, cz, w, d, y0, y1]  (w along x, d along z; y0..y1 vertical extent)
const SPEC = [
  ['couchSeat', 'couch', -3.5, -5.2, 7.0, 2.6, 0, 1.9],   // y1 = top of the cushions
  ['couchBack', 'couch', -3.5, -7.0, 7.0, 1.0, 0, 3.4],
  ['couchArmL', 'couch', -7.5, -5.7, 1.0, 3.6, 0, 2.5],
  ['couchArmR', 'couch', 0.5, -5.7, 1.0, 3.6, 0, 2.5],
  ['ottoman', 'ottoman', -3.5, -1.6, 2.4, 2.4, 0, 1.2],
  ['coffeeTable', 'table', 0.5, -1.2, 3.6, 2.0, 1.25, 1.45],
  ['sideTable', 'wood', 2.0, -6.6, 1.7, 1.7, 0, 2.9],
  ['shelfA', 'books', 3.9, -6.6, 1.9, 1.8, 0, 4.3],
  ['shelfB', 'books', 5.9, -6.6, 1.9, 1.8, 0, 6.2],
  ['shelfC', 'books', 7.9, -6.6, 1.9, 1.8, 0, 8.1],
  ['wallShelf1', 'wallShelf', 8.0, -3.6, 2.0, 2.2, 9.3, 9.6],
  ['wallShelf2', 'wallShelf', 8.0, -0.8, 2.0, 2.2, 9.5, 9.8],
  ['treeBase', 'carpet', 6.6, 4.4, 3.4, 3.4, 0, 0.35],
  ['tree1', 'treePlat', 5.6, 3.2, 2.0, 2.0, 1.75, 2.05],
  ['tree2', 'treePlat', 7.4, 5.2, 2.0, 2.0, 3.85, 4.15],
  ['tree3', 'treePlat', 5.6, 5.9, 2.0, 2.0, 5.95, 6.25],
  ['tree4', 'treePlat', 7.4, 3.6, 2.0, 2.0, 8.05, 8.35],
  ['treeTop', 'treeTop', 6.2, 5.0, 2.4, 2.4, 10.05, 10.45],
  ['bed', 'bed', -6.5, 4.5, 3.0, 2.6, 0, 0.3],
  ['toyBox', 'toyBox', -7.6, -1.0, 2.4, 2.4, 0, 0.8],
];

// Where toys appear each lap (floor spots + one or two per surface).
const FLOOR_SPAWNS = [[-4, 2], [0, 4], [3, 1], [0.5, -1.2], [2.5, 5.5], [-2, 5.5], [-5.5, -2.5]];
const EXTRA_SPAWNS = { couchSeat: [[-5.5, -5.2], [-1.5, -5.2]] };
const NO_SPAWN = new Set(['treeTop', 'bed', 'toyBox', 'toyBoxWall', 'treeBase']);

function canvasTexture(w, h, draw, repeat = [1, 1]) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(...repeat);
  t.anisotropy = 4;
  return t;
}
const rnd = (a, b) => a + Math.random() * (b - a);

function noise(ctx, w, h, base, amt, n = 4000) {
  ctx.fillStyle = base; ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < n; i++) {
    const v = rnd(-amt, amt);
    ctx.fillStyle = v > 0 ? `rgba(255,255,255,${v})` : `rgba(0,0,0,${-v})`;
    ctx.fillRect(rnd(0, w), rnd(0, h), rnd(1, 3), rnd(1, 3));
  }
}

function materials() {
  const floor = canvasTexture(512, 512, (ctx, w, h) => {
    const rows = 8;
    for (let r = 0; r < rows; r++) {
      let x = -rnd(0, 200);
      while (x < w) {
        const len = rnd(160, 320);
        const l = rnd(38, 48);
        ctx.fillStyle = `hsl(30, 38%, ${l}%)`;
        ctx.fillRect(x, r * h / rows, len, h / rows);
        ctx.fillStyle = 'rgba(60,35,15,.55)';
        ctx.fillRect(x, r * h / rows, 2, h / rows);
        for (let g = 0; g < 6; g++) {
          ctx.fillStyle = `rgba(80,45,20,${rnd(0.05, 0.15)})`;
          ctx.fillRect(x, r * h / rows + rnd(4, h / rows - 4), len, 1);
        }
        x += len;
      }
      ctx.fillStyle = 'rgba(50,30,12,.6)';
      ctx.fillRect(0, r * h / rows, w, 2);
    }
  }, [5, 5]);
  const rug = canvasTexture(512, 512, (ctx, w, h) => {
    const rings = ['#b9583f', '#e8d3b0', '#3f6f78', '#e8d3b0', '#c9844a', '#e8d3b0', '#3f6f78'];
    rings.forEach((c, i) => {
      ctx.fillStyle = c;
      ctx.beginPath(); ctx.arc(w / 2, h / 2, w / 2 - i * 34, 0, Math.PI * 2); ctx.fill();
    });
    for (let i = 0; i < 6000; i++) {
      ctx.fillStyle = `rgba(0,0,0,${rnd(0, 0.06)})`;
      ctx.fillRect(rnd(0, w), rnd(0, h), 2, 2);
    }
  });
  const fabric = canvasTexture(256, 256, (ctx, w, h) => noise(ctx, w, h, '#5f7f96', 0.08, 6000), [2, 2]);
  const ottoman = canvasTexture(256, 256, (ctx, w, h) => noise(ctx, w, h, '#c98b52', 0.08, 6000), [2, 2]);
  const carpet = canvasTexture(256, 256, (ctx, w, h) => noise(ctx, w, h, '#d9c6a5', 0.12, 9000), [1, 1]);
  const sisal = canvasTexture(64, 256, (ctx, w, h) => {
    for (let y = 0; y < h; y += 4) {
      ctx.fillStyle = `hsl(38, 40%, ${rnd(55, 68)}%)`;
      ctx.fillRect(0, y, w, 4);
    }
  }, [1, 6]);
  const books = canvasTexture(512, 256, (ctx, w, h) => {
    ctx.fillStyle = '#7a5434'; ctx.fillRect(0, 0, w, h);
    const hues = [8, 25, 45, 140, 200, 220, 280, 340];
    let x = 10;
    while (x < w - 10) {
      const bw = rnd(14, 30), bh = rnd(h * 0.55, h * 0.9);
      ctx.fillStyle = `hsl(${hues[Math.floor(rnd(0, hues.length))]}, ${rnd(30, 60)}%, ${rnd(30, 55)}%)`;
      ctx.fillRect(x, h - bh - 8, bw - 2, bh);
      ctx.fillStyle = 'rgba(255,255,255,.25)';
      ctx.fillRect(x + 3, h - bh + 10, bw - 8, 3);
      x += bw;
    }
    ctx.fillStyle = '#5c3d24'; ctx.fillRect(0, h - 8, w, 8);
  });
  const std = (o) => new THREE.MeshStandardMaterial({ roughness: 0.85, ...o });
  return {
    floor: std({ map: floor, roughness: 0.6 }),
    rug: std({ map: rug, roughness: 1 }),
    wall: std({ color: 0xe9e1d3, side: THREE.FrontSide }),
    wallAccent: std({ color: 0x9fb8ad }),
    ceiling: std({ color: 0xf4efe6 }),
    trim: std({ color: 0xf6f2ea, roughness: 0.5 }),
    couch: std({ map: fabric, roughness: 1 }),
    ottoman: std({ map: ottoman, roughness: 1 }),
    wood: std({ color: 0x9a6a42, roughness: 0.55 }),
    woodDark: std({ color: 0x6e4a2e, roughness: 0.6 }),
    books: std({ map: books, roughness: 0.8 }),
    carpet: std({ map: carpet, roughness: 1 }),
    sisal: std({ map: sisal, roughness: 1 }),
    bed: std({ color: 0x8c6f9e, roughness: 1 }),
    bedInner: std({ color: 0xeadfcf, roughness: 1 }),
    toyBox: std({ color: 0xe0a33a, roughness: 0.7 }),
    toyBoxTrim: std({ color: 0x3b7fb8, roughness: 0.7 }),
    window: new THREE.MeshBasicMaterial({ color: 0xdff1ff }),
    plant: std({ color: 0x4f8a4a }),
    pot: std({ color: 0xc8684a }),
    lampShade: std({ color: 0xfff1d6, emissive: 0xffd9a0, emissiveIntensity: 0.6 }),
    metal: std({ color: 0x333333, roughness: 0.4, metalness: 0.6 }),
  };
}

// Small seeded random generator so the shelves are laid out the same way on every load.
function seeded(seed) {
  return () => {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const BOOK_COLORS = [0x8e3b2f, 0x2f4f6e, 0x3f6b4a, 0xc49a45, 0x6b3e5e, 0x2b2b2b, 0xb8643a, 0x4f7f8c,
  0x9c8a6e, 0x7a2430, 0x1f3a5a, 0xd8c7a0, 0x556b2f, 0xa0522d];

// An open shelf unit filling box b: frame, back panel, shelf boards, and rows of books/items.
// Books are collected into `books` ({x,y,z,w,h,d,rz,ry,color}) and drawn instanced later.
function shelfUnit(g, b, M, books) {
  const rng = seeded(Math.round(b.cx * 100) + 7);
  const R = (a, c) => a + rng() * (c - a);
  const T = 0.08, BACK = 0.05, BOARD = 0.06;
  const h = b.y1 - b.y0, front = b.maxZ, back = b.minZ;
  const add = (w, hh, d, x, y, z, mat = M.wood) => g.add(boxMesh(new THREE.BoxGeometry(w, hh, d), mat, x, y, z));
  // Pieces butt together instead of overlapping: overlapping faces at the same height flicker.
  const sideH = h - BOARD;                                                    // sides/back stop under the top
  add(T, sideH, b.d, b.minX + T / 2, b.y0 + sideH / 2, b.cz);                 // sides
  add(T, sideH, b.d, b.maxX - T / 2, b.y0 + sideH / 2, b.cz);
  add(b.w - 2 * T, sideH, BACK, b.cx, b.y0 + sideH / 2, back + BACK / 2, M.woodDark); // back panel
  add(b.w, BOARD, b.d, b.cx, b.y1 - BOARD / 2, b.cz);                        // top (the walkable surface)
  add(b.w - 2 * T, 0.12, 0.05, b.cx, 0.06, front - 0.03);                    // kick board, below the first shelf
  const n = Math.max(1, Math.round((h - 0.2) / 1.05));
  const step = (h - 0.18 - BOARD) / n;
  const innerL = b.minX + T + 0.03, innerR = b.maxX - T - 0.03;
  for (let i = 0; i < n; i++) {
    const floorY = 0.18 + i * step;                                          // top of this shelf board
    add(b.w - 2 * T, BOARD, b.d - BACK, b.cx, floorY - BOARD / 2, b.cz + BACK / 2);
    const clear = step - BOARD - 0.1;                                        // headroom in this cubby
    let x = innerL + R(0, 0.1);
    while (x < innerR - 0.1) {
      const room = innerR - x, roll = rng();
      if (roll < 0.14 && room > 0.5) {                                       // potted plant
        const pr = 0.16;
        g.add(boxMesh(new THREE.CylinderGeometry(pr, pr * 0.8, 0.3, 16), M.pot, x + 0.22, floorY + 0.15, front - 0.55));
        for (let k = 0; k < 5; k++) {
          const leaf = boxMesh(new THREE.SphereGeometry(0.14, 10, 8), M.plant, x + 0.22 + R(-0.1, 0.1), floorY + 0.38 + k * 0.07, front - 0.55 + R(-0.1, 0.1));
          leaf.scale.set(1, 1.4, 0.7); g.add(leaf);
        }
        x += 0.5;
      } else if (roll < 0.24 && room > 0.4) {                               // vase
        const pts = [[0, 0], [0.13, 0], [0.15, 0.08], [0.17, 0.25], [0.08, 0.45], [0.07, 0.55], [0.1, 0.6]]
          .map(([r, y]) => new THREE.Vector2(r, y));
        const vase = boxMesh(new THREE.LatheGeometry(pts, 20), new THREE.MeshStandardMaterial({
          color: [0x3f6f78, 0xd8cbb5, 0xb9583f][Math.floor(R(0, 3))], roughness: 0.35, side: THREE.DoubleSide }),
          x + 0.2, floorY, front - 0.5);
        g.add(vase);
        x += 0.42;
      } else if (roll < 0.32 && room > 0.55) {                               // books lying in a stack
        let y = floorY;
        const cnt = 2 + Math.floor(R(0, 3));
        for (let k = 0; k < cnt; k++) {
          const t = R(0.07, 0.12), len = R(0.5, 0.65), dep = R(0.75, 0.95);
          books.push({ x: x + 0.3, y: y + t / 2, z: front - 0.12 - dep / 2, w: len, h: t, d: dep, rz: 0, ry: R(-0.12, 0.12), lying: true,
            color: BOOK_COLORS[Math.floor(R(0, BOOK_COLORS.length))] });
          y += t;
        }
        x += 0.68;
      } else if (roll < 0.36 && room > 0.4) {                               // little globe
        const st = new THREE.MeshStandardMaterial({ color: 0x8a6d3b, metalness: 0.5, roughness: 0.4 });
        g.add(boxMesh(new THREE.CylinderGeometry(0.1, 0.12, 0.04, 16), st, x + 0.2, floorY + 0.02, front - 0.5));
        g.add(boxMesh(new THREE.CylinderGeometry(0.015, 0.015, 0.12, 8), st, x + 0.2, floorY + 0.1, front - 0.5));
        g.add(boxMesh(new THREE.SphereGeometry(0.16, 20, 14), new THREE.MeshStandardMaterial({ color: 0x4f86a8, roughness: 0.6 }), x + 0.2, floorY + 0.32, front - 0.5));
        x += 0.42;
      } else {                                                               // a run of upright books
        const cnt = 3 + Math.floor(R(0, 7));
        for (let k = 0; k < cnt && x < innerR - 0.08; k++) {
          const t = Math.min(R(0.07, 0.17), innerR - x), bh = Math.min(R(0.55, 0.9), clear), dep = R(0.75, 1.05);
          const canLean = k === cnt - 1 && x + t + Math.sin(0.3) * bh + 0.05 < innerR;
          const lean = canLean && rng() < 0.35 ? R(0.12, 0.3) : 0;           // last one sometimes leans
          books.push({ x: x + t / 2 + (lean ? Math.sin(lean) * bh / 2 : 0), y: floorY + Math.cos(lean) * bh / 2, z: front - 0.1 - dep / 2,
            w: t, h: bh, d: dep, rz: -lean, ry: 0, color: BOOK_COLORS[Math.floor(R(0, BOOK_COLORS.length))] });
          x += t + (lean ? Math.sin(lean) * bh : 0.004);
        }
        x += R(0.05, 0.2);
      }
    }
  }
}

// Books as two instanced meshes: the coloured cover/spine, and a cream page block that shows
// along the top edge.
function addBooks(g, list) {
  if (!list.length) return;
  const spineTex = (() => {
    const c = document.createElement('canvas'); c.width = 32; c.height = 128;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 32, 128);
    ctx.fillStyle = 'rgba(214,180,90,.9)';
    ctx.fillRect(0, 14, 32, 4); ctx.fillRect(0, 110, 32, 4);
    ctx.fillStyle = 'rgba(0,0,0,.18)'; ctx.fillRect(8, 40, 16, 46);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  })();
  const plain = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7 });
  const spine = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, map: spineTex });
  const covers = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), [plain, plain, plain, plain, spine, plain], list.length);
  const pages = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0xf1e8d2, roughness: 0.9 }), list.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), col = new THREE.Color();
  list.forEach((bk, i) => {
    q.setFromEuler(e.set(0, bk.ry || 0, bk.rz || 0));
    m.compose(new THREE.Vector3(bk.x, bk.y, bk.z), q, new THREE.Vector3(bk.w, bk.h, bk.d));
    covers.setMatrixAt(i, m);
    covers.setColorAt(i, col.setHex(bk.color));
    // page block: thinner than the covers, pokes out a hair at the top (or the front edge, if lying)
    const ps = bk.lying ? new THREE.Vector3(bk.w * 0.96, bk.h * 0.8, bk.d * 0.96 + 0.01)
      : new THREE.Vector3(bk.w * 0.8, bk.h + 0.01, bk.d * 0.96);
    m.compose(new THREE.Vector3(bk.x, bk.y + (bk.lying ? 0 : 0), bk.z - (bk.lying ? 0 : 0.01)), q, ps);
    pages.setMatrixAt(i, m);
  });
  for (const im of [covers, pages]) { im.castShadow = im.receiveShadow = true; g.add(im); }
}

function boxMesh(geo, mat, x, y, z) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  return m;
}

export function buildRoom(scene) {
  const M = materials();
  const g = new THREE.Group();
  scene.add(g);
  const { x: RX, z: RZ, h: RH } = ROOM;

  // shell: floor, ceiling, walls facing inward (so walls vanish if the camera ever peeks outside)
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(RX * 2, RZ * 2), M.floor);
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; g.add(floor);
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(RX * 2, RZ * 2), M.ceiling);
  ceil.rotation.x = Math.PI / 2; ceil.position.y = RH; g.add(ceil);
  const walls = [
    [0, -RZ, 0, RX * 2, M.wall], [0, RZ, Math.PI, RX * 2, M.wall],
    [-RX, 0, Math.PI / 2, RZ * 2, M.wallAccent], [RX, 0, -Math.PI / 2, RZ * 2, M.wall],
  ];
  for (const [x, z, ry, w, mat] of walls) {
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(w, RH), mat);
    wall.position.set(x, RH / 2, z); wall.rotation.y = ry; wall.receiveShadow = true; g.add(wall);
    const base = new THREE.Mesh(new THREE.PlaneGeometry(w, 0.5), M.trim);
    base.position.set(x, 0.25, z); base.rotation.y = ry;
    base.position.add(new THREE.Vector3(Math.sin(ry), 0, Math.cos(ry)).multiplyScalar(0.02));
    g.add(base);
  }
  // window on the left wall (light comes in from here)
  const win = new THREE.Mesh(new THREE.PlaneGeometry(5, 4.5), M.window);
  win.position.set(-RX + 0.02, 6, 0.5); win.rotation.y = Math.PI / 2; g.add(win);
  // frame bars: [offset up, offset along wall, height, width]
  for (const [dy, dz, sy, sz] of [[0, 0, 4.7, 0.2], [0, 2.5, 4.7, 0.2], [0, -2.5, 4.7, 0.2], [2.3, 0, 0.2, 5.2], [-2.3, 0, 0.3, 5.4]]) {
    const f = new THREE.Mesh(new THREE.BoxGeometry(0.15, sy, sz), M.trim);
    f.position.set(-RX + 0.08, 6 + dy, 0.5 + dz);
    g.add(f);
  }
  const rug = new THREE.Mesh(new THREE.CircleGeometry(4.2, 64), M.rug);
  rug.rotation.x = -Math.PI / 2; rug.position.set(-1.5, 0.01, 0.8); rug.receiveShadow = true; g.add(rug);

  // furniture boxes
  const boxes = SPEC.map(([name, kind, cx, cz, w, d, y0, y1]) => ({
    name, kind, cx, cz, w, d, y0, y1,
    minX: cx - w / 2, maxX: cx + w / 2, minZ: cz - d / 2, maxZ: cz + d / 2,
    walk: true, solid: true,
  }));
  const B = Object.fromEntries(boxes.map(b => [b.name, b]));
  // Toy box: an open-fronted crate. The crate's own box is just the goal area (not solid); its three
  // walls are separate solid pieces, open on the TOYBOX_OPEN side.
  {
    const tb = B.toyBox;
    tb.solid = false; tb.walk = false;
    for (const [minX, maxX, minZ, maxZ] of toyBoxRects(tb, TOYBOX_WALL)) boxes.push({
      name: 'toyBoxWall', kind: 'none', cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2, w: maxX - minX, d: maxZ - minZ,
      y0: 0, y1: tb.y1, minX, maxX, minZ, maxZ, walk: false, solid: true });
  }

  const books = [];   // filled by shelfUnit(); drawn as two instanced meshes below
  for (const b of boxes) {
    const h = b.y1 - b.y0, cy = (b.y0 + b.y1) / 2;
    switch (b.kind) {
      case 'couch': {
        // the seat's walkable top is the cushion top, so its base stops short and cushions fill the rest
        const bh = b.name === 'couchSeat' ? h - CUSHION : h;
        g.add(boxMesh(new RoundedBoxGeometry(b.w, bh, b.d, 4, 0.25), M.couch, b.cx, b.y0 + bh / 2, b.cz));
        break;
      }
      case 'ottoman': g.add(boxMesh(new RoundedBoxGeometry(b.w, h, b.d, 4, 0.3), M.ottoman, b.cx, cy, b.cz)); break;
      case 'wood': g.add(boxMesh(new RoundedBoxGeometry(b.w, h, b.d, 2, 0.06), M.wood, b.cx, cy, b.cz)); break;
      case 'table': {
        g.add(boxMesh(new RoundedBoxGeometry(b.w, h, b.d, 2, 0.05), M.wood, b.cx, cy, b.cz));
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          g.add(boxMesh(new THREE.BoxGeometry(0.15, b.y0, 0.15), M.woodDark,
            b.cx + sx * (b.w / 2 - 0.2), b.y0 / 2, b.cz + sz * (b.d / 2 - 0.2)));
        }
        break;
      }
      case 'books': shelfUnit(g, b, M, books); break;
      case 'wallShelf': {
        g.add(boxMesh(new THREE.BoxGeometry(b.w, h, b.d), M.wood, b.cx, cy, b.cz));
        for (const sz of [-1, 1]) {
          const br = boxMesh(new THREE.BoxGeometry(0.9, 0.12, 0.12), M.metal, ROOM.x - 0.45, b.y0 - 0.3, b.cz + sz * (b.d / 2 - 0.3));
          br.rotation.z = -0.6; g.add(br);
        }
        break;
      }
      case 'carpet': g.add(boxMesh(new RoundedBoxGeometry(b.w, h, b.d, 2, 0.08), M.carpet, b.cx, cy, b.cz)); break;
      case 'treePlat':
      case 'treeTop': {
        const r = Math.min(b.w, b.d) / 2;
        g.add(boxMesh(new THREE.CylinderGeometry(r, r, h, 40), M.carpet, b.cx, cy, b.cz));
        const post = boxMesh(new THREE.CylinderGeometry(0.28, 0.28, b.y0 - 0.3, 20), M.sisal, b.cx, 0.3 + (b.y0 - 0.3) / 2, b.cz);
        g.add(post);
        break;
      }
      case 'bed': {
        const base = boxMesh(new THREE.CylinderGeometry(1.4, 1.5, 0.25, 40), M.bedInner, b.cx, 0.13, b.cz);
        base.scale.z = b.d / b.w; g.add(base);
        const rim = boxMesh(new THREE.TorusGeometry(1.35, 0.35, 16, 48), M.bed, b.cx, 0.35, b.cz);
        rim.rotation.x = Math.PI / 2; rim.scale.y = b.d / b.w; g.add(rim);
        break;
      }
      case 'toyBox': {
        // Walls: the long sides span the full width, the short sides fit between them, so no two
        // pieces overlap (overlapping coplanar faces flicker). The blue rim sits on top of the walls.
        // Open-fronted crate: floor, three walls with a blue rim on top, and a small ramp at the
        // opening. Pieces butt together rather than overlap, so nothing flickers.
        const t = TOYBOX_WALL, rim = 0.18, rh = 0.1, floorH = 0.08, wallH = h - rh;
        const rect = (r, y0, y1, mat) => g.add(boxMesh(new THREE.BoxGeometry(r[1] - r[0], y1 - y0, r[3] - r[2]), mat,
          (r[0] + r[1]) / 2, (y0 + y1) / 2, (r[2] + r[3]) / 2));
        toyBoxRects(b, t).forEach(r => rect(r, 0, wallH, M.toyBox));
        toyBoxRects(b, rim).forEach(r => rect(r, wallH, h, M.toyBoxTrim));
        const open = TOYBOX_OPEN, alongX = open[1] === 'x', sgn = open[0] === '+' ? 1 : -1;
        const inner = [b.minX + (open === '-x' ? 0 : t), b.maxX - (open === '+x' ? 0 : t),
          b.minZ + (open === '-z' ? 0 : t), b.maxZ - (open === '+z' ? 0 : t)];
        rect(inner, 0, floorH, M.toyBox);
        const rampL = 0.5, ang = Math.atan2(floorH, rampL), slope = rampL / Math.cos(ang);
        const span = alongX ? inner[3] - inner[2] : inner[1] - inner[0];
        const ramp = boxMesh(new THREE.BoxGeometry(alongX ? slope : span, 0.03, alongX ? span : slope), M.toyBoxTrim,
          alongX ? (sgn > 0 ? b.maxX : b.minX) + sgn * rampL / 2 : b.cx, floorH / 2,
          alongX ? b.cz : (sgn > 0 ? b.maxZ : b.minZ) + sgn * rampL / 2);
        if (alongX) ramp.rotation.z = -sgn * ang; else ramp.rotation.x = sgn * ang;  // high edge at the crate
        g.add(ramp);
        break;
      }
    }
  }
  addBooks(g, books);
  // couch cushions (visual)
  for (const dx of [-1.75, 1.75]) {
    g.add(boxMesh(new RoundedBoxGeometry(3.3, CUSHION, 2.4, 4, 0.15), M.couch,
      B.couchSeat.cx + dx, B.couchSeat.y1 - CUSHION / 2, B.couchSeat.cz + 0.05));
  }
  // floor lamp + plant (visual only)
  const lampX = -8.3, lampZ = 6.9;   // in the corner behind the bed, clear of the toy box approach
  g.add(boxMesh(new THREE.CylinderGeometry(0.5, 0.6, 0.15, 24), M.metal, lampX, 0.08, lampZ));
  g.add(boxMesh(new THREE.CylinderGeometry(0.06, 0.06, 6.5, 12), M.metal, lampX, 3.3, lampZ));
  const shade = boxMesh(new THREE.CylinderGeometry(0.7, 1.0, 1.1, 32, 1, true), M.lampShade, lampX, 6.7, lampZ);
  shade.castShadow = false; g.add(shade);
  const lamp = new THREE.PointLight(0xffd6a0, 25, 18, 1.6);
  lamp.position.set(lampX, 6.4, lampZ); g.add(lamp);
  g.add(boxMesh(new THREE.CylinderGeometry(0.55, 0.45, 1.0, 24), M.pot, 8.1, 0.5, 0.4));
  for (let i = 0; i < 9; i++) {
    const leaf = boxMesh(new THREE.SphereGeometry(0.45, 12, 8), M.plant, 8.1 + rnd(-0.4, 0.4), 1.4 + i * 0.22, 0.4 + rnd(-0.4, 0.4));
    leaf.scale.set(1, 1.6, 0.5); leaf.rotation.y = rnd(0, 6); g.add(leaf);
  }

  // toy spawn spots (x, y, z)
  const spawns = FLOOR_SPAWNS.map(([x, z]) => new THREE.Vector3(x, 0, z));
  for (const b of boxes) {
    if (NO_SPAWN.has(b.name)) continue;
    for (const [x, z] of EXTRA_SPAWNS[b.name] || [[b.cx, b.cz]]) spawns.push(new THREE.Vector3(x, b.y1, z));
  }
  return { boxes, B, spawns, top: B.treeTop, bed: B.bed, toyBox: B.toyBox };
}
