"""Optional source for Studio's empty-project artwork. Blender 5 with its bundled SVG importer.

    blender -b -t 4 --python-exit-code 1 -P tools/studio-camera.py -- /tmp/folio-camera.png
    cwebp -q 92 /tmp/folio-camera.png -o src/studio-ui/camera.webp

Studio serves the finished image directly. It does not run this script.
"""
import bpy as b
import sys
from math import pi, cos, sin
from mathutils import Vector
from pathlib import Path

if not b.app.background or sys.argv[-2:-1] != ['--']:
    raise SystemExit('Run in background mode with -- OUTPUT.png')
b.ops.wm.read_factory_settings(use_empty=True)
scene = b.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = 32
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 5
scene.render.film_transparent = True
scene.render.resolution_x = 960
scene.render.resolution_y = round(scene.render.resolution_x * .84)
scene.render.resolution_percentage = 100
scene.render.image_settings.color_mode = 'RGBA'
scene.render.filepath = sys.argv[-1]
scene.view_settings.view_transform = 'AgX'
scene.view_settings.look = 'AgX - Medium High Contrast'
scene.world = b.data.worlds.new("Softbox")
scene.world.color = (.16,.18,.23)

def mat(name, color, metal, roughness):
    m = b.data.materials.new(name)
    p = m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = (*color,1)
    p.inputs['Metallic'].default_value = metal
    p.inputs['Roughness'].default_value = roughness
    return m

iron = mat('Housing',(.035,.038,.043),.65,.29)
rubber = mat('Rubber',(.008,.009,.012),.08,.52)
amber = mat('Enamel',(.95,.40,.018),.25,.29)
gold = mat('Brass',(.78,.41,.08),.79,.3)
steel = mat('Machined edges',(.31,.33,.36),.9,.29)
chrome = mat('Chrome',(.65,.66,.67),.9,.23)
slate = mat('Reels',(.12,.13,.145),.85,.38)
white = mat('Paint',(.96,.93,.86),0,.46)
red = mat('Tally',(.92,.049,.007),.2,.18)
glass = mat('Coating',(.009,.021,.063),.87,.14)
ruby = mat('Refraction',(.07,.023,.057),.79,.13)

def finish(m, edge=0):
    obj = b.context.object
    obj.data.materials.append(m)
    if edge:
        bevel = obj.modifiers.new('Edge','BEVEL')
        bevel.width, bevel.segments = edge, 4
        bevel.harden_normals = True
        obj.modifiers.new('Normals','WEIGHTED_NORMAL')
    return obj

def box(x,y,z,w,d,h,m,e=.025):
    b.ops.mesh.primitive_cube_add(size=1,location=(x,y,z))
    obj = b.context.object
    for v in obj.data.vertices:
        v.co.x *= w
        v.co.y *= d
        v.co.z *= h
    return finish(m,e)

def disc(x,y,z,r,d,m,axis='y',e=.01):
    rot = {'y':(pi/2,0,0),'x':(0,pi/2,0),'z':(0,0,0)}
    b.ops.mesh.primitive_cylinder_add(vertices=96, radius=r,depth=d,location=(x,y,z),rotation=rot[axis])
    return finish(m,e)

def label(text, x,y,z,size,m):
    b.ops.object.text_add(location=(x,y,z),rotation=(pi/2,0,0))
    obj = b.context.object
    obj.data.body = text
    obj.data.size = size
    obj.data.align_x = 'CENTER'
    obj.data.align_y = 'CENTER'
    obj.data.extrude = .002
    finish(m)

def folio_badge(x,y,z,width):
    # Keep the SVG's fills and fit all of its curves to the plate as one design.
    source = Path(__file__).resolve().parents[1] / 'assets/brand/folio-header.svg'
    b.ops.import_curve.svg(filepath=str(source))
    curves = b.data.collections[source.name].objects
    xs, ys, _ = zip(*(corner for obj in curves for corner in obj.bound_box))
    scale = width / (max(xs) - min(xs))
    center_x, center_y = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
    for obj in curves:
        obj.rotation_euler.x = pi/2
        obj.scale = (scale,)*3
        obj.location = (x - center_x * scale, y, z - center_y * scale)
        obj.data.extrude = .002 / scale

def screw(x,y,z,r=.04):
    disc(x,y,z,r,.02,steel,e=.004)
    box(x,y-.01,z,r*1.4,.01,.009,rubber,0).rotation_euler[1]=.7

# Cast body with a black frame, inset enamel door and a raised nameplate.
box(-.45,0,-.32,3.18,1.46,1.97,iron,.19)
box(-.45,-.706,-.32,2.92,.15,1.77,rubber,.07)
box(-.45,-.756,-.32,2.83,.13,1.69,amber,.068)
box(-.45,0,-1.327,2.52,1.25,.14,rubber,.04)
box(-.47,0,-1.46,1.74,1.08,.16,slate,.03)
for i in range(3):
    box(-.47,0,-1.42-i*.047,1.75,1.09,.015,iron,.003)
box(-.53,0,.687,2.57,1.25,.13,slate,.05)
for x in (-1.73,.84):
    for z in (.38,-1.02):
        screw(x,-.826,z)
