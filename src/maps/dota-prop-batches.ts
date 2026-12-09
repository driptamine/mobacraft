import * as THREE from 'three';

const CELL_SIZE = 12;
const MAX_PROP_TRIANGLES = 192;

/** Instance repeated map props while keeping each batch small enough to frustum-cull. */
export function batchDotaProps(root: THREE.Object3D): () => void {
  root.updateWorldMatrix(true, true);
  const batches = new Map<string, THREE.Mesh<THREE.BufferGeometry, THREE.Material>[]>();
  root.traverseVisible(node => {
    if (!(node instanceof THREE.Mesh) || node.children.length
      || node instanceof THREE.InstancedMesh || node instanceof THREE.SkinnedMesh
      || !node.frustumCulled || node.morphTargetInfluences || Array.isArray(node.material)
      || node.material.transparent || node.matrixWorld.determinant() <= 0) return;
    const path = node.material.userData.vmat?.Name;
    if (typeof path !== 'string' || !path.startsWith('materials/models/')) return;

    // Expensive meshes benefit more from independent culling than instancing.
    const vertexCount = node.geometry.index?.count ?? node.geometry.getAttribute('position').count;
    if (vertexCount > MAX_PROP_TRIANGLES * 3) return;

    const transform = node.matrixWorld.elements;
    const column = Math.floor(transform[12] / CELL_SIZE);
    const row = Math.floor(transform[14] / CELL_SIZE);
    const key = [node.geometry.id, node.material.id, column, row, node.castShadow,
      node.receiveShadow, node.renderOrder, node.layers.mask].join('/');
    const batch = batches.get(key);
    if (batch) batch.push(node);
    else batches.set(key, [node]);
  });

  const toLocal = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const transform = new THREE.Matrix4();
  const instances: THREE.InstancedMesh[] = [];
  for (const meshes of batches.values()) {
    if (meshes.length < 3) continue;
    const first = meshes[0];
    const batch = new THREE.InstancedMesh(first.geometry, first.material, meshes.length);
    batch.name = `Dota props · ${first.material.name}`;
    batch.castShadow = first.castShadow;
    batch.receiveShadow = first.receiveShadow;
    batch.renderOrder = first.renderOrder;
    batch.layers.mask = first.layers.mask;
    batch.userData.pickable = false;
    batch.raycast = () => {};
    meshes.forEach((mesh, index) => {
      batch.setMatrixAt(index, transform.multiplyMatrices(toLocal, mesh.matrixWorld));
      mesh.removeFromParent();
    });
    batch.computeBoundingSphere();
    root.add(batch);
    instances.push(batch);
  }

  // The map container still owns the shared geometries and materials.
  return () => {
    for (const instance of instances) instance.dispose();
  };
}
