import type { HeroKit } from './hero-kits.js';
import { VPCF_PROJECTILES, vpcfShot } from './vpcf-projectiles.js';
import { preloadVpcfModel } from './vpcf-models.js';
import { vpcfTexture } from './vpcf-textures.js';

// Batch 3 combat kits. Mirana and Lich are wired to their Dota VPCF attack
// projectiles (see batches/3/particles/manifest.json); the rest of the batch is
// left untouched until their particles are added.
const color = (key: string) => VPCF_PROJECTILES[key].color;

export const batch3Kits: Readonly<Record<string, HeroKit>> = {
  mirana: {
    name: 'Mirana', color: color('mirana'), primary: vpcfShot('mirana'), castClip: 'attack_anim',
    abilities: [],
  },
  lich: {
    name: 'Lich', color: color('lich'), primary: vpcfShot('lich'), castClip: 'attack1_anim',
    abilities: [],
  },
};

// Warm the VPCF models/textures while the match loads so the first shot is
// already the real Dota projectile, not a placeholder.
if (typeof document !== 'undefined' && typeof document.createElementNS === 'function') {
  for (const projectile of Object.values(VPCF_PROJECTILES)) {
    if (projectile.model) void preloadVpcfModel(projectile.model);
    for (const name of [projectile.texture, projectile.trail, projectile.impact, projectile.launch, projectile.flare]) {
      if (name) vpcfTexture(name);
    }
  }
}
