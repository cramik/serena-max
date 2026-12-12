# Build an armature from joints.json, bind with bone-heat weights, bake Walk / Idle / Jump, export GLB.
# Usage: blender -b --python rig.py -- <prep.blend> <name> <joints.json> <out.glb> <preview_prefix>
# Env NOMASK=1 skips the leg-weight mask and only prints the belly measurement (for comparison).
#
# Legs are animated with paw targets + a 2D (side-plane) IK solve: during stance the paw is planted
# and slides back at exactly body speed, so stride / (duty * cycle) is the true ground speed. Those
# numbers are written to the rig's glTF extras so the web demo moves the animal at the matching speed.
import bpy, sys, math, json, os
from mathutils import Vector, Euler

argv = sys.argv[sys.argv.index('--') + 1:]
blend, name, jpath, outglb, outpng = argv
NOMASK = os.environ.get('NOMASK') == '1'
# Belly-mask tuning (env overrides used for comparing variants).
MASK_DIST = os.environ.get('MASK_DIST', '1') == '1'      # distance-from-leg falloff in the belly gap
MASK_MIDLINE = os.environ.get('MASK_MIDLINE', '0') == '1'  # belly midline goes to the torso
MASK_RIN = float(os.environ.get('MASK_RIN', '1.5'))
MASK_ROUT = float(os.environ.get('MASK_ROUT', '2.5'))
MASK_FLOOR = float(os.environ.get('MASK_FLOOR', '0'))     # never remove more than (1-floor) of a leg weight
SMOOTH = os.environ.get('SMOOTH', '1') == '1'
HIND_W_ENV = os.environ.get('HIND_W')                     # width of the rear-midline blend (x leg spacing)
SUFFIX = os.environ.get('SUFFIX', '')
bpy.ops.wm.open_mainfile(filepath=blend)
J = json.load(open(jpath))[name]
HIND_W = float(HIND_W_ENV) if HIND_W_ENV is not None else float(J.get('hind_seam', 0.0))
S, cz = J['S'], J['cz']
k = S / 800
pi = math.pi


def P(px, x=0.0):
    return Vector((x, (px[0] - 400) * k, cz + (400 - px[1]) * k))


mesh = bpy.data.objects['cat']
H = max(v.co.z for v in mesh.data.vertices)

# Collar tag fix: small separate islands entirely inside J['tag'] box are moved out of the fur
# and later bound 100% to the neck so they swing with the collar.
TAG = set()
if 'tag' in J:
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(mesh.data)
    bm.verts.ensure_lookup_table()
    tg = J['tag']
    rlo, rhi = Vector(tg['ring_min']), Vector(tg['ring_max'])

    def in_tag(co):
        in_disc = (tg['ymin'] <= co.y <= tg['ymax'] and
                   math.hypot(co.x - tg['disc_center'][0], co.z - tg['disc_center'][1]) <= tg['disc_radius'])
        in_ring = all(rlo[i] <= co[i] <= rhi[i] for i in range(3))
        return in_disc or in_ring
    seen = set()
    for v in bm.verts:
        if v.index in seen:
            continue
        stack, comp = [v], []
        seen.add(v.index)
        while stack:
            a = stack.pop()
            comp.append(a.index)
            for e in a.link_edges:
                o = e.other_vert(a)
                if o.index not in seen:
                    seen.add(o.index)
                    stack.append(o)
        if len(comp) < 400 and all(in_tag(bm.verts[i].co) for i in comp):
            TAG.update(comp)
    bm.free()
    print(f'TAG found {len(TAG)} verts')


def foot_x(paw, side):
    """Lateral position of a paw: centroid x of low vertices near it on one side."""
    p = P(paw)
    pts = [v.co for v in mesh.data.vertices
           if v.co.z < 0.06 * H and abs(v.co.y - p.y) < 0.15 and v.co.x * side > 0.01]
    return sum(c.x for c in pts) / len(pts) if pts else 0.12 * side


# ---------------------------------------------------------------- skeleton
arm_d = bpy.data.armatures.new('rig')
arm = bpy.data.objects.new('rig', arm_d)
bpy.context.scene.collection.objects.link(arm)
bpy.context.view_layer.objects.active = arm
arm.select_set(True)
bpy.ops.object.mode_set(mode='EDIT')
eb = arm_d.edit_bones


