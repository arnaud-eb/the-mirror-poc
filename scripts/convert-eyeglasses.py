"""Eye_Glasses.blend (TurboSquid model 2392960, Standard licence) -> GLB for The Mirror.

The model is licensed: its files and the GLB stay out of git (public/models/licensed/ is ignored).
Usage, after unzipping Eye_Glasses.zip into its own folder:
  /Applications/Blender.app/Contents/MacOS/Blender -b <folder>/Eye_Glasses.blend \
    --python scripts/convert-eyeglasses.py -- public/models/licensed/eyeglasses.glb

Output axes (after glTF's Z-up -> Y-up): +X width (wearer's left), +Y up, +Z out of the face; metres.
Nodes: Front, Lenses, Temple_L, Temple_R. Each temple's origin is its hinge pivot, so it can splay."""
import bpy, sys, math
from mathutils import Vector, Matrix
out = sys.argv[sys.argv.index('--') + 1]

def bbox(o):
    pts = [o.matrix_world @ Vector(c) for c in o.bound_box]
    return Vector([min(p[i] for p in pts) for i in range(3)]), Vector([max(p[i] for p in pts) for i in range(3)])

frame, glass = bpy.data.objects['Frame'], bpy.data.objects['Glass']
for o in (frame, glass):
    o.parent = None
    for m in o.modifiers:
        if m.type == 'SUBSURF': m.levels = 1
    bpy.context.view_layer.objects.active = o
    for m in list(o.modifiers): bpy.ops.object.modifier_apply(modifier=m.name)

# Split the frame into loose parts, then regroup: temple = anything behind the front or on the outer temple plane.
bpy.ops.object.select_all(action='DESELECT'); frame.select_set(True); bpy.context.view_layer.objects.active = frame
bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.separate(type='LOOSE'); bpy.ops.object.mode_set(mode='OBJECT')
parts = [o for o in bpy.data.objects if o.type == 'MESH' and o.name.startswith('Frame')]
main = max(parts, key=lambda o: len(o.data.vertices))
fmn, fmx = bbox(main); cy = (fmn.y + fmx.y) / 2; half = (fmx.y - fmn.y) / 2
groups = {'Front': [], 'Temple_A': [], 'Temple_B': []}
for o in parts:
    mn, mx = bbox(o); c = (mn + mx) / 2
    temple = c.x < 0.012 or abs(c.y - cy) > half - 0.0005
    groups['Front' if not temple else ('Temple_A' if c.y > cy else 'Temple_B')].append(o)

def join(objs, name):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join(); o = bpy.context.view_layer.objects.active; o.name = o.data.name = name
    return o
front = join(groups['Front'], 'Front')
temples = {k: join(v, k) for k, v in groups.items() if k != 'Front'}
glass.name = glass.data.name = 'Lenses'

# Reorient: rotate -90 deg about Z (front +X -> -Y, width +Y -> +X), centre on the front's width and height,
# put the front's back face at depth 0. glTF export then maps Blender -Y -> +Z (towards the viewer).
fmn, fmx = bbox(front)
shift = Vector((-(fmn.x), -cy, -(fmn.z + fmx.z) / 2))  # before rotation: x = depth (back of front -> 0)
R = Matrix.Rotation(-math.pi / 2, 4, 'Z') @ Matrix.Translation(shift)
for o in [front, glass, *temples.values()]:
    o.data.transform(R @ o.matrix_world); o.matrix_world = Matrix.Identity(4)

# Temple origins at the hinge: the centre of their front-most end.
for k, o in temples.items():
    # Front-most = most negative Blender Y (it becomes +Z, towards the viewer, in the GLB).
    front_y = min(v.co.y for v in o.data.vertices)
    near = [v.co for v in o.data.vertices if v.co.y < front_y + 0.004]
    pivot = sum(near, Vector()) / len(near)
    o.data.transform(Matrix.Translation(-pivot)); o.location = pivot
    o.name = o.data.name = 'Temple_L' if pivot.x > 0 else 'Temple_R'
    print('TEMPLE', o.name, 'pivot mm', [round(c * 1000, 1) for c in pivot])

# Smaller textures for the web: 2048 frame, 1024 glass.
for img in bpy.data.images:
    if img.size[0] > 0:
        s = 2048 if img.name.startswith('Frame') else 1024
        if img.size[0] > s: img.scale(s, s)
        print('IMG', img.name, tuple(img.size))

for o in bpy.data.objects:
    if o.type == 'MESH':
        mn, mx = bbox(o); print('NODE', o.name, len(o.data.polygons), 'polys', [round(v*1000,1) for v in mn], [round(v*1000,1) for v in mx])
bpy.ops.object.select_all(action='DESELECT')
for o in [front, glass, *temples.values()]: o.select_set(True)
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', use_selection=True, export_apply=True,
                          export_image_format='AUTO', export_yup=True)
