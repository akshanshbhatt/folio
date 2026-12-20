"""A pinned flywheel. Blender draws the bench, Folio directs the close-up."""
import json
import os
from math import cos, pi, sin, tau
from pathlib import Path

import bpy
from mathutils import Vector


timing = {
    "fps": 30, "frames": 150, "motionStart": 0.12, "motion": 2.8,
    "actions": [{"id": "read-zero", "start": 3.3, "end": 3.75}],
}
if "FOLIO_CUES_FILE" in os.environ:
    timing = json.loads(Path(os.environ["FOLIO_CUES_FILE"]).read_text())

scene = bpy.context.scene
bpy.ops.object.select_all(action="SELECT")
bpy.ops.object.delete(use_global=False)
scene.render.fps = timing["fps"]
scene.frame_start, scene.frame_end = 1, timing["frames"]
scene.render.resolution_x, scene.render.resolution_y = 1000, 820
scene.render.resolution_percentage = 100
scene.render.engine = "BLENDER_WORKBENCH"
scene.view_settings.view_transform = "Standard"
scene.world.color = (0.922, 0.922, 0.922)
scene.display.render_aa = "16"
shade = scene.display.shading
shade.light, shade.studio_light = "STUDIO", "studio.sl"
shade.use_world_space_lighting, shade.studiolight_rotate_z = True, -0.74
shade.show_shadows, shade.shadow_intensity = True, 0.26
scene.display.light_direction = (0.4, 0.7, -0.8)
shade.color_type = "MATERIAL"
shade.show_cavity, shade.cavity_type = True, "BOTH"
scene.display.matcap_ssao_distance = 12


def finish(name, color, metal=0, roughness=0.5):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = (*color, 1)
    mat.metallic = metal
    mat.roughness = roughness
    return mat


rubber = finish("Tyre", (0.013, 0.023, 0.029), 0, 0.85)
ink = finish("Slate", (0.024, 0.069, 0.082))
paint = finish("Enamel", (0.008, 0.36, 0.34), 0.22, 0.34)
steel = finish("Steel", (0.46, 0.6, 0.64), 0.45, 0.31)
brass = finish("Brass", (0.93, 0.45, 0.095), 0.45, 0.34)
chalk = finish("Contact", (1.8, 0.065, 0.007), 0, 0.7)
white = finish("Porcelain", (0.92, 0.95, 0.94))


def part(name, material=None, parent=None, edge=0):
    obj = bpy.context.object
    obj.name, obj.parent = name, parent
    if material:
        obj.data.materials.append(material)
    if edge:
        bevel = obj.modifiers.new("Roundover", "BEVEL")
        bevel.width, bevel.segments = edge, 3
        obj.modifiers.new("Face normals", "WEIGHTED_NORMAL")
    return obj


def block(name, size, at, material, edge=0, parent=None):
    bpy.ops.mesh.primitive_cube_add(size=1, location=at)
    bpy.context.object.dimensions = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return part(name, material, parent, edge)


def disk(name, radius, depth, at, material, parent=None, sides=64, edge=1):
    bpy.ops.mesh.primitive_cylinder_add(vertices=sides, radius=radius, depth=depth,
                                       location=at, rotation=(pi / 2, 0, 0))
    return part(name, material, parent, edge)


# The hub is the origin. Everything on the wheel turns around its Y axis.
bpy.ops.object.empty_add()
wheel = part("Flywheel")


def ring(name, radius, thickness, y, material):
    bpy.ops.mesh.primitive_torus_add(major_radius=radius, minor_radius=thickness,
                                    major_segments=144, minor_segments=24,
                                    location=(0, y, 0), rotation=(pi / 2, 0, 0))
    bpy.ops.object.shade_smooth()
    part(name, material, wheel)