def bone(n, a, b, parent=None, connect=False):
    e = eb.new(n)
    e.head, e.tail = a, b
    e.roll = 0
    if parent:
        e.parent = eb[parent]
        e.use_connect = connect
    return e


bone('hips', P(J['pelvis']), P(J['mid']))
bone('spine', P(J['mid']), P(J['chest']), 'hips', True)
bone('neck', P(J['chest']), P(J['neck']), 'spine', True)
bone('head', P(J['neck']), P(J['nose']), 'neck', True)
bone('tail1', P(J['tail1']), P(J['tail2']), 'hips')
bone('tail2', P(J['tail2']), P(J['tail3']), 'tail1', True)
bone('tail3', P(J['tail3']), P(J['tail4']), 'tail2', True)
LEGNAMES = []
for end, par in (('F', 'spine'), ('B', 'hips')):
    L = J[end]
    for side, s in (('L', 1), ('R', -1)):  # Blender +X = animal's left (it faces -Y)
        fx = foot_x(L['paw'], s)
        xs = [fx * 0.85, fx * 0.95, fx, fx]
        pts = [P(L[j], x) for j, x in zip(('top', 'j1', 'j2', 'paw'), xs)]
        n = f'{end}{side}'
        LEGNAMES.append(n)
        bone(n + '_upper', pts[0], pts[1], par)
        bone(n + '_lower', pts[1], pts[2], n + '_upper', True)
        bone(n + '_foot', pts[2], pts[3], n + '_lower', True)
bpy.ops.object.mode_set(mode='OBJECT')
B = arm_d.bones

# ---------------------------------------------------------------- weights
# Bone heat on a clean voxel proxy (scans have overlapping shells that break heat weighting
# and tear), then transfer the weights onto the real mesh by nearest surface.
proxy = mesh.copy()
proxy.data = mesh.data.copy()
proxy.name = 'proxy'
bpy.context.scene.collection.objects.link(proxy)
import bmesh
src_data = proxy.data.copy()


def components(bm):
    bm.verts.ensure_lookup_table()
    seen, comps = set(), []
    for v in bm.verts:
        if v.index in seen:
            continue
        stack, comp = [v], []
        seen.add(v.index)
        while stack:
            a = stack.pop()
            comp.append(a)
            for e in a.link_edges:
                o = e.other_vert(a)
                if o.index not in seen:
                    seen.add(o.index)
                    stack.append(o)
        comps.append(comp)
    comps.sort(key=len, reverse=True)
    return comps


# Voxel-remesh into a solid proxy. Open fur-card scans shatter at small voxel sizes, so grow the
# voxel until one piece holds nearly everything, then drop the leftover crumbs.
bpy.ops.object.select_all(action='DESELECT')
bpy.context.view_layer.objects.active = proxy
proxy.select_set(True)
for vox in (0.015, 0.02, 0.025, 0.03, 0.04, 0.05):
    proxy.data = src_data.copy()
    rm = proxy.modifiers.new('rm', 'REMESH')
    rm.mode = 'VOXEL'
    rm.voxel_size = vox
    bpy.ops.object.modifier_apply(modifier='rm')
    bm = bmesh.new()
    bm.from_mesh(proxy.data)
    comps = components(bm)
    frac = len(comps[0]) / max(1, len(bm.verts))
    if frac > 0.9 or vox == 0.05:
        bmesh.ops.delete(bm, geom=[v for c in comps[1:] for v in c], context='VERTS')
        bm.to_mesh(proxy.data)
        bm.free()
        break
    bm.free()
print(f'PROXY voxel {vox}: main piece {len(comps[0])} verts ({frac:.0%}), dropped {len(comps) - 1} crumbs')
arm.select_set(True)
bpy.context.view_layer.objects.active = arm
bpy.ops.object.parent_set(type='ARMATURE_AUTO')
for b in B:
    mesh.vertex_groups.new(name=b.name)
