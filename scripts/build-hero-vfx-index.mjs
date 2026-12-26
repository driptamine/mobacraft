// Inventories every Dota 2 hero particle effect (VPCF) shipped in the VPK.
//
// Source2Viewer CLI lists the archive and decompiles the hero particle
// definitions to text (in a temp folder). We parse the K/V so the catalog has
// per-effect class names, texture/model dependencies and exact compressed
// byte sizes. No game assets are copied into the repo; only the index is
// written, so the output stays reviewable and small.
//
// Output:
//   src/vfx/catalog.json      all hero effects + per-hero summaries
//   src/vfx/projectiles.json  attack/projectile effects with detailed deps
//   src/vfx/summary.json      tiny aggregate used by the runtime helpers
//
// Run: npm run vfx:build
// Needs: source2viewer-cli (or SOURCE2VIEWER_CLI) and the Dota 2 VPK
// (DOTA_VPK overrides the default Steam path).
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'src', 'vfx');
const cli = process.env.SOURCE2VIEWER_CLI || 'source2viewer-cli';
const archive = process.env.DOTA_VPK || join(
  homedir(),
  'Library/Application Support/Steam/steamapps/common/dota 2 beta/game/dota/pak01_dir.vpk',
);

const args = process.argv.slice(2);
const textDirArg = args.indexOf('--text-dir');
const suppliedTextDir = textDirArg >= 0 ? args[textDirArg + 1] : null;

const MB = 1024 * 1024;
const round = (bytes) => Number((bytes / MB).toFixed(2));

async function walk(dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await walk(path));
    else if (entry.name.endsWith('.vpcf')) files.push(path);
  }
  return files;
}

function listingMap(text) {
  const map = new Map();
  for (const line of text.split('\n')) {
    const match = /^(\S+)\s+CRC:\S+\s+size:(\d+)$/.exec(line.trim());
    if (match) map.set(match[1], Number(match[2]));
  }
  return map;
}

function categoryOf(name) {
  if (/base_attack|projectile/.test(name)) return 'projectile';
  if (/_attack|attack_/.test(name)) return 'attack';
  if (/ambient|idle|loadout|spawn|respawn|death|portrait|_base$|_run$|walk|victory|defeat|taunt|rare|model|_loadout/.test(name)) {
    return 'ambient';
  }
  return 'ability';
}

function kindOf(path) {
  const ext = path.split('.').pop();
  return { vtex: 'texture', vmdl: 'model', vpcf: 'effect', vmat: 'material', vsnd: 'sound', vsnap: 'snapshot' }[ext] || ext;
}

