import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { bindLighting, applyObjectLighting, setShadowMode, shadowMode, SHADOWS_STORAGE_KEY } from '../src/render/lighting.js';

test('hero-only shadows suppress ordinary casters and restore them when the mode changes', () => {
  const saved = new Map();
  globalThis.localStorage = { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) };
  const scene = new THREE.Scene();
  const sun = new THREE.DirectionalLight();
  sun.name = 'sun';
  scene.add(sun);
  const material = new THREE.MeshStandardMaterial();
  const geometry = new THREE.BoxGeometry();
  const makeMesh = (unitType, castShadow = true) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.userData.unitType = unitType;
    mesh.castShadow = castShadow;
    scene.add(mesh);
    return mesh;
  };
  const hero = makeMesh('axe');
  const creep = makeMesh('radiant_melee_creep');
  const nonCaster = makeMesh('axe', false);
  const renderer = { shadowMap: {} };
  bindLighting(scene, renderer, 'low');

  setShadowMode('heroes');
  assert.equal(shadowMode(), 'heroes');
  assert.equal(saved.get(SHADOWS_STORAGE_KEY), 'heroes');
  assert.equal(sun.castShadow, true);
  assert.equal(hero.castShadow, true);
  assert.equal(creep.castShadow, false);
  assert.equal(nonCaster.castShadow, false);

  const reinforcement = makeMesh('dire_melee_creep');
  applyObjectLighting(reinforcement);
  assert.equal(reinforcement.castShadow, false);

  setShadowMode('off');
  assert.equal(sun.castShadow, false);
  assert.equal(renderer.shadowMap.enabled, false);

  setShadowMode('on');
  assert.equal(sun.castShadow, true);
  assert.equal(hero.castShadow, true);
  assert.equal(creep.castShadow, true);
  assert.equal(reinforcement.castShadow, true);
  assert.equal(nonCaster.castShadow, false);
});
