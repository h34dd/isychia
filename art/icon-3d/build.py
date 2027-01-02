"""Builds the 3D Ησυχία icon: .blend, .glb and two renders, next to this file.

Run:  pip install bpy && python build.py [samples] [size in pixels]
 or:  blender -b -P build.py
"""
import math, sys
from pathlib import Path
import bpy, bmesh
from mathutils import Vector

OUT = Path(__file__).resolve().parent
SAMPLES = int(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1].isdigit() else 40
SIZE = int(sys.argv[2]) if len(sys.argv) > 2 and sys.argv[2].isdigit() else 1024
# x, top, height in the pixels of the original flat 512 px icon; every bar is 56 wide and stands on y=384
BARS = [(112, 128, 256), (192, 208, 176), (272, 296, 88), (352, 360, 24)]
WIDTH, TILE_DEPTH, BAR_DEPTH = .56, .62, .62

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def material(name, hex_, roughness, coat):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    lin = [(c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4)
           for c in (int(hex_[i:i + 2], 16) / 255 for i in (0, 2, 4))]
    b = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    b.inputs['Base Color'].default_value = (*lin, 1)
    b.inputs['Roughness'].default_value = roughness
    b.inputs['Coat Weight'].default_value = coat
    b.inputs['Coat Roughness'].default_value = .2
    m.diffuse_color = (*lin, 1)
    return m


def slab(name, outline, back, front, bevel, mat):
    """Extrudes an XZ outline towards the viewer (-Y) and rounds its edges."""
    bm = bmesh.new()
    face = bm.faces.new([bm.verts.new((x, back, z)) for x, z in outline])
    new = bmesh.ops.extrude_face_region(bm, geom=[face])['geom']
    bmesh.ops.translate(bm, vec=(0, front - back, 0),
                        verts=[v for v in new if isinstance(v, bmesh.types.BMVert)])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for f in bm.faces:
        f.smooth = True
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    ob = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(ob)
    mesh.materials.append(mat)
    mod = ob.modifiers.new('Soft edges', 'BEVEL')
    mod.width, mod.segments, mod.limit_method = bevel, 6, 'ANGLE'
    mod.angle_limit, mod.harden_normals = math.radians(40), True
    return ob


def rounded_square(half, r, steps=20):
    return [(cx * (half - r) + r * math.cos(a), cz * (half - r) + r * math.sin(a))
            for q, (cx, cz) in enumerate([(1, 1), (-1, 1), (-1, -1), (1, -1)])
            for a in (math.pi / 2 * (q + i / steps) for i in range(steps + 1))]


sea = material('Aegean blue', '06415f', .5, .08)
next(n for n in sea.node_tree.nodes if n.type == 'BSDF_PRINCIPLED').inputs['Specular IOR Level'].default_value = .2
pale = material('Pale', 'd3e8ef', .4, .12)
terracotta = material('Terracotta', 'e8714a', .4, .12)
tile = slab('Tile', rounded_square(2.56, 1.0), TILE_DEPTH, 0, .11, sea)
bars = []
for i, (x, top, h) in enumerate(BARS, 1):
    x0, z1 = (x - 256) / 100, (256 - top) / 100
    z0 = z1 - h / 100
    bars.append(slab(f'Bar {i}', [(x0, z0), (x0 + WIDTH, z0), (x0 + WIDTH, z1), (x0, z1)],
                     .02, -BAR_DEPTH, .045, terracotta if i == len(BARS) else pale))
# Endless backing, used only by the full-bleed app icon
wall = slab('Wall', [(-9, -9), (9, -9), (9, 9), (-9, 9)], .3, 0, .01, sea)


def look_at(ob, target):
    ob.rotation_euler = (Vector(target) - ob.location).to_track_quat('-Z', 'Y').to_euler()


def light(name, loc, size, power):
    d = bpy.data.lights.new(name, 'AREA')
    d.shape, d.size, d.energy = 'DISK', size, power
    o = bpy.data.objects.new(name, d)
    o.location = loc
    look_at(o, (0, 0, 0))
    scene.collection.objects.link(o)


light('Key', (-7, -11, 10), 4.5, 1500)
light('Fill', (7, -6, 1), 6, 170)
light('Rim', (3, 3, 7), 4, 200)
world = scene.world = bpy.data.worlds.new('World')
world.use_nodes = True
bg = next(n for n in world.node_tree.nodes if n.type == 'BACKGROUND')
bg.inputs['Color'].default_value = (1, 1, 1, 1)
bg.inputs['Strength'].default_value = .36


def camera(name, loc, target, **kw):
    d = bpy.data.cameras.new(name)
    for k, v in kw.items():
        setattr(d, k, v)
    o = bpy.data.objects.new(name, d)
    o.location = loc
    look_at(o, target)
    scene.collection.objects.link(o)
    return o


tile_cam = camera('Tile view', (8.5, -13.5, 6.5), (0, 0, -.02), lens=100)
icon_cam = camera('App icon view', (4.2, -14, 4.2), (.04, -.3, 0), type='ORTHO', ortho_scale=5.12)

scene.render.engine = 'CYCLES'
scene.cycles.samples = SAMPLES
scene.cycles.use_denoising = True
scene.view_settings.view_transform = 'Standard'  # keep the brand colours
scene.view_settings.exposure = .3
scene.render.resolution_x = scene.render.resolution_y = SIZE
scene.render.image_settings.file_format = 'PNG'


def render(name, cam, full_bleed):
    wall.hide_render, tile.hide_render = not full_bleed, full_bleed
    scene.render.film_transparent = not full_bleed
    scene.render.image_settings.color_mode = 'RGB' if full_bleed else 'RGBA'
    scene.camera = cam
    scene.render.filepath = str(OUT / name)
    bpy.ops.render.render(write_still=True)


render('app-icon.png', icon_cam, True)
render('tile.png', tile_cam, False)

wall.hide_viewport = True
scene.render.filepath = '//render.png'
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=str(OUT / 'isychia-icon.blend'), compress=True)
for o in scene.objects:
    o.select_set(False)
for o in [tile, *bars]:
    o.select_set(True)
bpy.ops.export_scene.gltf(filepath=str(OUT / 'isychia-icon.glb'), export_format='GLB',
                          use_selection=True, export_apply=True)