for i in range(8):
    box(-1.45+.125*i,-.825,.248,.062,.018,.22,iron,.008)
box(-1.035,-.835,-.32,1.41,.04,.60,iron,.02)
folio_badge(-1.035,-.857,-.255,1.21)
label('1 6   M M',-1.035,-.857,-.51,.095,amber)
for i in range(5):
    box(-1.285,-.82,-.764-i*.056,.72,.026,.022,rubber,.005)
for r,d,m in [(.254,-.831,iron),(.187,-.85,chrome),(.154,-.882,rubber),(.114,-.898,red)]:
    disc(.477,d,.146,r,.05,m)
for r,d,m in [(.39,-.824,rubber),(.33,-.865,steel),(.297,-.886,iron),(.212,-.928,rubber),(.14,-.958,slate)]:
    disc(.16,d,-.606,r,.068,m)
for i in range(24):
    a=i*pi/12
    box(.16+.265*cos(a),-.921,-.606+.265*sin(a),.049,.01,.012,white if i%3==0 else steel,0).rotation_euler[1]=-a
box(.16,-1,-.606,.26,.04,.055,chrome,.016).rotation_euler[1]=-.7

# Twin magazines. Deep circular recesses and a raised frame on each flange.
for x,z in [(-1.331,1.36),(.459,1.36)]:
    disc(x,0,z,.84,.56,rubber)
    for side in (-1,1):
        disc(x,side*.305,z,.881,.068,steel)
        disc(x,side*.344,z,.845,.027,iron)
        disc(x,side*.362,z,.789,.022,slate)
    for i in range(6):
        angle=pi*i/3+.22
        cx,cz=x+.524*cos(angle),z+.524*sin(angle)
        disc(cx,-.377,cz,.221,.017,steel,e=.005)
        disc(cx,-.387,cz,.206,.019,rubber,e=.006)
        disc(cx,-.397,cz,.181,.016,iron,e=.004)
        disc(cx,-.406,cz,.17,.015,rubber,e=.005)
    disc(x,-.399,z,.239,.084,iron)
    disc(x,-.452,z,.173,.04,gold)
    disc(x,-.485,z,.124,.04,chrome)
    screw(x,-.51,z,.068)
    for i in range(19):
        a = pi*i/9.5
        box(x+.813*cos(a),-.367,z+.813*sin(a),.023,.009,.015,steel,0).rotation_euler[1]=-a

# Lens barrel with a knurled focus ring and nested optical coatings.
def lens(x,r,d,m,e=.009):
    return disc(x,0,-.297,r,d,m,'x',e)

for args in [(1.11,.63,.15,steel),(1.235,.54,.136,iron),(1.334,.535,.05,amber),(1.42,.52,.14,slate),
             (1.625,.585,.294,rubber),(1.785,.555,.05,steel),(1.875,.533,.16,iron),(2.034,.61,.174,iron),
             (2.164,.66,.13,rubber),(2.244,.66,.05,steel),(2.27,.617,.03,iron),(2.29,.51,.025,rubber),
             (2.31,.452,.027,slate),(2.32,.437,.035,glass),(2.34,.343,.023,ruby),(2.354,.315,.02,glass),
             (2.361,.235,.015,rubber)]:
    lens(*args)
for i in range(64):
    a=pi*i/32
    box(1.625,.586*cos(a),-.297+.586*sin(a),.248,.028,.024,iron,.005).rotation_euler[0]=a
    if i%2==0:
        box(1.875,.534*cos(a),-.297+.534*sin(a),.075 if i%4 else .117,.01,.015,white if i%4 else amber,0).rotation_euler[0]=a
b.ops.mesh.primitive_uv_sphere_add(segments=96,ring_count=48,radius=.415,location=(2.344,0,-.297))
b.context.object.scale.x=.29
finish(glass)
# Eyepiece and strap fittings
for x,r,d,m in [(-2,.265,.25,slate),(-2.23,.175,.32,rubber),(-2.386,.216,.102,steel),(-2.498,.274,.145,rubber)]:
    disc(x,.27,.17,r,d,m,'x')
for i in range(5):
    box(1.144,-.56,-.595+.14*i,.025,.048,.069,steel,.008)

def point(obj):
    obj.rotation_euler=(Vector((0,0,.32))-obj.location).to_track_quat('-Z','Y').to_euler()
def light(loc,power,size,color):
    b.ops.object.light_add(type='AREA',location=loc)
    light=b.context.object
    light.data.energy=power
    light.data.size=size
    light.data.color=color
    point(light)
light((-3,-5,6),735,4.2,(1,.94,.85))
light((4,1,5),1150,3,(.82,.9,1))
light((-3,2,2),800,3,(1,.74,.43))
light((4,-4,-1),200,3,(.77,.85,1))
light((6,3,.4),130,1.6,(.78,.84,1))
b.ops.object.camera_add(location=(7,-10,3.56))
scene.camera=b.context.object
scene.camera.data.type='ORTHO'
scene.camera.data.ortho_scale=5.39
point(scene.camera)
b.ops.render.render(write_still=True)
