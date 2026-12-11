import * as THREE from 'three';

const CELL_SIZE = 12;
const MAX_PROP_TRIANGLES = 192;
const MOBILE_PROP_CELL_SIZE = 24;

type Prop = THREE.Mesh<THREE.BufferGeometry, THREE.Material>;

function eligibleProp(node: THREE.Object3D): node is Prop {
  return node instanceof THREE.Mesh && !node.children.length
    && !(node instanceof THREE.InstancedMesh) && !(node instanceof THREE.SkinnedMesh)
    && node.frustumCulled && !node.morphTargetInfluences && !Array.isArray(node.material)
    && !node.material.transparent && node.matrixWorld.determinant() > 0;
}

function addToGroup(groups: Map<string, Prop[]>, mesh: Prop, x: number, z: number, cellSize: number): void {
  const key = [mesh.geometry.id, mesh.material.id, Math.floor(x / cellSize), Math.floor(z / cellSize),
    mesh.castShadow, mesh.receiveShadow, mesh.renderOrder, mesh.layers.mask].join('/');
  const group = groups.get(key);
  if (group) group.push(mesh);
  else groups.set(key, [mesh]);
}

function createPropBatch(parent: THREE.Object3D, meshes: Prop[], toLocal: THREE.Matrix4): THREE.InstancedMesh {
  const first = meshes[0];
  const batch = new THREE.InstancedMesh(first.geometry, first.material, meshes.length);
  batch.name = `Dota props · ${first.material.name}`;
  batch.castShadow = first.castShadow;
  batch.receiveShadow = first.receiveShadow;
  batch.renderOrder = first.renderOrder;
  batch.layers.mask = first.layers.mask;
  batch.userData.pickable = false;
  batch.raycast = () => {};
  const transform = new THREE.Matrix4();
  meshes.forEach((mesh, index) => {
    batch.setMatrixAt(index, transform.multiplyMatrices(toLocal, mesh.matrixWorld));
    mesh.removeFromParent();
  });
  batch.computeBoundingSphere();
  parent.add(batch);
  return batch;
}

/** Instance repeated small map props while keeping each batch small enough to frustum-cull. */
export function batchDotaProps(root: THREE.Object3D): () => void {
  root.updateWorldMatrix(true, true);
  const groups = new Map<string, Prop[]>();
  root.traverseVisible(node => {
    if (!eligibleProp(node)) return;
    const path = node.material.userData.vmat?.Name;
    if (typeof path !== 'string' || !path.startsWith('materials/models/')) return;
    const vertexCount = node.geometry.index?.count ?? node.geometry.getAttribute('position').count;
    if (vertexCount > MAX_PROP_TRIANGLES * 3) return;
    const transform = node.matrixWorld.elements;
    addToGroup(groups, node, transform[12], transform[14], CELL_SIZE);
  });
  const toLocal = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const instances: THREE.InstancedMesh[] = [];
  for (const meshes of groups.values()) {
    if (meshes.length >= 3) instances.push(createPropBatch(root, meshes, toLocal));
  }
  // The map container still owns the shared geometries and materials.
  return () => {
    for (const instance of instances) instance.dispose();
  };
}

/** Keep only individually visible instances of repeated props in each mobile batch. */
export function batchMobilePropRegion(region: THREE.Object3D, smallDecor: ReadonlySet<THREE.Mesh>) {
  const groups = new Map<string, Prop[]>();
  const sphere = new THREE.Sphere();
  region.traverseVisible(node => {
    if (!eligibleProp(node) || node.castShadow || node.userData.dotaWaterVisual) return;
    const path = node.material.userData.vmat?.Name;
    if (typeof path !== 'string' || !path.startsWith('materials/models/props_')) return;
    if (!node.geometry.boundingSphere) node.geometry.computeBoundingSphere();
    sphere.copy(node.geometry.boundingSphere!).applyMatrix4(node.matrixWorld);
    addToGroup(groups, node, sphere.center.x, sphere.center.z, MOBILE_PROP_CELL_SIZE);
  });

  const toLocal = new THREE.Matrix4().copy(region.matrixWorld).invert();
  const batches = [];
  for (const meshes of groups.values()) {
    if (meshes.length < 2) continue;
    const batch = createPropBatch(region, meshes, toLocal);
    batch.matrixAutoUpdate = false;
    batch.matrixWorldAutoUpdate = false;
    batch.matrixWorld.copy(region.matrixWorld);
    batch.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const members = meshes.map((mesh, index) => {
      const transform = new THREE.Matrix4();
      batch.getMatrixAt(index, transform);
      return {
        decor: smallDecor.has(mesh) ? mesh : undefined,
        transform,
        sphere: mesh.geometry.boundingSphere!.clone().applyMatrix4(mesh.matrixWorld),
      };
    });
    const slots = Int32Array.from(members, (_, index) => index);
    batches.push({ batch, members, slots });
  }
  if (!batches.length) return undefined;

  return {
    update(frustum: THREE.Frustum) {
      for (const { batch, members, slots } of batches) {
        if (!frustum.intersectsObject(batch)) {
          batch.visible = false;
          continue;
        }
        let visible = 0;
        let changed = false;
        for (let i = 0; i < members.length; i++) {
          const member = members[i];
          if (member.decor?.visible === false || !frustum.intersectsSphere(member.sphere)) continue;
          if (slots[visible] !== i) {
            slots[visible] = i;
            batch.setMatrixAt(visible, member.transform);
            changed = true;
          }
          visible++;
        }
        batch.count = visible;
        batch.visible = visible > 0;
        if (changed) batch.instanceMatrix.needsUpdate = true;
      }
    },
    dispose() {
      for (const { batch } of batches) batch.dispose();
    },
  };
}