const temp = suppliedTextDir ? null : await mkdtemp(join(tmpdir(), 'dota-hero-vfx-'));
const textDir = suppliedTextDir || temp;
try {
  const { stdout: listText } = await run(cli, ['-i', archive, '--vpk_list'], {
    maxBuffer: 64 * 1024 * 1024,
    timeout: 120000,
  });
  const sizes = listingMap(listText);

  if (!suppliedTextDir) {
    console.log('Decompiling hero particles…');
    await run(cli, [
      '-i', archive, '-f', 'particles/units/heroes/', '-e', 'vpcf_c', '-d',
      '-o', textDir, '--threads', String(Math.max(2, Math.min(8, (await import('node:os')).cpus().length))),
    ], { maxBuffer: 256 * 1024 * 1024, timeout: 600000 });
  }

  const files = await walk(textDir);
  const heroes = {};
  const assets = new Map();
  const classStats = new Map();
  const totals = { effects: 0, bytes: 0, projectileEffects: 0, projectileBytes: 0, projectileSystems: 0 };
  const categories = {};
  let textBytes = 0;

  for (const file of files.sort()) {
    const rel = relative(textDir, file).replaceAll('\\', '/');
    const vpcf = rel + '_c';
    if (!vpcf.startsWith('particles/units/heroes/')) continue;
    const parts = rel.split('/');
    if (parts.length < 5) continue;
    const folder = parts[3];
    if (!folder.startsWith('hero_')) continue;
    const name = parts[parts.length - 1].replace(/\.vpcf$/, '');
    const text = await readFile(file, 'utf8');
    textBytes += Buffer.byteLength(text);

    const classes = [...new Set([...text.matchAll(/_class\s*=\s*"([^"]+)"/g)].map((m) => m[1]))];
    const resources = [...new Set([...text.matchAll(/resource:"([^"]+)"/g)].map((m) => m[1]))];
    const textures = resources.filter((p) => p.endsWith('.vtex'));
    const models = resources.filter((p) => p.endsWith('.vmdl'));
    const children = resources.filter((p) => p.endsWith('.vpcf'));
    const bytes = sizes.get(vpcf) ?? 0;
    const maxParticles = Number(/m_nMaxParticles\s*=\s*(\d+)/.exec(text)?.[1] ?? 0);
    const category = categoryOf(name);
    const effect = {
      name, category, bytes, maxParticles,
      classes, textures, models, children,
      resources,
    };
    for (const className of classes) classStats.set(className, (classStats.get(className) ?? 0) + 1);

    const hero = heroes[folder] ??= {
      id: folder.replace(/^hero_/, ''),
      folder,
      files: 0, bytes: 0,
      categories: {}, assets: new Set(),
      effects: [],
    };
    hero.files++;
    hero.bytes += bytes;
    const bucket = hero.categories[category] ??= { files: 0, bytes: 0 };
    bucket.files++;
    bucket.bytes += bytes;

    const c = categories[category] ??= { effects: 0, bytes: 0 };
    c.effects++;
    c.bytes += bytes;

    totals.effects++;
    totals.bytes += bytes;
    if (category === 'projectile') {
      totals.projectileEffects++;
      totals.projectileBytes += bytes;
      if (/(_base_attack|_projectile)$/.test(name)) totals.projectileSystems++;
    }

    for (const resource of resources) {
      const key = resource + '_c';
      const asset = assets.get(key) ?? { path: key, kind: kindOf(resource), bytes: sizes.get(key) ?? 0, users: 0 };
      asset.users++;
      assets.set(key, asset);
      hero.assets.add(key);
    }

    hero.effects.push({ name, category, bytes, maxParticles, classes, textures, models, children, resources });
  }

  // Per-hero dependency weight is local-unique; global weight dedupes across heroes.
  const assetList = [...assets.values()];
  const assetTotals = {};
  let assetBytes = 0;
  for (const asset of assetList) {
    assetBytes += asset.bytes;
    const bucket = assetTotals[asset.kind] ??= { assets: 0, bytes: 0, missing: 0 };
    bucket.assets++;
    bucket.bytes += asset.bytes;
    if (!asset.bytes) bucket.missing++;
  }

  const projectileAssets = new Set();
  const abilityAssets = new Set();
  for (const hero of Object.values(heroes)) {
    for (const effect of hero.effects) {
      if (effect.category === 'projectile') {
        for (const resource of effect.resources) projectileAssets.add(resource + '_c');
      } else if (effect.category === 'ability') {
        for (const resource of effect.resources) abilityAssets.add(resource + '_c');
      }
    }
  }
  let projectileAssetBytes = 0;
  for (const path of projectileAssets) projectileAssetBytes += assets.get(path)?.bytes ?? 0;
  let abilityAssetBytes = 0;
  for (const path of abilityAssets) abilityAssetBytes += assets.get(path)?.bytes ?? 0;

  const projectileHeroes = {};
  for (const [id, hero] of Object.entries(heroes)) {
    const effects = hero.effects.filter((effect) => effect.category === 'projectile');
    if (!effects.length) continue;
    projectileHeroes[id] = {
      files: effects.length,
      effects: effects.map((effect) => ({
        name: effect.name, bytes: effect.bytes, maxParticles: effect.maxParticles,
        classes: effect.classes,
        textures: effect.textures.map((path) => ({ path, bytes: assets.get(path + '_c')?.bytes ?? 0 })),
        models: effect.models.map((path) => ({ path, bytes: assets.get(path + '_c')?.bytes ?? 0 })),
        children: effect.children,
      })),
    };
  }

  const abilityHeroes = {};
  for (const [id, hero] of Object.entries(heroes)) {
    const effects = hero.effects.filter((effect) => effect.category === 'ability');
    if (!effects.length) continue;
    const localAssets = new Set();
    for (const effect of effects) for (const resource of effect.resources) localAssets.add(resource + '_c');
    let localAssetBytes = 0;
    for (const path of localAssets) localAssetBytes += assets.get(path)?.bytes ?? 0;
    abilityHeroes[id] = {
      files: effects.length,
      bytes: effects.reduce((sum, effect) => sum + effect.bytes, 0),
      assets: localAssets.size,
      assetBytes: localAssetBytes,
      effects: effects.map((effect) => [
        effect.name, effect.bytes, effect.maxParticles,
        effect.classes.length, effect.textures.length, effect.models.length,
      ]),
    };
  }

  const heroCatalog = {};
  for (const [folder, hero] of Object.entries(heroes)) {
    let heroAssetBytes = 0;
    for (const path of hero.assets) heroAssetBytes += assets.get(path)?.bytes ?? 0;
    hero.assets = hero.assets.size;
    hero.assetBytes = heroAssetBytes;
    hero.assetsMB = round(heroAssetBytes);
    hero.bytesMB = round(hero.bytes);
    hero.effects = hero.effects.map((effect) => [
      effect.name, effect.category, effect.bytes, effect.maxParticles, effect.classes.length,
    ]);
    heroCatalog[folder] = hero;
  }

  const catalog = {
    source: 'dota 2 beta/game/dota/pak01_dir.vpk',
    generatedAt: new Date().toISOString(),
    note: 'Every particles/units/heroes/**/*.vpcf_c resource. bytes are VPK compressed sizes; asset bytes are referenced dependency sizes.',
    totals: {
      ...totals,
      bytesMB: round(totals.bytes),
      projectileBytesMB: round(totals.projectileBytes),
      decompiledTextBytes: textBytes,
      decompiledTextMB: round(textBytes),
      assets: assetList.length,
      assetBytes,
      assetBytesMB: round(assetBytes),
      assetsByKind: assetTotals,
      projectileAssets: projectileAssets.size,
      projectileAssetBytes,
      projectileAssetBytesMB: round(projectileAssetBytes),
      abilityAssets: abilityAssets.size,
      abilityAssetBytes,
      abilityAssetBytesMB: round(abilityAssetBytes),
      combinedBytes: totals.bytes + assetBytes,
      combinedMB: round(totals.bytes + assetBytes),
    },
    categories,
    classStats: Object.fromEntries([...classStats].sort((a, b) => b[1] - a[1])),
    assets: Object.fromEntries(assetList.map((asset) => [asset.path, [asset.kind, asset.bytes, asset.users]])),
    heroes: heroCatalog,
  };

  const projectiles = {
    source: catalog.source,
    generatedAt: catalog.generatedAt,
    note: 'Attack and ability projectile systems with their trail/impact children and every referenced texture/model.',
    totals: {
      effects: totals.projectileEffects,
      systems: totals.projectileSystems,
      bytes: totals.projectileBytes,
      bytesMB: round(totals.projectileBytes),
      assets: projectileAssets.size,
      assetBytes: projectileAssetBytes,
      assetBytesMB: round(projectileAssetBytes),
      combinedMB: round(totals.projectileBytes + projectileAssetBytes),
    },
    heroes: projectileHeroes,
  };

  const abilities = {
    source: catalog.source,
    generatedAt: catalog.generatedAt,
    note: 'Ability VFX (everything that is not attack/projectile/ambient) with every referenced texture/model.',
    totals: {
      effects: categories.ability.effects,
      bytes: categories.ability.bytes,
      bytesMB: round(categories.ability.bytes),
      assets: abilityAssets.size,
      assetBytes: abilityAssetBytes,
      assetBytesMB: round(abilityAssetBytes),
      combinedMB: round(categories.ability.bytes + abilityAssetBytes),
    },
    heroes: abilityHeroes,
  };

  // Compact per-hero summary for runtime import (no class lists or deps).
  const summary = {
    source: catalog.source,
    generatedAt: catalog.generatedAt,
    totals: {
      effects: totals.effects,
      bytes: totals.bytes,
      bytesMB: round(totals.bytes),
      projectileEffects: totals.projectileEffects,
      projectileBytes: totals.projectileBytes,
      projectileBytesMB: round(totals.projectileBytes),
      assetBytes,
      assetBytesMB: round(assetBytes),
      abilityEffects: categories.ability.effects,
      abilityBytes: categories.ability.bytes,
      abilityBytesMB: round(categories.ability.bytes),
      abilityAssetBytes,
      abilityAssetBytesMB: round(abilityAssetBytes),
      combinedMB: round(totals.bytes + assetBytes),
    },
    heroes: Object.fromEntries(Object.entries(heroes).map(([id, hero]) => [id, {
      files: hero.files,
      bytes: hero.bytes,
      bytesMB: round(hero.bytes),
      projectiles: hero.categories.projectile?.files ?? 0,
      projectileBytes: hero.categories.projectile?.bytes ?? 0,
    }])),
  };

  await mkdir(out, { recursive: true });
  await writeFile(join(out, 'catalog.json'), JSON.stringify(catalog));
  await writeFile(join(out, 'projectiles.json'), JSON.stringify(projectiles, null, 2) + '\n');
  await writeFile(join(out, 'abilities.json'), JSON.stringify(abilities, null, 2) + '\n');
  await writeFile(join(out, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');

  console.log(`Wrote ${totals.effects} effects · ${round(totals.bytes)} MB VPCF · ` +
    `${assetList.length} assets · ${round(assetBytes)} MB deps · ${round(totals.bytes + assetBytes)} MB total`);
  console.log(`Projectiles: ${totals.projectileEffects} effects · ${round(totals.projectileBytes)} MB · ` +
    `${projectileAssets.size} assets · ${round(projectileAssetBytes)} MB deps`);
} finally {
  if (temp) await rm(temp, { recursive: true, force: true });
}
