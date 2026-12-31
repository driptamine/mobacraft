"""Two-handed axe rig. Rebuild with Blender 3.6 in the project root:
blender -b --factory-startup --python-exit-code 1 --python scripts/rig-mint-collection.py -- orc-warrior
"""
from math import cos, sin, sqrt, tau, radians

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector as V

X, Y, Z = V((1, 0, 0)), V((0, 1, 0)), V((0, 0, 1))
SOLE = -.814
SIDES = (('R', -1), ('L', 1))
# Positions in the unscaled sculpt. The head of the axe is on the right.
GRIP = {'R': V((-.378, -.357, .134)), 'L': V((.425, -.229, .037))}
HANDLE = (GRIP['R'] + GRIP['L']) / 2


def structure():
    joints = {
        'Hips': (None, V((0, .035, .01))),
        'Chest': ('Hips', V((0, .025, .215))),
        'Head': ('Chest', V((0, .01, .63))),
        'Apron': ('Hips', V((0, -.177, .038))),
        'Flap': ('Hips', V((0, .194, .038))),
        'Axe': ('Chest', HANDLE),
    }
    for side, sign in SIDES:
        joints['Arm.'+side] = ('Chest', V((sign*.334, .055, .56)))
        joints['Forearm.'+side] = ('Arm.'+side, V((sign*.448, .018, .192)))
        joints['Thigh.'+side] = ('Hips', V((sign*.15, .04, .01)))
        joints['Shin.'+side] = ('Thigh.'+side, V((sign*.217, .006, -.327)))
        joints['Foot.'+side] = ('Shin.'+side, V((sign*.271, .076, -.69)))
    return joints


def surface(seed, allowed):
    """Flood over welded seams so nearby pieces of armour stay independent."""
    found = {seed}
    todo = [seed]
    while todo:
        point = todo.pop()
        for edge in point.link_edges:
            other = edge.other_vert(point)
            if other not in found and allowed(other.co):
                found.add(other)
                todo.append(other)
    return found


def free_sculpt(mesh):
    bm = bmesh.new()
    bm.from_mesh(mesh.data)
    bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=.000001)
    # The pedestal is fused to the boots. Slice just above its upper face.
    bmesh.ops.bisect_plane(bm, geom=[*bm.verts, *bm.edges, *bm.faces],
                           plane_co=(0, 0, SOLE), plane_no=Z, clear_inner=True)
    # Open the small weld between the belt buckle and the back of the shaft.
    # Work inside a narrow window to keep the knuckles and the belt intact.
    seam = [f for f in bm.faces if abs(f.calc_center_median().x) < .095
            and .055 < f.calc_center_median().z < .16
            and len({v.co.y < -.248 + .12*v.co.x for v in f.verts}) == 2]
    bmesh.ops.delete(bm, geom=seam, context='FACES')
    edges = [e for e in bm.edges if e.is_boundary]
    caps = bmesh.ops.holes_fill(bm, edges=edges)['faces']
    bmesh.ops.triangulate(bm, faces=caps)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    arms = surface(min(bm.verts, key=lambda v: v.co.x), lambda p: p.z < .347 or p.y < -.32)
    if min(v.co.z for v in arms) < -.25 or max(v.co.x for v in arms) < .9:
        raise ValueError('Check the shaft/buckle seam on this source mesh')
    cloth = set()
    for front in (True, False):
        tip = min((v for v in bm.verts if abs(v.co.x) < .055 and (v.co.y < 0) == front),
                  key=lambda v: v.co.z)
        cloth |= surface(tip, lambda p: p.z < -.128)
    bm.verts.index_update()
    arm_ids = {v.index for v in arms}
    cloth_ids = {v.index for v in cloth}
    bm.to_mesh(mesh.data)
    bm.free()
    mesh.data.update()
    return arm_ids, cloth_ids


