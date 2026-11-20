import * as THREE from 'three';
import { modelUrl } from '../render/assets.js';

// Sprite frames decoded from Dota 2 VPCF particle materials by
// `npm run particles:batch3`. Textures are shared by every shot and impact, so
// they are cached for the lifetime of the page (the same way hero GLBs are).
const textures = new Map<string, THREE.Texture | null>();
const failed = new Set<string>();

export function vpcfTexture(name: string | null | undefined): THREE.Texture | null {
  if (!name || failed.has(name) || textures.has(name)) {
    return textures.get(name) ?? null;
  }
  if (typeof document === 'undefined' || typeof document.createElementNS !== 'function') {
    return null;
  }
  const texture = new THREE.TextureLoader().load(
    modelUrl(`batches/3/particles/textures/${name}.png`),
    undefined,
    undefined,
    () => { failed.add(name); textures.set(name, null); },
  );
  texture.colorSpace = THREE.SRGBColorSpace;
  // Cached for every shot: per-shot material disposal must not free it.
  texture.userData.shared = true;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  textures.set(name, texture);
  return texture;
}
