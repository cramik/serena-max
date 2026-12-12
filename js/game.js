// Serena & Max: living-room climbing game.
// Loop: collect toys (higher = more points) -> reach the top of the cat tree (big bonus) ->
// head back down to the bed (lap bonus, multiplier +1, toys respawn) -> repeat. No fail state.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { buildRoom, ROOM } from './level.js';

const STEP = 0.35;        // highest ledge you can walk up without jumping
const GRAVITY = 30;
const JUMP_RANGE = 3.4;   // furthest landing spot the jump will aim for
const ANIMALS = [
  { id: 'serena', name: 'Serena', file: 'models/serena_rigged.glb', height: 1.0, maxUp: 2.4, radius: 0.45, start: [-2, 0, 2.5], heading: Math.PI },
  { id: 'max', name: 'Max', file: 'models/max2_rigged.glb', height: 1.25, maxUp: 1.3, radius: 0.5, start: [1.5, 0, 3.5], heading: Math.PI },
];
const TOY_FILES = ['grimmaceround', 'grimmacethin', 'orangerat', 'plushrat', 'rilakkuma', 'squishmellow', 'smallcatplush'];
const TOY_SIZE = 0.75;    // largest dimension of a collectible toy
const SCORE = { toyBase: 10, toyPerLevel: 15, top: 500, lap: 200, ball: 150, maxMult: 5 };

// ---------------------------------------------------------------- renderer / scene
const renderer = new THREE.WebGLRenderer({ antialias: true });
// Phones/tablets: lighter rendering settings, and the touch controls are shown.
const TOUCH = matchMedia('(pointer: coarse)').matches;
renderer.setPixelRatio(Math.min(devicePixelRatio, TOUCH ? 1.5 : 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x2a2420);
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.05, 80);
camera.position.set(0, 4.5, 6.5);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 1, 2);
controls.enableDamping = true;
controls.minDistance = 2;
controls.maxDistance = 11;
controls.maxPolarAngle = Math.PI * 0.62;

scene.add(new THREE.HemisphereLight(0xfff4e6, 0x6b5440, 1.3));
const sun = new THREE.DirectionalLight(0xfff0d8, 2.4);
sun.position.set(-ROOM.x - 6, 13, 2);
sun.target.position.set(2, 0, 0);
sun.castShadow = true;
sun.shadow.mapSize.setScalar(TOUCH ? 1024 : 2048);
Object.assign(sun.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14, near: 1, far: 45 });
sun.shadow.bias = -0.0002;
sun.shadow.normalBias = 0.035;   // pushes the shadow lookup off the surface: no striping ("acne") on flat tops
scene.add(sun, sun.target);

const level = buildRoom(scene);
const { boxes, top, bed, toyBox } = level;

// ---------------------------------------------------------------- world queries
const inside = (b, x, z, m = 0) => x >= b.minX - m && x <= b.maxX + m && z >= b.minZ - m && z <= b.maxZ + m;
// Highest walkable surface under (x,z) that is not above maxY.
function groundAt(x, z, maxY) {
  let g = 0;
  for (const b of boxes) if (b.walk && b.y1 <= maxY + 1e-3 && b.y1 > g && inside(b, x, z)) g = b.y1;
  return g;
}
function surfaceAt(x, z, y) {
  for (const b of boxes) if (Math.abs(b.y1 - y) < 0.05 && inside(b, x, z)) return b;
  return null;
}
// Push a circle out of furniture that is too tall to step onto, and keep it in the room.
function collide(p, y, r, h) {
  for (const b of boxes) {
    if (!b.solid || b.y1 <= y + STEP || b.y0 >= y + h) continue;
    const cx = Math.max(b.minX, Math.min(p.x, b.maxX)), cz = Math.max(b.minZ, Math.min(p.z, b.maxZ));
    let dx = p.x - cx, dz = p.z - cz;
    const d2 = dx * dx + dz * dz;
    if (d2 >= r * r) continue;
    if (d2 > 1e-8) {
      const d = Math.sqrt(d2);
      p.x = cx + dx / d * r; p.z = cz + dz / d * r;
    } else {  // centre inside the box: leave by the nearest side
      const o = [[p.x - b.minX, -1, 0], [b.maxX - p.x, 1, 0], [p.z - b.minZ, 0, -1], [b.maxZ - p.z, 0, 1]].sort((a, c) => a[0] - c[0])[0];
      p.x += o[1] * (o[0] + r); p.z += o[2] * (o[0] + r);
    }
  }
  p.x = Math.max(-ROOM.x + r, Math.min(ROOM.x - r, p.x));
  p.z = Math.max(-ROOM.z + r, Math.min(ROOM.z - r, p.z));
}
const angleTo = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