dt = mesh.modifiers.new('dt', 'DATA_TRANSFER')
dt.object = proxy
dt.use_vert_data = True
dt.data_types_verts = {'VGROUP_WEIGHTS'}
dt.vert_mapping = 'POLYINTERP_NEAREST'
dt.layers_vgroup_select_src = 'ALL'
dt.layers_vgroup_select_dst = 'NAME'
bpy.ops.object.select_all(action='DESELECT')
bpy.context.view_layer.objects.active = mesh
mesh.select_set(True)
bpy.ops.object.modifier_apply(modifier='dt')
bpy.data.objects.remove(proxy)


def seg_dist(p, a, b):
    ab = b - a
    t = max(0.0, min(1.0, (p - a).dot(ab) / ab.length_squared))
    return (a + ab * t - p).length


def chain_dist(p, ch):
    return min(seg_dist(p, ch[i], ch[i + 1]) for i in range(len(ch) - 1))


def smoothstep(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)


# Belly mask: heat weighting lets leg bones claim belly/chest skin. In the belly gap between the
# front and back legs (front-to-back), keep leg weights only near that leg's bone chain and hand the
# rest to the torso. Outside the gap (shoulders, haunches) the heat weights are left alone, since
# thick haunch skin far from the bones must still follow the thigh.
VG = mesh.vertex_groups
GAP_F = max(max(B[f'F{s}_upper'].head_local.y, B[f'F{s}_upper'].tail_local.y) for s in 'LR')
GAP_B = min(min(B[f'B{s}_upper'].head_local.y, B[f'B{s}_upper'].tail_local.y) for s in 'LR')
if not NOMASK:
    for n in LEGNAMES:
        ch = [B[n + '_upper'].head_local, B[n + '_upper'].tail_local,
              B[n + '_lower'].tail_local, B[n + '_foot'].tail_local]
        side = 1 if n[1] == 'L' else -1
        zcut = (ch[1].z + ch[2].z) / 2
        ds = sorted(chain_dist(v.co, ch) for v in mesh.data.vertices
                    if v.co.z < zcut and v.co.x * side > 0 and abs(v.co.y - ch[3].y) < 0.25)
        r_leg = ds[int(len(ds) * 0.6)] if ds else 0.06
        r_in, r_out = MASK_RIN * r_leg, MASK_ROUT * r_leg
        gids = {VG[n + s].index for s in ('_upper', '_lower', '_foot')}
        parent = VG['spine' if n[0] == 'F' else 'hips']
        lx = abs(ch[3].x)
        moved_n = 0
        for v in mesh.data.vertices:
            gs = [g for g in v.groups if g.group in gids and g.weight > 0]
            if not gs:
                continue
            gap = smoothstep(GAP_F, GAP_F + 0.08, v.co.y) * (1 - smoothstep(GAP_B - 0.08, GAP_B, v.co.y))
            f = 1.0
            if gap > 0:
                f = 1 - smoothstep(r_in, r_out, chain_dist(v.co, ch)) if MASK_DIST else 1.0
                if MASK_MIDLINE and ch[2].z < v.co.z < ch[0].z:  # belly skin on the midline
                    f *= smoothstep(0.1 * lx, 0.35 * lx, v.co.x * side)
                f = MASK_FLOOR + (1 - MASK_FLOOR) * f
                f = 1 - (1 - f) * gap
            # Rear seam: fur on the midline between/behind the hind legs ("pants") belongs to the hips,
            # blending into each leg toward the sides, so opposite-phase legs don't tear the seam.
            if HIND_W > 0 and n[0] == 'B' and v.co.y > GAP_B - 0.08 and ch[2].z < v.co.z < ch[0].z + 0.05:
                f *= smoothstep(0.0, HIND_W * lx, v.co.x * side)
            if f >= 0.999:
                continue
            moved = 0.0
            for g in gs:
                moved += g.weight * (1 - f)
                g.weight *= f
            parent.add([v.index], moved, 'ADD')
            moved_n += 1
        print(f'MASK {n}: leg radius {r_leg:.3f}, reassigned {moved_n} verts')
if TAG:
    for i in TAG:
        for g in list(mesh.data.vertices[i].groups):
            VG[g.group].remove([i])
        VG['neck'].add(list(TAG), 1.0, 'REPLACE')