ring("Running surface", 151, 23, 0, rubber)
ring("Sidewall bead", 153, 2, -22, steel)
ring("Tyre seat", 131, 12, 0, paint)
ring("Bright rim", 133, 6, -11, brass)
for i in range(8):
    a = tau * i / 8
    x, z = sin(a), cos(a)
    spoke = block("Spoke", (19, 22, 104), (x * 78, 0, z * 78), paint, 5, wheel)
    spoke.rotation_euler.y = a
    disk("Stud", 4, 4, (x * 34, -29, z * 34), steel, wheel, sides=6)

disk("Hub", 46, 54, (0, 0, 0), paint, wheel, edge=5)
disk("Bearing", 25, 68, (0, 0, 0), brass, wheel, edge=3)
disk("Chalk border", 18, 5, (0, -23, -156), white, wheel)
disk("Chalk", 15, 4, (0, -26, -156), chalk, wheel)
disk("Fixed axle", 16, 124, (0, 20, 0), ink)
disk("Cap nut", 19, 13, (0, -44, 0), steel, sides=6, edge=2)
disk("Socket", 8, 2, (0, -51, 0), rubber, sides=6, edge=0)

# Overhead support and measuring bed are stationary.
block("Hanger", (48, 27, 224), (0, 62, 103), ink, 5)
block("Mount", (182, 87, 32), (0, 34, 223), paint, 6)
for x in [-67, 67]:
    disk("Fastener", 8, 5, (x, -10, 223), brass, sides=6)
block("Bed", (724, 132, 16), (0, 0, -182), steel, 4)
block("Rail", (702, 115, 8), (0, 0, -193), ink, 2)
for i in range(-17, 18):
    block("Graduation", (2, 23 if i % 5 else 40, 1), (20 * i, -41, -174), ink)
block("Print", (26, 110, 2), (0, -12, -174), chalk, 0.7)

# Frame the contact at (500, 514) in the 1000 × 820 drawing area.
target = Vector((0, -26, -69))
eye = Vector((0.42, -1, 0.15))
bpy.ops.object.camera_add(location=target + 1100 * eye)
camera = scene.camera = bpy.context.object
camera.rotation_euler = (-eye).to_track_quat("-Z", "Y").to_euler()
camera.data.type, camera.data.ortho_scale = "ORTHO", 1000
camera.data.clip_end = 2500

# The dimension lives in camera space. Animate its reveal from the contact.
bpy.ops.object.empty_add(location=(0, -144, -500))
measure = part("Dimension", parent=camera)
for side in (-1, 1):
    block("Witness", (98, 5, 3), (side * 75, -8, 0), paint, 1, measure)
    bpy.ops.mesh.primitive_cone_add(vertices=32, radius1=11, depth=24,
                                    location=(side * 18, -8, 0), rotation=(0, -side * pi / 2, 0))
    part("Arrow", paint, measure)
block("Distance", (5, 31, 2), (0, -7, 0), chalk, 1, measure)
bpy.ops.object.text_add(location=(0, -58, 0))
label = part("Reading", ink, measure).data
label.body, label.size, label.offset = "0 cm", 68, 1.25
label.align_x, label.align_y = "CENTER", "CENTER"


def smooth(t, start, end):
    p = min(1, max(0, (t - start) / (end - start))) if end > start else int(t >= start)
    return p * p * (3 - 2 * p)


start = timing.get("motionStart", 0.12)
stop = start + timing.get("motion", 2.8)
cue = next((a for a in timing["actions"] if a["id"] == "read-zero"), None)
for frame in range(scene.frame_start, scene.frame_end + 1):
    t = (frame - scene.frame_start) / scene.render.fps
    wheel.rotation_euler.y = tau * smooth(t, start, stop)
    wheel.keyframe_insert("rotation_euler", index=1, frame=frame)
    amount = smooth(t, cue["start"], cue["end"]) if cue and t >= stop else 0
    measure.scale = (amount, amount, amount)
    measure.keyframe_insert("scale", frame=frame)
