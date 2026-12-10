import { Vector3 } from 'three';
import { heroNames } from '../../stats/races/heroes.js';
import { camera, canCommand, gameOver, paused, selBuilder, selBuildings, selSquads, setSelSquads, world } from '../core/scene.js';
import { updateHUD } from '../core/hud.js';
import { isDotaMap } from '../maps/dota-map-layout.js';
import { isCameraLocked } from '../render/camera-lock.js';
import { isShooterMode } from '../render/camera-fps.js';
import { findClosestEnemySoldier } from '../systems/combat.js';
import { _groundAt } from '../systems/terrain.js';
import { clearHeroAbilityTarget } from './hero-abilities.js';
import { issueGroundOrder } from './orders.js';
import { clearSelection, setSquadSelected } from './selection.js';
import { clearUnitCommand, issueUnitCommand } from './unit-commands.js';

export const MOBILE_LAYOUTS = {
  classic: 'Джойстик слева',
  mirrored: 'Джойстик справа',
  tap: 'Касания карты',
};
export type MobileLayout = keyof typeof MOBILE_LAYOUTS;
const STORAGE_KEY = 'mobacraft.mobileHeroLayout';

export function readMobileLayout(): MobileLayout {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (value === 'mirrored' || value === 'tap') return value;
  } catch { /* Storage can be disabled. */ }
  return 'classic';
}
export let mobileLayout = readMobileLayout();

export function setMobileLayout(layout: MobileLayout): void {
  mobileLayout = layout;
  try { localStorage.setItem(STORAGE_KEY, layout); } catch { /* Keep the session setting. */ }
}

export function canUseMobileHero(): boolean {
  return !!world && !!camera && !paused && !gameOver && !isShooterMode() && !isCameraLocked(camera);
}

function ownedHero(id: number): boolean {
  const squad = world.get(id, 'squad');
  return squad && heroNames.has(squad.unitType) && canCommand(squad.team, id)
    && squad.soldiers.some((soldier: number | null) => soldier != null && world.get(soldier, 'soldier')?.hp > 0);
}

export function mobileHero(): number | undefined {
  if (!canUseMobileHero()) return undefined;
  const selected = selSquads.find(ownedHero);
  if (selected !== undefined) return selected;
  if (!isDotaMap(window._currentMapKey || '') && (selSquads.length || selBuildings.length || selBuilder != null)) {
    return undefined;
  }
  return world.query('squad').find(ownedHero);
}

export function selectMobileHero(id: number): boolean {
  if (!canUseMobileHero() || !ownedHero(id)) return false;
  if (selSquads.length === 1 && selSquads[0] === id) return true;
  clearHeroAbilityTarget();
  clearUnitCommand();
  clearSelection();
  setSelSquads([id]);
  setSquadSelected(world, id, true);
  updateHUD();
  return true;
}

let cameraFollow: { world: typeof world; id: number; steering: boolean } | null = null;
const cameraGoal = new Vector3();

export function centerMobileHero(id: number, steering = false): void {
  cameraFollow = { world, id, steering };
}

export function finishMobileCameraSteering(): void {
  if (cameraFollow) cameraFollow.steering = false;
}

export function cancelMobileCameraFollow(): void {
  cameraFollow = null;
}

export function tickMobileCamera(deltaTime: number): void {
  if (!cameraFollow) return;
  const { id, steering } = cameraFollow;
  if (cameraFollow.world !== world || !canUseMobileHero() || !ownedHero(id) || !selSquads.includes(id)) {
    cancelMobileCameraFollow();
    return;
  }
  const squad = world.get(id, 'squad');
  const soldier = squad.soldiers.find((sid: number | null) => sid != null && world.get(sid, 'soldier')?.hp > 0);
  const position = world.get(soldier, 'mesh')?.root?.position ?? squad.position;
  cameraGoal.set(position.x, _groundAt(position.x, position.z), position.z);
  // Ease each rendered frame, independently of joystick orders and network snapshots.
  camera.target.lerp(cameraGoal, 1 - Math.exp(-10 * deltaTime));
  if (!steering && camera.target.distanceToSquared(cameraGoal) < .0025) {
    camera.target.copy(cameraGoal);
    cancelMobileCameraFollow();
  }
}

export function steerMobileHero(id: number, x: number, y: number): void {
  const position = world.get(id, 'squad').position;
  const cos = Math.cos(camera.alpha), sin = Math.sin(camera.alpha);
  const step = 6;
  issueGroundOrder(new Vector3(
    position.x + (x * sin + y * cos) * step,
    position.y,
    position.z + (-x * cos + y * sin) * step,
  ), { quiet: true });
}

export function attackWithMobileHero(id: number): boolean {
  if (!selectMobileHero(id)) return false;
  const squad = world.get(id, 'squad');
  const target = findClosestEnemySoldier(world, squad.team, squad.position);
  if (!target || target.distance > Math.max(16, (squad.attackRange ?? 0) + 4)) return false;
  clearHeroAbilityTarget();
  clearUnitCommand();
  issueUnitCommand(squad.attackMode === 'melee' ? 'melee' : 'attackmove', target.squad.position,
    { squadId: target.squadEntityId, soldierId: target.soldierEntityId });
  return true;
}
