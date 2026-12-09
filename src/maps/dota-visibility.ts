import * as THREE from 'three';

const CELL_SIZE = 24;

/** Cull the static map in regions before Three.js visits individual props. */
export function groupDotaScenery(root: THREE.Object3D): (camera: THREE.Camera) => void {
  const cells = new Map<string, { node: THREE.Object3D; bounds: THREE.Box3 }>();
  const bounds = new THREE.Box3();
  const sphere = new THREE.Sphere();
  const center = new THREE.Vector3();
  for (const child of [...root.children]) {
    bounds.makeEmpty();
    let eligible = true;
    child.traverse(node => {
      // Shadow casters must also be visible to the light outside the main view.
      if (node.castShadow || !node.frustumCulled) eligible = false;
      if (!(node instanceof THREE.Mesh)) {
        if (node.type !== 'Object3D' && node.type !== 'Group') eligible = false;
        return;
      }
      if (node instanceof THREE.SkinnedMesh || node.morphTargetInfluences) eligible = false;
      const source = node instanceof THREE.InstancedMesh ? node : node.geometry;
      if (!source.boundingSphere) source.computeBoundingSphere();
      if (!source.boundingSphere) { eligible = false; return; }
      sphere.copy(source.boundingSphere).applyMatrix4(node.matrixWorld);
      bounds.expandByPoint(center.copy(sphere.center).addScalar(sphere.radius));
      bounds.expandByPoint(center.copy(sphere.center).subScalar(sphere.radius));
    });
    if (!eligible || bounds.isEmpty()) continue;
    bounds.getCenter(center);
    const key = Math.floor(center.x / CELL_SIZE) + '/' + Math.floor(center.z / CELL_SIZE);
    let cell = cells.get(key);
    if (!cell) {
      const node = new THREE.Object3D();
      node.name = 'Dota scenery ' + key;
      root.add(node);
      node.matrixWorld.copy(root.matrixWorld);
      node.matrixAutoUpdate = false;
      node.matrixWorldAutoUpdate = false;
      // These identity parents contain only meshes whose world matrices were frozen at load.
      node.updateMatrixWorld = () => {};
      cell = { node, bounds: new THREE.Box3() };
      cells.set(key, cell);
    }
    cell.node.add(child);
    cell.bounds.union(bounds);
  }

  const frustum = new THREE.Frustum();
  const clip = new THREE.Matrix4();
  return camera => {
    camera.updateWorldMatrix(true, false);
    clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(clip, camera.coordinateSystem, camera.reversedDepth);
    for (const { node, bounds } of cells.values()) node.visible = frustum.intersectsBox(bounds);
  };
}
