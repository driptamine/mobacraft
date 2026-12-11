import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { groupDotaScenery } from '../src/maps/dota-visibility.js';

test('mobile scenery uses one pass for flat webs and additive water only', () => {
  const makeScenery = () => {
    const root = new THREE.Group();
    const makeMesh = (name, blending = THREE.NormalBlending) => {
      const material = new THREE.MeshStandardMaterial({
        side: THREE.DoubleSide, transparent: true, depthWrite: false, blending,
      });
      material.userData.vmat = { Name: name };
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(), material);
      root.add(mesh);
      return mesh;
    };
    const web = makeMesh('materials/models/effects/web_fall_00.vmat');
    const waterfall = makeMesh('materials/models/effects/waterfall_00.vmat', THREE.AdditiveBlending);
    waterfall.userData.dotaWaterVisual = true;
    const fog = makeMesh('materials/models/props_magic/vapor_white_001.vmat');
    const water = makeMesh('materials/water/water_generic_000.vmat');
    water.userData.dotaWaterVisual = true;
    root.updateWorldMatrix(true, true);
    return { root, web, waterfall, fog, water };
  };
  const desktop = makeScenery();
  groupDotaScenery(desktop.root);
  assert.equal(desktop.web.material.forceSinglePass, false);
  assert.equal(desktop.waterfall.material.forceSinglePass, false);
  const mobile = makeScenery();
  groupDotaScenery(mobile.root, () => 390);
  assert.equal(mobile.web.material.forceSinglePass, true);
  assert.equal(mobile.waterfall.material.forceSinglePass, true);
  assert.equal(mobile.fog.material.forceSinglePass, false);
  assert.equal(mobile.water.material.forceSinglePass, false);
  assert.equal(mobile.web.material.side, THREE.DoubleSide);
});

test('region culling follows the camera and retains offscreen casters and hidden props', () => {
  const root = new THREE.Group();
  root.position.x = 50;
  const mesh = () => new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
  const left = mesh(), right = mesh(), hidden = mesh(), caster = mesh();
  right.position.x = 100;
  hidden.visible = false;
  caster.castShadow = true;
  const castingTree = new THREE.Group().add(caster);
  root.add(left, right, hidden, castingTree);
  root.updateWorldMatrix(true, true);
  const { update } = groupDotaScenery(root);
  const camera = new THREE.PerspectiveCamera(45, 1, .1, 100);
  for (const coordinateSystem of [THREE.WebGLCoordinateSystem, THREE.WebGPUCoordinateSystem]) {
    camera.coordinateSystem = coordinateSystem;
    camera.updateProjectionMatrix();
    for (const x of [50, 150, 50]) {
      camera.position.set(x, 0, 10);
      update(camera);
      assert.equal(left.parent.visible, x === 50);
      assert.equal(right.parent.visible, x === 150);
      assert.equal(hidden.visible, false);
      assert.equal(castingTree.parent, root);
      assert.equal(castingTree.visible, true);
      assert.deepEqual(right.getWorldPosition(new THREE.Vector3()).toArray(), [150, 0, 0]);
    }
  }
});

test('a batch spanning two regions stays visible when only its distant instance is in view', () => {
  const root = new THREE.Group();
  const batch = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 2);
  batch.setMatrixAt(1, new THREE.Matrix4().makeTranslation(100, 0, 0));
  root.add(batch);
  root.updateWorldMatrix(true, true);
  const { update } = groupDotaScenery(root);
  const camera = new THREE.PerspectiveCamera(40, 1, .1, 50);
  camera.position.set(100, 0, 5);
  update(camera);
  assert.ok(batch.parent.visible);
});

test('mobile distance culling restores small decor with hysteresis and leaves other props alone', () => {
  const root = new THREE.Group();
  const makeProp = (name, size = .5) => {
    const material = new THREE.MeshBasicMaterial();
    material.userData.vmat = { Name: 'materials/models/props_nature/' + name + '.vmat' };
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(size, size, size), material);
    root.add(mesh);
    return mesh;
  };
  const plant = makeProp('flowers_00');
  const hidden = makeProp('plants001');
  hidden.visible = false;
  const cliff = makeProp('cliff_wall001');
  const large = makeProp('river_rocks001', 2);
  root.updateWorldMatrix(true, true);
  let viewportHeight = 390;
  const { update } = groupDotaScenery(root, () => viewportHeight);
  const camera = new THREE.PerspectiveCamera(60, 1, .1, 100);
  const look = (distance, zoomRadius = 50) => {
    camera.position.z = distance;
    camera.radius = zoomRadius;
    update(camera);
  };
  look(45);
  assert.equal(plant.visible, false);
  viewportHeight = 1000;
  update(camera);
  assert.equal(plant.visible, true);
  viewportHeight = 390;
  update(camera);
  assert.equal(plant.visible, false);
  camera.fov = 25;
  camera.updateProjectionMatrix();
  update(camera);
  assert.equal(plant.visible, true);
  camera.fov = 60;
  camera.updateProjectionMatrix();
  update(camera);
  assert.equal(plant.visible, false);
  look(26);
  assert.equal(plant.visible, false);
  look(20);
  assert.equal(plant.visible, true);
  look(26);
  assert.equal(plant.visible, true);
  look(45);
  assert.equal(plant.visible, false);
  look(45, 37);
  assert.equal(plant.visible, true);
  assert.equal(hidden.visible, false);
  assert.equal(cliff.visible, true);
  assert.equal(large.visible, true);
});