def bind(mesh, joints, smooth, soften):
    arms, cloth = free_sculpt(mesh)
    names = list(joints)
    points = np.array([v.co[:] for v in mesh.data.vertices])
    weights = np.zeros((len(points), len(names)))
    rigid = []
    for i, (x, y, z) in enumerate(points):
        side = '.L' if x > 0 else '.R'
        d = abs(x)
        w = weights[i]
        if i in arms:
            # The blade, shaft, pommel and closed hands move as one object.
            # Blend through the wrist cuffs only, never along the handle.
            shaft = np.hypot(y + .294 - .16*x, z - .086 + .12*x)
            wrist = (-y + (.175-z)*.47) if x < 0 else (-y + (.115-z)*.77)
            grip = smooth(.218, .331, wrist) if x < 0 else smooth(.155, .257, wrist)
            grip = max(grip, 1-smooth(.068, .153, shaft))
            if d > .59 or y < -.325 or shaft < .068 or (x < -.45 and y < -.302):
                rigid.append(i)
                grip = 1
            elbow = smooth(.145, .354, z + .61*y)
            w[names.index('Axe')] = grip
            w[names.index('Forearm'+side)] = (1-grip)*(1-elbow)
            w[names.index('Arm'+side)] = (1-grip)*elbow
        elif i in cloth or (d < .137 and -.14 <= z < .03 and (y < -.145 or y > .17)):
            w[names.index('Apron' if y < 0 else 'Flap')] = 1
        elif z < .09:
            pelvis = max(smooth(-.205, .036, z), 1-smooth(.0, .13, d))
            boot = 1-smooth(-.72, -.589, z)
            knee = smooth(-.372, -.221, z)
            w[names.index('Foot'+side)] = boot*(1-pelvis)
            w[names.index('Shin'+side)] = (1-boot)*(1-knee)*(1-pelvis)
            w[names.index('Thigh'+side)] = knee*(1-pelvis)
            w[names.index('Hips')] = pelvis
        else:
            hips = 1-smooth(.105, .32, z)
            head = smooth(.59, .72, z)*(1-smooth(.121, .17, d))
            arm = smooth(.256, .345, d)*(1-smooth(.455, .595, z))
            w[names.index('Hips')] = hips
            w[names.index('Head')] = head
            w[names.index('Arm'+side)] = arm
            w[names.index('Chest')] = 1-hips-head-arm
    edges = np.array([e.vertices[:] for e in mesh.data.edges])
    soften(edges, points, weights, passes=10)
    weights[rigid] = 0
    weights[rigid, names.index('Axe')] = 1
    groups = [mesh.vertex_groups.new(name=n) for n in names]
    for i, order in enumerate(np.argsort(-weights, axis=1)):
        active = [j for j in order[:4] if weights[i,j] > .002]
        total = sum(weights[i,j] for j in active)
        for j in active:
            groups[j].add([i], weights[i,j]/total, 'REPLACE')
    return {side: points[(points[:, 0]*sign > 0) & (points[:, 2] < -.685)] for side, sign in SIDES}


def move(pivot, position, rotation):
    return Matrix.Translation(position) @ rotation.to_matrix().to_4x4() @ Matrix.Translation(-pivot)


def turn(yaw, lean=0, tilt=0):
    return Quaternion(Z, radians(yaw)) @ Quaternion(X, radians(lean)) @ Quaternion(Y, radians(tilt))


def solve(pose, joints, upper, lower, end, goal, pole):
    """Two links with fixed lengths, bending towards a pole in world space."""
    parent, start = joints[upper]
    middle = joints[lower][1]
    origin = pose[parent] @ start
    axis = goal-origin
    a, b = (middle-start).length, (end-middle).length
    reach = axis.length
    axis.normalize()
    along = (reach*reach + a*a-b*b)/(2*reach)
    bend = (pole-axis*pole.dot(axis)).normalized()
    joint = origin + along*axis + sqrt(max(.00001, a*a-along*along))*bend
    for name, base, segment, point, direction in (
        (upper, start, middle-start, origin, joint-origin),
        (lower, middle, end-middle, joint, goal-joint),
    ):
        pose[name] = move(base, point, segment.rotation_difference(direction))
    if reach > a+b+.012:
        raise ValueError(f'{upper} overextended by {reach-a-b:.3f}')


