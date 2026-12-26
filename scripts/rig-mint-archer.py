"""Anime Elf Girl's bow, hand targets and sleeve rig. Loaded by rig-mint-collection.py."""
from math import sin, cos, pi, sqrt
import bpy
import bmesh
from mathutils import Vector as V, Matrix as M, Quaternion as Q

Z = V((0, 0, 1))
Y = V((0, 1, 0))
X = V((1, 0, 0))
ZERO = V((0, 0, 0))


def transform(position, rotation=Q(), scale=(1, 1, 1)):
    return M.LocRotScale(position, rotation, V(scale))


def segment(start, end):
    axis = end-start
    return transform(start, Z.rotation_difference(axis.normalized()), (1, 1, axis.length))


def arm(poses, side, shoulder, hand, pole):
    axis = hand-shoulder
    bend = pole-axis.normalized()*pole.dot(axis.normalized())
    elbow = (shoulder+hand)*.5 + bend.normalized()*sqrt(max(.000025, .165**2-axis.length_squared*.25))
    poses['Sleeve.'+side] = segment(shoulder, elbow)
    poses['Bracer.'+side] = segment(elbow, hand)
    poses['Glove.'+side] = transform(hand)


def archery(clip, t, curve, leg_pose):
    # Windrunner's attack_anim raises the bow on frames 3-8, releases at
    # 12/30 s and lets the string settle while the draw hand follows through.
    attack = clip == 'attack'
    running = clip == 'run'
    wave = 2*pi*t
    aim = curve(t, [(0,0),(.10,.08),(.28,.91),(.36,1),(.5,.97),(.72,.67),(.9,.06),(1,0)]) if attack else 0
    draw = curve(t, [(0,0),(.13,.15),(.30,.76),(.367,1),(.40,0),(.433,.09),(.47,0),(1,0)]) if attack else 0
    release = curve(t, [(0,0),(11/30,0),(.40,1),(.52,.98),(.75,.42),(.92,0),(1,0)]) if attack else 0
    stride = sin(wave) if running else 0
    bob = -.026+.011*cos(2*wave+.5) if running else -.006*aim
    lift = V((0,0,bob))
    chest = Q(Z, -.23*aim+.095*stride)
    centre = V((0,.04,.60))
    poses = {'Body':transform(lift),
             'Chest':transform(centre+lift) @ chest.to_matrix().to_4x4() @ M.Translation(-centre)}
    neck = V((0,.04,.803))
    poses['Head'] = poses['Chest'] @ M.Translation(neck) @ Q(Z,.88*aim).to_matrix().to_4x4() @ M.Translation(-neck)
    for side, sign in [('L',1),('R',-1)]:
        hip = V((.061*sign,.03,.51))
        knee = V((.085*sign,.012,.2754))
        ankle = V((.119*sign,.03,.075))
        angles = {}
        leg_pose(angles, side, (t + (.5 if sign<0 else 0))%1, False, running, -bob)
        parent = poses['Body']
        for part, pivot in [('Thigh',hip),('Shin',knee),('Foot',ankle)]:
            name = part+'.'+side
            parent = parent @ M.Translation(pivot) @ Q(X,angles[name][0]).to_matrix().to_4x4() @ M.Translation(-pivot)
            poses[name] = parent

    # Both bow tips and the nocking point use the same moving grip frame.
    direction = V((.844,-.536,0)).normalized()
    tilt = -.42*(1-aim)+.03+.07*stride
    up = Q(direction, tilt) @ Z
    lateral = up.cross(direction)
    rest = V((.196+.02*stride,-.179+.034*stride,.544+.009*sin(wave)))
    grip = rest.lerp(V((.255,-.273,.763)),aim)+lift
    bow_rotation = M((up, lateral, -direction)).transposed().to_quaternion()
    poses['Bow'] = transform(grip,bow_rotation)
    nock = grip + .026*up - direction*(.19+.205*draw)
    hand = nock.lerp(V((-.131,-.068,.801))+lift,release)
    if running:
        hand = V((-.135,-.137-.075*stride,.545-.035*stride))+lift
    arm(poses,'L',poses['Chest'] @ V((.088,.038,.737)),grip,V((.55,.12,-1)))
    arm(poses,'R',poses['Chest'] @ V((-.088,.038,.737)),hand,V((-1,.3,-.8+1.12*aim)))
    for side, sign in [('Top',1),('Bottom',-1)]:
        tip = grip + sign*.343*up - .19*direction + .013*lateral
        poses['String'+side] = segment(tip,nock)
    visible = attack and t < .50 or t >= .96
    flight = 12 * max(0, min(t, .50)-.4) if t < .55 else 0
    arrow = nock+flight*direction
    poses['Arrow'] = transform(arrow,Z.rotation_difference(direction),(1,1,1) if visible else (.0001,)*3)
    return poses