if not NOMASK and SMOOTH:  # soften any hard weight seams so skin blends instead of tearing/smearing
    bpy.ops.object.mode_set(mode='WEIGHT_PAINT')
    bpy.ops.object.vertex_group_smooth(group_select_mode='ALL', factor=0.5, repeat=2)
    bpy.ops.object.mode_set(mode='OBJECT')
if TAG:
    VG['neck'].add(list(TAG), 1.0, 'REPLACE')
    # Fur patch: the scan has no fur under the tag, so moving the tag out leaves a hole. Leave a copy
    # of the tag's shape at the old spot, coloured from the nearest surrounding fur (UVs) and bound
    # like the surrounding chest (weights). New vertices are appended, so TAG indices stay valid.
    from mathutils import kdtree
    bm = bmesh.new()
    bm.from_mesh(mesh.data)
    bm.verts.ensure_lookup_table()
    uv_l = bm.loops.layers.uv.active
    dfm = bm.verts.layers.deform.active
    others = [v for v in bm.verts if v.index not in TAG and v.link_loops]
    kd = kdtree.KDTree(len(others))
    for k_, v in enumerate(others):
        kd.insert(v.co, k_)
    kd.balance()
    tag_verts = [bm.verts[i] for i in TAG]
    tag_faces = list({f for v in tag_verts for f in v.link_faces})
    tag_edges = list({e for v in tag_verts for e in v.link_edges})
    dup = bmesh.ops.duplicate(bm, geom=tag_verts + tag_edges + tag_faces)
    new_verts = [g for g in dup['geom'] if isinstance(g, bmesh.types.BMVert)]
    for v in new_verts:
        src = others[kd.find(v.co)[1]]
        v.co.y += 0.002  # sit just inside the surrounding fur
        uv = src.link_loops[0][uv_l].uv.copy()
        for lp in v.link_loops:
            lp[uv_l].uv = uv
        v[dfm].clear()
        for gi, w in src[dfm].items():
            v[dfm][gi] = w
    bm.to_mesh(mesh.data)
    bm.free()
    mesh.data.update()
    print(f'PATCH added {len(new_verts)} verts of fur behind the tag')
    push_v = Vector(J['tag']['push'])  # move it out of the fur (after binding, so the proxy is unaffected)
    for i in TAG:
        mesh.data.vertices[i].co += push_v
    mesh.data.update()
    print(f'TAG moved {len(TAG)} verts by {tuple(round(c, 3) for c in push_v)}, bound to neck')
bpy.ops.object.vertex_group_clean(group_select_mode='ALL', limit=0.001)
bpy.ops.object.vertex_group_limit_total(group_select_mode='ALL', limit=4)
bpy.ops.object.vertex_group_normalize_all(lock_active=False)
am = mesh.modifiers.new('Armature', 'ARMATURE')
am.object = arm
mesh.parent = arm

# ---------------------------------------------------------------- 2D side-plane kinematics
# Work in the (y, z) plane. Angles are atan2(z, y); a positive angle change is a rotation
# about world +X. A bone's local-X Euler value is that change times the sign of its X axis.


def v2(v): return (v.y, v.z)
def sub(a, b): return (a[0] - b[0], a[1] - b[1])
def add(a, b): return (a[0] + b[0], a[1] + b[1])
def mul(a, s): return (a[0] * s, a[1] * s)
def ang(v): return math.atan2(v[1], v[0])
def dirv(t): return (math.cos(t), math.sin(t))
def length(v): return math.hypot(v[0], v[1])
def rot(v, t): return (v[0] * math.cos(t) - v[1] * math.sin(t), v[0] * math.sin(t) + v[1] * math.cos(t))
def wrap(a): return (a + pi) % (2 * pi) - pi
def lerp(a, b, t): return a + (b - a) * t


