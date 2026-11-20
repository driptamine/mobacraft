import type { ShotShape, ShotStyle } from './hero-kits.js';

// Batch 3 attack projectiles are taken from Dota 2 VPCF particles; the source
// definitions, decoded sprites/models and colors live in batches/3/particles
// (built by `npm run particles:batch3`). This table is the small runtime copy
// so the game never has to fetch or parse a VPCF resource.
export interface VpcfProjectile {
  vpcf: string;
  model?: string;
  texture?: string;
  trail?: string;
  impact?: string;
  launch?: string;
  flare?: string;
  /** Draw only VPCF sprites; skip the procedural head/trail geometry. */
  spriteOnly?: boolean;
  color: number;
  shape: ShotShape;
  speed: number;
}

export const VPCF_PROJECTILES: Readonly<Record<string, VpcfProjectile>> = {
  mirana: {
    vpcf: 'particles/units/heroes/hero_mirana/mirana_base_attack.vpcf_c',
    // C_OP_RenderModels projectile plus the trail/impact sprite emitters.
    model: 'mirana_arrow', trail: 'beam_smoke', impact: 'vistasmoke',
    color: 0xc9e9ff, shape: 'arrow', speed: 46,
  },
  lich: {
    vpcf: 'particles/units/heroes/hero_lich/lich_base_attack.vpcf_c',
    // C_OP_RenderTrails: sparks seq7 is the whole comet (bright core + tail).
    // The child emitters supply the aircraft_blue glow, fleks3 trail shards,
    // the smoke3b launch puff and the sparks seq3 explosion.
    texture: 'lich_sparks', trail: 'lich_fleck', impact: 'lich_impact',
    launch: 'lich_smoke', flare: 'lich_flare', spriteOnly: true,
    color: 0x70e1f9, shape: 'tracer', speed: 34,
  },
};

export function vpcfProjectile(key: string | null | undefined): VpcfProjectile | undefined {
  return key ? VPCF_PROJECTILES[key] : undefined;
}

/** Primary shot descriptor for a hero kit (color is supplied by the kit). */
export function vpcfShot(key: string): Omit<ShotStyle, 'color'> | undefined {
  const projectile = vpcfProjectile(key);
  return projectile && {
    shape: projectile.shape,
    speed: projectile.speed,
    particle: projectile.texture,
    model: projectile.model,
    trail: projectile.trail,
    impact: projectile.impact,
    launch: projectile.launch,
    flare: projectile.flare,
    spriteOnly: projectile.spriteOnly,
  };
}