// ---------------------------------------------------------------- loading
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const loadingEl = document.getElementById('loading');
async function loadAnimal(cfg) {
  const gltf = await loader.loadAsync(cfg.file);
  const root = gltf.scene;
  root.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; } });
  const box = new THREE.Box3().setFromObject(root);
  const s = cfg.height / (box.max.y - box.min.y);
  root.scale.setScalar(s);
  const holder = new THREE.Group();
  holder.add(root);
  holder.position.set(...cfg.start);
  scene.add(holder);
  const mixer = new THREE.AnimationMixer(root);
  const clip = n => gltf.animations.find(a => a.name === n);
  const walk = mixer.clipAction(clip('Walk')), idle = mixer.clipAction(clip('Idle')), jump = mixer.clipAction(clip('Jump'));
  jump.setLoop(THREE.LoopOnce, 1);
  jump.clampWhenFinished = true;
  walk.play(); idle.play();
  const rig = root.getObjectByName('rig').userData;
  return {
    ...cfg, holder, mixer, walk, idle, jump,
    speed: rig.walk_stride / (rig.walk_duty * rig.walk_cycle) * s,  // stride-matched speed at 1x
    t0: rig.jump_t0, t1: rig.jump_t1, jlen: rig.jump_len,
    y: 0, v: 0, heading: cfg.heading, gait: 1, J: null, fall: null, jw: 0,
    target: null, pause: 1 + Math.random() * 2, stuck: 0, lastPos: new THREE.Vector3(),
    route: null, cooldown: 6 + Math.random() * 10,
  };
}
async function loadToy(name) {
  try {
    const gltf = await loader.loadAsync(`models/toys/${name}.glb`);
    // Scans are many open surface pieces: draw both sides so small gaps don't show as holes.
    // Floating toys don't cast shadows (their glow grounds them, and it halves their render cost).
    gltf.scene.traverse(o => { if (o.isMesh) { o.castShadow = false; o.material.side = THREE.DoubleSide; } });
    return gltf.scene;
  } catch { return null; }  // a toy that isn't built yet is simply skipped
}
const [animals, toyModels, ballModel] = await Promise.all([
  Promise.all(ANIMALS.map(loadAnimal)),
  Promise.all(TOY_FILES.map(loadToy)).then(l => l.filter(Boolean)),
  loadToy('basketball'),
]);
loadingEl.remove();
document.getElementById('ui').hidden = false;
document.getElementById('hud').hidden = false;

// ---------------------------------------------------------------- sound (tiny synth)
let audio = null;
function beep(freqs, dur = 0.09, type = 'triangle', vol = 0.12) {
  if (!audio) return;
  const t = audio.currentTime;
  freqs.forEach((f, i) => {
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = type; o.frequency.value = f;
    g.gain.setValueAtTime(0, t + i * dur);
    g.gain.linearRampToValueAtTime(vol, t + i * dur + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, t + i * dur + dur * 1.6);
    o.connect(g).connect(audio.destination);
    o.start(t + i * dur); o.stop(t + i * dur + dur * 1.8);
  });
}

// ---------------------------------------------------------------- game state + HUD
const state = { score: 0, mult: 1, lap: 1, phase: 'climb', toysLeft: 0 };
const hud = {
  score: document.getElementById('score'), mult: document.getElementById('mult'),
  lap: document.getElementById('lap'), obj: document.getElementById('objective'), toys: document.getElementById('toys'),
};
function updateHud() {
  hud.score.textContent = state.score.toLocaleString();
  hud.mult.textContent = `×${state.mult}`;
  hud.lap.textContent = `Lap ${state.lap}`;
  hud.toys.textContent = `${state.toysLeft} toys left`;
  hud.obj.textContent = state.phase === 'climb'
    ? 'Climb to the top of the cat tree ★' : 'Now head back down to the bed!';
}
const toastLayer = document.getElementById('toasts');
function toast(text, worldPos, big = false) {
  const el = document.createElement('div');
  el.className = 'toast' + (big ? ' big' : '');
  el.textContent = text;
  const p = worldPos.clone().project(camera);
  el.style.left = `${(p.x * 0.5 + 0.5) * innerWidth}px`;
  el.style.top = `${(-p.y * 0.5 + 0.5) * innerHeight}px`;
  toastLayer.appendChild(el);
  setTimeout(() => el.remove(), big ? 2200 : 1200);
}
function addScore(base, pos, label, big) {
  const pts = base * state.mult;
  state.score += pts;
  toast(`${label ? label + ' ' : ''}+${pts}`, pos, big);
  updateHud();
}

// ---------------------------------------------------------------- toys
const toys = [];
const glowTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const gr = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,240,170,1)'); gr.addColorStop(1, 'rgba(255,240,170,0)');
  ctx.fillStyle = gr; ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
})();
function spawnToys() {
  for (const t of toys) scene.remove(t.obj);
  toys.length = 0;
  if (!toyModels.length) return;
  level.spawns.forEach((p, i) => {
    const src = toyModels[(i + state.lap) % toyModels.length];
    const model = src.clone();
    if (!src.userData.fit) {
      const size = new THREE.Box3().setFromObject(src).getSize(new THREE.Vector3());
      src.userData.fit = TOY_SIZE / Math.max(size.x, size.y, size.z);
    }
    model.scale.setScalar(src.userData.fit);
    const obj = new THREE.Group();
    obj.add(model);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, transparent: true, depthWrite: false, opacity: 0.7 }));
    glow.scale.setScalar(1.1); glow.position.y = 0.25;
    obj.add(glow);
    obj.position.copy(p);
    scene.add(obj);
    const levelN = Math.round(p.y / 2);
    toys.push({ obj, model, base: p.clone(), value: SCORE.toyBase + SCORE.toyPerLevel * levelN, phase: Math.random() * 6 });
  });
  state.toysLeft = toys.length;
}
// pickup burst
const sparks = [];
const sparkMat = new THREE.SpriteMaterial({ map: glowTex, color: 0xffe08a, transparent: true, depthWrite: false });
function burst(pos, n = 14, color = 0xffe08a) {
  for (let i = 0; i < n; i++) {
    const s = new THREE.Sprite(sparkMat.clone());
    s.material.color.set(color);
    s.position.copy(pos);
    s.scale.setScalar(0.25);
    const v = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.9 + 0.3, Math.random() - 0.5).normalize().multiplyScalar(2 + Math.random() * 2);
    scene.add(s);
    sparks.push({ s, v, life: 0.7 });
  }
}

