"""Rig and bake the Mint Demon Lord in Blender 3.6.

Run from the repository root with blender -b --factory-startup --python-exit-code 1
--python scripts/rig-mint-demon.py. The input GLB stays alongside the rigged folder.
"""
from math import pi, sin, cos, sqrt
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Quaternion, Vector

ROOT = Path(__file__).resolve().parents[1]
BATCH = ROOT / "mint-models" / "batch-01"
STEM = "anime-demon-lord-character"
OUTPUT = BATCH / "rigged"
DONOR = ROOT / "batches" / "5" / "final" / "invoker-combined.glb"
V = Vector

# Positions are measured on the imported Mint mesh (Blender Z up, front -Y).
BONES = {}
SOURCE = {}


def bone(name, parent, start, end, donor=None):
    BONES[name] = (parent, V(start), V(end))
    if donor:
        SOURCE[name] = donor


bone("pelvis", None, (0, -.035, .012), (0, -.03, .14), "root_0")
bone("spine", "pelvis", (0, -.03, .14), (0, -.04, .32), "Spine_0")
bone("chest", "spine", (0, -.04, .32), (0, -.055, .52), "Spine_1")
bone("neck", "chest", (0, -.055, .52), (0, -.073, .66), "Head_0")
bone("head", "neck", (0, -.073, .66), (0, -.075, .84), "Head_1")
bone("cape", "chest", (0, .102, .48), (0, .17, -.02))
bone("cape_tip", "cape", (0, .17, -.02), (0, .31, -.78))
bone("hair", "chest", (0, .035, .645), (0, .32, .40))
for side, sign in (("L", 1), ("R", -1)):
    def p(x, y, z):
        return (sign*x, y, z)
    shoulder = p(.155, -.065, .52)
    elbow = p(.267, -.089, .335)
    wrist = p(.372, -.114, .146)
    fist = p(.407, -.141, .083)
    hip = p(.096, -.041, .018)
    knee = p(.126, -.064, -.444)
    ankle = p(.189, -.014, -.854)
    ball = p(.201, -.127, -.915)
    for name, parent, a, b, source in (
        ("collar", "chest", p(.025,-.05,.50), shoulder, "clavicle"),
        ("arm", "collar."+side, shoulder, elbow, "bicep"),
        ("forearm", "arm."+side, elbow, wrist, "elbow"),
        ("hand", "forearm."+side, wrist, fist, "wrist"),
        ("thigh", "pelvis", hip, knee, "thigh"),
        ("shin", "thigh."+side, knee, ankle, "knee"),
        ("foot", "shin."+side, ankle, ball, "ankle"),
        ("toe", "foot."+side, ball, p(.21,-.194,-.924), "toeBase"),
        ("skirt", "pelvis", hip, p(.192,-.038,-.365), None),
    ):
        bone(name+"."+side, parent, a, b, source+"_"+side if source else None)


def smooth(lo, hi, x):
    t = min(1., max(0., (x-lo)/(hi-lo)))
    return t*t*(3-2*t)


def mix(a, b, t):
    weights = {k: v*(1-t) for k, v in a.items()}
    for k, v in b.items():
        weights[k] = weights.get(k, 0.) + v*t
    return weights


def one(name):
    return {name: 1.}


