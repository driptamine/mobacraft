import * as THREE from 'three';

const CELL_SIZE = 12;
const MAX_PROP_TRIANGLES = 192;

type Prop = THREE.Mesh<THREE.BufferGeometry, THREE.Material>;

interface MobileBatch {
  mesh: THREE.InstancedMesh;
  slots: Int32Array;
  count: number;
  dirty: boolean;
}

interface MobileInstance {
  batch: MobileBatch;
  index: number;
  transform: THREE.Matrix4;
  sphere: THREE.Sphere;
  decor?: THREE.Mesh;
}

function eligibleProp(node: THREE.Object3D): node is Prop {
  return node instanceof THREE.Mesh && !node.children.length
    && !(node instanceof THREE.InstancedMesh) && !(node instanceof THREE.SkinnedMesh)
    && node.frustumCulled && !node.morphTargetInfluences && !Array.isArray(node.material)
    && !node.material.transparent && node.matrixWorld.determinant() > 0;
}

function propKey(mesh: Prop): string {
  return [mesh.geometry.id, mesh.material.id, mesh.castShadow, mesh.receiveShadow,
    mesh.renderOrder, mesh.layers.mask].join('/');
}

function addToGroup<T>(groups: Map<string, T[]>, key: string, member: T): void {
  const group = groups.get(key);
  if (group) group.push(member);
  else groups.set(key, [member]);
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
    const key = [propKey(node), Math.floor(transform[12] / CELL_SIZE), Math.floor(transform[14] / CELL_SIZE)].join('/');
    addToGroup(groups, key, node);
  });
  const toLocal = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const instances: THREE.InstancedMesh[] = [];
  for (const meshes of groups.values()) {
    if (meshes.length < 3) continue;
    const batch = createPropBatch(root, meshes, toLocal);
    batch.computeBoundingSphere();
    instances.push(batch);
  }
  // The map container still owns the shared geometries and materials.
  return () => {
    for (const instance of instances) instance.dispose();
  };
}

/** Share mobile batches across regions while preparing instances only in visible regions. */
export function batchMobileProps(
  root: THREE.Object3D, regions: readonly THREE.Object3D[], smallDecor: ReadonlySet<THREE.Mesh>,
) {
  const groups = new Map<string, { mesh: Prop; instances: MobileInstance[] }[]>();
  const regionInstances = regions.map(region => {
    const instances: MobileInstance[] = [];
    region.traverseVisible(node => {
      if (!eligibleProp(node) || node.castShadow || node.userData.dotaWaterVisual) return;
      const path = node.material.userData.vmat?.Name;
      if (typeof path !== 'string' || !path.startsWith('materials/models/props_')) return;
      addToGroup(groups, propKey(node), { mesh: node, instances });
    });
    return { region, instances };
  });

  const toLocal = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const batches: MobileBatch[] = [];
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const mesh = createPropBatch(root, group.map(member => member.mesh), toLocal);
    mesh.matrixAutoUpdate = false;
    mesh.matrixWorldAutoUpdate = false;
    mesh.matrixWorld.copy(root.matrixWorld);
    // Each region and each visible instance are tested before drawing.
    mesh.frustumCulled = false;
    mesh.visible = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const batch = { mesh, slots: Int32Array.from(group, (_, index) => index), count: 0, dirty: false };
    group.forEach(({ mesh: prop, instances }, index) => {
      const transform = new THREE.Matrix4();
      mesh.getMatrixAt(index, transform);
      instances.push({
        batch,
        index,
        transform,
        sphere: prop.geometry.boundingSphere!.clone().applyMatrix4(prop.matrixWorld),
        decor: smallDecor.has(prop) ? prop : undefined,
      });
    });
    batches.push(batch);
  }
  if (!batches.length) return undefined;

  return {
    update(frustum: THREE.Frustum) {
      for (const { region, instances } of regionInstances) {
        if (!region.visible) continue;
        for (const { batch, decor, index, sphere, transform } of instances) {
          if (decor?.visible === false || !frustum.intersectsSphere(sphere)) continue;
          const slot = batch.count++;
          if (batch.slots[slot] !== index) {
            batch.slots[slot] = index;
            batch.mesh.setMatrixAt(slot, transform);
            batch.dirty = true;
          }
        }
      }
      for (const batch of batches) {
        const { mesh, count, dirty } = batch;
        mesh.count = count;
        mesh.visible = count > 0;
        if (dirty) {
          const matrices = mesh.instanceMatrix;
          // Keep pending writes if the batch hasn't been rendered since the last update.
          const pending = matrices.updateRanges[0]?.count ?? 0;
          matrices.clearUpdateRanges();
          matrices.addUpdateRange(0, Math.max(pending, count * matrices.itemSize));
          matrices.needsUpdate = true;
        }
        batch.count = 0;
        batch.dirty = false;
      }
    },
    dispose() {
      for (const { mesh } of batches) mesh.dispose();
    },
  };
}
