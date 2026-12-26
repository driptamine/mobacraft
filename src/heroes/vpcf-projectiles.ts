import type { ShotShape, ShotStyle } from './hero-kits.js';

// Batch 3 attack projectiles are taken from Dota 2 VPCF particles; the source
// definitions, decoded sprites/models and colors live in batches/3/particles
// (built by `npm run particles:batch3`). This table is the small runtime copy
// so the game never has to fetch or parse a VPCF resource.
export interface VpcfProjectile {
  vpcf: string;
  model?: string;
  texture?: string;
  head?: string;
  trail?: string;
  impact?: string;
  launch?: string;
  flare?: string;
  smokeTint?: number;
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
  batrider: {
    vpcf: 'particles/units/heroes/hero_batrider/batrider_base_attack.vpcf_c',
    // Sparks trail core with fire_particle and smoke3 child emitters.
    texture: 'sparks', head: 'sparks', trail: 'batrider_fire', launch: 'batrider_smoke',
    impact: 'batrider_fire', smokeTint: 0xff5a1e, spriteOnly: true,
    color: 0xff3a05, shape: 'tracer', speed: 38,
  },
  disruptor: {
    vpcf: 'particles/units/heroes/hero_disruptor/disruptor_base_attack.vpcf_c',
    // Sparks core plus electrical_arc, glow and spark child emitters.
    texture: 'sparks', head: 'sparks', trail: 'disruptor_arc',
    impact: 'disruptor_glow', flare: 'disruptor_glow', spriteOnly: true,
    color: 0x33d6ff, shape: 'tracer', speed: 42,
  },
  luna: {
    vpcf: 'particles/units/heroes/hero_luna/luna_base_attack.vpcf_c',
    // C_OP_RenderModels child: the glaive itself, with a beam_hotwhite trail.
    model: 'luna_weapon', trail: 'luna_trail', impact: 'luna_impact',
    color: 0x8bb7ff, shape: 'tracer', speed: 44,
  },
  rubick: {
    vpcf: 'particles/units/heroes/hero_rubick/rubick_base_attack.vpcf_c',
    // Green fluid_hit projectile with beam_arc/beam_smoke ropes.
    texture: 'rubick_beam', head: 'rubick_fluid', trail: 'rubick_smoke',
    impact: 'lich_fleck', spriteOnly: true,
    color: 0x4dff45, shape: 'tracer', speed: 36,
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
    head: projectile.head,
    trail: projectile.trail,
    impact: projectile.impact,
    launch: projectile.launch,
    flare: projectile.flare,
    smokeTint: projectile.smokeTint,
    spriteOnly: projectile.spriteOnly,
  };
}