def weights_for(point, is_cape, is_panel):
    x, y, z = point
    if is_cape:
        return mix(one("cape_tip"), one("cape"), smooth(-.08,.31,z))
    side = "L" if x >= 0 else "R"
    lateral = abs(x)
    if z < .14:
        knee = smooth(-.535,-.357,z)
        boot = smooth(-.889,-.79,z)
        leg = mix(one("foot."+side), one("shin."+side), boot)
        leg = mix(leg, one("thigh."+side), knee)
        if is_panel:
            leg = one("skirt."+side)
        belt = smooth(-.24,.048,z)
        inner_hip = (1-smooth(.004,.085,lateral))*smooth(-.19,.015,z)
        lower = mix(leg, one("pelvis"), max(belt, inner_hip))
        # Both thighs influence the joined crotch seam. Fade out below
        # the seam where the two legs are separate surfaces.
        seam = .5*(1-smooth(0,.04,lateral))*smooth(-.09,-.015,z)
        if seam:
            other = "R" if side == "L" else "L"
            mirrored = {name[:-1]+other if name.endswith("."+side) else name: value
                        for name,value in lower.items()}
            lower = mix(lower, mirrored, seam)
        if z < .08:
            return lower
    spine = mix(one("pelvis"), one("spine"), smooth(.10,.24,z))
    torso = mix(spine, one("chest"), smooth(.24,.43,z))
    neck = mix(torso, one("neck"), smooth(.53,.63,z)*(1-smooth(.09,.17,lateral)))
    body = mix(neck, one("head"), smooth(.57,.72,z)*(1-smooth(.10,.19,lateral)))
    if z > .70:
        body = mix(body, one("head"), smooth(.70,.78,z))
    cape = smooth(.085,.16,y)*(1-smooth(.48,.63,z))
    body = mix(body, mix(one("cape_tip"), one("cape"), smooth(.085,.31,z)), cape)
    body = mix(body, one("hair"), smooth(.18,.28,y)*smooth(.19,.34,z))
    return mix(lower, body, smooth(.08,.14,z)) if z < .14 else body


def parts_below(neighbors, height):
    remaining = {point for point in neighbors if point[2] < height}
    parts = []
    while remaining:
        stack = [remaining.pop()]
        component = {stack[0]}
        while stack:
            adjacent = neighbors[stack.pop()] & remaining
            remaining.difference_update(adjacent)
            component.update(adjacent)
            stack.extend(adjacent)
        parts.append(component)
    return parts


def mesh_binding(mesh):
    # GLB splits vertices along UV seams. Weld only the weight graph so the
    # original triangles and UVs are preserved.
    points = [tuple(round(value,5) for value in v.co) for v in mesh.data.vertices]
    neighbors = {point:set() for point in points}
    for edge in mesh.data.edges:
        a,b = (points[i] for i in edge.vertices)
        if a != b:
            neighbors[a].add(b)
            neighbors[b].add(a)

    # Below the belt there is a separate connected cape and, a little
    # lower, two separate front panels. Depth alone overlaps the thighs.
    cape, = (part for part in parts_below(neighbors,.37)
             if len(part)>400 and min(p[0] for p in part)<-.37 and max(p[0] for p in part)>.37)
    panels = [part for part in parts_below(neighbors,-.15)
              if 70 < len(part) < 350 and min(p[2] for p in part)>-.55]
    if len(panels) != 2:
        raise ValueError("Expected both split front armor panels in the Mint mesh")
    panels = set.union(*panels)
    weights = {p:weights_for(p,p in cape,p in panels) for p in neighbors}
    # Relax the body weights along the actual surface near the groin, belt
    # and armor attachments. The free cape and plates keep their own weights.
    hip_surface = {p for p in neighbors if -.53 < p[2] < .16 and p not in cape and p not in panels}
    for _ in range(7):
        relaxed = {}
        for point in hip_surface:
            adjacent = neighbors[point]
            if not adjacent:
                continue
            local = {name:value*.46 for name,value in weights[point].items()}
            share = .54/len(adjacent)
            for peer in adjacent:
                for name,value in weights[peer].items():
                    local[name] = local.get(name,0.)+value*share
            relaxed[point] = local
        weights.update(relaxed)
    return [weights[p] for p in points]


def make_rig(name, joints, ground=0.):
    data = bpy.data.armatures.new(name)
    rig = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="EDIT")
    for name, (parent, head, tail) in joints.items():
        b = data.edit_bones.new(name)
        b.head = head + V((0,0,ground))
        b.tail = tail + V((0,0,ground))
        if parent:
            b.parent = data.edit_bones[parent]
    bpy.ops.object.mode_set(mode="OBJECT")
    rig.show_in_front = True
    return rig


def separate_crossed_arms(mesh):
    # The original forearms share triangles with one another and the chest.
    # Remove the fused patch while keeping the original sculpted pauldrons.
    edit = bmesh.new()
    edit.from_mesh(mesh.data)
    cut = []
    for vert in edit.verts:
        x, y, z = vert.co
        lateral = abs(x)
        threshold = -.205 + .135*smooth(.075,.195,lateral)
        top = .455 + .012*smooth(.17,.26,lateral)
        if .284 < z < top and y < threshold:
            cut.append(vert)
    bmesh.ops.delete(edit, geom=cut, context="VERTS")
    edit.to_mesh(mesh.data)
    edit.free()


