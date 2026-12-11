import * as THREE from 'three';
import { batchMobileProps } from './dota-prop-batches.js';
import { batchMobileTerrain } from './dota-terrain-batches.js';

const CELL_SIZE = 24;
const SMALL_DECOR = /^materials\/models\/props_nature\/(?:flowers|plants|mushrooms|campfire_rocks|river_rocks)[^/]*\.vmat$/i;
const MAX_DECOR_RADIUS = 1.5;
const DECOR_MIN_ZOOM_RADIUS = 44;
const DECOR_RESTORE_ZOOM_RADIUS = 38;
const DECOR_HIDE_PIXELS = 10;
const DECOR_SHOW_PIXELS = 13;

interface SmallDecor {
  mesh: THREE.Mesh;
  sphere: THREE.Sphere;
}

function useSinglePassEffects(mesh: THREE.Mesh): void {
  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  for (const material of materials) {
    if (!material.transparent || material.side !== THREE.DoubleSide || material.depthWrite) continue;
    // The web sprites are flat. The river's additive effects can blend either face first.
    const web = material.userData.vmat?.Name === 'materials/models/effects/web_fall_00.vmat';
    const additiveWater = mesh.userData.dotaWaterVisual && material.blending === THREE.AdditiveBlending;
    if (web || additiveWater) material.forceSinglePass = true;
  }
}

function collectSmallDecor(child: THREE.Object3D, decor: SmallDecor[], sphere: THREE.Sphere): void {
  child.traverseVisible(node => {
    if (!(node instanceof THREE.Mesh) || node instanceof THREE.InstancedMesh
      || node.children.length || Array.isArray(node.material)) return;
    const path = node.material.userData.vmat?.Name;
    if (typeof path !== 'string' || !SMALL_DECOR.test(path) || !node.geometry.boundingSphere) return;
    sphere.copy(node.geometry.boundingSphere).applyMatrix4(node.matrixWorld);
    if (sphere.radius > 0 && sphere.radius <= MAX_DECOR_RADIUS) {
      decor.push({ mesh: node, sphere: sphere.clone() });
    }
  });
}

/** Cull the static map in regions before Three.js visits individual props. */
export function groupDotaScenery(
  root: THREE.Object3D, mobileViewportHeight?: () => number,
) {
  const cells = new Map<string, { node: THREE.Object3D; bounds: THREE.Box3; decor: SmallDecor[] }>();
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
      if (mobileViewportHeight) useSinglePassEffects(node);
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
      cell = { node, bounds: new THREE.Box3(), decor: [] };
      cells.set(key, cell);
    }
    if (mobileViewportHeight) collectSmallDecor(child, cell.decor, sphere);
    cell.node.add(child);
    cell.bounds.union(bounds);
  }

  const regions = [...cells.values()];
  const mobileRegions = mobileViewportHeight ? regions.map(cell => cell.node) : undefined;
  const props = mobileRegions
    ? batchMobileProps(root, mobileRegions,
      new Set(regions.flatMap(cell => cell.decor.map(item => item.mesh))))
    : undefined;
  const updateTerrain = mobileRegions ? batchMobileTerrain(root, mobileRegions) : undefined;
  const frustum = new THREE.Frustum();
  const clip = new THREE.Matrix4();
  const previous = mobileViewportHeight ? {
    view: new THREE.Matrix4(),
    projection: new THREE.Matrix4(),
    height: -1,
    radius: -1,
    coordinateSystem: -1,
    reversedDepth: false,
  } : undefined;
  let trimDecor = false;
  function update(camera: THREE.Camera): void {
    camera.updateWorldMatrix(true, false);
    const height = mobileViewportHeight?.() ?? 0;
    const radius = (camera as THREE.Camera & { radius?: number }).radius ?? 0;
    if (previous) {
      // The map is static. A fixed camera and viewport reuse the previous selection.
      if (previous.height === height && previous.radius === radius
        && previous.coordinateSystem === camera.coordinateSystem && previous.reversedDepth === camera.reversedDepth
        && previous.view.equals(camera.matrixWorldInverse) && previous.projection.equals(camera.projectionMatrix)) return;
      previous.view.copy(camera.matrixWorldInverse);
      previous.projection.copy(camera.projectionMatrix);
      previous.height = height;
      previous.radius = radius;
      previous.coordinateSystem = camera.coordinateSystem;
      previous.reversedDepth = camera.reversedDepth;
    }
    clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(clip, camera.coordinateSystem, camera.reversedDepth);
    trimDecor = height > 0 && radius >= (trimDecor ? DECOR_RESTORE_ZOOM_RADIUS : DECOR_MIN_ZOOM_RADIUS);
    const view = camera.matrixWorldInverse.elements;
    const projectionScale = height * camera.projectionMatrix.elements[5];
    for (const { node, bounds, decor } of regions) {
      node.visible = frustum.intersectsBox(bounds);
      if (!node.visible) continue;
      // Apply distance visibility before selecting the instances to draw.
      for (const item of decor) {
        if (!trimDecor) { item.mesh.visible = true; continue; }
        const { x, y, z } = item.sphere.center;
        // Use the nearest side of the sphere to avoid hiding props that are still large on screen.
        const depth = -(x * view[2] + y * view[6] + z * view[10] + view[14]) - item.sphere.radius;
        const diameter = depth > 0 ? item.sphere.radius * projectionScale / depth : Infinity;
        item.mesh.visible = diameter >= (item.mesh.visible ? DECOR_HIDE_PIXELS : DECOR_SHOW_PIXELS);
      }
    }
    props?.update(frustum);
    updateTerrain?.(frustum);
  }

  return {
    update,
    dispose() {
      props?.dispose();
    },
  };
}
