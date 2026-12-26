import * as THREE from 'three';
import { disposeObj } from '../render/three-helpers.js';
import { vpcfTexture } from './vpcf-textures.js';

// Real-time port of the parts of Lich's `lich_base_attack.vpcf` that make the
// projectile: the C_OP_RenderTrails ribbon plus the aircraft_blue, fleks3 and
// smoke3b child emitters. Every visible element is a decoded VPCF texture; the
// numbers below come from the particle definition (72-unit trail, overbright
// trail, 200/s flare emission, etc.) scaled from Source units to this game.
const SEGMENTS = 26;
const TRAIL_LENGTH = 3.2;
const TRAIL_V_HEAD = .28;
const TRAIL_V_TAIL = .98;

const UP = new THREE.Vector3(0, 1, 0);
const WHITE = new THREE.Color(0xffffff);
const _point = new THREE.Vector3();
const _tangent = new THREE.Vector3();
const _view = new THREE.Vector3();
const _side = new THREE.Vector3();

interface CometParticle {
  sprite: THREE.Sprite;
  born: number;
  life: number;
  size: number;
  drift: THREE.Vector3;
}

export interface VpcfCometOptions {
  ribbon?: string;
  head?: string;
  flare?: string;
  fleck?: string;
  smoke?: string;
  color: number;
  /** Tint for the low-alpha smoke child emitter (0x9fd8ff for Lich). */
  smokeTint?: number;
  camera?: THREE.Camera;
}

export interface VpcfComet {
  group: THREE.Group;
  update(dt: number, head: THREE.Vector3, direction: THREE.Vector3): void;
  dispose(): void;
}

function pool(
  texture: THREE.Texture | null,
  color: THREE.ColorRepresentation,
  count: number,
  blending: THREE.Blending,
): { sprites: CometParticle[]; group: THREE.Group } {
  const group = new THREE.Group();
  const sprites: CometParticle[] = [];
  if (!texture) {
    return { sprites, group };
  }
  for (let i = 0; i < count; i++) {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: texture, color, transparent: true, opacity: 0,
      blending, depthWrite: false, toneMapped: false,
    }));
    sprite.visible = false;
    sprite.raycast = () => {};
    group.add(sprite);
    sprites.push({ sprite, born: -1, life: 1, size: 0, drift: new THREE.Vector3() });
  }
  return { sprites, group };
}