sgnX = {b.name: (1.0 if b.matrix_local.col[0].x >= 0 else -1.0) for b in B}
H0 = v2(B['hips'].head_local)
M0 = v2(B['spine'].head_local)
LEGS = {}
for n in LEGNAMES:
    T = v2(B[n + '_upper'].head_local); K = v2(B[n + '_upper'].tail_local)
    W = v2(B[n + '_lower'].tail_local); Pw = v2(B[n + '_foot'].tail_local)
    u, w = sub(K, T), sub(W, T)
    LEGS[n] = dict(T=T, K=K, W=W, P=Pw, a=length(sub(K, T)), b=length(sub(W, K)), c=length(sub(Pw, W)),
                   s=1.0 if u[0] * w[1] - u[1] * w[0] > 0 else -1.0,
                   phiU=ang(sub(K, T)), phiL=ang(sub(W, K)), phiF=ang(sub(Pw, W)),
                   parent='spine' if n[0] == 'F' else 'hips')
legH = length(sub(LEGS['FL']['T'], LEGS['FL']['P']))


def body_fk(pt, frame_of, dz, ph, ps):
    """Rest point attached to hips/spine -> posed (y,z). ph/ps are hips/spine angle changes."""
    if frame_of == 'spine':
        pt = add(M0, rot(sub(pt, M0), ps))
    pt = add(H0, rot(sub(pt, H0), ph))
    return (pt[0], pt[1] + dz)


REACH = [0.0]


def solve_leg(n, tip, theta, dz, ph, ps):
    """Place paw tip at `tip` with the foot turned `theta` from rest; return bone angle changes."""
    L = LEGS[n]
    T = body_fk(L['T'], L['parent'], dz, ph, ps)
    parent_ang = ph + (ps if L['parent'] == 'spine' else 0.0)
    foot_ang = L['phiF'] + theta
    W = sub(tip, mul(dirv(foot_ang), L['c']))
    D = sub(W, T)
    a, b = L['a'], L['b']
    d_req = length(D)
    REACH[0] = max(REACH[0], d_req / (a + b))
    d = min(max(d_req, abs(a - b) + 1e-4), (a + b) * 0.999)
    alpha = math.acos(max(-1, min(1, (a * a + d * d - b * b) / (2 * a * d))))
    up_ang = ang(D) - L['s'] * alpha
    Kp = add(T, mul(dirv(up_ang), a))
    Wp = add(T, mul(dirv(ang(D)), d))
    lo_ang = ang(sub(Wp, Kp))
    return {n + '_upper': wrap(up_ang - L['phiU'] - parent_ang),
            n + '_lower': wrap((lo_ang - L['phiL']) - (up_ang - L['phiU'])),
            n + '_foot': wrap((foot_ang - L['phiF']) - (lo_ang - L['phiL']))}


# ---------------------------------------------------------------- keying
pb = arm.pose.bones
for b in pb:
    b.rotation_mode = 'XYZ'
up_local = B['hips'].matrix_local.to_3x3().inverted() @ Vector((0, 0, 1))


def key(frame, pitch, yaw=None, dz=0.0):
    """pitch: {bone: side-plane angle change}; yaw: {bone: local-Z angle}."""
    yaw = yaw or {}
    for b in pb:
        b.rotation_euler = Euler((sgnX[b.name] * pitch.get(b.name, 0.0), 0.0, yaw.get(b.name, 0.0)))
        b.keyframe_insert('rotation_euler', frame=frame)
    pb['hips'].location = up_local * dz
    pb['hips'].keyframe_insert('location', frame=frame)


def make_action(aname):
    arm.animation_data_create()
    act = bpy.data.actions.new(aname)
    arm.animation_data.action = act
    return act


def push(act):
    for fc in act.fcurves if hasattr(act, 'fcurves') else []:
        for kp in fc.keyframe_points:
            kp.interpolation = 'LINEAR'
    tr = arm.animation_data.nla_tracks.new()
    tr.name = act.name
    tr.strips.new(act.name, 1, act)
    arm.animation_data.action = None


def keyed(keys, f):
    """Smooth piecewise interpolation through [(frame, value or tuple)]."""
    if f <= keys[0][0]:
        return keys[0][1]
    for (f0, v0), (f1, v1) in zip(keys, keys[1:]):
        if f <= f1:
            t = smoothstep(0, 1, (f - f0) / (f1 - f0))
            if isinstance(v0, tuple):
                return tuple(lerp(x, y, t) for x, y in zip(v0, v1))
            return lerp(v0, v1, t)
    return keys[-1][1]