test('mobile repeated props share a batch across regions and compact visible instances', () => {
  const root = new THREE.Group();
  const geometry = new THREE.BoxGeometry(.5, .5, .5);
  const material = new THREE.MeshBasicMaterial();
  material.userData.vmat = { Name: 'materials/models/props_tree/tree_oak_leaves_05.vmat' };
  for (const x of [1, 26]) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.x = x;
    root.add(mesh);
  }
  root.updateWorldMatrix(true, true);
  const culling = groupDotaScenery(root, () => 390);
  const batches = root.children.filter(child => child.isInstancedMesh);
  assert.equal(batches.length, 1);
  const [batch] = batches;
  const matrix = new THREE.Matrix4();
  const camera = new THREE.PerspectiveCamera(45, 1, .1, 100);
  const look = (x, z) => {
    camera.position.set(x, 0, z);
    culling.update(camera);
  };
  look(1, 4);
  assert.equal(batch.count, 1);
  batch.getMatrixAt(0, matrix);
  assert.equal(matrix.elements[12], 1);
  look(26, 4);
  assert.equal(batch.count, 1);
  batch.getMatrixAt(0, matrix);
  assert.equal(matrix.elements[12], 26);
  const version = batch.instanceMatrix.version;
  look(26, 4);
  assert.equal(batch.instanceMatrix.version, version);
  look(13.5, 40);
  assert.equal(batch.count, 2);
  look(100, 4);
  assert.equal(batch.count, 0);
  assert.equal(batch.visible, false);
  look(1, 4);
  assert.equal(batch.count, 1);
  assert.equal(batch.visible, true);
  let disposed = false;
  batch.addEventListener('dispose', () => { disposed = true; });
  culling.dispose();
  assert.equal(disposed, true);
});

test('mobile decor batches honor each instance’s distance limit and restore it on zoom-in', () => {
  const root = new THREE.Group();
  const geometry = new THREE.BoxGeometry(.5, .5, .5);
  const material = new THREE.MeshBasicMaterial();
  material.userData.vmat = { Name: 'materials/models/props_nature/flowers_00.vmat' };
  const small = new THREE.Mesh(geometry, material);
  const large = new THREE.Mesh(geometry, material);
  large.position.x = 1;
  large.scale.setScalar(2);
  root.add(small, large);
  root.updateWorldMatrix(true, true);
  const { update } = groupDotaScenery(root, () => 390);
  const batch = root.children.find(child => child.isInstancedMesh);
  assert.ok(batch);
  const camera = new THREE.PerspectiveCamera(60, 1, .1, 100);
  const matrix = new THREE.Matrix4();
  camera.position.z = 40;
  camera.radius = 50;
  update(camera);
  assert.equal(batch.count, 1);
  batch.getMatrixAt(0, matrix);
  assert.equal(matrix.elements[12], 1);
  camera.radius = 37;
  update(camera);
  assert.equal(batch.count, 2);
  batch.getMatrixAt(0, matrix);
  assert.equal(matrix.elements[12], 0);
});

test('mobile terrain batches submit only the tile indices in view', () => {
  const root = new THREE.Group();
  root.position.x = 50;
  const material = new THREE.MeshStandardMaterial();
  material.userData.vmat = { Name: 'materials/blends/path.vmat' };
  for (const x of [1, 26]) {
    const tile = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
    if (x === 1) tile.geometry.setIndex([0, 2, 1]);
    tile.position.x = x;
    root.add(tile);
  }
  root.updateWorldMatrix(true, true);
  const { update } = groupDotaScenery(root, () => 390);
  const batch = root.children.find(child => child.isMesh);
  assert.ok(batch);
  assert.equal(batch.material, material);
  assert.equal(batch.geometry.getAttribute('position').getX(4), 25.5);
  assert.equal(batch.matrixWorld.elements[12], 50);
  const camera = new THREE.PerspectiveCamera(45, 1, .1, 100);
  const look = (x, z) => {
    camera.position.set(x, 0, z);
    update(camera);
  };
  const { index, drawRange } = batch.geometry;
  look(51, 4);
  assert.equal(drawRange.count, 3);
  assert.equal(index.updateRanges[0].count, 4);
  assert.deepEqual([...index.array.slice(0, 3)], [0, 2, 1]);
  look(76, 4);
  assert.equal(drawRange.count, 6);
  assert.deepEqual([...index.array.slice(0, 6)], [4, 6, 5, 6, 7, 5]);
  const version = index.version;
  look(76, 4);
  assert.equal(index.version, version);
  look(63.5, 40);
  assert.equal(drawRange.count, 9);
  assert.equal(index.updateRanges[0].count, 10);
  const wideVersion = index.version;
  index.clearUpdateRanges();
  look(51, 4);
  assert.equal(drawRange.count, 3);
  assert.equal(index.version, wideVersion);
  look(63.5, 40);
  assert.deepEqual(index.updateRanges[0], { start: 2, count: 8 });
  look(100, 4);
  assert.equal(batch.visible, false);
  look(51, 4);
  assert.equal(drawRange.count, 3);
  assert.equal(batch.visible, true);
  assert.deepEqual([...index.array.slice(0, 3)], [0, 2, 1]);
});