def armor_material(name, color, metallic=.34):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = (*color,1)
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = mat.diffuse_color
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = .39
    return mat


ARMOR = {}


def armor_shell(name, head, tail, rings, weight, ground, facets=10, front=V((0,-1,0))):
    """Build a beveled armor piece with a configurable cross section."""
    axis = (tail-head).normalized()
    forward = (front-axis*axis.dot(front)).normalized()
    right = axis.cross(forward)
    verts = []
    faces = []
    materials = []
    for t, width, depth, material in rings:
        center = head.lerp(tail,t)+V((0,0,ground))
        for i in range(facets):
            angle = (i+.5)*2*pi/facets
            verts.append(center+right*(width*sin(angle))+forward*(depth*cos(angle)))
    faces.append(tuple(range(facets)))
    materials.append(rings[0][3])
    for i, (_,_,_,material) in enumerate(rings[:-1]):
        a, b = i*facets, (i+1)*facets
        for j in range(facets):
            k = (j+1)%facets
            faces.append((a+j,b+j,b+k,a+k))
            materials.append(material)
    end = (len(rings)-1)*facets
    faces.append(tuple(end+i for i in reversed(range(facets))))
    materials.append(rings[-1][3])
    data = bpy.data.meshes.new(name)
    data.from_pydata(verts,[],faces)
    obj = bpy.data.objects.new(name,data)
    bpy.context.collection.objects.link(obj)
    for mat in ARMOR.values():
        data.materials.append(mat)
    indices = {name:i for i,name in enumerate(ARMOR)}
    for poly, mat in zip(data.polygons, materials):
        poly.material_index = indices[mat]
        poly.use_smooth = len(poly.vertices)==4
    edit = bmesh.new()
    edit.from_mesh(data)
    bmesh.ops.recalc_face_normals(edit, faces=list(edit.faces))
    edit.to_mesh(data)
    edit.free()
    obj.vertex_groups.new(name=weight).add(list(range(len(verts))),1,"REPLACE")
    return obj


def rebuild_open_arms(ground):
    ARMOR.update(
        steel=armor_material("Demon armor | graphite",(.035,.043,.055)),
        edge=armor_material("Demon armor | bevel",(.082,.090,.112),.48),
        crimson=armor_material("Demon armor | oxblood",(.145,.015,.021),.15),
        leather=armor_material("Demon armor | undersuit",(.023,.023,.027),.03),
    )
    pieces = [
        armor_shell("Chest repair", V((0,-.093,.231)), V((0,-.075,.494)), [
            (0,.101,.114,"leather"),(.14,.104,.131,"steel"),
            (.28,.117,.147,"edge"),(.35,.125,.147,"steel"),
            (.68,.169,.128,"edge"),
            (.9,.141,.114,"steel"),(1,.092,.095,"steel")], "chest", ground, 14),
    ]
    for side, sign in (("L",1),("R",-1)):
        arm, fore, hand = (n+"."+side for n in ("arm","forearm","hand"))
        _, shoulder, elbow = BONES[arm]
        _, _, wrist = BONES[fore]
        _, _, knuckle = BONES[hand]
        pieces.extend([
            armor_shell("Upper sleeve "+side,shoulder,elbow,[
                (-.17,.071,.062,"steel"),(.13,.091,.078,"steel"),
                (.4,.077,.069,"crimson"),(.47,.074,.065,"edge"),
                (.56,.065,.059,"steel"),(.8,.055,.054,"leather"),
                (1.18,.047,.048,"leather")], arm,ground),
            armor_shell("Vambrace "+side,elbow,wrist,[
                (-.15,.046,.047,"leather"),(.07,.060,.055,"steel"),
                (.23,.074,.061,"edge"),(.32,.072,.058,"steel"),
                (.76,.052,.048,"edge"),(.85,.052,.047,"crimson"),
                (.94,.047,.043,"steel"),(1.04,.038,.036,"leather")], fore,ground),
            armor_shell("Gauntlet fist "+side,wrist,knuckle,[
                (-.1,.036,.035,"leather"),(.21,.045,.041,"steel"),
                (.56,.054,.043,"edge"),(.79,.052,.039,"steel"),
                (1.08,.039,.031,"leather")], hand,ground),
        ])
        thumb = wrist.lerp(knuckle,.45)+V((-sign*.04,-.019,-.005))
        pieces.append(armor_shell("Gauntlet thumb "+side,thumb,thumb+V((sign*.008,-.010,-.038)),[
            (0,.022,.025,"steel"),(.71,.021,.022,"edge"),(1,.015,.015,"leather")
        ], hand,ground,8))
    return pieces


