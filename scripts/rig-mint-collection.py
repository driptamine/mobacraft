"""Bake original preview motions for the Mint collection in Blender 3.6.

Run with blender -b --factory-startup --python-exit-code 1 --python scripts/rig-mint-collection.py.
Pass optional model basenames after -- to rebuild individual exports.
"""
from math import pi, sin, cos
from pathlib import Path
import sys

import bpy
from mathutils import Euler, Vector

ROOT = Path(__file__).resolve().parents[1] / "mint-models"
DEMON = "anime-demon-lord-character"
ALIEN = "alien-warrior-character"
WINGED = {
    "armored-demon-lord", "black-dragon", "blue-ice-dragon", "fire-phoenix-bird",
    "flying-dragon", "griffin-creature", "red-winged-dragon", "stone-gargoyle-creature",
}
SERPENTS = {"chinese-dragon", "sea-serpent-monster"}
ROBES = {"elf-mage-character", "female-vampire-character", "lich-undead-sorcerer", "wizard-apprentice-character"}
GUARDED = {
    "anime-elf-girl", "anime-vampire-girl", "elf-archer-character",
    "lizardfolk-warrior", "stylized-orc-character",
}
STAFF = {"elf-mage-character", "goblin-shaman", "hooded-necromancer-character",
         "lich-undead-sorcerer", "wizard-apprentice-character"}
HEAVY = {"cave-troll", "cyclops-giant", "dwarf-warrior-character", "fantasy-dwarf-king",
         "forest-troll", "minotaur-creature", "ogre-creature", "stone-golem"}
PEDESTALS = {"elf-archer-character", "griffin-creature", "lizardfolk-warrior"}


def smooth(start, end, value):
    t = max(0, min(1, (value-start)/(end-start)))
    return t*t*(3-2*t)


def blend(a, b, amount):
    result = {name: weight*(1-amount) for name, weight in a.items()}
    for name, weight in b.items():
        result[name] = result.get(name,0)+weight*amount
    return result


def joint(joints, name, parent, head, tail):
    joints[name] = (parent, Vector(head), Vector(tail))


def fit_rig(kind, heavy, half_width):
    joints = {}
    joint(joints,"Root",None,(0,0,.10),(0,0,.22))
    if kind == "serpent":
        for i, z in enumerate((.20,.43,.65,.80)):
            joint(joints,f"Coil{i}",f"Coil{i-1}" if i else "Root",(0,0,z),(0,0,z+.15))
        return joints

    hips = .47 if heavy else .51
    shoulder = .70 if heavy else .75
    joint(joints,"Hips","Root",(0,0,hips),(0,0,hips+.12))
    joint(joints,"Chest","Hips",(0,0,hips+.11),(0,0,shoulder+.07))
    joint(joints,"Head","Chest",(0,-.01,shoulder+.07),(0,-.02,.96))
    joint(joints,"Cape","Chest",(0,.065,shoulder),(0,.10,hips-.20))
    joint(joints,"Base",None,(0,0,0),(0,0,.10))
    for side, sign in (("L",1),("R",-1)):
        if kind == "wing":
            width = half_width
            fraction = "Wing."+side
            joint(joints,fraction,"Chest",(sign*width*.19,.025,.55),(sign*width*.56,.035,.67))
            joint(joints,"WingTip."+side,fraction,(sign*width*.56,.035,.67),(sign*width*.92,.065,.72))
            continue
        hip_x = .083 if heavy else .066
        shoulder_x = .151 if heavy else .111
        joint(joints,"Thigh."+side,"Hips",(sign*hip_x,0,hips),(sign*hip_x*1.11,-.018,hips*.54))
        joint(joints,"Shin."+side,"Thigh."+side,(sign*hip_x*1.11,-.018,hips*.54),(sign*hip_x*1.28,0,.075))
        joint(joints,"Foot."+side,"Shin."+side,(sign*hip_x*1.28,0,.075),(sign*hip_x*1.28,-.08,.02))
        joint(joints,"Arm."+side,"Chest",(sign*shoulder_x,-.008,shoulder),(sign*shoulder_x*1.24,-.035,hips+.08))
        joint(joints,"Forearm."+side,"Arm."+side,(sign*shoulder_x*1.24,-.035,hips+.08),
              (sign*shoulder_x*1.31,-.045,hips-.07))
    return joints


