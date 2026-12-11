import * as THREE from 'three';
import { PLAYER } from '../core/scene.js';
import { mkBox, mkGroup, mkPlane } from '../render/three-helpers.js';
import type { AnyGroup, AnyMesh } from './types.js';
import { hasMeasuredFootprint, selectionFootprint } from '../core/structure-footprint.js';
import type { StructureFootprint, FootprintSite } from '../core/structure-footprint.js';


export function makeHpBar(width: number, teamKey: string, hero = false): AnyGroup {
  const height = hero ? 0.32 : 0.22;
  const frame = hero ? 0.13 : 0.07;
  const group = mkGroup('hpgrp_' + Math.random()) as AnyGroup;
  const border = mkPlane('hpborder', width + frame, height + frame, true);
  border.rotation.x = -Math.PI / 2;
  border.position.y = -0.002;
  group.add(border);
  const borderMaterial = new THREE.MeshBasicMaterial();
  borderMaterial.color.setHex(hero ? 0x090b0f : 0);
  // Transparent + no depth test/write: bars join the transparent pass AFTER
  // the decals (negative renderOrder) so ground sheets never cover them.
  borderMaterial.transparent = true;
  borderMaterial.depthTest = false;
  borderMaterial.depthWrite = false;
  border.renderOrder = 2;
  border.material = borderMaterial;
  const backgroundPlane = mkPlane('hpbg', width, height, true);
  backgroundPlane.rotation.x = -Math.PI / 2;
  group.add(backgroundPlane);
  const backgroundMaterial = new THREE.MeshBasicMaterial();
  backgroundMaterial.color = hero ? new THREE.Color(0x303942) : new THREE.Color(0.16, 0.16, 0.16);
  backgroundMaterial.transparent = true;
  backgroundMaterial.depthTest = false;
  backgroundMaterial.depthWrite = false;
  backgroundPlane.renderOrder = 2;
  backgroundPlane.material = backgroundMaterial;

  const foregroundPlane = mkPlane('hpfg', width, height, true);
  foregroundPlane.rotation.x = -Math.PI / 2;
  foregroundPlane.position.y = 0.005;
  group.add(foregroundPlane);
  const foregroundMaterial = new THREE.MeshBasicMaterial();
  const color = (teamKey === PLAYER) ? new THREE.Color(0.27, 1, 0.53) : new THREE.Color(1, 0.27, 0.2);
  foregroundMaterial.color = color;
  foregroundMaterial.transparent = true;
  foregroundMaterial.depthTest = false;
  foregroundMaterial.depthWrite = false;
  foregroundPlane.renderOrder = 2;
  foregroundPlane.material = foregroundMaterial;

  if (hero) {
    const friendly = teamKey === PLAYER;
    const top = new THREE.Color(friendly ? 0xa5e374 : 0xff937a);
    const bottom = new THREE.Color(friendly ? 0x3b942e : 0xcc4036);
    // PlaneGeometry lists the two upper vertices before the lower pair.
    foregroundPlane.geometry.setAttribute('color', new THREE.Float32BufferAttribute([
      top.r, top.g, top.b, top.r, top.g, top.b,
      bottom.r, bottom.g, bottom.b, bottom.r, bottom.g, bottom.b,
    ], 3));
    foregroundMaterial.color.setHex(0xffffff);
    foregroundMaterial.vertexColors = true;

    // Draw all four notches as one layer. They stay put as the fill shrinks.
    const positions: number[] = [];
    for (let fifth = 1; fifth < 5; fifth++) {
      const x = width * (fifth / 5 - 0.5);
      const left = x - 0.024;
      const right = x + 0.024;
      const topEdge = -height / 2;
      const bottomEdge = height / 2;
      positions.push(left, 0, topEdge, left, 0, bottomEdge, right, 0, topEdge,
        right, 0, topEdge, left, 0, bottomEdge, right, 0, bottomEdge);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    const notches = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
      color: 0x090b0f, opacity: 0.68, transparent: true, depthTest: false, depthWrite: false,
      toneMapped: false,
    }));
    notches.name = 'hp-notches';
    notches.renderOrder = 3;
    notches.userData.pickable = false;
    group.add(notches);
    borderMaterial.toneMapped = backgroundMaterial.toneMapped = foregroundMaterial.toneMapped = false;
  }

  group._fg = foregroundPlane;
  group._bg = backgroundPlane;
  group._width = width;
  return group;
}