// crown on the top platform + glow ring on the bed
const crown = new THREE.Mesh(new THREE.OctahedronGeometry(0.4, 0),
  new THREE.MeshStandardMaterial({ color: 0xffd54a, emissive: 0xffb300, emissiveIntensity: 0.7, metalness: 0.3, roughness: 0.3 }));
crown.position.set(top.cx, top.y1 + 1.4, top.cz);
crown.castShadow = true;
scene.add(crown);
const ringMat = new THREE.MeshBasicMaterial({ color: 0xffd54a, transparent: true, opacity: 0.6, side: THREE.DoubleSide });
const bedRing = new THREE.Mesh(new THREE.RingGeometry(1.7, 1.95, 48), ringMat);
bedRing.rotation.x = -Math.PI / 2; bedRing.position.set(bed.cx, 0.03, bed.cz);
scene.add(bedRing);

// ---------------------------------------------------------------- Max's ball
const BALL_R = 0.42;
const ball = { obj: new THREE.Group(), pos: new THREE.Vector3(1.5, BALL_R, 1.5), vel: new THREE.Vector3(), sinking: 0, lastToucher: null };
if (ballModel) {
  ballModel.scale.setScalar(BALL_R * 2);
  ballModel.position.y = -BALL_R;
  ball.obj.add(ballModel);
} else {
  ball.obj.add(new THREE.Mesh(new THREE.SphereGeometry(BALL_R, 24, 16), new THREE.MeshStandardMaterial({ color: 0xd2552d })));
}
ball.obj.traverse(o => { if (o.isMesh) o.castShadow = true; });
scene.add(ball.obj);
function resetBall() { ball.pos.set(1.5, BALL_R, 1.5); ball.vel.set(0, 0, 0); ball.sinking = 0; ball.obj.visible = true; }
function updateBall(dt) {
  if (ball.sinking > 0) {  // dropping into the toy box
    ball.sinking -= dt;
    ball.pos.lerp(new THREE.Vector3(toyBox.cx, 0.2, toyBox.cz), Math.min(1, dt * 6));
    if (ball.sinking <= 0) resetBall();
  } else {
    // Where the ball wants to go this frame: pushed ahead of whoever bumps into it, plus its roll.
    const target = ball.pos.clone();
    for (const a of animals) {
      if (a.y > 0.3 || a.J || a.fall) continue;
      const dx = ball.pos.x - a.holder.position.x, dz = ball.pos.z - a.holder.position.z, d = Math.hypot(dx, dz);
      const reach = a.radius + BALL_R + 0.25;
      if (d < reach && d > 1e-4) {
        const push = Math.max(a.v * 1.8, 1.2);
        ball.vel.x = dx / d * push + Math.sin(a.heading) * a.v;
        ball.vel.z = dz / d * push + Math.cos(a.heading) * a.v;
        target.x = a.holder.position.x + dx / d * reach;
        target.z = a.holder.position.z + dz / d * reach;
        ball.lastToucher = a;
      }
    }
    target.addScaledVector(ball.vel, dt);
    // Move there in small steps, resolving walls at each one, so the ball can never tunnel through
    // a thin wall (e.g. being shoved against the toy box's side).
    const steps = Math.max(1, Math.ceil(ball.pos.distanceTo(target) / 0.05));
    const stepV = target.clone().sub(ball.pos).divideScalar(steps);
    for (let i = 0; i < steps; i++) {
      const prevX = ball.pos.x, prevZ = ball.pos.z;
      ball.pos.add(stepV);
      for (const b of boxes) {  // furniture + the toy box's three walls
        if (!b.solid || b.y0 > BALL_R * 2 || b.y1 < 0.3) continue;
        const cx = Math.max(b.minX, Math.min(ball.pos.x, b.maxX)), cz = Math.max(b.minZ, Math.min(ball.pos.z, b.maxZ));
        const dx = ball.pos.x - cx, dz = ball.pos.z - cz, d2 = dx * dx + dz * dz;
        if (d2 >= BALL_R * BALL_R) continue;
        let nx, nz, pen;
        if (d2 > 1e-8) { const d = Math.sqrt(d2); nx = dx / d; nz = dz / d; pen = BALL_R - d; }
        else {  // centre inside: leave by the side it came from
          nx = prevX >= b.maxX ? 1 : prevX <= b.minX ? -1 : 0;
          nz = nx ? 0 : (prevZ >= b.maxZ ? 1 : -1);
          pen = nx ? (nx > 0 ? b.maxX - ball.pos.x : ball.pos.x - b.minX) + BALL_R
            : (nz > 0 ? b.maxZ - ball.pos.z : ball.pos.z - b.minZ) + BALL_R;
        }
        ball.pos.x += nx * pen; ball.pos.z += nz * pen;
        const vn = ball.vel.x * nx + ball.vel.z * nz;
        if (vn < 0) { ball.vel.x -= 1.6 * vn * nx; ball.vel.z -= 1.6 * vn * nz; }  // bounce, 60% back
        stepV.x -= Math.min(0, stepV.x * nx + stepV.z * nz) * nx;                 // stop pushing into it
        stepV.z -= Math.min(0, stepV.x * nx + stepV.z * nz) * nz;
      }
      if (Math.abs(ball.pos.x) > ROOM.x - BALL_R) { ball.vel.x *= -0.6; ball.pos.x = Math.sign(ball.pos.x) * (ROOM.x - BALL_R); }
      if (Math.abs(ball.pos.z) > ROOM.z - BALL_R) { ball.vel.z *= -0.6; ball.pos.z = Math.sign(ball.pos.z) * (ROOM.z - BALL_R); }
    }
    const sp = ball.vel.length();
    if (sp > 1e-3) {  // roll
      const axis = new THREE.Vector3(ball.vel.z, 0, -ball.vel.x).normalize();
      ball.obj.rotateOnWorldAxis(axis, sp * dt / BALL_R);
    }
    ball.vel.multiplyScalar(Math.exp(-0.75 * dt));
    if (inside(toyBox, ball.pos.x, ball.pos.z, -0.35)) {  // goal: properly inside the crate
      ball.sinking = 0.8;
      ball.vel.set(0, 0, 0);
      const who = ball.lastToucher;
      if (who && who.id === mode) {
        addScore(SCORE.ball, new THREE.Vector3(toyBox.cx, 1.5, toyBox.cz), 'Into the toy box!', true);
        beep([523, 659, 784], 0.08, 'square', 0.08);
      }
      burst(new THREE.Vector3(toyBox.cx, 1, toyBox.cz), 20, 0xff9a5a);
    }
  }
  ball.obj.position.copy(ball.pos);
}