def prepare(mesh):
    # Preserve the sculpted, textured limbs of the bow. Remove the baked
    # string, which crosses the old hands, and the sleeves fused to the cape.
    bm = bmesh.new()
    bm.from_mesh(mesh.data)
    bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=.000001)
    # Below the waist the cape overlaps both boots in depth. Follow the
    # connected surface from each sole so the heels move with the shins.
    legs = bm.verts.layers.int.new('archer_leg')
    for sign in (-1, 1):
        stack = [v for v in bm.verts if v.co.z < .015 and sign*v.co.x > 0]
        while stack:
            v = stack.pop()
            if v[legs] or v.co.z >= .445 or sign*v.co.x <= 0:
                continue
            v[legs] = sign
            stack.extend(edge.other_vert(v) for edge in v.link_edges)
    marker = bm.verts.layers.int.new('bow')
    def is_bow(v):
        x,y,z = v.co
        d = abs(x)
        return (y < -.012 and .381 < z < .605 and
                (z < .425 or d > .095) and (z < .582 or d > .292))
    seed = min(bm.verts,key=lambda v:v.co.x)
    bow = {seed}
    stack = [seed]
    while stack:
        for edge in stack.pop().link_edges:
            for v in edge.verts:
                if v not in bow and is_bow(v):
                    bow.add(v)
                    stack.append(v)
    if max(v.co.x for v in bow)<.37:
        raise ValueError('Bow selection incomplete')
    remove = []
    for v in bm.verts:
        x,y,z = v.co
        d = abs(x)
        if v in bow:
            continue
        if (.578 < z < .607 and d>.094 and y<0) or (.55<z<.635 and y<-.008):
            remove.append(v)
        elif .575<z<.73 and d>.076 and y < .085 and d < .188:
            remove.append(v)
        elif .38<z<.55 and d>.113 and y<-.013:
            remove.append(v)
    bmesh.ops.delete(bm,geom=remove,context='VERTS')
    # Seal the lining under the shoulder openings.
    boundary = [e for e in bm.edges if e.is_boundary and all(
        .54 < v.co.z < .775 and abs(v.co.x)<.225 for v in e.verts)]
    caps = bmesh.ops.holes_fill(bm, edges=boundary, sides=0)["faces"]
    if caps:
        bmesh.ops.face_attribute_fill(bm, faces=caps, use_normals=True, use_data=True)
    # Separate the bow from the apron where the source has shared faces.
    bridges = [f for f in bm.faces if any(v in bow for v in f.verts) and not all(v in bow for v in f.verts)]
    bmesh.ops.delete(bm,geom=bridges,context='FACES_ONLY')
    for v in bow:
        v[marker]=1
    bm.to_mesh(mesh.data)
    bm.free()