const CREEP_BAR_FRAME_WIDTH = 64;
const CREEP_BAR_FRAME_HEIGHT = 8;
const CREEP_BAR_ATLAS_SIDE = 8;
const CREEP_BAR_LEVELS = CREEP_BAR_ATLAS_SIDE ** 2;
let sharedCreepBarMaterial: THREE.MeshBasicMaterial | undefined;

function creepBarMaterial(): THREE.MeshBasicMaterial {
  if (sharedCreepBarMaterial) return sharedCreepBarMaterial;

  const width = CREEP_BAR_FRAME_WIDTH * CREEP_BAR_ATLAS_SIDE;
  const teamHeight = CREEP_BAR_FRAME_HEIGHT * CREEP_BAR_ATLAS_SIDE;
  const pixels = new Uint8Array(width * teamHeight * 2 * 4);
  const colors = [[69, 255, 135], [255, 69, 51]];
  const frame = [0, 0, 0];
  const empty = [41, 41, 41];
  for (const [team, fill] of colors.entries()) {
    for (let level = 0; level < CREEP_BAR_LEVELS; level++) {
      const offsetX = (level % CREEP_BAR_ATLAS_SIDE) * CREEP_BAR_FRAME_WIDTH;
      const offsetY = team * teamHeight + Math.floor(level / CREEP_BAR_ATLAS_SIDE) * CREEP_BAR_FRAME_HEIGHT;
      const filled = Math.round((CREEP_BAR_FRAME_WIDTH - 2) * level / (CREEP_BAR_LEVELS - 1));
      for (let y = 0; y < CREEP_BAR_FRAME_HEIGHT; y++) {
        for (let x = 0; x < CREEP_BAR_FRAME_WIDTH; x++) {
          const border = x === 0 || y === 0 || x === CREEP_BAR_FRAME_WIDTH - 1 || y === CREEP_BAR_FRAME_HEIGHT - 1;
          const color = border ? frame : x <= filled ? fill : empty;
          const offset = ((offsetY + y) * width + offsetX + x) * 4;
          pixels.set(color, offset);
          pixels[offset + 3] = 255;
        }
      }
    }
  }
  const map = new THREE.DataTexture(pixels, width, teamHeight * 2);
  map.colorSpace = THREE.LinearSRGBColorSpace;
  map.magFilter = map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  sharedCreepBarMaterial = new THREE.MeshBasicMaterial({ map, transparent: true, depthTest: false, depthWrite: false });
  sharedCreepBarMaterial.userData.shared = true;
  return sharedCreepBarMaterial;
}

export function makeMobileCreepHpBar(width: number, teamKey: string): AnyGroup {
  const group = mkGroup('hpgrp_creep') as AnyGroup;
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(width + 0.07, 0.29), creepBarMaterial());
  plane.name = 'hpcreep';
  plane.rotation.x = -Math.PI / 2;
  plane.renderOrder = 2;
  plane.userData.pickable = false;
  plane.raycast = () => {};
  group.add(plane);
  group._creepHpUv = plane.geometry.getAttribute('uv');
  group._creepHpV = teamKey === PLAYER ? 0 : 0.5;
  updateHpBar(group, 1);
  return group;
}