def skin_weights(point, kind, name, half_width):
    x,y,z = point
    side = "L" if x >= 0 else "R"
    side_distance = abs(x)
    if name in PEDESTALS and z < .045:
        return {"Base":1}
    if kind == "serpent":
        for i, edge in enumerate((.32,.55,.74)):
            if z < edge+.065:
                return blend({f"Coil{i}":1},{f"Coil{i+1}":1},smooth(edge-.065,edge+.065,z))
        return {"Coil3":1}

    heavy = name in HEAVY
    hip = .47 if heavy else .51
    shoulder = .70 if heavy else .75
    torso = blend({"Hips":1},{"Chest":1},smooth(hip+.01,shoulder-.05,z))
    torso = blend(torso,{"Head":1},smooth(shoulder+.045,shoulder+.12,z)*
                  (1-smooth(.105,.18,side_distance)))
    if kind == "wing":
        wing = blend({"Wing."+side:1},{"WingTip."+side:1},smooth(.43,.79,side_distance/half_width))
        influence = smooth(.18,.55,side_distance/half_width)*smooth(.29,.50,z)
        return blend(torso,wing,influence)

    return human_weights(point,name)


# Horizontal offsets from the mesh median, measured at the ankles. Long
# asymmetrical props otherwise move the centre line through one of the legs.
CENTRE = {
    "anime-demon-girl":-.08, "anime-wizard-boy":-.055, "bandaged-mummy":.09,
    "cyclops-giant":.155, "dark-elf-warrior":-.025, "elf-mage-character":.065,
    "gothic-vampire-character":-.05, "hooded-necromancer-character":.07,
    "japanese-oni-demon":.09, "lich-undead-sorcerer":.045, "lizardfolk-warrior":-.10,
    "stylized-orc-character":-.12, "wizard-apprentice-character":.04,
}
BOW = {"anime-elf-girl","elf-archer-character"}
CAST = STAFF | ROBES | {"anime-wizard-boy","anime-demon-girl","anime-vampire-girl",
                        "gothic-vampire-character","tiefling-character"}
BRACED = GUARDED | {"cyclops-giant","japanese-oni-demon","fantasy-dwarf-king"}
CLOAK = BOW | ROBES | {"female-elf-warrior","gothic-vampire-character","vampire-hunter",
                       "hooded-necromancer-character","anime-wizard-boy","tiefling-character"}
# Side, at the narrowest gap between prop and body.
GRIP = {"alien-warrior-character":.195, "cave-troll":.26, "forest-troll":.215,
        "minotaur-creature":.215,"ogre-creature":.235,"dwarf-warrior-character":.21,
        "female-elf-warrior":.155,"dark-elf-warrior":.16,"vampire-hunter":.155,
        "elf-mage-character":.145,"goblin-shaman":.195,"hooded-necromancer-character":.15,
        "lich-undead-sorcerer":.165,"wizard-apprentice-character":.155}


def human_weights(point, name):
    x,y,z = point
    d = abs(x)
    side = ".L" if x >= 0 else ".R"
    heavy = name in HEAVY
    hip, shoulder = (.47,.70) if heavy else (.51,.75)
    if name in PEDESTALS and z < .045:
        return {"Base":1}
    torso = blend({"Hips":1},{"Chest":1},smooth(hip-.045,hip+.13,z))
    torso = blend(torso,{"Head":1},smooth(shoulder+.03,shoulder+.105,z))
    leg = blend({"Foot"+side:1},{"Shin"+side:1},smooth(.055,.12,z))
    leg = blend(leg,{"Thigh"+side:1},smooth(hip*.43,hip*.65,z))
    # Keep the crotch centred as the legs separate.
    pelvis = smooth(hip-.095,hip+.025,z)
    pelvis = max(pelvis,(1-smooth(.005,.07,d))*smooth(hip-.17,hip-.075,z))
    body = blend(leg,torso,pelvis)
    if name in ROBES:
        body = blend({"Cape":1},torso,smooth(.38,.58,z))
    elif name in CLOAK:
        back = smooth(.065,.12,y)*(1-smooth(.56,.76,z))
        body = blend(body,{"Cape":1},back)
    if name in BRACED:
        # Shared grip for meshes sculpted with both hands on the same prop.
        front = smooth(.065,.115,-y)*smooth(.26,.35,z)
        outer = smooth(.14,.185,d)*smooth(.28,.38,z)
        return blend(body,{"Chest":1},max(front,outer)*(1-smooth(.72,.84,z)))
    arm = blend({"Forearm"+side:1},{"Arm"+side:1},smooth(hip+.055,hip+.135,z))
    gap = (.225 if heavy or name=="werewolf-creature" else .135)
    influence = smooth(gap-.024,gap+.024,d)*smooth(.265,.38,z)
    if name in CLOAK:
        influence *= 1-smooth(.05,.105,y)
    if name in GRIP and (x < 0 or name=="dark-elf-warrior"):
        edge = GRIP[name]
        grip = smooth(edge-.018,edge+.018,d)
        if name in STAFF:
            return blend(body,{"Forearm.R":1},grip)
        influence = max(influence,grip)
    return blend(body,arm,influence*(1-smooth(shoulder-.015,shoulder+.065,z)))