R = math.radians

# ---------------------------------------------------------------- WALK
FPS = 24
CYCLE = 1.0
N = int(CYCLE * FPS)
DUTY = 0.62
PHASE = {'BL': 0.0, 'FL': 0.25, 'BR': 0.5, 'FR': 0.75}  # lateral-sequence walk (4-beat)
BOB = 0.012 * legH
TOE0 = {'F': R(15), 'B': R(20)}
CURL = {'F': R(55), 'B': R(40)}
LIFT = {'F': 0.12 * legH, 'B': 0.10 * legH}


def max_stride(crouch):
    """Longest stride (paw at +/- stride/2) the legs reach without over-extending."""
    s = 0.6 * legH
    while s > 0.1 * legH:
        ok = True
        for n, L in LEGS.items():
            T = body_fk(L['T'], L['parent'], -crouch + BOB, 0, 0)
            for dy, th in ((-s / 2, 0.0), (s / 2, TOE0[n[0]])):
                W = sub((L['P'][0] + dy, L['P'][1]), mul(dirv(L['phiF'] + th), L['c']))
                if length(sub(W, T)) > 0.985 * (L['a'] + L['b']):
                    ok = False
        if ok:
            return s
        s -= 0.01 * legH
    return s


# The scans stand with near-straight legs, so walk with the body slightly lowered: use the
# smallest crouch that allows a natural stride (~0.4 leg heights).
CROUCH = 0.03 * legH
while max_stride(CROUCH) < 0.40 * legH and CROUCH < 0.12 * legH:
    CROUCH += 0.005 * legH
stride = max_stride(CROUCH)
print(f'WALK crouch {CROUCH / legH:.3f} legH')


def walk_leg(n, u):
    L = LEGS[n]
    py, pz = L['P']
    e = n[0]
    if u < DUTY:  # stance: planted, slides back at body speed
        q = u / DUTY
        return (py - stride / 2 + stride * q, pz), TOE0[e] * smoothstep(0.7, 1.0, q)
    w = (u - DUTY) / (1 - DUTY)  # swing: quick lift, gentle set-down
    # Forward travel: Hermite curve whose end speeds match the stance (paw drifting back at body
    # speed), so the paw leaves and meets the ground at ground speed instead of skidding/stomping.
    m = 0.6 * stride * (1 - DUTY) / DUTY
    h00, h10 = 2 * w ** 3 - 3 * w ** 2 + 1, w ** 3 - 2 * w ** 2 + w
    h01, h11 = -2 * w ** 3 + 3 * w ** 2, w ** 3 - w ** 2
    y = h00 * (py + stride / 2) + h10 * m + h01 * (py - stride / 2) + h11 * m
    # Height: peaks a third of the way through, then eases down with zero vertical speed at contact.
    z = pz + LIFT[e] * 6.75 * w * (1 - w) ** 2
    # Paw curl: folds early in the swing, unfolds smoothly to flat by touchdown.
    th = TOE0[e] * (1 - w) ** 2 + CURL[e] * math.sin(pi * w ** 0.8) ** 2
    return (y, z), th


walk = make_action('Walk')
REACH[0] = 0
for f in range(N + 1):
    t = f / N
    a = 2 * pi * t
    dz = -CROUCH + BOB * math.cos(2 * a)
    pitch, yaw = {}, {}
    for n in LEGNAMES:
        tip, th = walk_leg(n, (t - PHASE[n]) % 1.0)
        pitch.update(solve_leg(n, tip, th, dz, 0.0, 0.0))
    yaw['hips'] = R(-2.5) * math.sin(a)
    yaw['spine'] = R(3.5) * math.sin(a)
    pitch['neck'] = R(1.5) * math.sin(2 * a)
    yaw['head'] = R(-3) * math.sin(a)
    for i, tb in enumerate(('tail1', 'tail2', 'tail3')):
        pitch[tb] = R(3) * math.sin(2 * a - i * 0.6)
        yaw[tb] = R(9) * math.sin(a - i * 0.8)
    key(f + 1, pitch, yaw, dz)