export function updateHpBar(group: AnyGroup, percentage: number): void {
  if (group._creepHpUv) {
    const level = Math.round((CREEP_BAR_LEVELS - 1) * THREE.MathUtils.clamp(percentage, 0, 1));
    if (group._creepHpLevel === level) return;
    group._creepHpLevel = level;
    const cell = 1 / CREEP_BAR_ATLAS_SIDE;
    const x = (level % CREEP_BAR_ATLAS_SIDE) * cell;
    const cellV = cell / 2;
    const y = group._creepHpV + Math.floor(level / CREEP_BAR_ATLAS_SIDE) * cellV;
    const insetX = cell / (2 * CREEP_BAR_FRAME_WIDTH);
    const insetY = cellV / (2 * CREEP_BAR_FRAME_HEIGHT);
    const uv = group._creepHpUv as THREE.BufferAttribute;
    uv.setXY(0, x + insetX, y + cellV - insetY);
    uv.setXY(1, x + cell - insetX, y + cellV - insetY);
    uv.setXY(2, x + insetX, y + insetY);
    uv.setXY(3, x + cell - insetX, y + insetY);
    uv.needsUpdate = true;
    return;
  }
  group._fg.scale.x = Math.max(0.001, percentage);
  // Anchor the full end at +X: three.js mirrors the old left-handed view, so
  // +X is screen-left and the bar depletes from screen-right like before.
  group._fg.position.x = ((1 - percentage) * group._width) / 2;
}


export function makeSquareSelRing(parent: THREE.Object3D, size: number, thickness = 0.12, y = 0.06): AnyGroup {
  const ringThickness = thickness;
  const ringSize = size;
  const bars = [
    [ringSize * 2 + ringThickness, ringThickness, 0, ringSize],
    [ringSize * 2 + ringThickness, ringThickness, 0, -ringSize],
    [ringThickness, ringSize * 2, ringSize, 0],
    [ringThickness, ringSize * 2, -ringSize, 0],
  ];
  const node = mkGroup('selRingNode') as AnyGroup;
  parent.add(node);
  node.position.y = y;
  node.userData.pickable = false;
  const material = new THREE.MeshBasicMaterial();
  material.color = new THREE.Color(0, 1, 0.53);
  material.opacity = 0;
  material.transparent = true;
  node.userData.pickable = false;
  node.visible = false;
  node.visible = false;
  bars.forEach(([w, d, x, z]) => {
    const box = mkBox('srb', w, ringThickness, d) as AnyMesh;
    node.add(box);
    box.position.set(x, 0, z);
    box.material = material;
    box.userData.pickable = false;
    box._isSelRingBar = true;
  });
  node._material = material;
  return node;
}

export function makeRectangleSelRing(parent: THREE.Object3D, bounds: StructureFootprint, thickness = .12, y = .06): AnyGroup {
  const node = mkGroup('selRingNode') as AnyGroup;parent.add(node);node.position.y = y;
  const material = new THREE.MeshBasicMaterial({ color: 0x00ff87, opacity: 0, transparent: true });
  const bars = Array.from({ length: 4 }, () => {
    const bar = mkBox('srb', 1, 1, 1) as AnyMesh;node.add(bar);bar.material = material;
    bar.userData.pickable = false;bar._isSelRingBar = true;return bar;
  });
  node._setBounds = (next: StructureFootprint) => {
    const width = next.maxX - next.minX, depth = next.maxZ - next.minZ;
    const centerX = (next.minX + next.maxX) / 2, centerZ = (next.minZ + next.maxZ) / 2;
    const shapes = [[width + thickness, thickness, centerX, next.maxZ], [width + thickness, thickness, centerX, next.minZ], [thickness, depth, next.minX, centerZ], [thickness, depth, next.maxX, centerZ]];
    shapes.forEach(([width, depth, x, z], index) => { bars[index].scale.set(width, thickness, depth);bars[index].position.set(x, 0, z); });
    node.userData.footprint = { ...next };
  };
  node._setBounds(bounds);node._material = material;node.visible = false;node.userData.pickable = false;
  return node;
}

export function makeStructureSelRing(parent: THREE.Object3D, site: FootprintSite, fallbackSize: number, thickness = .13, y = .06): AnyGroup {
  if (!hasMeasuredFootprint(site)) return makeSquareSelRing(parent, fallbackSize, thickness, y);
  // Profiles are in game axes. Cancel the HQ model rotation for the ground outline.
  const orientation = mkGroup('footprintOrientation');orientation.rotation.y = -parent.rotation.y;parent.add(orientation);
  return makeRectangleSelRing(orientation, selectionFootprint(site), thickness, y);
}
