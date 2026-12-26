// Extracts the Dota 2 VPCF attack projectiles used by Batch 3 heroes.
//
// Source2Viewer CLI decompiles the particle definitions (K/V text) and decodes
// the VTEX sprites they reference into PNGs. Output is deliberately small and
// runtime friendly:
//   batches/3/particles/manifest.json          VPCF paths, colors, sprite names
//   batches/3/particles/vpcf/<name>.vpcf_c     original compressed resources
//   batches/3/particles/textures/<name>.png    decoded particle sprite frames
//   batches/3/particles/models/<name>.glb      VPCF render-model projectile
//
// Run: npm run particles:batch3
// Needs: source2viewer-cli (or SOURCE2VIEWER_CLI) and the Dota VPK
// (DOTA_VPK overrides the default Steam path).
import { execFile } from 'node:child_process';
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'batches', '3', 'particles');
const cli = process.env.SOURCE2VIEWER_CLI || 'source2viewer-cli';
const archive = process.env.DOTA_VPK || join(
  homedir(),
  'Library/Application Support/Steam/steamapps/common/dota 2 beta/game/dota/pak01_dir.vpk',
);

// Fixed per-hero binding: which VPCF is the projectile, which sprite frame to
// use for its head and what shape the Three.js renderer should approximate.
// Colors are read from the VPCF at build time; the fallback covers parents
// whose constant color is inherited from an end-cap child.
const projectiles = {
  mirana: {
    vpcf: 'particles/units/heroes/hero_mirana/mirana_base_attack.vpcf_c',
    // The VPCF renderer is C_OP_RenderModels: the real projectile is this
    // arrow model, while the trail/impact emitters are VTEX sprites.
    model: 'models/projectiles/mirana_arrow.vmdl_c',
    modelName: 'mirana_arrow',
    trail: 'beam_smoke',
    impact: 'vistasmoke',
    shape: 'arrow', speed: 46, color: 0xc9e9ff,
  },
  lich: {
    vpcf: 'particles/units/heroes/hero_lich/lich_base_attack.vpcf_c',
    // C_OP_RenderTrails: sparks seq7 is the whole comet (bright core and
    // tail in one texture). The child emitters add fleks3 shards along the
    // trail, a smoke3b launch puff and the sparks seq3 explosion.
    particle: 'lich_sparks',
    trail: 'lich_fleck',
    impact: 'lich_impact',
    launch: 'lich_smoke',
    flare: 'lich_flare',
    spriteOnly: true,
    // VPCF constant is [27,102,155] but Dota renders it with 6x overbright;
    // use the explosion's icy cyan so the additive sprite reads correctly.
    colorOverride: true,
    shape: 'tracer', speed: 34, color: 0x70e1f9,
  },
  batrider: {
    vpcf: 'particles/units/heroes/hero_batrider/batrider_base_attack.vpcf_c',
    // C_OP_RenderTrails sparks core; fire/smoke child emitters stream behind
    // it and the explosion is fire_particle_10.
    particle: 'sparks',
    head: 'sparks',
    trail: 'batrider_fire',
    launch: 'batrider_smoke',
    impact: 'batrider_fire',
    spriteOnly: true,
    colorOverride: true,
    shape: 'tracer', speed: 38, color: 0xff3a05,
  },
  disruptor: {
    vpcf: 'particles/units/heroes/hero_disruptor/disruptor_base_attack.vpcf_c',
    // C_OP_RenderTrails sparks core plus electrical arc, glow and sparkle
    // child emitters. The parent constant is red; the emitter colors are blue.
    particle: 'sparks',
    head: 'sparks',
    trail: 'disruptor_arc',
    flare: 'disruptor_glow',
    impact: 'disruptor_glow',
    spriteOnly: true,
    colorOverride: true,
    shape: 'tracer', speed: 42, color: 0x33d6ff,
  },
  luna: {
    vpcf: 'particles/units/heroes/hero_luna/luna_base_attack.vpcf_c',
    // The projectile itself is a C_OP_RenderModels child: luna_weapon. The
    // beam_hotwhite rope and aircraft_blue2 impact are its trail/impact.
    model: 'models/heroes/luna/luna_weapon.vmdl_c',
    modelName: 'luna_weapon',
    trail: 'luna_trail',
    impact: 'luna_impact',
    shape: 'tracer', speed: 44, color: 0x8bb7ff,
  },
  rubick: {
    vpcf: 'particles/units/heroes/hero_rubick/rubick_base_attack.vpcf_c',
    // Parent is a green deferred light; the visible blob is the fluid_hit
    // child, with beam_arc/beam_smoke ropes behind it.
    particle: 'rubick_beam',
    head: 'rubick_fluid',
    trail: 'rubick_smoke',
    impact: 'lich_fleck',
    spriteOnly: true,
    colorOverride: true,
    shape: 'tracer', speed: 36, color: 0x4dff45,
  },
};

