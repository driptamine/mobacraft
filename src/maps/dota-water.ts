import * as THREE from 'three';
import { sampleDotaHeight, type DotaSurface } from './dota-surface.js';

const riverSurface = /\/water_generic_000(?:_slope)?\.vmat$/i;
const shoreSprite = /\/water_edges_0[01]\.vmat$/i;
const waterEffect = /\/(?:water_flow|riverflow|(?:fountain_)?waterfall_\w+)\.vmat$/i;

const WATER_VISIBILITY_KEY = 'mobacraft.dotaWaterVisible';

function savedVisibility(): boolean {
  try { return localStorage.getItem(WATER_VISIBILITY_KEY) !== 'false'; }
  catch { return true; }
}

function makeRippleTexture() {
  const size = 128;
  const normals = new Uint8Array(size * size * 4);
  const normal = new THREE.Vector3();
  const wave = (u: number, v: number) => {
    const angle = Math.PI * 2;
    return .54 * Math.sin(angle * (2 * u + 7 * v) + 1.7 * Math.sin(angle * (3 * u - v)))
      + .29 * Math.sin(angle * (5 * u - 4 * v)) + .17 * Math.sin(angle * (7 * u + 12 * v));
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      const height = wave(u, v);
      const i = (y * size + x) * 4;
      normal.set(height - wave(u + 1 / size, v), height - wave(u, v + 1 / size), 1.4).normalize();
      normals.set([(normal.x + 1) * 127.5, (normal.y + 1) * 127.5, (normal.z + 1) * 127.5, 255], i);
    }
  }
  const texture = new THREE.DataTexture(normals, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

interface DotaWater {
  readonly visible: boolean;
  setVisible(visible: boolean): void;
  update(): void;
  dispose(): void;
}

/** Paint the authored river geometry so banks and water heights stay aligned. */
export function installDotaWater(root: THREE.Object3D, surface: DotaSurface): DotaWater | undefined {
  let ripple: THREE.DataTexture | undefined;
  let visible = savedVisibility();
  const visuals = new Map<THREE.Mesh, boolean>();
  const replacements = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  const originalMeshes: { mesh: THREE.Mesh; geometry: THREE.BufferGeometry; material: THREE.Material | THREE.Material[] }[] = [];
  const shallow = new THREE.Color(0x9fc6cc), deep = new THREE.Color(0x386f82);
  const tint = new THREE.Color();
  const point = new THREE.Vector3();
  root.updateMatrixWorld(true);
  root.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return;
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    if (materials.every(mat => shoreSprite.test(mat.userData.vmat?.Name ?? ''))) {
      // Baked shore sprites lack their edge fade and expose the polygon outlines.
      node.visible = false;
      return;
    }
    const isWaterEffect = materials.every(mat => waterEffect.test(mat.userData.vmat?.Name ?? ''));
    if (isWaterEffect) visuals.set(node, node.visible);
    if (isWaterEffect && materials.every(mat => mat.userData.vmat?.IntParams?.F_ADDITIVE_BLEND)) {
      // These sprites encode empty areas in black for additive compositing.
      node.renderOrder = 2;
      for (const mat of materials) {
        mat.blending = THREE.AdditiveBlending;
        mat.transparent = true;
        mat.depthWrite = false;
      }
    }
    if (!materials.every(mat => mat instanceof THREE.MeshStandardMaterial && riverSurface.test(mat.userData.vmat?.Name ?? ''))) return;

    visuals.set(node, node.visible);
    ripple ??= makeRippleTexture();
    const positions = node.geometry.getAttribute('position');
    const uv = new Float32Array(positions.count * 2);
    const colors = new Float32Array(positions.count * 4);
    for (let i = 0; i < positions.count; i++) {
      point.fromBufferAttribute(positions, i).applyMatrix4(node.matrixWorld);
      // World-space UVs keep the waves continuous across the exported river tiles.
      const depth = Math.max(0, point.y - sampleDotaHeight(surface, point.x, point.z));
      const absorption = 1 - Math.exp(-1.8 * depth);
      tint.lerpColors(shallow, deep, absorption).toArray(colors, i * 4);
      colors[i * 4 + 3] = .34 + .58 * absorption;
      uv[i * 2] = point.x / 22;
      uv[i * 2 + 1] = point.z / 22;
    }
    originalMeshes.push({ mesh: node, geometry: node.geometry, material: node.material });
    node.geometry = node.geometry.clone();
    node.geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    node.geometry.deleteAttribute('tangent');
    node.geometry.setAttribute('color', new THREE.BufferAttribute(colors, 4));
    const normalMap = ripple;
    const waterMaterials = materials.map(original => {
      let water = replacements.get(original);
      if (!water) {
        // Alpha blending keeps the river translucent without a transmission pass.
        water = new THREE.MeshStandardMaterial({
          vertexColors: true, transparent: true, depthWrite: false,
          roughness: .28, normalMap, normalScale: new THREE.Vector2(.42, .42),
          side: original.side,
        });
        water.name = original.name;
        water.userData = original.userData;
        replacements.set(original, water);
      }
      return water;
    });
    node.material = Array.isArray(node.material) ? waterMaterials : waterMaterials[0];
  });
  if (!visuals.size) return;
  for (const mesh of visuals.keys()) mesh.userData.dotaWaterVisual = true;
  const normalMap = ripple;
  const applyVisibility = () => {
    for (const [mesh, originallyVisible] of visuals) mesh.visible = visible && originallyVisible;
  };
  applyVisibility();
  return {
    get visible() { return visible; },
    setVisible(enabled) {
      visible = enabled;
      applyVisibility();
      try { localStorage.setItem(WATER_VISIBILITY_KEY, String(enabled)); }
      catch { /* Session setting still works. */ }
    },
    update() {
      if (!visible || !normalMap) return;
      const seconds = performance.now() / 1000;
      normalMap.offset.set((seconds * .012) % 1, -(seconds * .009) % 1);
    },
    dispose() {
      for (const { mesh, geometry, material } of originalMeshes) {
        mesh.geometry.dispose();
        mesh.geometry = geometry;
        mesh.material = material;
      }
      for (const material of replacements.values()) material.dispose();
      normalMap?.dispose();
      for (const [mesh, originallyVisible] of visuals) {
        mesh.visible = originallyVisible;
        delete mesh.userData.dotaWaterVisual;
      }
    },
  };
}