export function createVpcfComet(options: VpcfCometOptions): VpcfComet | null {
  const ribbonTexture = vpcfTexture(options.ribbon);
  if (!ribbonTexture) return null;

  const group = new THREE.Group();
  group.name = 'vpcf-comet';
  const tint = new THREE.Color(options.color);

  const positions = new Float32Array(SEGMENTS * 6);
  const uvs = new Float32Array(SEGMENTS * 4);
  const indices: number[] = [];
  for (let i = 0; i < SEGMENTS; i++) {
    const v = TRAIL_V_HEAD + (TRAIL_V_TAIL - TRAIL_V_HEAD) * (i / (SEGMENTS - 1));
    uvs.set([0, v, 1, v], i * 4);
    if (i < SEGMENTS - 1) {
      const a = i * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const ribbonGeometry = new THREE.BufferGeometry();
  const positionAttribute = new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage);
  ribbonGeometry.setAttribute('position', positionAttribute);
  ribbonGeometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  ribbonGeometry.setIndex(indices);
  const ribbon = new THREE.Mesh(ribbonGeometry, new THREE.MeshBasicMaterial({
    map: ribbonTexture,
    // m_flOverbrightFactor=6, m_flAddSelfAmount=2. Additive blending clamps
    // the core, while the boost keeps the faint tail of the spark visible.
    color: tint.clone().multiplyScalar(2.4),
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  }));
  ribbon.name = 'vpcf-trail';
  ribbon.frustumCulled = false;
  ribbon.raycast = () => {};
  group.add(ribbon);

  // Some VPCFs (Rubick's fluid_hit, Batrider's sparks) render the projectile
  // itself as a sprite child rather than a trail alone.
  const headTexture = vpcfTexture(options.head);
  if (headTexture) {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: headTexture, color: tint, transparent: true, opacity: .95,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    }));
    sprite.scale.setScalar(1.15);
    sprite.raycast = () => {};
    group.add(sprite);
  }

  // The head flare is the aircraft_blue child emitter; two sizes reproduce the
  // hot core and its softer halo without inventing a gradient texture.
  const flareTexture = vpcfTexture(options.flare);
  if (flareTexture) {
    for (const [scale, opacity] of [[1.5, .55], [.62, .9]]) {
      const flare = new THREE.Sprite(new THREE.SpriteMaterial({
        map: flareTexture, color: tint, transparent: true, opacity,
        blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
      }));
      flare.scale.setScalar(scale);
      flare.raycast = () => {};
      group.add(flare);
    }
  }

  // aircraft_blue trail: 200 particles/s in the VPCF, clamped to a 48-sprite
  // pool here. The short life keeps them as a dense glow around the head.
  const glow = pool(vpcfTexture(options.flare), tint, 48, THREE.AdditiveBlending);
  group.add(glow.group);
  // fleks3 trail: the small ice shards that stream off the main trail.
  const flecks = pool(vpcfTexture(options.fleck), tint, 24, THREE.AdditiveBlending);
  group.add(flecks.group);
  // smoke3b trail: the low-alpha frost smoke left behind the comet.
  const smoke = pool(vpcfTexture(options.smoke), new THREE.Color(options.smokeTint ?? 0x9fd8ff), 12, THREE.NormalBlending);
  group.add(smoke.group);

  let age = 0;
  let glowTimer = 0, fleckTimer = 0, smokeTimer = 0;
  let glowCursor = 0, fleckCursor = 0, smokeCursor = 0;
  const previousHead = new THREE.Vector3();
  const headDelta = new THREE.Vector3();
  let hasHead = false;

  const spawn = (
    particles: CometParticle[],
    cursor: number,
    spread: number,
    life: number,
    size: number,
    drift: number,
  ): CometParticle => {
    const particle = particles[cursor];
    particle.born = age;
    particle.life = life;
    particle.size = size;
    particle.sprite.visible = true;
    particle.sprite.position.set(
      (Math.random() - .5) * spread,
      (Math.random() - .5) * spread,
      (Math.random() - .5) * spread,
    );
    particle.drift.set(
      (Math.random() - .5) * drift,
      (Math.random() - .5) * drift,
      (Math.random() - .5) * drift,
    );
    return particle;
  };

  const update = (dt: number, head: THREE.Vector3, direction: THREE.Vector3) => {
    age += dt;
    headDelta.copy(head).sub(previousHead);
    // Child-emitter particles stay where they were emitted. The group follows
    // the projectile, so compensate their local positions by the head movement.
    if (hasHead && dt > 0) {
      for (const particles of [glow.sprites, flecks.sprites, smoke.sprites]) {
        for (const particle of particles) {
          if (particle.born >= 0) particle.sprite.position.sub(headDelta);
        }
      }
    }
    previousHead.copy(head);
    hasHead = true;
    group.position.copy(head);

    // Camera-facing trail ribbon. In the VPCF this is the C_OP_RenderTrails
    // renderer stretching sparks seq7 from CP0 back along the flight path.
    _tangent.copy(direction).multiplyScalar(-1);
    for (let i = 0; i < SEGMENTS; i++) {
      const s = i / (SEGMENTS - 1);
      _point.copy(head).addScaledVector(_tangent, TRAIL_LENGTH * s);
      if (options.camera) {
        _view.copy(options.camera.position).sub(_point).normalize();
      } else {
        _view.copy(UP);
      }
      _side.copy(_tangent).cross(_view);
      if (_side.lengthSq() < 1e-6) _side.copy(_tangent).cross(UP);
      if (_side.lengthSq() < 1e-6) _side.set(1, 0, 0);
      _side.normalize().multiplyScalar((1 - .92 * s) * .5);
      positions[i * 6] = _tangent.x * TRAIL_LENGTH * s - _side.x;
      positions[i * 6 + 1] = _tangent.y * TRAIL_LENGTH * s - _side.y;
      positions[i * 6 + 2] = _tangent.z * TRAIL_LENGTH * s - _side.z;
      positions[i * 6 + 3] = _tangent.x * TRAIL_LENGTH * s + _side.x;
      positions[i * 6 + 4] = _tangent.y * TRAIL_LENGTH * s + _side.y;
      positions[i * 6 + 5] = _tangent.z * TRAIL_LENGTH * s + _side.z;
    }
    positionAttribute.needsUpdate = true;

    if (dt > 0) {
      glowTimer += dt;
      while (glow.sprites.length && glowTimer >= 1 / 200) {
        glowTimer -= 1 / 200;
        const particle = spawn(glow.sprites, glowCursor, .3, .2 + Math.random() * .14, .28 + Math.random() * .2, .5);
        glowCursor = (glowCursor + 1) % glow.sprites.length;
        particle.sprite.material.color.copy(tint).lerp(WHITE, Math.random() * .55);
      }
      fleckTimer += dt;
      while (flecks.sprites.length && fleckTimer >= 1 / 60) {
        fleckTimer -= 1 / 60;
        spawn(flecks.sprites, fleckCursor, .5, .28 + Math.random() * .18, .07 + Math.random() * .1, 1.2);
        fleckCursor = (fleckCursor + 1) % flecks.sprites.length;
      }
      smokeTimer += dt;
      while (smoke.sprites.length && smokeTimer >= 1 / 12) {
        smokeTimer -= 1 / 12;
        spawn(smoke.sprites, smokeCursor, .35, .9 + Math.random() * .4, .55 + Math.random() * .3, .35);
        smokeCursor = (smokeCursor + 1) % smoke.sprites.length;
      }
    }

    const advance = (particles: CometParticle[], grow: number, fade: number) => {
      for (const particle of particles) {
        if (particle.born < 0) continue;
        const t = (age - particle.born) / particle.life;
        if (t >= 1) {
          particle.born = -1;
          particle.sprite.visible = false;
          continue;
        }
        particle.sprite.position.addScaledVector(particle.drift, dt);
        particle.sprite.scale.setScalar(particle.size * (1 + grow * t));
        particle.sprite.material.opacity = fade * (1 - t);
      }
    };

    advance(glow.sprites, -.55, .5);
    advance(flecks.sprites, -.5, .7);
    advance(smoke.sprites, 1.4, .11);
  };

  return { group, update, dispose() { disposeObj(group, true); } };
}