def separate_parts(points,edges,name,weights,index):
    """Trace the lower silhouette along the mesh, not across nearby objects."""
    import numpy as np
    unique,ids = np.unique(np.round(points,6),axis=0,return_inverse=True)
    x,y,z = unique.T
    cut = .402 if name in HEAVY else .445
    if name in BOW:
        cut = .485
    if name=="vampire-hunter":
        cut = .38
    mask = (z<cut)&(z>(.061 if name in PEDESTALS else -.1))
    a,b = ids[edges].T
    keep = mask[a]&mask[b]
    a,b = a[keep],b[keep]
    label = np.arange(len(unique))
    while True:
        old = label.copy()
        np.minimum.at(label,a,old[b])
        np.minimum.at(label,b,old[a])
        label = label[label]
        if np.array_equal(old,label):
            break
    labels = label[ids]
    for key in np.unique(label[mask]):
        group = np.flatnonzero(labels==key)
        px,py,pz = points[group].T
        mx = np.median(px)
        side = ".L" if mx>0 else ".R"
        target = np.zeros_like(weights[group])
        if (np.min(pz)<.085 and abs(mx)<(.19 if name in HEAVY else .145)
                and name not in ROBES and not (name in STAFF and np.max(px)<-.10)):
            # Limit the entire connected boot to the leg chain, even if the
            # toe projects further sideways than the character's wrist.
            if name in {"anime-wizard-boy","vampire-hunter","hooded-necromancer-character"}:
                continue
            hip = .47 if name in HEAVY else .51
            shin = np.clip((pz-.055)/.065,0,1)
            thigh = np.clip((pz-hip*.43)/(hip*.22),0,1)
            centre = np.clip((px+.022)/.044,0,1)
            if px.min()>-.01 or px.max()<.01:
                centre[:] = 1 if mx>0 else 0
            for suffix,factor in [(".L",centre),(".R",1-centre)]:
                target[:,index["Foot"+suffix]] = factor*(1-shin)
                target[:,index["Shin"+suffix]] = factor*shin*(1-thigh)
                target[:,index["Thigh"+suffix]] = factor*thigh
        else:
            if name in CLOAK and np.median(py)>.07:
                bone = "Cape"
            elif name in BRACED or (name=="anime-vampire-girl" and abs(mx)<.06):
                bone = "Chest" if name in BRACED else "Hips"
            elif abs(mx)>(.2 if name in HEAVY else .135) or (name in STAFF and px.max()<-.1):
                bone = "Forearm"+side
            else:
                continue
            target[:,index[bone]] = 1
        strength = np.clip((cut-pz)/.055,0,1)[:,None]
        weights[group] += (target-weights[group])*strength

    # These props overlap a leg in front view and touch the lower body.
    x,y,z = points.T
    def pin(bone,amount):
        weights[:] *= 1-amount[:,None]
        weights[:,index[bone]] += amount
    if name=="fantasy-dwarf-king":
        pin("Chest",np.clip((-y-.095)/.06,0,1))
        pin("Cape",np.clip((y-.09)/.075,0,1))
    if name=="vampire-hunter":
        pin("Cape",np.clip((y-.025)/.055,0,1)*np.clip((.65-z)/.18,0,1))
    if name in {"anime-elf-girl","goblin-shaman","tiefling-character","lizardfolk-warrior","japanese-oni-demon"}:
        pin("Cape",np.clip((y-.08)/.055,0,1)*np.clip((.56-z)/.1,0,1))
    if name in BOW:
        pin("Chest",np.clip((-y-.055)/.045,0,1)*np.clip((z-.245)/.05,0,1))
    if name in PEDESTALS:
        pin("Base",np.clip((.065-z)/.018,0,1))


def soften(edges, coords, weights, passes=24):
    """Diffuse across actual surface edges, welding coincident UV seam vertices."""
    import numpy as np
    _, ids = np.unique(np.round(np.asarray(coords),6),axis=0,return_inverse=True)
    a,b = ids[edges].reshape(-1,2).T
    src,dst = np.r_[a,b],np.r_[b,a]
    n = ids.max()+1
    degree = np.maximum(1,np.bincount(dst,minlength=n))
    for row in weights.T:
        if not row.any():
            continue
        v = np.zeros(n)
        v[ids] = row
        for _ in range(passes):
            v = .48*v + .52*np.bincount(dst,weights=v[src],minlength=n)/degree
        row[:] = v[ids]


