import * as THREE from 'three';

/** Pack the visible creep billboards into one indexed mesh with per-bar UVs. */
export function createCreepHealthBatch(scene: THREE.Scene) {
  const frustum = new THREE.Frustum();
  const clip = new THREE.Matrix4();
  const view = new THREE.Matrix4();
  const vertex = new THREE.Vector3();
  const planes: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[] = [];
  let batch: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> | undefined;
  let capacity = 0;

  function allocateGeometry(required: number): THREE.BufferGeometry {
    capacity = Math.max(32, capacity * 2, required);
    const geometry = new THREE.BufferGeometry();
    const positions = new THREE.BufferAttribute(new Float32Array(capacity * 12), 3).setUsage(THREE.DynamicDrawUsage);
    const uvs = new THREE.BufferAttribute(new Float32Array(capacity * 8), 2).setUsage(THREE.DynamicDrawUsage);
    const indices = new Uint32Array(capacity * 6);
    for (let i = 0; i < capacity; i++) {
      const first = i * 4;
      indices.set([first, first + 2, first + 1, first + 2, first + 3, first + 1], i * 6);
    }
    geometry.setAttribute('position', positions);
    geometry.setAttribute('uv', uvs);
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    return geometry;
  }

  function depth(plane: THREE.Mesh): number {
    const m = plane.matrixWorld.elements, v = view.elements;
    return v[2] * m[12] + v[6] * m[13] + v[10] * m[14] + v[14];
  }

  return {
    begin(camera: THREE.Camera) {
      planes.length = 0;
      camera.updateWorldMatrix(true, false);
      view.copy(camera.matrixWorldInverse);
      clip.multiplyMatrices(camera.projectionMatrix, view);
      frustum.setFromProjectionMatrix(clip, camera.coordinateSystem, camera.reversedDepth);
    },
    add(plane: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>) {
      plane.visible = false;
      plane.updateWorldMatrix(true, false);
      if (frustum.intersectsObject(plane)) planes.push(plane);
    },
    end() {
      if (batch) batch.visible = planes.length > 0;
      if (!planes.length) return;
      if (!batch) {
        batch = new THREE.Mesh(allocateGeometry(planes.length), planes[0].material);
        batch.name = 'hpcreep_batch';
        // Keep the hero bar readable when several units overlap.
        batch.renderOrder = 1.9;
        batch.frustumCulled = false;
        batch.userData.pickable = false;
        batch.raycast = () => {};
        scene.add(batch);
      } else if (planes.length > capacity) {
        batch.geometry.dispose();
        batch.geometry = allocateGeometry(planes.length);
      }

      planes.sort((a, b) => depth(a) - depth(b));
      const positions = batch.geometry.getAttribute('position') as THREE.BufferAttribute;
      const uvs = batch.geometry.getAttribute('uv') as THREE.BufferAttribute;
      for (const [i, plane] of planes.entries()) {
        const position = plane.geometry.getAttribute('position');
        const uv = plane.geometry.getAttribute('uv');
        for (let j = 0; j < 4; j++) {
          vertex.fromBufferAttribute(position, j).applyMatrix4(plane.matrixWorld);
          positions.setXYZ(i * 4 + j, vertex.x, vertex.y, vertex.z);
          uvs.setXY(i * 4 + j, uv.getX(j), uv.getY(j));
        }
      }
      positions.needsUpdate = true;
      uvs.needsUpdate = true;
      batch.geometry.setDrawRange(0, planes.length * 6);
      planes.length = 0;
    },
    dispose() {
      planes.length = 0;
      batch?.removeFromParent();
      batch?.geometry.dispose();
      batch = undefined;
    },
  };
}
