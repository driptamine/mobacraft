import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';

globalThis.window = { addEventListener() {} };
globalThis.document = { getElementById: () => null, querySelector: () => null };
const core = await import('../src/core/scene.js');
const { World } = await import('../src/core/ecs.js');
const { castHeroAbility, systemHeroCombat } = await import('../src/heroes/hero-combat.js');
const { clearHeroEffects } = await import('../src/heroes/hero-effects.js');
const { kitFor } = await import('../src/heroes/hero-kits.js');
const { VPCF_PROJECTILES } = await import('../src/heroes/vpcf-projectiles.js');
const { _squadFireAll } = await import('../src/systems/squad.js');

const manifest = JSON.parse(fs.readFileSync('batches/3/particles/manifest.json', 'utf8'));

function fixture() {
  const scene = new THREE.Scene();
  core.__setSceneCameraForTests(scene, { target: new THREE.Vector3() });
  const world = new World();
  core.setWorld(world);
  world.addSystem(systemHeroCombat);
  return { scene, world };
}

function spawn(world, unitType, team, x, z, hp = 600) {
  const squad = world.createEntity(), soldier = world.createEntity();
  const root = new THREE.Group();
  root.position.set(x, 0, z);
  world.add(squad, 'squad', {
    unitType, team, soldiers: [soldier], position: root.position.clone(),
    attackMode: kitFor(unitType)?.primary ? 'ranged' : 'melee', projectileType: 'bullet',
  });
  const stats = world.add(soldier, 'soldier', {
    squadId: squad, hp, maxHp: 600, weapon: 'lasgun', attackCooldown: 0, attackRate: 1,
  });
  world.add(soldier, 'mesh', { root });
  return { squad, soldier, root, stats };
}

test('Mirana projectile assets are generated from her Dota VPCF particle', () => {
  assert.deepEqual(Object.keys(VPCF_PROJECTILES), ['mirana', 'lich']);
  assert.match(manifest.source, /pak01_dir\.vpk$/);
  const runtime = VPCF_PROJECTILES.mirana;
  const entry = manifest.projectiles.mirana;
  assert.ok(entry);
  assert.equal(entry.vpcf, 'particles/units/heroes/hero_mirana/mirana_base_attack.vpcf_c');
  assert.match(entry.vpcf, /\.vpcf_c$/);
  assert.equal(runtime.vpcf, entry.vpcf);
  assert.ok(fs.existsSync('batches/3/particles/vpcf/mirana.vpcf_c'));
  assert.equal(entry.color, runtime.color);
  assert.equal(entry.shape, runtime.shape);
  assert.equal(entry.speed, runtime.speed);
  assert.ok(entry.children.length > 0, 'parent VPCF references its emitters');
  assert.equal(runtime.model, 'mirana_arrow');
  assert.equal(entry.model, 'batches/3/particles/models/mirana_arrow.glb');
  const model = fs.readFileSync(entry.model);
  assert.equal(model.subarray(0, 4).toString(), 'glTF', 'VPCF render model is a real GLB');
  for (const name of [entry.trail, entry.impact]) {
    const texture = manifest.textures[name];
    assert.ok(texture, name);
    assert.match(texture.vtex, /materials\/particle\/.*\.vtex_c$/);
    assert.ok(fs.existsSync(texture.file), texture.file);
  }
  assert.equal(runtime.trail, entry.trail);
  assert.equal(runtime.impact, entry.impact);
});

test('Mirana fires her VPCF arrow and damages the target on contact', () => {
  const kit = kitFor('mirana');
  const projectile = VPCF_PROJECTILES.mirana;
  assert.ok(kit?.primary);
  assert.equal(kit.primary.shape, projectile.shape);
  assert.equal(kit.primary.model, projectile.model);
  assert.equal(kit.primary.trail, projectile.trail);
  assert.equal(kit.primary.impact, projectile.impact);
  assert.equal(kit.primary.speed, projectile.speed);

  const { scene, world } = fixture();
  const attacker = spawn(world, 'mirana', 'blue', 0, 0);
  const enemy = spawn(world, 'creep', 'red', 8, 0);
  _squadFireAll(world, attacker.squad, world.get(attacker.squad, 'squad'),
    [attacker.soldier], .05, { soldierEntityId: enemy.soldier, distance: 8 });
  assert.ok(scene.getObjectByName(`hero-shot-${projectile.shape}`));
  assert.equal(world.query('bullet').length, 0);
  assert.equal(enemy.stats.hp, 600, 'damage waits for contact');
  for (let i = 0; i < 25; i++) world.tick(.03);
  assert.ok(enemy.stats.hp < 600);
  clearHeroEffects(world);
  assert.equal(scene.children.length, 0);
});

test('other Batch 3 heroes keep their previous combat behaviour', () => {
  for (const name of ['batrider', 'chaos_knight', 'disruptor', 'luna', 'rubick', 'slardar', 'ursa']) {
    assert.equal(kitFor(name), undefined, name);
    assert.equal(VPCF_PROJECTILES[name], undefined, name);
  }
  // Keep the import used so this file also exercises the ability API path.
  assert.equal(typeof castHeroAbility, 'function');
});