def curve(t, keys):
    """Cubic Hermite segments. Stop at extrema, carry velocity through passing poses."""
    def slope(i):
        if i==0 or i==len(keys)-1:
            return 0
        x,y = keys[i]
        a = (y-keys[i-1][1])/(x-keys[i-1][0])
        b = (keys[i+1][1]-y)/(keys[i+1][0]-x)
        return 2*a*b/(a+b) if a*b>0 else 0
    for i,((start,a),(end,b)) in enumerate(zip(keys,keys[1:])):
        if t <= end:
            u = (t-start)/(end-start)
            return a+(b-a)*u*u*(3-2*u)+(end-start)*u*(1-u)*((1-u)*slope(i)-u*slope(i+1))
    return keys[-1][1]


def leg_pose(turns, side, t, heavy, running, drop, travel=0):
    # Solve the hip and knee from a planted ankle. In the support phase the
    # foot travels backwards at constant speed, then folds under the pelvis.
    from math import atan2, acos, hypot
    hip = .47 if heavy else .51
    upper, lower = hip*.46, hip*.54-.075
    a,b = hypot(upper,.018),hypot(lower,.018)
    lift = pitch = 0
    if running:
        radius = .105 if heavy else .135
        travel = radius*curve(t,[(0,-1.12),(.065,-1),(.39,1),(.49,1.21),(.66,.57),(.86,-.75),(1,-1.12)])
        lift = (.095 if heavy else .135)*curve(t,[(0,.09),(.065,0),(.39,0),(.58,1),(.77,.61),(1,.09)])
        pitch = curve(t,[(0,.04),(.1,0),(.31,0),(.56,.68),(.78,.16),(.94,-.06),(1,.04)])
    vertical = upper+lower-drop-lift
    length = min(a+b,hypot(vertical,travel))
    knee = acos(max(-1,min(1,(length*length-a*a-b*b)/(2*a*b))))
    thigh = atan2(travel,vertical)-atan2(b*sin(knee),a+b*cos(knee))+atan2(.018,upper)
    bend = knee-atan2(.018,upper)-atan2(.018,lower)
    turns["Thigh."+side] = (thigh,0,0)
    turns["Shin."+side] = (bend,0,0)
    turns["Foot."+side] = (pitch-thigh-bend,0,0)


def motion(kind, name, clip, phase):
    w = 2*pi*phase
    hits = clip=="attack"
    moves = clip not in {"attack","idle"}
    heavy = name in HEAVY
    # The hand trails the chest on the way out and settles after the recoil.
    def stroke(delay):
        t = max(0,phase-delay)
        return curve(t,[(0,0),(.16,-.42),(.29,-.67),(.36,-.31),(.45,.85),
                        (.49,1),(.56,.89),(.71,.28),(.84,-.045),(.94,0)]) if hits else 0
    drive, hand = stroke(0),stroke(.048)
    breath = sin(w) if not hits else 0
    turns = {}
    if kind=="serpent":
        for i in range(4):
            wave = w-i*.94
            turns[f"Coil{i}"] = (
                .027*sin(wave)+(.025,.115,.21,-.23)[i]*stroke(.015*i),
                (.14 if moves else .055)*sin(wave)*(.35 if i==0 else 1),
                .095*cos(wave)+.065*drive)
        return turns,Vector((0,0,0))
    if kind=="wing":
        bird = name=="fire-phoenix-bird"
        beat = curve(phase,[(0,-.52),(.10,-.46),(.31,.79),(.42,1),(.59,.65),(.86,-.37),(1,-.52)])
        power = (.55 if bird else .41) if moves else .22 if hits else .07
        for side,sign in (("L",1),("R",-1)):
            turns["Wing."+side] = (.055*sin(w),sign*(power*beat+.16*drive),sign*.10*sin(w-.6))
            turns["WingTip."+side] = (0,sign*power*(-.62*cos(w-.32)-.33*sin(w)),sign*.045*cos(w))
        turns["Chest"] = (.055*sin(w)+.26*drive,0,.06*drive)
        turns["Head"] = (-.04*sin(w)-.18*hand,0,-.07*hand)
        lift = (.044*(1-cos(w-.65)) if moves else .0)
        return turns,Vector((0,-.075*drive,lift))
    turns["Cape"] = (-.14-.07*sin(2*w-.7) if moves else -.045*hand,.035*breath,.045*breath)
    if moves:
        drop = (.019 if heavy else .024)+.009*cos(2*w-2.6)
        turns["Chest"] = (.15+.024*cos(2*w),.04*sin(w),.155*cos(w-.7))
        turns["Head"] = (-.104-.016*cos(2*w-.4),-.025*sin(w),-.115*cos(w-.7))
    else:
        drop = (.009+.025*abs(drive)) if hits else .004*(1+sin(w))
        twist = .14 if name in CAST else .34 if name in BRACED else .43
        turns["Chest"] = (.026+.022*breath+(.19 if heavy else .135)*drive,
                          .055*drive+.014*breath,twist*drive+.042*breath)
        turns["Head"] = (-.022-.11*hand+.017*sin(w-.6),-.035*drive,
                         -.72*twist*drive-.045*sin(w-.5))
    for side,sign in (("L",1),("R",-1)):
        leg_pose(turns,side,(phase+(.5 if sign<0 else 0))%1,heavy,moves,drop)
        if name in BRACED:
            continue
        if moves:
            reach = (.11 if name in GRIP else .30)*sign*cos(w-.48)
            bend = -.16-.08*sign*cos(w-.95)
        else:
            lead = sign<0
            reach = (-.36 if name in CAST else -.51 if heavy else -.66) if lead else .20
            reach = reach*drive-.025*breath
            bend = (-.20*abs(hand) if lead else -.085*abs(drive))
            if name in STAFF and lead:
                reach,bend = -.23*hand,0
        turns["Arm."+side] = (reach,-sign*.07*abs(drive),.08*hand)
        turns["Forearm."+side] = (bend,0,0)
    return turns,Vector((0,0,-drop))