push(walk)
print(f'WALK stride {stride:.3f} ({stride / legH:.2f} legH), speed {stride / (DUTY * CYCLE):.3f} u/s, '
      f'max reach {REACH[0]:.3f}')

# ---------------------------------------------------------------- IDLE
idle = make_action('Idle')
NI = 72
for f in range(NI + 1):
    a = 2 * pi * f / NI
    pitch = {'spine': R(1.0) * math.sin(2 * a), 'neck': R(3) * math.sin(a + 1)}
    yaw = {'neck': R(6) * math.sin(a), 'head': R(8) * math.sin(a)}
    for i, tb in enumerate(('tail1', 'tail2', 'tail3')):
        yaw[tb] = R(14) * math.sin(a - i * 0.9)
        pitch[tb] = R(2) * math.sin(2 * a - i)
    key(f + 1, pitch, yaw)
push(idle)

# ---------------------------------------------------------------- JUMP
# Frames @24fps. Forward travel happens in the web page between takeoff (all paws off) and
# front-paw touchdown, so planted paws never slide.
NJ = 32
TAKEOFF, LAND = 10, 20
JUMP_DIST = 2.2 * legH
DZ_KEYS = [(0, 0.0), (6, -0.22), (TAKEOFF, 0.04), (LAND, 0.0), (24, -0.16), (NJ, 0.0)]
PITCH_KEYS = [(0, 0.0), (6, R(-5)), (TAKEOFF, R(16)), (15, R(0)), (LAND, R(-12)), (24, R(3)), (NJ, 0.0)]
TAIL_KEYS = [(0, 0.0), (6, R(-10)), (12, R(30)), (LAND, R(10)), (26, R(-5)), (NJ, 0.0)]
# Air poses relative to the paw's rest spot in the body frame: (dy, dz) in legH units, foot turn.
AIR = {
    'F': dict(off=8, on=LAND, ground_th=[(0, 0.0), (5, 0.0), (8, R(20))],
              keys=[(8, (0.0, 0.05, R(20))), (11, (0.05, 0.35, R(85))), (14, (-0.15, 0.30, R(40))),
                    (17, (-0.30, 0.12, R(-5))), (20, (-0.10, 0.0, 0.0))]),
    'B': dict(off=TAKEOFF, on=22, ground_th=[(0, 0.0), (6, 0.0), (10, R(30))],
              keys=[(10, (0.05, 0.0, R(30))), (12, (0.30, 0.10, R(40))), (15, (0.10, 0.35, R(60))),
                    (18, (-0.05, 0.20, R(20))), (22, (0.0, 0.0, 0.0))]),
}


def jump_dz(f):
    if TAKEOFF <= f <= LAND:  # ballistic arc, peak ~0.55 legH
        t = (f - TAKEOFF) / (LAND - TAKEOFF)
        return (0.04 * (1 - t) + 4 * 0.52 * t * (1 - t)) * legH
    return keyed(DZ_KEYS, f) * legH


jump = make_action('Jump')
REACH[0] = 0
for f in range(NJ + 1):
    dz = jump_dz(f)
    nose_up = keyed(PITCH_KEYS, f)
    ph = -nose_up  # nose up = clockwise in the (y,z) plane (the head is at -y)
    pitch = {'hips': ph}
    for n in LEGNAMES:
        cfg = AIR[n[0]]
        ff = f - (1 if n[1] == 'R' else 0)  # right side trails by a frame
        L = LEGS[n]
        ground_tip = L['P']
        dy, dzb, th_air = keyed(cfg['keys'], ff)
        air_tip = body_fk((L['P'][0] + dy * legH, L['P'][1] + dzb * legH), L['parent'], dz, ph, 0.0)
        kf = smoothstep(cfg['off'], cfg['off'] + 2, ff) * (1 - smoothstep(cfg['on'] - 2, cfg['on'], ff))
        th_ground = keyed(cfg['ground_th'], ff) if ff <= cfg['off'] + 2 else 0.0
        tip = (lerp(ground_tip[0], air_tip[0], kf), max(L['P'][1], lerp(ground_tip[1], air_tip[1], kf)))
        pitch.update(solve_leg(n, tip, lerp(th_ground, th_air, kf), dz, ph, 0.0))
    pitch['neck'] = 0.4 * nose_up
    pitch['head'] = 0.3 * nose_up
    tl = keyed(TAIL_KEYS, f)
    for i, tb in enumerate(('tail1', 'tail2', 'tail3')):
        pitch[tb] = tl * (1.0 - 0.25 * i)
    key(f + 1, pitch, {}, dz)