def rig_mesh(mesh):
    separate_crossed_arms(mesh)
    ground = -min(v.co.z for v in mesh.data.vertices)
    groups = {name: mesh.vertex_groups.new(name=name) for name in BONES}
    binding = mesh_binding(mesh)
    for vert, joint_weights in zip(mesh.data.vertices,binding):
        weights = sorted(joint_weights.items(), key=lambda kv: -kv[1])[:4]
        total = sum(w for _, w in weights if w > .0001)
        for name, w in weights:
            if w > .0001:
                groups[name].add([vert.index], w/total, "REPLACE")
        vert.co.z += ground
    mesh.data.update()

    pieces = rebuild_open_arms(ground)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in [mesh,*pieces]:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = mesh
    bpy.ops.object.join()
    rig = make_rig("Anime Demon Lord", BONES, ground)
    mesh.name = "Demon Lord Armor"
    mesh.parent = rig
    mod = mesh.modifiers.new("Skin", "ARMATURE")
    mod.object = rig
    return rig


def track_reference(donor):
    """Reference rotations in armature space and the relevant source actions."""
    rest = {b.name: b.matrix_local.to_quaternion() for b in donor.data.bones}
    selected = {
        "idle": "ti6_loadout_idle",
        "run": "run_anim",
        "attack": "divine_sorrow_attack",
        "attack_alt": "tornado",
        "cast": "deafening_blast",
    }
    actions = {t.name: t.strips[0].action for t in donor.animation_data.nla_tracks}
    donor.animation_data.use_nla = False
    return rest, {name: actions[key] for name,key in selected.items()}


def sole_vertices(mesh, inverse_bind):
    samples = []
    for vert in mesh.data.vertices:
        if vert.co.z > .135:
            continue
        weights = [(mesh.vertex_groups[g.group].name,g.weight) for g in vert.groups]
        samples.append([(bone, inverse_bind[bone] @ vert.co, weight)
                        for bone,weight in weights])
    return samples


def aim_bone(old, head, before, after):
    swing = before.rotation_difference(after)
    result = (swing @ old.to_quaternion()).to_matrix().to_4x4()
    result.translation = head
    return result


def plant_legs(posed, inverse_bind, height_delta):
    pelvis_delta = posed["pelvis"] @ inverse_bind["pelvis"]
    for side in ("L", "R"):
        thigh, shin, foot, toe, skirt = (part+"."+side
                                       for part in ("thigh","shin","foot","toe","skirt"))
        hip, knee, ankle = (posed[name].translation.copy() for name in (thigh,shin,foot))
        upper, lower = knee-hip, ankle-knee
        target = ankle+V((0,0,height_delta))
        ray = target-hip
        direction = ray.normalized()
        upper_length, lower_length = upper.length, lower.length
        distance = min(ray.length, upper_length+lower_length-.00001)
        along = (distance*distance+upper_length**2-lower_length**2)/(2*distance)
        bend = (upper-direction*upper.dot(direction)).normalized()
        new_knee = hip+direction*along+bend*sqrt(max(0.,upper_length**2-along**2))
        new_ankle = hip+direction*distance
        shift = new_ankle-ankle
        posed[thigh] = aim_bone(posed[thigh],hip,upper,new_knee-hip)
        posed[shin] = aim_bone(posed[shin],new_knee,lower,new_ankle-new_knee)
        posed[foot].translation = new_ankle
        posed[toe].translation += shift

        # The panel pivots at the same point as the thigh. The belt weights
        # transition to the pelvis above it, so the panel stays attached.
        thigh_motion = pelvis_delta.inverted() @ posed[thigh] @ inverse_bind[thigh]
        skirt_rest = inverse_bind[skirt].inverted().to_quaternion()
        follow = Quaternion().slerp(thigh_motion.to_quaternion(),.86)
        posed[skirt] = (pelvis_delta.to_quaternion() @ follow @ skirt_rest).to_matrix().to_4x4()
        posed[skirt].translation = hip