def alien_motion(clip, phase):
    """Local joint rotations for the sculpt's broad shoulders and bent elbows."""
    turns = {}
    if clip == "run":
        w = 2*pi*phase
        drop = .028 + .012*cos(2*w-2.65)
        swing = cos(w-1.15)
        turns["Chest"] = (.145+.018*sin(2*w), .026*sin(w), -.13*swing)
        turns["Head"] = (-.105-.015*sin(2*w-.3), -.02*sin(w), .095*swing)
        for side, sign in (("L", 1), ("R", -1)):
            step = (phase + (.5 if sign < 0 else 0)) % 1
            leg_pose(turns, side, step, False, True, drop)
            # Narrow the foot track relative to the wide display pose.
            thigh = turns["Thigh."+side][0]
            turns["Thigh."+side] = (thigh, sign*.17, 0)
            foot = turns["Foot."+side][0]
            turns["Foot."+side] = (foot, -sign*.17, 0)
            reach = sign*cos(w-1.05)
            amplitude = .27 if sign < 0 else .45
            spread = .245 if sign < 0 else -.085
            turns["Arm."+side] = (.035+amplitude*reach, spread, 0)
            turns["Forearm."+side] = (-.31+.12*reach, 0, 0)
        return turns, Vector((.012*sin(w), 0, -drop))

    if clip == "attack":
        # Right shoulder leads the diagonal cut. The elbow opens through
        # contact, then the blade returns low before the next wind-up.
        times = (0, .275, .365, .445, .545, .805, 1)

        def rotation(*poses):
            return tuple(curve(phase, list(zip(times, axis)))
                         for axis in zip(*poses, poses[0]))

        turns["Chest"] = rotation(
            (.065, 0, 0), (-.045, .07, -.49), (.10, .02, -.015),
            (.30, -.095, .53), (.345, -.12, .63), (.11, -.035, .22))
        turns["Arm.R"] = rotation(
            (-.18, .24, 0), (-.76, .73, -.20), (-1.24, .57, .08),
            (-1.29, .16, .22), (-.93, .31, .12), (-.39, .33, .08))
        turns["Forearm.R"] = rotation(
            (-.20, 0, 0), (-.80, .05, -.17), (-.48, .07, .10),
            (-.045, -.38, .59), (-.09, -.88, .71), (-.18, -.35, .28))
        lean, roll, twist = turns["Chest"]
        turns["Head"] = (-.04-.58*(lean-.065), -.5*roll, -.70*twist)
        turns["Arm.L"] = (-.12+.74*twist, -.07-.17*abs(twist), 0)
        turns["Forearm.L"] = (-.31-.26*abs(twist), 0, 0)
        # Move the pelvis ahead of the sword. Counter the translation at
        # both ankles so the feet stay planted throughout the weight shift.
        advance = curve(phase, [(0,0),(.22,-.032),(.36,.025),(.465,.075),
                                (.55,.070),(.80,.012),(1,0)])
        drop = curve(phase, [(0,.013),(.22,.043),(.355,.015),
                             (.515,.058),(.64,.047),(.83,.016),(1,.013)])
        for side in ("L", "R"):
            leg_pose(turns, side, 0, False, False, drop, travel=advance)
        return turns, Vector((0, -advance, -drop))

    breath = sin(2*pi*phase)
    turns["Chest"] = (.065+.017*breath, 0, .016*breath)
    turns["Head"] = (-.04-.012*breath, 0, -.025*breath)
    turns["Arm.R"] = (-.18+.015*breath, .24, 0)
    turns["Forearm.R"] = (-.20, 0, 0)
    turns["Arm.L"] = (-.12-.02*breath, -.07, 0)
    turns["Forearm.L"] = (-.31, 0, 0)
    for side in ("L", "R"):
        leg_pose(turns, side, 0, False, False, .013)
    return turns, Vector((0, 0, -.013))


