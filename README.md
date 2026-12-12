# Serena & Max

A small browser game starring Serena (a cat) and Max (a terrier), built from 3D models of the
real animals. Climb the living room collecting toys, reach the top of the cat tree for a big
bonus, then head back down to the bed to finish the lap. More of a demo/test than a real game.

**Play:** `https://cramik.github.io/serena-max/`

- **Serena** climbs: up the cat tree, or across the couch, bookcase and wall shelves.
- **Max** can't climb as high; he nudges the basketball into the toy box for bonus points.
- The animal you're not playing wanders, and now and then goes on its own climbing trip.
- Toys higher up are worth more. Each lap raises the score multiplier (up to ×5).

## Controls

| | Keyboard | Touch |
|---|---|---|
| Move | WASD / arrow keys | left joystick |
| Run | Shift | push the joystick all the way |
| Jump | Space (aims at the furniture you're facing) | Jump button |
| Switch animal | Tab | Serena / Max buttons |
| Camera | drag to orbit, scroll to zoom | drag to look, pinch to zoom |
| Watch mode | WASD moves the view, Q/E down/up | joystick moves the view |

## Run locally

It's a static site, but browsers won't load the models from `file://`, so serve the folder:

```sh
python -m http.server 8765
# then open http://localhost:8765/
```

## Layout

```
index.html              the page (three.js r170 from the jsDelivr CDN, no build step)
js/game.js              game: movement, jumping/falling, AI trips, toys, scoring, touch controls
js/level.js             the living room: furniture boxes (collision) + their meshes
models/                 rigged animals (Walk / Idle / Jump clips) and the toy props
pipeline/               how the models were made (Blender + Node scripts)
```

## Asset pipeline

The source models aren't in the repo (they're large). Install the Node tools once:

```sh
cd pipeline && npm install
```

**Rigging an animal** (Blender 5.x, run from the repo root):

```sh
node pipeline/decode-glb.mjs <scans>/serena.glb work/serena_raw.glb          # un-meshopt for Blender
blender -b --factory-startup --python pipeline/prep.py -- \
  work/serena_raw.glb work/serena_prep.blend work/serena_up 80000            # ground, decimate, preview
blender -b --factory-startup --python pipeline/rig.py -- \
  work/serena_prep.blend serena pipeline/joints.json work/serena_rigged_raw.glb work/serena
node pipeline/pack-web.mjs work/serena_rigged_raw.glb models/serena_rigged.glb  # meshopt for the web
```

`rig.py` builds the skeleton from the joint positions in `joints.json`, binds the skin with
bone-heat weights computed on a voxel proxy (scans are open fur cards, which break heat
weighting directly), cleans up belly/rear-fur weights, and bakes Walk / Idle / Jump with a
paw-target IK solve so planted paws don't slide. Stride and jump timing are written to the
rig's glTF extras, and the game reads them to match ground speed to the animation.

**Toys:** `SCANS=<scans> bash pipeline/make_toys_hq.sh` simplifies each scan to ~80k triangles
with locked borders (no new holes) and 1024px textures (2048px for the ball).