const textures = {
  beam_smoke: { path: 'materials/particle/beam_smoke_01.vtex_c' },
  vistasmoke: { path: 'materials/particle/vistasmokev1/vistasmokev1.vtex_c' },
  lich_sparks: {
    path: 'materials/particle/sparks/sparks.vtex_c',
    frame: 'sparks_seq7.png',
  },
  lich_fleck: {
    path: 'materials/particle/impact/fleks3.vtex_c',
    frame: 'fleks3_seq30.png',
  },
  lich_smoke: {
    path: 'materials/particle/smoke3/smoke3b.vtex_c',
    frame: 'smoke3b_seq8.png',
  },
  lich_flare: {
    path: 'materials/particle/particle_flares/aircraft_blue.vtex_c',
  },
  lich_impact: {
    path: 'materials/particle/sparks/sparks.vtex_c',
    frame: 'sparks_seq3.png',
  },
  sparks: {
    path: 'materials/particle/sparks/sparks.vtex_c',
    frame: 'sparks_seq7.png',
  },
  batrider_smoke: {
    path: 'materials/particle/smoke3/smoke3.vtex_c',
    frame: 'smoke3_seq4.png',
  },
  batrider_fire: {
    path: 'materials/particle/fire_particle_10/fire_particle_10_low.vtex_c',
    frame: 'fire_particle_10_low_seq0_15.png',
  },
  disruptor_arc: {
    path: 'materials/particle/electrical_arc/electrical_arc.vtex_c',
    frame: 'electrical_arc_seq0.png',
  },
  disruptor_glow: {
    path: 'materials/particle/particle_glow_05.vtex_c',
  },
  luna_trail: {
    path: 'materials/particle/beam_hotwhite.vtex_c',
  },
  luna_impact: {
    path: 'materials/particle/particle_flares/aircraft_blue2.vtex_c',
  },
  rubick_beam: {
    path: 'materials/particle/beam_arc.vtex_c',
  },
  rubick_smoke: {
    path: 'materials/particle/beam_smoke_01.vtex_c',
  },
  rubick_fluid: {
    path: 'materials/particle/fluidexplosions/fluid_hit.vtex_c',
    frame: 'fluid_hit_seq0_8.png',
  },
};

const vpk = (...args) => run(cli, ['-i', archive, ...args], {
  maxBuffer: 64 * 1024 * 1024,
  timeout: 120000,
});