def alien_soles(mesh, rig, height):
    """Store sole vertices in bone space for grounding after retargeting."""
    inverse_bind = {bone.name: bone.matrix_local.inverted() for bone in rig.data.bones}
    points = [mesh.matrix_world @ vertex.co for vertex in mesh.data.vertices]
    floor = min(point.z for point in points)
    samples = []
    for vertex, point in zip(mesh.data.vertices, points):
        if point.z > floor + .018 * height:
            continue
        influences = []
        for group in vertex.groups:
            name = mesh.vertex_groups[group.group].name
            influences.append((name, inverse_bind[name] @ point, group.weight))
        samples.append(influences)
    return floor, samples


def ground_alien(rig, basis, soles):
    root = rig.pose.bones["Root"]
    root.location = (0, 0, 0)
    bpy.context.view_layer.update()
    floor, samples = soles
    matrices = {bone.name: bone.matrix.copy() for bone in rig.pose.bones}
    bottom = min(sum((matrices[name] @ point).z * weight for name, point, weight in sample)
                 for sample in samples)
    root.location = basis["Root"].inverted() @ Vector((0, 0, floor - bottom))


def bake(rig, mesh, kind, name, height):
    travel = {"wing":"fly","serpent":"slither"}.get(kind,"run")
    soles = alien_soles(mesh, rig, height) if name == ALIEN else None
    bpy.context.scene.render.fps = 30
    slow = name in HEAVY or name in STAFF
    cycle = {"fly":32,"slither":48,"run":26 if slow else 22}
    clips = {"idle":105 if slow else 91,"attack":45 if slow else 37,travel:cycle[travel]+1}
    animation = rig.animation_data_create()
    basis = {bone.name:bone.matrix_local.to_quaternion() for bone in rig.data.bones}
    for clip, length in clips.items():
        if name == ALIEN:
            length = {"idle": 97, "attack": 27, "run": 25}[clip]
        action = bpy.data.actions.new(clip)
        animation.action = action
        previous = {}
        root = rig.pose.bones["Root"]
        for frame in range(1, length + 1):
            phase = (frame - 1) / (length - 1)
            turns, offset = alien_motion(clip, phase) if name == ALIEN else motion(kind, name, clip, phase)
            for pose in rig.pose.bones:
                pose.rotation_mode = "QUATERNION"
                rest = basis[pose.name]
                rotation = Euler(turns.get(pose.name, (0, 0, 0))).to_quaternion()
                pose.rotation_quaternion = rest.inverted() @ rotation @ rest
            if soles:
                ground_alien(rig, basis, soles)
                offset.z = 0
                root.location += basis["Root"].inverted() @ (offset * height)
            else:
                root.location = basis["Root"].inverted() @ (offset * height)
            for pose in rig.pose.bones:
                if pose.name in previous:
                    rotation = pose.rotation_quaternion.copy()
                    rotation.make_compatible(previous[pose.name])
                    pose.rotation_quaternion = rotation
                previous[pose.name] = pose.rotation_quaternion.copy()
                pose.keyframe_insert("rotation_quaternion", frame=frame, group=pose.name)
            root.keyframe_insert("location", frame=frame, group=root.name)
        if soles:
            for curve in action.fcurves:
                for key in curve.keyframe_points:
                    key.interpolation = "LINEAR"
        track = animation.nla_tracks.new()
        track.name = clip
        track.strips.new(clip,1,action)
        track.mute = True
    animation.action = None
    for pose in rig.pose.bones:
        pose.matrix_basis.identity()
    bpy.context.scene.frame_set(1)
    for track in animation.nla_tracks:
        track.mute = False