# Frames at 30 fps. Shoulder counterturn precedes the axe, then the hips
# brake first and the blade follows through before coming back to guard.
# frame, grip midpoint xyz, shaft yaw/elevation/roll, chest yaw/lean/bank, hip xyz
CHOP = [
    ( 0,  .024, -.350, .125,   0,   0,   0,    0,  5,  0,   .000,  .000, -.025),
    ( 4, -.040, -.379, .063,  -9,  -5,  -6,  -12, 11, -6,  -.045,  .032, -.079),
    ( 9, -.262, -.317, .513, -40,  34, -38,  -32,  1, -6,  -.057,  .035, -.040),
    (12, -.266, -.270, .684, -53,  49, -55,  -27, -4, -3,  -.030,  .003, -.015),
    (14, -.169, -.393, .711, -27,  52, -50,   -8,  6, -2,   .000, -.057, -.051),
    (16,  .106, -.621, .543,  23,  28, -25,   21, 21,  0,   .025, -.115, -.079),
    (18,  .268, -.552, .203,  42,   1,  -8,   36, 26,  6,   .055, -.136, -.084),
    (20,  .343, -.482, .089,  53, -15,   4,   43, 29,  9,   .071, -.116, -.098),
    (23,  .359, -.456, .082,  55, -17,   7,   41, 27,  9,   .067, -.090, -.096),
    (28,  .209, -.420, .127,  24,  -8,   4,   21, 16,  4,   .043, -.036, -.065),
    (33,  .045, -.370, .145,   2,   2,  -2,    3,  6,  0,   .010, -.003, -.028),
    (37,  .024, -.350, .125,   0,   0,   0,    0,  5,  0,   .000,  .000, -.025),
]


def pose_frame(joints, soles, clip, t, curve):
    w = t*tau
    attack, run = clip == 'attack', clip == 'run'
    step = sin(w)
    if attack:
        frame = t*CHOP[-1][0]
        values = [curve(frame, [(key[0], key[i]) for key in CHOP]) for i in range(1, len(CHOP[0]))]
        centre, angles = V(values[:3]), values[3:6]
        yaw, lean, tilt = values[6:9]
        offset = V(values[9:])
        hip_yaw = curve(frame, [(0,0),(8,-13),(12,-6),(17,15),(21,19),(30,4),(36,0)])
    elif run:
        bounce = cos(2*w+.30)
        offset = V((.029*step, -.04, -.092+.036*bounce))
        hip_yaw = -10*cos(w-.74)
        yaw, lean, tilt = -hip_yaw*.95, 17+2*sin(2*w), 4*step
        centre = V((.015+.058*step, -.5+.03*sin(2*w), .117+.047*cos(2*w-.47)))
        angles = (yaw*.85, 9+5*sin(w+.8), -8+4*step)
    else:
        offset = V((.01*sin(w), 0, -.025+.006*sin(w)))
        hip_yaw = 1.3*sin(w)
        yaw, lean, tilt = -1.7*sin(w), 5-1.9*sin(w), 0
        centre = V((.024+.012*sin(w), -.35+.01*sin(w), .125+.023*sin(w)))
        angles = (yaw, 1.7*sin(w), 0)

    hip, chest, neck = (joints[name][1] for name in ('Hips','Chest','Head'))
    poses = {'Hips': move(hip, hip+offset, turn(hip_yaw, 0, tilt*.35))}
    poses['Chest'] = move(chest, poses['Hips'] @ chest, turn(yaw, lean, tilt))
    poses['Head'] = move(neck, poses['Chest'] @ neck, turn(yaw*.21, (lean-5)*.55, tilt*.4))
    heading, elevation, roll = angles
    axe_rotation = turn(heading, 0, elevation) @ Quaternion(GRIP['L']-GRIP['R'], radians(roll))
    poses['Axe'] = move(HANDLE, centre, axe_rotation)
    for side, sign in SIDES:
        pole = V((sign*.72, .52, -.88))
        solve(poses, joints, 'Arm.'+side, 'Forearm.'+side, GRIP[side], poses['Axe'] @ GRIP[side], pole)
        foot = 'Foot.'+side
        ankle = joints[foot][1]
        travel = lift = pitch = inward = 0
        if run:
            phase = (t + (.5 if sign < 0 else 0)) % 1
            travel = curve(phase, [(0,-.275),(.07,-.242),(.35,.176),(.52,.383),(.64,.277),(.83,-.069),(1,-.275)])
            lift = curve(phase, [(0,.037),(.07,0),(.39,0),(.56,.125),(.69,.158),(.86,.108),(1,.037)])
            pitch = curve(phase, [(0,-8),(.13,0),(.26,0),(.44,31),(.57,48),(.77,12),(.94,-5),(1,-8)])
            inward = -.075*sign
        elif attack and sign < 0:
            travel = curve(frame, [(0,0),(8,0),(15,-.236),(24,-.236),(34,0),(36,0)])
            lift = curve(frame, [(0,0),(8,0),(12,.075),(15,0),(24,0),(29,.051),(34,0),(36,0)])
        elif attack:
            pitch = curve(frame, [(0,0),(12,0),(18,13),(23,9),(30,0),(36,0)])
        # Roll around the supporting toe/heel, keeping even the long boot
        # tips above the floor. Travel stays local to the actor.
        rot = turn(0, pitch)
        sole = soles[side]
        bottom = np.min((sole - np.array(ankle)) @ np.array(rot.to_matrix()[2]))
        goal = V((ankle.x+inward, ankle.y+travel, SOLE+lift-bottom))
        poses[foot] = move(ankle, goal, rot)
        solve(poses, joints, 'Thigh.'+side, 'Shin.'+side, ankle, goal, V((.28*sign, -1, 0)))
    for name, sign in [('Apron',-1), ('Flap',1)]:
        pivot = joints[name][1]
        flare = (24+7*cos(2*w-.7)) if run else 5+abs(hip_yaw)*.46
        poses[name] = move(pivot, poses['Hips'] @ pivot, turn(hip_yaw, sign*flare, 6*step if run else tilt))
    return poses