function constantColor(data) {
  const match = /m_ConstantColor\s*=\s*\[\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(data);
  if (!match) return null;
  const [r, g, b] = match.slice(1).map(Number);
  return (r << 16) + (g << 8) + b;
}

async function particleData(path) {
  const { stdout } = await vpk('-f', path, '-b', 'DATA');
  const data = stdout.match(/--- Data for block "DATA" ---\s*([\s\S]*)$/)?.[1] || '';
  if (!data.includes('CParticleSystemDefinition')) {
    throw new Error(`Not a particle definition: ${path}`);
  }
  return {
    color: constantColor(data),
    renderers: [...data.matchAll(/^\t+_class = "(C_OP_Render\w+)"/gm)].map(([, name]) => name),
    textures: [...new Set([...data.matchAll(/resource:"(materials\/[^"]+\.vtex)"/g)].map(([, path]) => path))],
    children: [...new Set([...data.matchAll(/m_ChildRef = resource:"(particles\/[^"]+\.vpcf)"/g)].map(([, path]) => path))],
  };
}

async function dumpInto(path, targetDir, decompile) {
  const args = ['-f', path, '-o', targetDir];
  if (decompile) args.push('-d', '--texture_decode_flags', 'ForceLDR');
  await vpk(...args);
}

async function findPng(dir, name, preferred) {
  // Source2Viewer preserves the VPK folder structure inside the output dir.
  const files = (await readdir(dir, { recursive: true }))
    .filter((file) => file.toLowerCase().endsWith('.png'));
  const base = basename(name).replace(/_c$/, '').replace(/\.vtex$/, '');
  const equals = (file) => basename(file) === preferred;
  if (preferred && files.some(equals)) return files.find(equals);
  const exact = files.find((file) => basename(file) === `${base}.png`);
  if (exact) return exact;
  const frames = files
    .filter((file) => new RegExp(`^${base}(?:_seq\\d+)?\\.png$`).test(basename(file)))
    .sort((a, b) => {
      const aSeq = Number(/seq(\d+)/.exec(a)?.[1] ?? 0);
      const bSeq = Number(/seq(\d+)/.exec(b)?.[1] ?? 0);
      return aSeq - bSeq;
    });
  if (!frames.length) throw new Error(`Source2Viewer did not decode any PNG for ${name}`);
  return frames[0];
}

// The folder is generated output: drop stale heroes so only the current
// binding set ships.
await rm(out, { recursive: true, force: true });
await mkdir(join(out, 'vpcf'), { recursive: true });
await mkdir(join(out, 'textures'), { recursive: true });
await mkdir(join(out, 'models'), { recursive: true });
const scratch = join(tmpdir(), `mobacraft-vpcf-${process.pid}`);
await mkdir(scratch, { recursive: true });

try {
  const manifest = {
    source: 'dota 2 beta/game/dota/pak01_dir.vpk',
    note: 'VPCF definitions, render models and sprite frames behind the Batch 3 attack projectiles.',
    textures: {},
    projectiles: {},
  };

  for (const [name, texture] of Object.entries(textures)) {
    const dir = join(scratch, 'textures', name);
    await mkdir(dir, { recursive: true });
    await dumpInto(texture.path, dir, true);
    const frame = await findPng(dir, texture.path, texture.frame);
    const target = join(out, 'textures', `${name}.png`);
    await copyFile(join(dir, frame), target);
    manifest.textures[name] = {
      vtex: texture.path,
      frame,
      file: `batches/3/particles/textures/${name}.png`,
      bytes: (await readFile(target)).length,
    };
    console.log(`texture ${name}: ${frame}`);
  }

  for (const [hero, spec] of Object.entries(projectiles)) {
    const data = await particleData(spec.vpcf);
    const colorSource = spec.colorVpcf ? await particleData(spec.colorVpcf) : data;
    const dir = join(scratch, 'vpcf', hero);
    await mkdir(dir, { recursive: true });
    await dumpInto(spec.vpcf, dir, false);
    await copyFile(join(dir, spec.vpcf), join(out, 'vpcf', `${hero}.vpcf_c`));
    // White constants are multiplied by per-particle random colors in Dota;
    // use the hero-tuned tint from the binding in that case. Some renderers
    // (Lich's 6x overbright trails) need a runtime tint instead of the raw
    // constant, so `colorOverride` records both values.
    const useVpcfColor = !spec.colorOverride
      && colorSource.color !== null && colorSource.color !== 0xffffff;
    manifest.projectiles[hero] = {
      vpcf: spec.vpcf,
      colorVpcf: spec.colorVpcf || null,
      vpcfColor: colorSource.color,
      color: useVpcfColor ? colorSource.color : spec.color,
      colorFromVpcf: useVpcfColor,
      texture: spec.particle || spec.trail || null,
      head: spec.head || null,
      trail: spec.trail || null,
      impact: spec.impact || null,
      launch: spec.launch || null,
      flare: spec.flare || null,
      spriteOnly: Boolean(spec.spriteOnly),
      model: null,
      shape: spec.shape,
      speed: spec.speed,
      renderers: data.renderers,
      textures: data.textures,
      children: data.children,
    };
    if (spec.model) {
      const modelDir = join(scratch, 'models', hero);
      await mkdir(modelDir, { recursive: true });
      await vpk(
        '-f', spec.model, '-d', '-o', modelDir,
        '--gltf_export_format', 'glb',
        '--gltf_export_materials',
        '--gltf_textures_adapt',
      );
      const files = await readdir(modelDir, { recursive: true });
      const glb = files.find((file) => file.endsWith('.glb'));
      if (!glb) throw new Error(`Source2Viewer did not export a GLB for ${spec.model}`);
      const modelTarget = join(out, 'models', `${spec.modelName}.glb`);
      await copyFile(join(modelDir, glb), modelTarget);
      for (const png of files.filter((file) => file.endsWith('.png'))) {
        await copyFile(join(modelDir, png), join(out, 'models', basename(png)));
      }
      // The arrow material references its texture by filename; embed it so
      // the GLB is one self-contained R2 object.
      await run(process.execPath, [join(root, 'scripts/embed-glb-images.mjs'), join(out, 'models')]);
      for (const png of (await readdir(join(out, 'models'), { recursive: true }))
        .filter((file) => file.endsWith('.png'))) {
        await rm(join(out, 'models', png));
      }
      manifest.projectiles[hero].model = `batches/3/particles/models/${spec.modelName}.glb`;
      manifest.projectiles[hero].modelBytes = (await readFile(modelTarget)).length;
      console.log(`model ${hero}: ${spec.model}`);
    }
    console.log(`projectile ${hero}: ${spec.vpcf}`);
  }

  await writeFile(join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`Wrote ${out}/manifest.json`);
} finally {
  await rm(scratch, { recursive: true, force: true });
}