def bind_alien_arm(mesh, origin, height, points, edges, weights, index):
    """Trace the intact sword past the hip, including the butt behind the belt."""
    import numpy as np
    unique, ids = np.unique(np.round(points, 6), axis=0, return_inverse=True)
    neighbours = [[] for _ in unique]
    for a, b in ids[edges.reshape(-1, 2)]:
        neighbours[a].append(b)
        neighbours[b].append(a)

    # Below the shoulders both arms are separate from the torso. Only the
    # spear passes behind the waist as it rises from the right hand.
    def component(seed, allowed):
        seen = np.zeros(len(unique), dtype=bool)
        seen[seed] = True
        stack = [seed]
        while stack:
            for other in neighbours[stack.pop()]:
                if not seen[other] and allowed[other]:
                    seen[other] = True
                    stack.append(other)
        return seen[ids]

    below_shoulders = unique[:, 2] < .685
    right = component(unique[:, 0].argmin(), below_shoulders)
    torso = component(unique[:, 2].argmin(), below_shoulders)
    x, y, z = points.T
    if np.any(right & torso) or not np.any(right & (y > .19)):
        raise ValueError("Unexpected Alien Warrior arm or sword topology")

    def pin(mask, bone):
        weights[mask] = 0
        weights[mask, index[bone]] = 1

    # The carved butt bends sharply in the source sculpt. Straighten the
    # exposed shaft along the front grip and leave clearance past the wrist.
    below_wrist = unique[:, 2] < .535
    behind_hand = (unique[:, 0] > -.165) & below_shoulders
    shaft = component(unique[:, 0].argmin(), below_wrist | behind_hand)
    if not np.any(shaft & (y > .19)) or np.any(shaft & torso):
        raise ValueError("Incomplete sword selection")
    # Seed the arms below the armpits and diffuse only across the shoulder
    # seam. The rear chest plate and neck must follow the spine.
    left = component(unique[:, 0].argmax(), below_shoulders)
    if np.any(left & (right | torso)):
        raise ValueError("Unexpected left arm topology")
    arms = np.zeros((len(points), 2))
    for column, (sign, region) in enumerate(((1, left), (-1, right))):
        cap = np.clip((sign*x-.115)/.095, 0, 1) * np.clip((.83-z)/.075, 0, 1)
        arms[:, column] = np.where(z < .685, region, cap)
    soften(edges, points, arms, 32)
    upper = z > .575
    weights[upper] = 0
    chest = 1 - arms.sum(axis=1)
    head = np.clip((z-.808)/.066, 0, 1) * np.clip((.163-abs(x))/.065, 0, 1)
    waist = np.clip((.65-z)/.135, 0, 1)
    weights[upper, index["Head"]] = (chest*head)[upper]
    weights[upper, index["Hips"]] = (chest*waist)[upper]
    weights[upper, index["Chest"]] = (chest*(1-head-waist))[upper]
    for column, (side, region) in enumerate((("L", left), ("R", right))):
        pin(region & ~upper, "Forearm."+side)
        elbow = np.clip((z-.575)/.065, 0, 1)
        elbow = elbow*elbow*(3-2*elbow)
        weights[upper, index["Arm."+side]] = (arms[:, column]*elbow)[upper]
        weights[upper, index["Forearm."+side]] = (arms[:, column]*(1-elbow))[upper]

    pin(shaft, "Forearm.R")
    inverse = mesh.matrix_world.inverted()
    for i in np.flatnonzero(shaft & (x > -.185)):
        point = Vector(points[i])
        t = smooth(-.185, -.170, point.x)
        # The tail tapers diagonally towards the warrior's back. Keep the
        # ornament's cross section but bring its centre onto the shaft.
        centre = Vector((-.175, -.004, .502))
        axis = Vector((.79, .55, .265)).normalized()
        along = (point - centre).dot(axis)
        if along > 0:
            straight = centre + axis * (along * .30)
            offset = point - centre - axis * along
            point = point.lerp(straight + offset * .35, t)
            mesh.data.vertices[i].co = inverse @ (origin + point * height)
    # Keep both thigh plates clear of the nearby arm bones.
    for side in ("R", "L"):
        for joint in ("Arm.", "Forearm."):
            column = index[joint + side]
            amount = weights[:, column] * torso
            weights[:, column] -= amount
            upper = np.clip((z - .47) / .12, 0, 1)
            weights[:, index["Chest"]] += amount * upper
            weights[:, index["Hips"]] += amount * (1 - upper)