/** Sample the rendered river separately from the walkable heightfield. */
export function makeDotaWaterSampler(root: THREE.Object3D): (x: number, z: number) => number | undefined {
  const water: { mesh: THREE.Mesh; bounds: THREE.Box3 }[] = [];
  let top = -Infinity;
  root.updateMatrixWorld(true);
  root.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return;
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    if (!materials.every(mat => /\/(?:water_generic_000(?:_slope)?|water_flow|riverflow)\.vmat$/i.test(mat.userData.vmat?.Name || ''))) return;
    const bounds = new THREE.Box3().setFromObject(node);
    if (bounds.isEmpty()) return;
    top = Math.max(top, bounds.max.y);
    water.push({ mesh: node, bounds });
  });
  const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, -1, 0));
  const hits: THREE.Intersection[] = [];
  return (x, z) => {
    hits.length = 0;
    ray.ray.origin.set(x, top + 1, z);
    for (const { mesh, bounds } of water) {
      if (x < bounds.min.x || x > bounds.max.x || z < bounds.min.z || z > bounds.max.z) continue;
      // Map mesh picking is disabled; use the original mesh raycast here.
      THREE.Mesh.prototype.raycast.call(mesh, ray, hits);
    }
    return hits.length ? Math.max(...hits.map(hit => hit.point.y)) : undefined;
  };
}
