import * as THREE from 'three';

interface Tile {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  region: THREE.Object3D;
  sphere: THREE.Sphere;
}

function isTerrainTile(node: THREE.Object3D): node is Tile['mesh'] {
  if (!(node instanceof THREE.Mesh) || node instanceof THREE.InstancedMesh || node instanceof THREE.SkinnedMesh
    || node.children.length || node.castShadow || !node.frustumCulled || node.morphTargetInfluences
    || node.userData.dotaWaterVisual || node.matrixWorld.determinant() <= 0) return false;
  const { material, geometry } = node;
  if (!(material instanceof THREE.MeshStandardMaterial) || material.transparent || material.alphaTest > 0
    || !material.depthWrite || !material.depthTest || material.wireframe) return false;
  const path = material.userData.vmat?.Name;
  return typeof path === 'string' && path.startsWith('materials/blends/')
    && geometry.index !== null && geometry.index.count % 3 === 0 && geometry.boundingSphere !== null
    && geometry.drawRange.start === 0 && geometry.drawRange.count >= geometry.index.count
    && geometry.getAttribute('position')?.itemSize === 3 && geometry.getAttribute('normal')?.itemSize === 3
    && geometry.getAttribute('uv')?.itemSize === 2
    && Object.keys(geometry.attributes).every(name => ['position', 'normal', 'uv', 'tangent'].includes(name))
    && (!geometry.getAttribute('tangent') || geometry.getAttribute('tangent').itemSize === 4);
}

function createTerrainBatch(root: THREE.Object3D, tiles: Tile[], toRoot: THREE.Matrix4) {
  const first = tiles[0].mesh;
  const hasTangents = first.geometry.hasAttribute('tangent');
  const vertexCount = tiles.reduce((sum, { mesh }) => sum + mesh.geometry.getAttribute('position').count, 0);
  const indexCount = tiles.reduce((sum, { mesh }) => sum + mesh.geometry.index!.count, 0);
  const geometry = new THREE.BufferGeometry();
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const tangents = hasTangents ? new Float32Array(vertexCount * 4) : undefined;
  const IndexArray = vertexCount <= 65_535 ? Uint16Array : Uint32Array;
  const indices = new IndexArray(indexCount);
  // WebGPU uploads require four-byte alignment even for 16-bit indices.
  const visibleIndices = new IndexArray(indexCount + indexCount % 2);
  const index = new THREE.BufferAttribute(visibleIndices, 1).setUsage(THREE.DynamicDrawUsage);
  const transform = new THREE.Matrix4();
  const normalMatrix = new THREE.Matrix3();
  const point = new THREE.Vector3();
  let vertexOffset = 0;
  let indexOffset = 0;
  const parts = tiles.map(({ mesh, region, sphere }) => {
    const source = mesh.geometry;
    const { position, normal, uv, tangent } = source.attributes;
    transform.multiplyMatrices(toRoot, mesh.matrixWorld);
    normalMatrix.getNormalMatrix(transform);
    for (let i = 0; i < position.count; i++) {
      const vertex = vertexOffset + i;
      point.fromBufferAttribute(position, i).applyMatrix4(transform).toArray(positions, vertex * 3);
      point.fromBufferAttribute(normal, i).applyNormalMatrix(normalMatrix).toArray(normals, vertex * 3);
      uvs[vertex * 2] = uv.getX(i);
      uvs[vertex * 2 + 1] = uv.getY(i);
      if (tangents) {
        point.fromBufferAttribute(tangent, i).transformDirection(transform).toArray(tangents, vertex * 4);
        tangents[vertex * 4 + 3] = tangent.getW(i);
      }
    }
    const sourceIndex = source.index!;
    for (let i = 0; i < sourceIndex.count; i++) {
      indices[indexOffset + i] = sourceIndex.getX(i) + vertexOffset;
    }
    const tileIndices = indices.subarray(indexOffset, indexOffset + sourceIndex.count);
    vertexOffset += position.count;
    indexOffset += sourceIndex.count;
    mesh.removeFromParent();
    return { region, sphere, indices: tileIndices, offset: -1 };
  });
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  if (tangents) geometry.setAttribute('tangent', new THREE.BufferAttribute(tangents, 4));
  geometry.setIndex(index);
  geometry.setDrawRange(0, 0);

  // The map container disposes the attached geometry and shared material.
  const batch = new THREE.Mesh(geometry, first.material);
  batch.name = 'Dota terrain · ' + first.material.name;
  batch.receiveShadow = first.receiveShadow;
  batch.renderOrder = first.renderOrder;
  batch.layers.mask = first.layers.mask;
  batch.matrixAutoUpdate = false;
  batch.matrixWorldAutoUpdate = false;
  batch.matrixWorld.copy(root.matrixWorld);
  batch.frustumCulled = false;
  batch.visible = false;
  batch.userData.pickable = false;
  batch.raycast = () => {};
  root.add(batch);

  return (frustum: THREE.Frustum) => {
    let count = 0;
    let dirtyStart = Infinity;
    let dirtyEnd = 0;
    for (const part of parts) {
      if (!part.region.visible || !frustum.intersectsSphere(part.sphere)) {
        part.offset = -1;
        continue;
      }
      if (part.offset !== count) {
        part.offset = count;
        visibleIndices.set(part.indices, count);
        dirtyStart = Math.min(dirtyStart, count);
        dirtyEnd = count + part.indices.length;
      }
      count += part.indices.length;
    }
    geometry.setDrawRange(0, count);
    batch.visible = count > 0;
    if (dirtyEnd > 0) {
      const pending = index.updateRanges[0];
      const alignedStart = dirtyStart - dirtyStart % 2;
      const alignedEnd = dirtyEnd + dirtyEnd % 2;
      const start = Math.min(alignedStart, pending?.start ?? alignedStart);
      const end = Math.max(alignedEnd, pending ? pending.start + pending.count : alignedEnd);
      index.clearUpdateRanges();
      index.addUpdateRange(start, end - start);
      index.needsUpdate = true;
    }
  };
}

/** Share static vertex data while submitting indices only for tiles visible in this view. */
export function batchMobileTerrain(root: THREE.Object3D, regions: readonly THREE.Object3D[]) {
  const groups = new Map<string, Tile[]>();
  for (const region of regions) {
    region.traverseVisible(node => {
      if (!isTerrainTile(node)) return;
      const key = [node.material.id, node.receiveShadow, node.renderOrder, node.layers.mask,
        node.geometry.hasAttribute('tangent')].join('/');
      const tile = { mesh: node, region, sphere: node.geometry.boundingSphere!.clone().applyMatrix4(node.matrixWorld) };
      const group = groups.get(key);
      if (group) group.push(tile);
      else groups.set(key, [tile]);
    });
  }
  const toRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const batches = [...groups.values()].filter(tiles => tiles.length >= 2)
    .map(tiles => createTerrainBatch(root, tiles, toRoot));
  return (frustum: THREE.Frustum) => {
    for (const update of batches) update(frustum);
  };
}