def build(source):
    name = source.stem
    if name == "orc-warrior":
        import runpy
        orc = runpy.run_path(str(Path(__file__).with_name("rig-mint-orc.py")))
        orc["build"](source, curve, smooth, soften)
        return
    if name == "anime-elf-girl":
        import runpy
        archer = runpy.run_path(str(Path(__file__).with_name("rig-mint-archer.py")))
        archer["build"](source, curve, leg_pose, smooth)
        return
    kind = "wing" if name in WINGED else "serpent" if name in SERPENTS else "human"
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(source))
    mesh, = (obj for obj in bpy.context.scene.objects if obj.type == "MESH")
    coords = [mesh.matrix_world @ vertex.co for vertex in mesh.data.vertices]
    lo = Vector(tuple(min(p[i] for p in coords) for i in range(3)))
    hi = Vector(tuple(max(p[i] for p in coords) for i in range(3)))
    height = hi.z-lo.z
    # The median in the upper body is less sensitive to long weapons than
    # the whole mesh bounds. Horizontal wings still use their full span.
    middle = [p for p in coords if .56 < (p.z-lo.z)/height < .76]
    x_values = sorted(p.x for p in middle or coords)
    y_values = sorted(p.y for p in middle or coords)
    origin = Vector((x_values[len(x_values)//2],y_values[len(y_values)//2],lo.z))
    origin.x += CENTRE.get(name,0)*height
    width = max(.20,(hi.x-lo.x)/(2*height))
    joints = fit_rig(kind,name in HEAVY,width)
    if name == ALIEN:
        for side, sign in (("L", 1), ("R", -1)):
            shoulder = (sign*.174, 0, .745)
            elbow = (sign*.236, .012, .596)
            hand = (sign*.243, -.068, .46)
            joint(joints, "Arm."+side, "Chest", shoulder, elbow)
            joint(joints, "Forearm."+side, "Arm."+side, elbow, hand)
            hip = (sign*.099, 0, .51)
            knee = (sign*.127, -.018, .2754)
            ankle = (sign*.151, 0, .075)
            joint(joints, "Thigh."+side, "Hips", hip, knee)
            joint(joints, "Shin."+side, "Thigh."+side, knee, ankle)
            joint(joints, "Foot."+side, "Shin."+side, ankle, (sign*.151, -.08, .02))

    armature = bpy.data.armatures.new("Mint Skeleton")
    rig = bpy.data.objects.new("Mint Skeleton",armature)
    bpy.context.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="EDIT")
    for bone_name,(parent,head,tail) in joints.items():
        bone = armature.edit_bones.new(bone_name)
        bone.head = origin+head*height
        bone.tail = origin+tail*height
        if parent:
            bone.parent = armature.edit_bones[parent]
    bpy.ops.object.mode_set(mode="OBJECT")

    import numpy as np
    groups = [mesh.vertex_groups.new(name=n) for n in joints]
    index = {key:i for i,key in enumerate(joints)}
    weights = np.zeros((len(coords),len(joints)))
    for i,point in enumerate(coords):
        for key,value in skin_weights((point-origin)/height,kind,name,width).items():
            weights[i,index[key]] = value
    edges = np.empty(len(mesh.data.edges)*2,dtype=np.int32)
    mesh.data.edges.foreach_get("vertices",edges)
    if kind=="human":
        separate_parts((np.asarray(coords)-np.asarray(origin))/height,edges.reshape(-1,2),name,weights,index)
    soften(edges,coords,weights,24 if kind=="human" else 9)
    if name == ALIEN:
        bind_alien_arm(mesh, origin, height, (np.asarray(coords)-np.asarray(origin))/height, edges, weights, index)
    for i,bones in enumerate(np.argsort(-weights,axis=1)[:,:4]):
        active = [j for j in bones if weights[i,j]>.001]
        total = sum(weights[i,j] for j in active)
        for j in active:
            groups[j].add([i],weights[i,j]/total,"REPLACE")
    original_matrix = mesh.matrix_world.copy()
    mesh.parent = rig
    mesh.matrix_world = original_matrix
    mesh.modifiers.new("Skin", "ARMATURE").object = rig
    bake(rig,mesh,kind,name,height)
    output = source.parent / "rigged"
    output.mkdir(exist_ok=True)
    filepath = output / (name+"-rigged.glb")
    bpy.ops.export_scene.gltf(filepath=str(filepath),export_format="GLB",
                         export_nla_strips=True,export_force_sampling=True,export_skins=True)
    print("Baked",filepath.name,kind,flush=True)


if __name__ == "__main__":
    selection = set(sys.argv[sys.argv.index("--")+1:]) if "--" in sys.argv else set()
    for source in sorted(ROOT.glob("batch-*/*.glb")):
        if source.stem != DEMON and (not selection or source.stem in selection):
            build(source)