// ---------------------------------------------------------------- input / modes
let mode = 'serena';   // 'serena' | 'max' | 'watch'
const keys = new Set();
const modeButtons = document.querySelectorAll('[data-mode]');
const helpEl = document.getElementById('help');
const HELP = {
  play: '<kbd>WASD</kbd>/<kbd>↑↓←→</kbd> walk · <kbd>Shift</kbd> run · <kbd>Space</kbd> jump · <kbd>Tab</kbd> switch<br>' +
    'Face the furniture you want and jump. Serena climbs high; Max pushes the ball into the toy box through its open side.',
  watch: '<kbd>WASD</kbd>/<kbd>↑↓←→</kbd> move view · <kbd>Q</kbd>/<kbd>E</kbd> down/up · <kbd>Shift</kbd> faster<br>' +
    'Drag to look around, scroll to zoom, right-drag to pan. <kbd>Tab</kbd> takes control again.',
  touchPlay: 'Stick to walk (push all the way to run) · Jump button · drag to look, pinch to zoom.',
  touchWatch: 'Stick moves the view · drag to look around · pinch to zoom.',
};
let touchUI = false;
function setMode(m) {
  mode = m;
  document.body.dataset.mode = m;
  helpEl.innerHTML = touchUI ? (m === 'watch' ? HELP.touchWatch : HELP.touchPlay) : (m === 'watch' ? HELP.watch : HELP.play);
  modeButtons.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === m)));
  animals.forEach(a => { a.target = null; if (a.id === m) a.route = null; });
}
modeButtons.forEach(b => b.addEventListener('click', () => { setMode(b.dataset.mode); b.blur(); }));
function unlockAudio() {
  if (!audio) { try { audio = new AudioContext(); } catch { /* no audio */ } }
  else if (audio.state === 'suspended') audio.resume();
}
addEventListener('pointerdown', unlockAudio);