push(jump)
print(f'JUMP max reach {REACH[0]:.3f}')

arm['walk_stride'] = stride
arm['walk_duty'] = DUTY
arm['walk_cycle'] = CYCLE
arm['jump_t0'] = TAKEOFF / FPS
arm['jump_t1'] = LAND / FPS
arm['jump_dist'] = JUMP_DIST
arm['jump_len'] = NJ / FPS

# ---------------------------------------------------------------- belly check
# Mean/max movement of belly skin (between the legs, below the shoulders) during the walk,
# with the body's own up/down bob removed. Lower is better.
FL, BL = LEGS['FL'], LEGS['BL']
xlim = 0.5 * min(abs(B['FL_foot'].tail_local.x), abs(B['BL_foot'].tail_local.x))
belly = [v.index for v in mesh.data.vertices
         if abs(v.co.x) < xlim and FL['P'][0] + 0.12 < v.co.y < BL['P'][0] - 0.12
         and FL['K'][1] - 0.05 < v.co.z < (FL['K'][1] + FL['T'][1]) / 2]
rest = {i: mesh.data.vertices[i].co.copy() for i in belly}
sc = bpy.context.scene
arm.animation_data.action = walk
mx, tot, cnt = 0.0, 0.0, 0
for f in range(1, N + 1, 2):
    sc.frame_set(f)
    dg = bpy.context.evaluated_depsgraph_get()
    ev = mesh.evaluated_get(dg)
    me = ev.to_mesh()
    bob = pb['hips'].location.length * (1 if pb['hips'].location.dot(up_local) >= 0 else -1)
    for i in belly:
        d = (me.vertices[i].co - rest[i] - Vector((0, 0, bob))).length
        mx = max(mx, d); tot += d; cnt += 1
    ev.to_mesh_clear()
print(f'BELLY {len(belly)} verts: mean {tot / max(cnt, 1):.4f}  max {mx:.4f}  (legH {legH:.3f})')
arm.animation_data.action = None
if NOMASK:
    bpy.ops.wm.save_as_mainfile(filepath=blend.replace('_prep', '_nomask'))
    sys.exit(0)

# ---------------------------------------------------------------- previews + export
sc.render.engine = 'BLENDER_WORKBENCH'
sc.display.shading.color_type = 'TEXTURE'
sc.render.resolution_x = sc.render.resolution_y = 300
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
sc.collection.objects.link(cam)
sc.camera = cam
cam.data.type = 'ORTHO'
cam.data.ortho_scale = S * 1.15
cam.location = (5, 0, cz + 0.15)
cam.rotation_euler = Vector((-1, 0, 0)).to_track_quat('-Z', 'Y').to_euler()
for act, frames in ((walk, (1, 4, 7, 10, 13, 16, 19, 22)), (jump, (1, 7, 10, 13, 16, 19, 21, 25))):
    arm.animation_data.action = act
    for f in frames:
        sc.frame_set(f)
        sc.render.filepath = f'{outpng}_{act.name.lower()}_{f:02d}.png'
        bpy.ops.render.render(write_still=True)
arm.animation_data.action = None
sc.frame_set(1)
bpy.ops.wm.save_as_mainfile(filepath=blend.replace('_prep', '_rigged' + SUFFIX))
if SUFFIX:  # variant run for comparison: no export
    sys.exit(0)
bpy.ops.object.select_all(action='DESELECT')
mesh.select_set(True)
arm.select_set(True)
bpy.ops.export_scene.gltf(filepath=outglb, use_selection=True, export_animations=True,
                          export_animation_mode='NLA_TRACKS', export_skins=True, export_yup=True,
                          export_image_format='WEBP', export_extras=True)
print('EXPORTED', outglb)
