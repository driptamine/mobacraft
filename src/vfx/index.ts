import summary from './summary.json';

/** One effect row from catalog.json: [name, category, bytes, maxParticles, classCount]. */
export type VfxEffectTuple = [name: string, category: VfxCategory, bytes: number, maxParticles: number, classes: number];

export type VfxCategory = 'projectile' | 'attack' | 'ability' | 'ambient';

export interface VfxHeroSummary {
  files: number;
  bytes: number;
  bytesMB: number;
  projectiles: number;
  projectileBytes: number;
}

export interface VfxTotals {
  effects: number;
  bytes: number;
  bytesMB: number;
  projectileEffects: number;
  projectileBytes: number;
  projectileBytesMB: number;
  assetBytes: number;
  assetBytesMB: number;
  combinedMB: number;
}

export interface VfxSummary {
  source: string;
  generatedAt: string;
  totals: VfxTotals;
  heroes: Record<string, VfxHeroSummary>;
}

/** Compact totals + per-hero sizes. Full data lives in catalog.json/projectiles.json. */
export const VFX_SUMMARY = summary as VfxSummary;
export const VFX_TOTALS = VFX_SUMMARY.totals;
export const VFX_HEROES = VFX_SUMMARY.heroes;

/** Look up a hero by folder id (`lich`, `crystalmaiden_persona`, …). */
export function heroVfx(id: string): VfxHeroSummary | undefined {
  return VFX_HEROES[id];
}

/** Heroes with at least one attack/ability projectile effect, largest first. */
export function projectileHeroes(): Array<[id: string, hero: VfxHeroSummary]> {
  return Object.entries(VFX_HEROES)
    .filter(([, hero]) => hero.projectiles > 0)
    .sort((a, b) => b[1].projectileBytes - a[1].projectileBytes);
}

/** Heroes with the most effect data, largest first. */
export function heaviestHeroes(limit = 10): Array<[id: string, hero: VfxHeroSummary]> {
  return Object.entries(VFX_HEROES)
    .sort((a, b) => b[1].bytes - a[1].bytes)
    .slice(0, limit);
}