def pelvis_heights(frames):
    raw = [height for _,height in frames]
    group = raw[:-1]
    center = sum(group)/len(group)
    heights = []
    for index in range(len(raw)):
        window = [group[(index+k)%len(group)]
                  for k in range(-2,3)]
        average = sum(value*weight for value,weight in zip(window,(1,2,3,2,1)))/9
        heights.append(center+.48*(average-center))
    return heights


def bake_action(rig, donor, source_rest, action, name, soles, inverse_bind):
    scene = bpy.context.scene
    donor.animation_data.action = action
    animation = rig.animation_data_create()
    output = bpy.data.actions.new(name)
    animation.action = output
    first, last = action.frame_range
    count = max(2, round(last-first))
    neutral = Quaternion()
    source_pelvis = SOURCE["pelvis"]
    root_ref = donor.data.bones[source_pelvis].head_local.copy()
    frames = []
    for i in range(count+1):
        frame = first+(last-first)*i/count
        scene.frame_set(int(frame), subframe=frame-int(frame))
        phase = i/count
        posed = {}
        if name == "run":
            # Invoker counter-rotates his torso sharply. Share that turn
            # across the Mint pelvis and rib cage instead of the belt seam.
            hips = donor.pose.bones[source_pelvis].matrix.to_quaternion() @ source_rest[source_pelvis].inverted()
            chest_source = SOURCE["chest"]
            ribs = donor.pose.bones[chest_source].matrix.to_quaternion() @ source_rest[chest_source].inverted()
            running_pelvis = hips.slerp(ribs,.40)
        for b in rig.pose.bones:
            rest = b.bone.matrix_local.to_quaternion()
            basis = rest
            head = b.bone.head_local.copy()
            if b.parent:
                parent_transform = posed[b.parent.name] @ inverse_bind[b.parent.name]
                basis = parent_transform.to_quaternion() @ rest
                head = parent_transform @ head
            if b.name in SOURCE:
                source = SOURCE[b.name]
                pose = donor.pose.bones[source].matrix.to_quaternion()
                delta = pose @ source_rest[source].inverted()
                # The sculpt joins the collar, hair and cape. Limit the
                # donor's torso twist while preserving full arm reach.
                if name != "run" and b.name in {"pelvis","spine","chest","neck","head"}:
                    delta = neutral.slerp(delta,.72)
                if name == "run" and b.name == "pelvis":
                    delta = running_pelvis
                elif name == "run" and b.name in {"spine","chest"}:
                    delta = running_pelvis.slerp(delta,.20 if b.name == "spine" else .52)
                if b.name.startswith(("thigh.","shin.","foot.","toe.")):
                    delta = neutral.slerp(delta, .74)
                if b.name.startswith("collar."):
                    delta = neutral.slerp(delta, .62)
                rotation = basis.inverted() @ delta @ rest
            else:
                swing = sin(phase*2*pi)
                strength = .11 if name == "run" else .04
                if b.name == "cape":
                    rotation = Quaternion((1,0,0),-.10 if name == "run" else -.03)
                elif b.name == "cape_tip":
                    rotation = Quaternion((1,0,0),-.10+strength*sin(phase*4*pi-.55) if name == "run" else -.06+strength*swing)
                elif b.name == "hair":
                    rotation = Quaternion((1,0,0),strength*.65*cos(phase*2*pi))
                else:
                    rotation = neutral
            posed[b.name] = (basis @ rotation).to_matrix().to_4x4()
            posed[b.name].translation = head

        # Measure the grounded position before separating the ankle correction
        # from the pelvis motion.
        bottom = min(sum((posed[bone] @ local).z * weight for bone,local,weight in sample)
                     for sample in soles)
        rise = (donor.pose.bones[source_pelvis].head.z-root_ref.z)*.30
        desired_clearance = min(.025, max(0.,rise)) if name == "run" else 0.
        frames.append((posed,desired_clearance-bottom))

    # Ease back to the starting pose so repeated attacks have a recovery
    # instead of jumping backwards at the last frame.
    if name not in {"idle","run"}:
        end, start = frames[-1], frames[0]
        for i in range(1,7):
            t = i/6
            t = t*t*(3-2*t)
            pose = {key:mat.lerp(start[0][key],t) for key,mat in end[0].items()}
            frames.append((pose,end[1]*(1-t)+start[1]*t))
    frames[-1] = frames[0]
    previous = {}
    for frame, ((raw_pose, raw_height), height) in enumerate(zip(frames,pelvis_heights(frames)),1):
        posed = {name:matrix.copy() for name,matrix in raw_pose.items()}
        plant_legs(posed, inverse_bind, raw_height-height)
        for b in rig.pose.bones:
            basis = b.bone.matrix_local.to_quaternion()
            if b.parent:
                basis = (posed[b.parent.name] @ inverse_bind[b.parent.name]).to_quaternion() @ basis
            rotation = basis.inverted() @ posed[b.name].to_quaternion()
            if b.name in previous:
                rotation.make_compatible(previous[b.name])
            previous[b.name] = rotation.copy()
            b.rotation_mode = "QUATERNION"
            b.rotation_quaternion = rotation
            b.keyframe_insert(data_path="rotation_quaternion",frame=frame,group=b.name)
        pelvis = rig.pose.bones["pelvis"]
        pelvis.location = inverse_bind["pelvis"].to_quaternion() @ V((0,0,height))
        pelvis.keyframe_insert(data_path="location",frame=frame,group=pelvis.name)

    for curve in output.fcurves:
        curve.keyframe_points[-1].co.y = curve.keyframe_points[0].co.y
        for key in curve.keyframe_points:
            key.interpolation = "LINEAR"
    animation.action = None
    track = animation.nla_tracks.new()
    track.name = name
    track.strips.new(name,1,output)
    track.mute = True
    output.use_fake_user = True
    return output


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(BATCH / (STEM+".glb")))
    mesh = next(o for o in bpy.context.scene.objects if o.type == "MESH")
    rig = rig_mesh(mesh)
    inverse_bind = {b.name: b.matrix_local.inverted() for b in rig.data.bones}
    soles = sole_vertices(mesh, inverse_bind)

    existing = set(bpy.context.scene.objects)
    bpy.ops.import_scene.gltf(filepath=str(DONOR), import_pack_images=False)
    imported = set(bpy.context.scene.objects)-existing
    donor = next(o for o in imported if o.type == "ARMATURE")
    source_rest, actions = track_reference(donor)
    clips = {name: bake_action(rig, donor, source_rest, action, name, soles, inverse_bind)
             for name,action in actions.items()}
    for obj in imported:
        bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.orphans_purge(do_local_ids=True, do_linked_ids=True, do_recursive=True)

    OUTPUT.mkdir(exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    rig.select_set(True)
    mesh.select_set(True)
    bpy.context.view_layer.objects.active = rig
    scene = bpy.context.scene
    scene.render.fps = 24
    scene.frame_start = 1
    scene.frame_end = int(clips["run"].frame_range.y)
    for p in rig.pose.bones:
        p.matrix_basis = Matrix.Identity(4)
    scene.frame_set(1)
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                view = area.spaces.active
                view.region_3d.view_location = (0,0,.95)
                view.region_3d.view_distance = 3.5
                view.region_3d.view_rotation = V((1,-2,.5)).to_track_quat("Z","Y")
                view.shading.color_type = "TEXTURE"
    bpy.ops.file.pack_all()
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(OUTPUT / (STEM+".blend")))
    for track in rig.animation_data.nla_tracks:
        track.mute = False
    bpy.ops.export_scene.gltf(filepath=str(OUTPUT / (STEM+"-rigged.glb")),
        export_format="GLB", use_selection=True, export_animations=True,
        export_nla_strips=True, export_force_sampling=True, export_skins=True)
    print("Baked", {name: tuple(action.frame_range) for name,action in clips.items()})


if __name__ == "__main__":
    main()
