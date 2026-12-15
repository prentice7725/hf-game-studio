"""Blender --background --factory-startup --python-exit-code 1 --python desk.py -- OUTPUT_DIR"""
import bpy
import math
import os
import sys
from math import cos, sin, tau
from mathutils import Vector

out = os.path.abspath(sys.argv[sys.argv.index("--") + 1])
os.makedirs(out, exist_ok=True)
if any(os.path.exists(os.path.join(out, f)) for f in ("desk.blend", "desk.glb")):
    raise FileExistsError("Choose an empty output directory")
bpy.ops.wm.read_factory_settings(use_empty=True)

def material(name, rgb, roughness, metal=0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes.get("Principled BSDF")
    p.inputs["Base Color"].default_value = (*rgb, 1)
    p.inputs["Roughness"].default_value = roughness
    p.inputs["Metallic"].default_value = metal
    return m

ivory = material("Celadon", (.68, .78, .69), .18)
blue = material("Indigo", (.014, .085, .14), .22)
gold = material("Mended", (.95, .49, .105), .35, .72)
oak = material("Walnut", (.23, .082, .033), .62)
paper = material("Vellum", (.79, .58, .32), .84)
ink = material("Ink", (.14, .057, .028), .96)
red = material("Wax", (.35, .025, .012), .4)
trace = material("Unfaded", (.115, .038, .018), .75)
# Work in centimetres, then convert meshes and object transforms to metres.
def lathe(name, profile, mat, bands=None):
    n = 96
    verts = [(r*cos(tau*i/n), r*sin(tau*i/n), z) for r,z in profile for i in range(n)]
    faces = []
    for j in range(len(profile)-1):
        for i in range(n):
            a, b = j*n+i, j*n+(i+1)%n
            faces.append((a,b,b+n,a+n))
    faces += [tuple(range(n-1,-1,-1)),tuple(range(len(verts)-n,len(verts)))]
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    for m in (mat, blue, gold):
        mesh.materials.append(m)
    for p in mesh.polygons:
        p.use_smooth = p.index < len(faces)-2
        p.material_index = (bands or {}).get(p.index//n, 0)
    return obj

def line(name, coords, radius, mat):
    curve = bpy.data.curves.new(name, "CURVE")
    curve.dimensions = "3D"
    curve.bevel_depth, curve.bevel_resolution = radius, 3
    curve.use_fill_caps = True
    spline = curve.splines.new("POLY")
    spline.points.add(len(coords)-1)
    for p, v in zip(spline.points, coords):
        p.co = (*v,1)
    obj = bpy.data.objects.new(name,curve)
    bpy.context.collection.objects.link(obj)
    curve.materials.append(mat)
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.convert(target="MESH")
    return obj

def block(name, xyz, size, mat, bevel, angle=0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=xyz)
    obj = bpy.context.object
    obj.name, obj.dimensions = name, size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.rotation_euler.z = angle
    obj.data.materials.append(mat)
    edge = obj.modifiers.new("Worn edge","BEVEL")
    edge.width, edge.segments = bevel, 4
    bpy.ops.object.modifier_apply(modifier=edge.name)
    return obj

for j in range(-3,4):
    block("Board", (0, j*14, -1.55), (130,13.98,3.1), oak, .09)
lathe("ShadowOfTime", [(4.8,.006),(4.8,.016)], trace)
lathe("Saucer", [(3.9,.025),(4.1,.025),(4.2,.22),(6.5,.53),(7.5,.95),(7.9,1.24),
                 (7.88,1.35),(7.79,1.42),(7.65,1.41),(7.4,1.32),(7.32,1.29),
                 (7,1.17),(6.95,1.15),(5,.57),(3.25,.46),(3.12,.52),(3,.45)],ivory,{6:2,9:1,11:1})
outer = [(2.15,.46),(2.4,.46),(2.49,.6),(2.49,.93),(2.6,1.07),(3.04,1.28),
         (3.68,1.91),(4.11,2.76),(4.43,3.8),(4.61,4.9),(4.65,5.3),(4.66,5.42),
         (4.69,5.78),(4.71,5.86),(4.78,6.32),(4.88,6.62),(4.88,6.71)]
inner = [(4.83,6.78),(4.73,6.78),(4.65,6.7),(4.55,6.36),(4.48,5.91),
         (4.46,5.81),(4.42,5.28),(4.37,4.85),(4.2,3.81),(3.89,2.86),(3.42,2.04),(2.84,1.57),(2.1,1.29),(1.1,1.22)]
lathe("Cup", outer+inner, ivory,{2:2,10:1,12:1,13:1,16:2,17:2,18:2,21:1})
handle = []
for i in range(65):
    t = i/64
    handle.append((4.4+2.82*sin(t*math.pi)**.84-.49*t,0,5.25-3.1*t+.81*sin(t*tau)))
line("CupHandle", handle,.335,ivory)
for j in range(26):
    a = j*tau/26
    points = []
    for i in range(25):
        t = tau*i/24
        z = 3.8+.72*cos(t)
        r = 4.44+(z-3.8)*(.31 if z<3.8 else .164)
        u = a+.069*sin(t)*(.8+.35*cos(t))
        points.append((r*cos(u),r*sin(u),z))
    line("CupPetal",points,.037,blue)
def repair(start,end,angle,width):
    points = []
    for i in range(start,end):
        r,z = outer[i]
        a = angle+.045*sin(4*i)+.014*i
        points.append(((r+.025)*cos(a),(r+.025)*sin(a),z))
    line("CupRepair",points,width,gold)
repair(4,17,-1.81,.052)
repair(8,14,-1.8,.031)
# A sealed note next to the cup.
ang=.23
def note(x,y,z):
    return (13+x*cos(ang)-y*sin(ang),6+x*sin(ang)+y*cos(ang),z)
block("Letter",note(0,0,.10),(13,9,.16),paper,.06,ang)
for sign in [-1,1]:
    line("Fold",[note(sign*6.46,4.45,.19),note(0,-.6,.19)],.027,ink)
    line("Fold",[note(sign*6.46,-4.45,.19),note(sign*2.7,1.44,.19)],.02,ink)
seal=lathe("Seal",[(1.24,0),(1.32,.13),(1.23,.28),(.99,.35),(.91,.26)],red)
seal.location=note(0,0,.19)
line("Stamp",[note(.52*sin(tau*i/32),.52*cos(tau*i/32),.48) for i in range(33)],.047,gold)
for obj in bpy.context.scene.objects:
    obj.location *= .01
    for v in obj.data.vertices:
        v.co *= .01
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(out,"desk.blend"))
bpy.ops.export_scene.gltf(filepath=os.path.join(out,"desk.glb"),export_format="GLB",export_yup=True)