def bake(rig, mesh, joints, soles, curve):
    scene = bpy.context.scene
    scene.render.fps = 30
    anim = rig.animation_data_create()
    rest = {b.name: b.matrix_local.copy() for b in rig.data.bones}
    corners = []
    for clip, frames in [('idle',90), ('attack',CHOP[-1][0]), ('run',22)]:
        action = bpy.data.actions.new(clip)
        anim.action = action
        previous = {}
        for frame in range(frames+1):
            poses = pose_frame(joints, soles, clip, frame/frames, curve)
            for bone in rig.pose.bones:
                name = bone.name
                parent = joints[name][0]
                local = poses[parent].inverted() @ poses[name] if parent else poses[name]
                delta = rest[name].inverted() @ local @ rest[name]
                rotation = delta.to_quaternion()
                if name in previous:
                    rotation.make_compatible(previous[name])
                previous[name] = rotation
                bone.rotation_quaternion = rotation
                bone.location = delta.translation
                for prop in ('location', 'rotation_quaternion'):
                    bone.keyframe_insert(prop, frame=frame, group=name)
        # The raised blade travels well beyond the rest pose. Store the
        # animated bounds in glTF space so the editor can frame it on load.
        for frame in range(frames+1):
            scene.frame_set(frame)
            posed = mesh.evaluated_get(bpy.context.evaluated_depsgraph_get())
            for corner in posed.bound_box:
                x, y, z = posed.matrix_world @ V(corner)
                corners.append((x, z, -y))
        track = anim.nla_tracks.new()
        track.name = clip
        track.strips.new(clip, 0, action)
        track.mute = True
    anim.action = None
    for track in anim.nla_tracks:
        track.mute = False
    scene['previewBounds'] = np.concatenate((np.min(corners, axis=0), np.max(corners, axis=0))).tolist()
    scene.frame_set(0)


def build(source, curve, smooth, soften):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(source))
    mesh, = (obj for obj in bpy.context.scene.objects if obj.type == 'MESH')
    joints = structure()
    soles = bind(mesh, joints, smooth, soften)
    data = bpy.data.armatures.new('Orc')
    rig = bpy.data.objects.new('Orc', data)
    bpy.context.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')
    for name, (parent, start) in joints.items():
        bone = data.edit_bones.new(name)
        bone.head = start
        bone.tail = start + .1*Y
        if parent:
            bone.parent = data.edit_bones[parent]
    bpy.ops.object.mode_set(mode='OBJECT')
    mesh.parent = rig
    mesh.modifiers.new('Orc', 'ARMATURE').object = rig
    bake(rig, mesh, joints, soles, curve)
    out = source.parent / 'rigged' / (source.stem+'-rigged.glb')
    out.parent.mkdir(exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=str(out), export_format='GLB', export_nla_strips=True,
                              export_force_sampling=True, export_skins=True, export_extras=True)
