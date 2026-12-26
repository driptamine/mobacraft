"""Render portraits for Mint batch models without existing thumbnails.

Usage: blender -b --python scripts/render-mint-thumbnails.py -- [model-slug ...]
"""

import sys
from pathlib import Path

import bpy
from mathutils import Vector


ROOT = Path(__file__).resolve().parent.parent
MODELS = ROOT / "mint-models" / "batch-05"
OUTPUT = ROOT / "public" / "images" / "mint"
requested = set(sys.argv[sys.argv.index("--") + 1 :]) if "--" in sys.argv else set()


def render(model):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(model))
    meshes = [obj for obj in bpy.context.scene.objects if obj.type == "MESH"]
    if not meshes:
        raise RuntimeError(f"No mesh in {model.name}")

    points = [obj.matrix_world @ Vector(corner) for obj in meshes for corner in obj.bound_box]
    low = Vector(tuple(min(point[axis] for point in points) for axis in range(3)))
    high = Vector(tuple(max(point[axis] for point in points) for axis in range(3)))
    center = (low + high) / 2
    extent = high - low
    size = max(extent.length, 0.1)

    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 24
    scene.render.resolution_x = 320
    scene.render.resolution_y = 180
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "JPEG"
    scene.render.image_settings.quality = 90
    scene.render.film_transparent = False
    scene.world = bpy.data.worlds.new("Thumbnail backdrop")
    scene.world.color = (0.055, 0.075, 0.07)
    scene.world.use_nodes = True
    scene.world.node_tree.nodes.get("Background").inputs[0].default_value = (0.055, 0.075, 0.07, 1)
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "Medium High Contrast"
    scene.view_settings.exposure = 0

    camera_data = bpy.data.cameras.new("Thumbnail camera")
    camera = bpy.data.objects.new("Thumbnail camera", camera_data)
    scene.collection.objects.link(camera)
    scene.camera = camera
    camera.location = center + Vector((0, -2.5 * size, 0.5 * size))
    camera.rotation_euler = (center - camera.location).to_track_quat("-Z", "Y").to_euler()
    camera_data.type = "ORTHO"
    camera_data.ortho_scale = max(extent.z * 1.65, extent.x * 1.05, extent.y * 0.9, size * 0.65)

    for name, position, power, energy in (
        ("Key", (-1.5, -2, 2.5), 1.0, 700),
        ("Fill", (2, -1, 1), 0.8, 450),
    ):
        data = bpy.data.lights.new(name, "AREA")
        obj = bpy.data.objects.new(name, data)
        scene.collection.objects.link(obj)
        obj.location = center + Vector(position) * size
        obj.rotation_euler = (center - obj.location).to_track_quat("-Z", "Y").to_euler()
        data.energy = energy * max(size, 0.5)
        data.shape = "DISK"
        data.size = size * power

    scene.render.filepath = str(OUTPUT / f"{model.stem}.jpg")
    bpy.ops.render.render(write_still=True)
    print(f"THUMBNAIL {model.stem}", flush=True)


OUTPUT.mkdir(parents=True, exist_ok=True)
for path in sorted(MODELS.glob("*.glb")):
    if not requested or path.stem in requested:
        render(path)
