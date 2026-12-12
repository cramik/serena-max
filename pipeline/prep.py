# Stand the scanned cat upright, ground it, decimate, save .blend + side render with known mapping.
import bpy, sys, math, mathutils, os
argv = sys.argv[sys.argv.index('--')+1:]
src, outblend, outpng, target = argv[0], argv[1], argv[2], int(argv[3])
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
mesh=[o for o in bpy.context.scene.objects if o.type=='MESH'][0]
bpy.ops.object.select_all(action='DESELECT'); mesh.select_set(True); bpy.context.view_layer.objects.active=mesh
bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
for o in list(bpy.context.scene.objects):
    if o is not mesh: bpy.data.objects.remove(o)
mesh.rotation_mode='XYZ'
# scans import upright (Z up, long axis Y)
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
nf=len(mesh.data.polygons)
mod=mesh.modifiers.new('dec','DECIMATE'); mod.ratio=min(1.0,target/nf)
bpy.ops.object.modifier_apply(modifier='dec')
vs=[v.co for v in mesh.data.vertices]
mn=mathutils.Vector([min(v[i] for v in vs) for i in range(3)]); mx=mathutils.Vector([max(v[i] for v in vs) for i in range(3)])
off=mathutils.Vector(((mn.x+mx.x)/2,(mn.y+mx.y)/2,mn.z))
for v in mesh.data.vertices: v.co-=off
mesh.data.update()
mn-=off; mx-=off
print('FACES', nf, '->', len(mesh.data.polygons), 'BOUNDS', tuple(round(a,3) for a in mn), tuple(round(a,3) for a in mx))
mesh.name='cat'
bpy.ops.wm.save_as_mainfile(filepath=outblend)
sc=bpy.context.scene
sc.render.engine='BLENDER_WORKBENCH'; sc.display.shading.light='STUDIO'; sc.display.shading.color_type='TEXTURE'
sc.render.resolution_x=sc.render.resolution_y=800
cam=bpy.data.objects.new('cam',bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera=cam
S=max(mx-mn)*1.1; cam.data.type='ORTHO'; cam.data.ortho_scale=S
c=(mn+mx)/2
for name,d,up in [('side',(1,0,0),'Y'),('front',(0,-1,0),'Y'),('top',(0,0,1),'Y')]:
    dv=mathutils.Vector(d); cam.location=c+dv*5
    cam.rotation_euler=(-dv).to_track_quat('-Z',up).to_euler()
    sc.render.filepath=os.path.abspath(f'{outpng}_{name}.png'); bpy.ops.render.render(write_still=True)
print('CAM center', tuple(round(a,4) for a in c), 'ortho', round(S,4))
