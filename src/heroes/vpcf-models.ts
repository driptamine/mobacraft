import * as THREE from 'three';
import { modelUrl } from '../render/assets.js';
import { loadGltf } from '../render/gltf-models.js';

// Projectile models exported from VPCF C_OP_RenderModels renderers (for
// example Mirana's arrow). The GLB is loaded once, then cloned per shot; the
// cached template owns the geometry/material, so clones must not dispose them.
const templates = new Map<string, THREE.Object3D | null>();
const pending = new Map<string, Promise<THREE.Object3D | null>>();

function markShared(root: THREE.Object3D): void {
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (mesh.geometry) mesh.geometry.userData.shared = true;
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if (material) material.userData.shared = true;
    }
  });
}

function cloneTemplate(template: THREE.Object3D, scale: number): THREE.Object3D {
  const clone = template.clone(true);
  clone.scale.multiplyScalar(scale);
  clone.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (mesh.isMesh) mesh.raycast = () => {};
  });
  return clone;
}

export function preloadVpcfModel(name: string): Promise<THREE.Object3D | null> {
  if (templates.has(name)) return Promise.resolve(templates.get(name) ?? null);
  const running = pending.get(name);
  if (running) return running;
  // Headless tests have no real document; skip the network/loader path.
  if (typeof document === 'undefined' || typeof document.createElementNS !== 'function') {
    return Promise.resolve(null);
  }
  const promise = loadGltf(modelUrl(`batches/3/particles/models/${name}.glb`))
    .then((container) => {
      markShared(container.scene);
      templates.set(name, container.scene);
      return container.scene;
    })
    .catch(() => {
      templates.set(name, null);
      return null;
    })
    .finally(() => pending.delete(name));
  pending.set(name, promise);
  return promise;
}

/** Adds the model now if cached, otherwise as soon as its download finishes. */
export function attachVpcfModel(parent: THREE.Object3D, name: string | null | undefined, scale = 1): boolean {
  if (!name || parent.userData.vpcfModel === name) return false;
  parent.userData.vpcfModel = name;
  const template = templates.get(name);
  if (template) {
    parent.add(cloneTemplate(template, scale));
    return true;
  }
  if (!templates.has(name)) {
    void preloadVpcfModel(name).then((loaded) => {
      if (loaded && !parent.userData.disposed) parent.add(cloneTemplate(loaded, scale));
    });
  }
  return false;
}