// ---- touch controls: virtual joystick (bottom-left) + jump button (bottom-right)
const stick = { x: 0, y: 0, mag: 0, id: null };
const stickEl = document.getElementById('stick'), knobEl = document.getElementById('knob');
const jumpEl = document.getElementById('jumpTouch');
function useTouchUI() {
  if (touchUI) return;
  touchUI = true;
  document.body.classList.add('touch');
  setMode(mode);
}
if (TOUCH) useTouchUI();
addEventListener('touchstart', useTouchUI, { once: true, passive: true });   // e.g. touch laptops
function moveStick(e) {
  const r = stickEl.getBoundingClientRect(), R = r.width / 2 - 10;
  let dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
  const d = Math.hypot(dx, dy);
  if (d > R) { dx *= R / d; dy *= R / d; }
  stick.x = dx / R; stick.y = -dy / R; stick.mag = Math.min(1, d / R);
  knobEl.style.transform = `translate(${dx}px, ${dy}px)`;
}
function endStick(e) {
  if (e.pointerId !== stick.id) return;
  stick.id = null; stick.x = stick.y = stick.mag = 0;
  knobEl.style.transform = '';
}
stickEl.addEventListener('pointerdown', e => {
  e.preventDefault();
  stick.id = e.pointerId;
  try { stickEl.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
  moveStick(e);
});
stickEl.addEventListener('pointermove', e => { if (e.pointerId === stick.id) moveStick(e); });
stickEl.addEventListener('pointerup', endStick);
stickEl.addEventListener('pointercancel', endStick);
jumpEl.addEventListener('pointerdown', e => { e.preventDefault(); const a = driven(); if (a) startJump(a); });
// Movement input from keyboard or stick: f = forward, r = right (−1..1), mag = how hard (0..1).
function moveInput() {
  if (stick.mag > 0.15) return { f: stick.y, r: stick.x, mag: stick.mag, fast: stick.mag > 0.92 };
  const f = (keys.has('w') || keys.has('arrowup')) - (keys.has('s') || keys.has('arrowdown'));
  const r = (keys.has('d') || keys.has('arrowright')) - (keys.has('a') || keys.has('arrowleft'));
  return { f, r, mag: f || r ? 1 : 0, fast: keys.has('shift') };
}
addEventListener('keydown', e => {
  unlockAudio();
  const k = e.key.toLowerCase();
  if (e.key === 'Tab') { e.preventDefault(); setMode(mode === 'serena' ? 'max' : 'serena'); return; }
  if (e.key === ' ') { e.preventDefault(); if (!e.repeat) { const a = driven(); if (a) startJump(a); } return; }
  if (e.key.startsWith('Arrow')) e.preventDefault();
  keys.add(k);
});
addEventListener('keyup', e => keys.delete(e.key.toLowerCase()));
addEventListener('blur', () => keys.clear());
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
const driven = () => animals.find(a => a.id === mode);

// ---------------------------------------------------------------- movement
const camFwd = new THREE.Vector3();
function driveInput(a, dt) {
  const { f, r, mag, fast } = moveInput();
  a.gait = fast ? 4.0 : 2.4;   // the scanned walk is a slow stalk; step faster for play
  if (!mag) return 0;
  camera.getWorldDirection(camFwd);
  const want = Math.atan2(camFwd.x, camFwd.z) + Math.atan2(-r, f);
  a.heading += angleTo(a.heading, want) * Math.min(1, dt * 7);
  return (Math.abs(angleTo(a.heading, want)) > 1.6 ? 0.3 : 1) * mag;
}
// Climbing trips the AI animal sometimes takes. Steps: ['walk', x, z] | ['jump', box] (lands on the
// nearest part of that surface) | ['hop', x, z] (jump down to a floor spot) | ['wait', seconds].
const ROUTES = {
  serena: [
    [['walk', 4.0, 1.6], ['jump', 'tree1'], ['jump', 'tree2'], ['jump', 'tree3'], ['jump', 'tree4'], ['jump', 'treeTop'],
     ['wait', 3], ['jump', 'tree4'], ['jump', 'tree3'], ['jump', 'tree2'], ['jump', 'tree1'], ['hop', 4.0, 1.6]],
    [['walk', -3.5, 0.3], ['jump', 'ottoman'], ['walk', -3.5, -2.3], ['jump', 'couchSeat'], ['walk', -0.4, -5.2],
     ['jump', 'couchArmR'], ['jump', 'sideTable'], ['jump', 'shelfA'], ['jump', 'shelfB'], ['jump', 'shelfC'],
     ['jump', 'wallShelf1'], ['wait', 2], ['jump', 'wallShelf2'], ['wait', 3], ['jump', 'wallShelf1'], ['jump', 'shelfC'],
     ['jump', 'shelfB'], ['jump', 'shelfA'], ['jump', 'sideTable'], ['jump', 'couchArmR'], ['jump', 'couchSeat'],
     ['walk', -3.5, -4.4], ['jump', 'ottoman'], ['hop', -3.5, 0.6]],
  ],
  max: [
    [['walk', -3.5, 0.3], ['jump', 'ottoman'], ['walk', -3.5, -2.3], ['jump', 'couchSeat'], ['walk', -0.4, -5.2],
     ['jump', 'couchArmR'], ['jump', 'sideTable'], ['wait', 3], ['jump', 'couchArmR'], ['jump', 'couchSeat'],
     ['walk', -3.5, -4.4], ['jump', 'ottoman'], ['hop', -3.5, 0.6]],
  ],
};
function landingOn(b, p) {
  const m = Math.min(0.45, (b.maxX - b.minX) / 2 - 0.05, (b.maxZ - b.minZ) / 2 - 0.05);
  return { x: Math.max(b.minX + m, Math.min(b.maxX - m, p.x)), z: Math.max(b.minZ + m, Math.min(b.maxZ - m, p.z)), h: b.y1, box: b };
}
function endRoute(a, cooldown) { a.route = null; a.cooldown = cooldown; a.pause = 1 + Math.random() * 2; }
function routeInput(a, dt) {
  const R = a.route, step = R.steps[R.i], p = a.holder.position;
  a.gait = 2.0;
  if (!step) { endRoute(a, 25 + Math.random() * 20); return 0; }
  R.t += dt;
  if (step[0] === 'wait') {
    if (R.t >= step[1]) { R.i++; R.t = 0; }
    return 0;
  }
  if (step[0] === 'walk') {
    const dx = step[1] - p.x, dz = step[2] - p.z, d = Math.hypot(dx, dz);
    if (d < 0.35) { R.i++; R.t = 0; return 0; }
    if (R.t > 10) { endRoute(a, 15); return 0; }     // stuck: give up on this trip
    const want = Math.atan2(dx, dz);
    a.heading += angleTo(a.heading, want) * Math.min(1, dt * 4);
    return Math.abs(angleTo(a.heading, want)) > 0.8 ? 0.15 : Math.min(1, d / 0.8 + 0.2);
  }
  // jump / hop: verify the previous launch landed, otherwise turn to face the target and go
  if (R.launched) {
    R.launched = false;
    if (step[0] === 'jump' && surfaceAt(p.x, p.z, a.y) !== level.B[step[1]]) { endRoute(a, 15); return 0; }
    R.i++; R.t = 0;
    return 0;
  }
  const tgt = step[0] === 'jump' ? landingOn(level.B[step[1]], p)
    : { x: step[1], z: step[2], h: groundAt(step[1], step[2], a.y + STEP) };
  const want = Math.atan2(tgt.x - p.x, tgt.z - p.z);
  a.heading += angleTo(a.heading, want) * Math.min(1, dt * 5);
  if (R.t > 0.35 && Math.abs(angleTo(a.heading, want)) < 0.12) { startJump(a, tgt); R.launched = true; }
  return 0;
}
// Left up on furniture with no trip planned: after a moment, hop down to a clear floor spot.
function hopDown(a, dt) {
  if (a.pause > 0) { a.pause -= dt; return 0; }
  const p = a.holder.position;
  for (let i = 0; i < 16; i++) {
    const ang = a.heading + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * (Math.PI / 8), r = 2.2;
    const x = p.x + Math.sin(ang) * r, z = p.z + Math.cos(ang) * r;
    if (Math.abs(x) > ROOM.x - 0.8 || Math.abs(z) > ROOM.z - 0.8) continue;
    if (boxes.some(b => b.y1 > STEP && inside(b, x, z, 0.6))) continue;
    startJump(a, { x, z, h: 0 });
    return 0;
  }
  a.pause = 2;   // nowhere clear right now; try again shortly
  return 0;
}
function wanderInput(a, dt) {
  a.gait = 1.3;
  a.cooldown -= dt;
  if (a.route) return routeInput(a, dt);
  if (a.y > 0.1) return hopDown(a, dt);
  if (a.pause > 0) { a.pause -= dt; return 0; }
  const p = a.holder.position;
  if (!a.target && a.cooldown <= 0 && Math.random() < 0.5) {   // sometimes go climbing instead
    const options = ROUTES[a.id] || [];
    if (options.length) {
      a.route = { steps: options[Math.floor(Math.random() * options.length)], i: 0, t: 0, launched: false };
      return 0;
    }
  }
  if (!a.target) {
    for (let i = 0; i < 20 && !a.target; i++) {
      const c = new THREE.Vector3((Math.random() * 2 - 1) * (ROOM.x - 1.5), 0, (Math.random() * 2 - 1) * (ROOM.z - 1.5));
      if (!boxes.some(b => b.y1 > STEP && b.y0 < a.height && inside(b, c.x, c.z, 0.8))) a.target = c;
    }
    if (!a.target) return 0;
  }
  const dx = a.target.x - p.x, dz = a.target.z - p.z;
  if (Math.hypot(dx, dz) < 0.6 || a.stuck > 1.5) { a.target = null; a.stuck = 0; a.pause = 1 + Math.random() * 3; return 0; }
  const want = Math.atan2(dx, dz);
  a.heading += angleTo(a.heading, want) * Math.min(1, dt * 2.5);
  return Math.abs(angleTo(a.heading, want)) > 1.2 ? 0.3 : 1;
}

// Aim the jump: pick the surface in front (within reach, not too high) best lined up with the
// facing direction; otherwise hop forward and land on whatever is there.
function planJump(a) {
  const p = a.holder.position, dir = new THREE.Vector2(Math.sin(a.heading), Math.cos(a.heading));
  const here = surfaceAt(p.x, p.z, a.y);
  let best = null;
  for (const b of boxes) {
    if (!b.walk || b === here || b.y1 > a.y + a.maxUp) continue;
    const m = Math.min(0.45, (b.maxX - b.minX) / 2 - 0.05, (b.maxZ - b.minZ) / 2 - 0.05);
    const want = { x: p.x + dir.x * 1.8, z: p.z + dir.y * 1.8 };
    const L = new THREE.Vector2(Math.max(b.minX + m, Math.min(b.maxX - m, want.x)), Math.max(b.minZ + m, Math.min(b.maxZ - m, want.z)));
    const dx = L.x - p.x, dz = L.y - p.z, d = Math.hypot(dx, dz);
    if (d < 0.5 || d > JUMP_RANGE) continue;
    const ang = Math.abs(angleTo(Math.atan2(dir.x, dir.y), Math.atan2(dx, dz)));
    if (ang > 0.7) continue;
    if (groundAt(L.x, L.y, b.y1) !== b.y1) continue;           // something else sits on top
    if (boxes.some(o => o !== b && o.y0 > b.y1 && o.y0 < b.y1 + a.height && inside(o, L.x, L.y))) continue; // no headroom
    const score = ang * 2 + d * 0.25 - (b.y1 > a.y + 0.25 ? 0.3 : 0);
    if (!best || score < best.score) best = { score, x: L.x, z: L.y, h: b.y1 };
  }
  if (best) return best;
  let dist = a.v > 0.3 * a.speed ? 1.8 : 1.1;
  for (let s = 0.1; s <= dist; s += 0.1) {                      // stop short of tall furniture / walls
    const x = p.x + dir.x * s, z = p.z + dir.y * s;
    const blocked = Math.abs(x) > ROOM.x - a.radius || Math.abs(z) > ROOM.z - a.radius ||
      boxes.some(b => b.solid && b.y1 > a.y + STEP && b.y0 < a.y + a.height && inside(b, x, z, 0.2));
    if (blocked) { dist = Math.max(0, s - 0.4); break; }
  }
  const x = p.x + dir.x * dist, z = p.z + dir.y * dist;
  return { x, z, h: groundAt(x, z, a.y + STEP) };
}
function startJump(a, tgt) {
  if (a.J || a.fall) return;
  tgt = tgt || planJump(a);
  const p = a.holder.position;
  const dx = tgt.x - p.x, dz = tgt.z - p.z, dist = Math.hypot(dx, dz);
  if (dist > 0.05) a.heading = Math.atan2(dx, dz);
  const dh = tgt.h - a.y;
  const air = Math.min(0.9, Math.max(0.3, 0.3 + 0.09 * dist + 0.1 * Math.max(0, dh) + 0.04 * Math.max(0, -dh)));
  a.J = { t: 0, h0: a.y, h1: tgt.h, sx: p.x, sz: p.z, ex: tgt.x, ez: tgt.z, dist, rate: (a.t1 - a.t0) / air, landing: false };
  a.v = 0;
  a.jump.reset().play();
  a.jump.timeScale = 0;
  beep([330, 440], 0.05, 'sine', 0.05);
}
function startFall(a) {
  a.fall = { vy: 0 };
  a.jump.reset().play();
  a.jump.timeScale = 0;
  a.jump.time = (a.t0 + a.t1) / 2;   // hold the mid-air pose
}
function updateJump(a, dt) {
  const J = a.J, p = a.holder.position;
  const inAir = J.t >= a.t0 && J.t < a.t1;
  J.t += dt * (inAir ? J.rate : 1.6);             // crouch/landing play a bit faster for snappier control
  a.jump.time = Math.min(J.t, a.jlen - 1e-3);
  if (J.t < a.t0) { a.y = J.h0; }
  else if (J.t < a.t1) {
    const tau = (J.t - a.t0) / (a.t1 - a.t0);
    p.x = J.sx + (J.ex - J.sx) * tau; p.z = J.sz + (J.ez - J.sz) * tau;
    const up = J.h1 > J.h0;
    const f = up ? 1 - (1 - tau) * (1 - tau) : tau * tau;
    a.y = J.h0 + (J.h1 - J.h0) * f + (0.25 + 0.08 * J.dist) * 4 * tau * (1 - tau);
  } else { p.x = J.ex; p.z = J.ez; a.y = J.h1; }
  a.jw = J.landing ? 1 : Math.min(1, J.t / 0.08);
  if (J.t > a.jlen - 0.2) a.jw = Math.max(0, (a.jlen - J.t) / 0.2);
  if (J.t >= a.jlen) {
    a.J = null; a.jw = 0; a.jump.stop();
    const g = groundAt(p.x, p.z, a.y + STEP);
    if (g < a.y - STEP) startFall(a); else a.y = g;
  }
}
function updateFall(a, dt) {
  const p = a.holder.position, prevY = a.y;
  a.fall.vy -= GRAVITY * dt;
  a.y += a.fall.vy * dt;
  p.x += Math.sin(a.heading) * a.v * dt; p.z += Math.cos(a.heading) * a.v * dt;
  a.v *= Math.exp(-2 * dt);
  collide(p, a.y, a.radius, a.height);
  a.jw = 1;
  const g = groundAt(p.x, p.z, prevY + 0.01);
  if (a.y <= g) {      // land: play the landing part of the jump
    a.y = g; a.fall = null; a.v = 0;
    a.J = { t: a.t1, h0: g, h1: g, sx: p.x, sz: p.z, ex: p.x, ez: p.z, dist: 0, rate: 1, landing: true };
  }
}
function updateAnimal(a, dt) {
  const p = a.holder.position;
  if (a.J) updateJump(a, dt);
  else if (a.fall) updateFall(a, dt);
  else {
    const throttle = a.id === mode ? driveInput(a, dt) : wanderInput(a, dt);
    const vmax = a.speed * a.gait;
    a.v += (throttle * vmax - a.v) * Math.min(1, dt * 5);
    a.lastPos.copy(p);
    p.x += Math.sin(a.heading) * a.v * dt; p.z += Math.cos(a.heading) * a.v * dt;
    collide(p, a.y, a.radius, a.height);
    a.stuck = a.v > 0.1 && p.distanceTo(a.lastPos) < a.v * dt * 0.3 ? a.stuck + dt : 0;
    const g = groundAt(p.x, p.z, a.y + STEP);
    if (g < a.y - STEP) startFall(a); else a.y = g;
    a.jw = 0;
  }
  p.y = a.y;
  a.holder.rotation.y = a.heading;
  const w = a.J || a.fall ? 0 : Math.min(1, a.v / a.speed);
  a.walk.setEffectiveWeight(Math.min(1, w) * (1 - a.jw));
  a.idle.setEffectiveWeight(Math.max(0, 1 - w) * (1 - a.jw));
  a.jump.setEffectiveWeight(a.jw);
  a.walk.timeScale = Math.max(0.25, a.v / a.speed);   // legs match ground speed
  a.mixer.update(dt);
}

// ---------------------------------------------------------------- rules
function updateRules(t) {
  const a = driven();
  if (a && !a.fall) {
    const p = a.holder.position;
    for (let i = toys.length - 1; i >= 0; i--) {
      const toy = toys[i];
      if (Math.hypot(toy.obj.position.x - p.x, toy.obj.position.z - p.z) < 0.9 && Math.abs(toy.base.y - a.y) < 1.0) {
        addScore(toy.value, toy.obj.position.clone().add(new THREE.Vector3(0, 0.8, 0)));
        burst(toy.obj.position.clone().add(new THREE.Vector3(0, 0.4, 0)));
        beep([660 + toy.value * 2, 990 + toy.value * 2], 0.06);
        scene.remove(toy.obj);
        toys.splice(i, 1);
        state.toysLeft = toys.length;
        updateHud();
      }
    }
    if (state.phase === 'climb' && !a.J && Math.abs(a.y - top.y1) < 0.05 && inside(top, p.x, p.z)) {
      state.phase = 'descend';
      addScore(SCORE.top, new THREE.Vector3(top.cx, top.y1 + 1.5, top.cz), 'TOP OF THE TREE!', true);
      burst(crown.position, 40, 0xffd54a);
      beep([523, 659, 784, 1047], 0.11, 'square', 0.08);
      updateHud();
    } else if (state.phase === 'descend' && !a.J && a.y <= bed.y1 + 0.05 && inside(bed, p.x, p.z, 0.5)) {
      addScore(SCORE.lap, new THREE.Vector3(bed.cx, 1.5, bed.cz), `Lap ${state.lap} done!`, true);
      state.lap += 1;
      state.mult = Math.min(SCORE.maxMult, state.mult + 1);
      state.phase = 'climb';
      burst(new THREE.Vector3(bed.cx, 0.8, bed.cz), 30, 0x9ad0ff);
      beep([392, 523, 659, 784, 1047], 0.09, 'triangle', 0.1);
      spawnToys();
      toast(`Multiplier ×${state.mult} — new toys!`, new THREE.Vector3(bed.cx, 2.6, bed.cz), true);
      updateHud();
    }
  }
  for (const toy of toys) {
    toy.obj.position.y = toy.base.y + 0.25 + Math.sin(t * 2 + toy.phase) * 0.12;
    toy.model.rotation.y = t * 1.2 + toy.phase;
  }
  crown.visible = state.phase === 'climb';
  crown.rotation.y = t * 1.5;
  crown.position.y = top.y1 + 1.3 + Math.sin(t * 2) * 0.15;
  bedRing.visible = state.phase === 'descend';
  ringMat.opacity = 0.45 + Math.sin(t * 5) * 0.25;
}

// ---------------------------------------------------------------- camera
const followOffset = new THREE.Vector3();
const camMove = new THREE.Vector3(), camRight = new THREE.Vector3();
function updateCamera(dt) {
  const a = driven();
  if (!a) {   // Watch mode: fly the view around with the keyboard or stick
    const { f, r, fast } = moveInput();
    const u = keys.has('e') - keys.has('q');
    if (f || r || u) {
      camera.getWorldDirection(camFwd);
      camFwd.y = 0; camFwd.normalize();
      camRight.set(-camFwd.z, 0, camFwd.x);
      const sp = (fast ? 9 : 4.5) * dt;
      camMove.copy(camFwd).multiplyScalar(f * sp).addScaledVector(camRight, r * sp);
      camMove.y = u * sp;
      const t = controls.target;
      const nx = Math.max(-ROOM.x + 0.5, Math.min(ROOM.x - 0.5, t.x + camMove.x));
      const ny = Math.max(0.2, Math.min(ROOM.h - 1, t.y + camMove.y));
      const nz = Math.max(-ROOM.z + 0.5, Math.min(ROOM.z - 0.5, t.z + camMove.z));
      camMove.set(nx - t.x, ny - t.y, nz - t.z);
      t.add(camMove);
      camera.position.add(camMove);
    }
  }
  if (a) {
    followOffset.copy(camera.position).sub(controls.target);
    const goal = a.holder.position.clone();
    goal.y += a.height * 0.7;
    controls.target.lerp(goal, Math.min(1, dt * 5));
    camera.position.copy(controls.target).add(followOffset);
  }
  controls.update();
  camera.position.x = Math.max(-ROOM.x + 0.3, Math.min(ROOM.x - 0.3, camera.position.x));
  camera.position.z = Math.max(-ROOM.z + 0.3, Math.min(ROOM.z - 0.3, camera.position.z));
  camera.position.y = Math.max(0.3, Math.min(ROOM.h - 0.3, camera.position.y));
}

// ---------------------------------------------------------------- main loop
spawnToys();
updateHud();
const clock = new THREE.Clock();
let elapsed = 0;
function tick(fixedDt, noRender = false) {
  const dt = typeof fixedDt === 'number' ? fixedDt : Math.min(clock.getDelta(), 0.05);
  elapsed += dt;
  for (const a of animals) updateAnimal(a, dt);
  updateBall(dt);
  updateRules(elapsed);
  for (let i = sparks.length - 1; i >= 0; i--) {
    const s = sparks[i];
    s.life -= dt;
    s.v.y -= 6 * dt;
    s.s.position.addScaledVector(s.v, dt);
    s.s.material.opacity = Math.max(0, s.life / 0.7);
    if (s.life <= 0) { scene.remove(s.s); sparks.splice(i, 1); }
  }
  updateCamera(dt);
  if (!noRender) renderer.render(scene, camera);
}
const loop = () => tick();
renderer.setAnimationLoop(loop);

// Debug hook for testing: __game.pause(), __game.advance(seconds), __game.resume().
window.__game = {
  animals, state, toys, ball, camera, controls, startJump, setMode, keys, ROUTES, stick, useTouchUI,
  pause() { renderer.setAnimationLoop(null); },
  advance(sec, render = true) { for (let t = 0; t < sec - 1e-6; t += 1 / 60) tick(1 / 60, !render); if (!render) renderer.render(scene, camera); },
  resume() { clock.getDelta(); renderer.setAnimationLoop(loop); },
};