def build(source, curve, leg_pose, smooth):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(source))
    mesh, = (obj for obj in bpy.context.scene.objects if obj.type=='MESH')
    coords = [mesh.matrix_world @ v.co for v in mesh.data.vertices]
    floor = min(p.z for p in coords)
    height = max(p.z for p in coords)-floor
    mid = [p for p in coords if .56<(p.z-floor)/height<.76]
    origin = V([sorted(p[i] for p in mid)[len(mid)//2] for i in (0,1)]+[floor])
    mesh.matrix_world = M.Identity(4)
    for v,p in zip(mesh.data.vertices,coords):
        v.co=(p-origin)/height
    prepare(mesh)
    rest = archery('idle',0,curve,leg_pose)
    rest['Arrow'] = transform(V((0,0,.6)))
    groups = {name:mesh.vertex_groups.new(name=name) for name in rest}
    marker = mesh.data.attributes['bow']
    leg_labels = mesh.data.attributes['archer_leg'].data
    for v in mesh.data.vertices:
        x,y,z=v.co
        if marker.data[v.index].value:
            v.co=rest['Bow'] @ (v.co-V((-.002,-.036,.401)))
            groups['Bow'].add([v.index],1,'REPLACE')
            continue
        head = smooth(.777,.838,z)*(1-smooth(.086,.146,abs(x)))
        chest = smooth(.53,.705,z)*(1-head)
        leg = 0
        if leg_labels[v.index].value:
            waist_blend = smooth(.36, .445, z)
            centre_blend = 1 - smooth(.008, .055, abs(x))
            leg = (1 - waist_blend) * (1 - smooth(.36, .396, z) * centre_blend)
        side = '.L' if x>0 else '.R'
        foot = 1-smooth(.06,.115,z)
        thigh = smooth(.225,.328,z)
        for key,weight in [('Head',head),('Chest',chest),('Body',1-head-chest-leg),
                           ('Thigh'+side,leg*thigh),('Foot'+side,leg*foot),
                           ('Shin'+side,leg*(1-thigh-foot))]:
            if weight>.00001:
                groups[key].add([v.index],weight,'REPLACE')

    materials = {}
    for key,color in {'linen':(.79,.80,.74),'hide':(.16,.054,.028),'gold':(.74,.435,.14),
                      'glove':(.095,.03,.014),'string':(.82,.68,.40),'green':(.055,.19,.08)}.items():
        material = bpy.data.materials.new(key)
        material.diffuse_color=(*color,1)
        material.metallic=.55 if key=='gold' else 0
        materials[key]=material
    parts=[]
    def rings(name,material,profile,offset=ZERO,sides=14):
        verts=[]
        faces=[]
        for j,(z,rx,ry) in enumerate(profile):
            for i in range(sides):
                a=2*pi*i/sides
                verts.append(rest[name] @ (V((rx*cos(a),ry*sin(a),z))+offset))
                if j:
                    lo=(j-1)*sides+i
                    hi=(j-1)*sides+(i+1)%sides
                    faces.append((lo,hi,hi+sides,lo+sides))
        faces.extend([tuple(reversed(range(sides))),tuple(range(len(verts)-sides,len(verts)))])
        data=bpy.data.meshes.new(name)
        data.from_pydata(verts,[],faces)
        data.materials.append(materials[material])
        for face in data.polygons:
            face.use_smooth=True
        obj=bpy.data.objects.new(name,data)
        bpy.context.collection.objects.link(obj)
        obj.vertex_groups.new(name=name).add(list(range(len(verts))),1,'REPLACE')
        parts.append(obj)

    def band(name,material,start,end,radius,offset=ZERO):
        rings(name,material,[(start,radius,radius),(end,radius,radius)],offset)
    for sign in (-1,1):
        rings('Chest','green',[(.682,.047,.045),(.719,.066,.062),(.764,.056,.062),(.783,.025,.043)],V((sign*.088,.043,0)))
    for side in ('.L','.R'):
        rings('Sleeve'+side,'linen',[(-.1,.018,.018),(0,.034,.034),(.31,.033,.033),(.88,.027,.027),(1.07,.020,.020)])
        rings('Bracer'+side,'linen',[(-.10,.018,.018),(.05,.027,.027),(.4,.029,.029),(.94,.017,.017)])
        rings('Bracer'+side,'hide',[(.31,.030,.030),(.73,.024,.024),(.90,.019,.019)])
        band('Bracer'+side,'gold',.31,.35,.031)
        band('Bracer'+side,'gold',.84,.88,.021)
        rings('Glove'+side,'glove',[(-.027,.012,.012),(-.019,.024,.023),(.012,.025,.023),(.025,.014,.013)])
        for j in range(4):
            band('Glove'+side,'hide',-.021+.010*j,-.012+.010*j,.009,V((.006,-.016,0)))
    rings('Body','linen',[(.344,.074,.019),(.453,.084,.021),(.563,.087,.020)],V((0,-.02,0)))
    belt=V((0,.039,0))
    rings('Body','hide',[(.553,.102,.083),(.588,.096,.079),(.614,.087,.076),(.636,.083,.073)],belt)
    for h,r in ((.554,.104),(.63,.087)):
        rings('Body','gold',[(h,r,r-.017),(h+.006,r,r-.017)],belt)
    rings('Body','gold',[(.579,.024,.010),(.6,.026,.011),(.612,.012,.009)],V((0,-.046,0)),8)
    for side in ('Top','Bottom'):
        band('String'+side,'string',0,1,.00145)
    band('Arrow','gold',0,.483,.0032)
    rings('Arrow','gold',[(.48,.011,.011),(.516,.0002,.0002)],sides=5)
    rings('Arrow','green',[(.012,.008,.008),(.058,.004,.004)])
    bpy.ops.object.select_all(action='DESELECT')
    for obj in [mesh,*parts]:
        obj.select_set(True)
    bpy.context.view_layer.objects.active=mesh
    bpy.ops.object.join()

    data=bpy.data.armatures.new('Archer')
    rig=bpy.data.objects.new('Archer',data)
    bpy.context.collection.objects.link(rig)
    bpy.context.view_layer.objects.active=rig
    bpy.ops.object.mode_set(mode='EDIT')
    for name in rest:
        bone=data.edit_bones.new(name)
        bone.head=rest[name].translation
        bone.tail=bone.head+rest[name].to_quaternion() @ Y*.1
        bone.align_roll(rest[name].to_quaternion() @ Z)
    bpy.ops.object.mode_set(mode='OBJECT')
    mesh.parent=rig
    mesh.modifiers.new('Archer','ARMATURE').object=rig
    scene=bpy.context.scene
    scene.render.fps=30
    animation=rig.animation_data_create()
    for clip,steps in [('attack',30),('idle',90),('run',24)]:
        action=bpy.data.actions.new(clip)
        animation.action=action
        previous={}
        for frame in range(steps+1):
            poses=archery(clip,frame/steps,curve,leg_pose)
            for bone in rig.pose.bones:
                name=bone.name
                current=poses[name]
                base=rest[name]
                # Stretch only along a segment's own axis.
                ratio=V(tuple(a/b for a,b in zip(current.to_scale(),base.to_scale())))
                rotation=base.to_quaternion().inverted() @ current.to_quaternion()
                if name in previous:
                    rotation.make_compatible(previous[name])
                previous[name]=rotation.copy()
                bone.rotation_quaternion=rotation
                bone.scale=ratio
                bone.location=base.to_quaternion().inverted() @ (current.translation-base.translation)
                for key in ('location','rotation_quaternion','scale'):
                    bone.keyframe_insert(key,frame=frame,group=name)
        track=animation.nla_tracks.new()
        track.name=clip
        track.strips.new(clip,0,action)
        track.mute=True
    animation.action=None
    for track in animation.nla_tracks:
        track.mute=False
    scene.frame_set(0)
    out=source.parent/'rigged'/(source.stem+'-rigged.glb')
    out.parent.mkdir(exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=str(out),export_format='GLB',export_nla_strips=True,
                              export_force_sampling=True,export_skins=True)
