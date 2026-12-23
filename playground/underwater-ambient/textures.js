// Procedural PS2 256x256 Pixel Texture Atlas (4x4 grid of 64x64 seamless retro tiles).
// Uploaded with NEAREST filtering for authentic PlayStation 2 tactile low-res surfaces.
// Tile values are authored around ~0.72..1.18 luminance so multiplying by vertex color
// adds rich surface detail without muddying biome palettes.

import { clamp, createRng } from './math3d.js';

export const TEX = {
  SAND: 0,
  KELP_ROCK: 1,
  BASALT: 2,
  CORAL_POLYP: 3,
  BRAIN_MAZE: 4,
  FISH_STRIPES: 5,
  SILVER_SCALES: 6,
  TURTLE_SHELL: 7,
  SKIN_MOTTLE: 8,
  KELP_VEIN: 9,
  BIOLUM_MEMBRANE: 10,
  NAUTILUS_BAND: 11,
  SEA_FAN_LACE: 12,
  OCTO_SPOTS: 13,
  SPONGE_PORES: 14,
  GRAIN_CLEAN: 15,
  RUST_STEEL: 15,
};

function makeTilePixels(tileId, size = 64) {
  const buf = new Uint8Array(size * size * 4);
  const rng = createRng(7001 + tileId * 131);

  // Pre-build a tiny tileable 16x16 value noise grid for organic PS2 pixel noise
  const gN = 16;
  const grid = new Float32Array(gN * gN);
  for (let i = 0; i < gN * gN; i++) grid[i] = rng();
  const sampleN = (u, v, freq = 1) => {
    const x = (((u * freq) % 1) + 1) % 1 * gN;
    const y = (((v * freq) % 1) + 1) % 1 * gN;
    const ix = Math.floor(x) % gN;
    const iy = Math.floor(y) % gN;
    const ix1 = (ix + 1) % gN;
    const iy1 = (iy + 1) % gN;
    const fx = x - Math.floor(x);
    const fy = y - Math.floor(y);
    const a = grid[iy * gN + ix];
    const b = grid[iy * gN + ix1];
    const c = grid[iy1 * gN + ix];
    const d = grid[iy1 * gN + ix1];
    return a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + c * (1 - fx) * fy + d * fx * fy;
  };

  const TAU = Math.PI * 2;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const n1 = sampleN(u, v, 1);
      const n2 = sampleN(u, v, 2);
      const grain = (rng() - 0.5) * 0.08;

      let r = 0.92;
      let g = 0.92;
      let b = 0.92;

      switch (tileId) {
        case TEX.SAND: {
          // Sunlit ocean floor sand ripples + tiny bright shell flecks
          const wave = Math.sin((u * 4 + v * 1.0 + n1 * 0.65) * TAU);
          const lum = 0.88 + 0.14 * wave + 0.08 * (n2 - 0.5) + grain;
          const fleck = n2 > 0.84 ? 0.12 : 0;
          r = lum + 0.04 + fleck;
          g = lum + 0.02 + fleck;
          b = lum - 0.04 + fleck;
          break;
        }
        case TEX.KELP_ROCK: {
          // Mossy coastal boulders with darker stone cracks and emerald lichen patches
          const crack = Math.abs(Math.sin((u * 2 + n1 * 1.1) * TAU) * Math.cos((v * 2 - n2 * 0.9) * TAU));
          const moss = n1 > 0.56 ? 0.14 : 0;
          const lum = 0.72 + 0.28 * crack + 0.12 * n2 + grain;
          r = lum - moss * 0.45;
          g = lum + moss * 0.75;
          b = lum - moss * 0.15;
          break;
        }
        case TEX.BASALT: {
          // Rugged dark volcanic stone with angular fissures & subtle mineral streaks
          const ridge = Math.abs(Math.sin((u * 3 - v * 2 + n1 * 0.8) * TAU));
          const fissure = ridge < 0.13 ? -0.24 : 0;
          const lum = 0.76 + 0.22 * n2 + fissure + grain;
          r = lum + (ridge < 0.06 ? 0.08 : 0);
          g = lum;
          b = lum + 0.08;
          break;
        }
        case TEX.CORAL_POLYP: {
          // Bumpy speckled coral polyps
          const dx = ((u * 8) % 1) - 0.5;
          const dy = ((v * 8) % 1) - 0.5;
          const d = Math.hypot(dx, dy);
          const polyp = d < 0.26 ? 0.16 : d < 0.36 ? -0.14 : 0.02;
          const lum = 0.86 + polyp + 0.12 * (n1 - 0.5) + grain;
          r = lum + 0.04;
          g = lum;
          b = lum;
          break;
        }
        case TEX.BRAIN_MAZE: {
          // Iconic swirling brain-coral labyrinthine ridges
          const groove = Math.sin((u * 5 + Math.sin(v * 3 * TAU) * 0.45 + n1 * 0.9) * TAU);
          const lum = 0.84 + 0.22 * groove + grain;
          r = lum + 0.03;
          g = lum + 0.01;
          b = lum - 0.05;
          break;
        }
        case TEX.FISH_STRIPES: {
          // Tropical diagonal fish bars + subtle pixel scale diamond pattern
          const stripe = Math.sin((u * 3 + v * 0.6) * TAU);
          const scale = Math.sin(u * 16 * TAU) * Math.sin(v * 16 * TAU);
          const band = stripe > 0.45 ? 0.72 : 1.04;
          const lum = band + 0.07 * scale + grain * 0.5;
          r = lum;
          g = lum;
          b = lum;
          break;
        }
        case TEX.SILVER_SCALES: {
          // Shimmering metallic pelagic scales
          const sx = Math.abs(((u * 12 + (Math.floor(v * 12) % 2) * 0.5) % 1) - 0.5);
          const sy = Math.abs(((v * 12) % 1) - 0.5);
          const edge = Math.hypot(sx, sy) > 0.42 ? -0.12 : 0.08;
          const shimmer = 0.90 + edge + 0.10 * Math.sin(v * 4 * TAU) + grain * 0.5;
          r = shimmer - 0.02;
          g = shimmer + 0.02;
          b = shimmer + 0.06;
          break;
        }
        case TEX.TURTLE_SHELL: {
          // Hexagonal/mottled carapace scute plates
          const cx = ((u * 4 + (Math.floor(v * 4) % 2) * 0.5) % 1) - 0.5;
          const cy = ((v * 4) % 1) - 0.5;
          const hexD = Math.max(Math.abs(cx) * 1.15, Math.abs(cy) + Math.abs(cx) * 0.55);
          const seam = hexD > 0.44 ? -0.28 : 0.08 - hexD * 0.18;
          const lum = 0.92 + seam + 0.12 * (n1 - 0.5) + grain;
          r = lum + 0.04;
          g = lum + 0.02;
          b = lum - 0.06;
          break;
        }
        case TEX.SKIN_MOTTLE: {
          // Dappled manta ray / eagle ray / dolphin / whale organic skin
          const spot = n2 > 0.68 ? 0.16 : n2 < 0.25 ? -0.12 : 0;
          const streak = Math.sin(v * 3 * TAU) * 0.06;
          const lum = 0.88 + spot + streak + 0.10 * (n1 - 0.5) + grain;
          r = lum;
          g = lum + 0.01;
          b = lum + 0.04;
          break;
        }
        case TEX.KELP_VEIN: {
          // Vertical ribbed kelp leaf veins & sunlit mottled chlorophyll
          const rib = Math.sin(u * 6 * TAU) * 0.12;
          const cell = Math.sin(v * 10 * TAU) * 0.05;
          const lum = 0.88 + rib + cell + 0.14 * (n1 - 0.5) + grain;
          r = lum - 0.05;
          g = lum + 0.08;
          b = lum - 0.04;
          break;
        }
        case TEX.BIOLUM_MEMBRANE: {
          // Translucent-look deep-sea veins + glowing luminous spots
          const vein = Math.pow(Math.abs(Math.sin((u * 4 + n1 * 0.4) * TAU)), 0.35);
          const dot = n2 > 0.74 ? 0.28 : 0;
          const lum = 0.78 + 0.22 * vein + dot;
          r = lum;
          g = lum + 0.06;
          b = lum + 0.10;
          break;
        }
        case TEX.NAUTILUS_BAND: {
          // Classic cream-and-rust tiger stripes across nautilus shell
          const band = Math.sin((u * 6 + Math.sin(v * 2 * TAU) * 0.2) * TAU);
          const lum = band > 0.15 ? 1.06 : 0.62;
          r = lum + (band <= 0.15 ? 0.14 : 0.02);
          g = lum;
          b = lum - (band <= 0.15 ? 0.12 : 0.02);
          break;
        }
        case TEX.SEA_FAN_LACE: {
          // Gorgonian coral lattice mesh texture
          const mesh = Math.max(Math.abs(Math.sin(u * 10 * TAU)), Math.abs(Math.sin(v * 10 * TAU)));
          const lum = mesh > 0.62 ? 1.05 : 0.58;
          r = lum + 0.03;
          g = lum;
          b = lum;
          break;
        }
        case TEX.OCTO_SPOTS: {
          // Chromatophore rings and dappled octopus/squid skin
          const ox = ((u * 6) % 1) - 0.5;
          const oy = ((v * 6) % 1) - 0.5;
          const d = Math.hypot(ox, oy);
          const ring = d > 0.18 && d < 0.31 ? 0.18 : d <= 0.18 ? -0.14 : 0;
          const lum = 0.88 + ring + 0.12 * (n1 - 0.5) + grain;
          r = lum + 0.04;
          g = lum - 0.02;
          b = lum + 0.02;
          break;
        }
        case TEX.SPONGE_PORES: {
          // Porous barrel/tube sea sponge clusters
          const px = ((u * 5) % 1) - 0.5;
          const py = ((v * 5) % 1) - 0.5;
          const d = Math.hypot(px, py);
          const pore = d < 0.22 ? -0.32 : d < 0.34 ? 0.12 : 0;
          const lum = 0.90 + pore + 0.10 * (n2 - 0.5) + grain;
          r = lum + 0.03;
          g = lum + 0.01;
          b = lum - 0.02;
          break;
        }
        case TEX.RUST_STEEL:
        default: {
          // Riveted corrugated PS2 steel hull plates with iron-oxide rust streaks & seams
          const seamX = x % 32 < 2 || x % 32 > 30;
          const seamY = y % 16 < 2;
          const rx = x % 32;
          const ry = y % 16;
          const rivet =
            ((rx === 4 || rx === 27) && (ry === 4 || ry === 12)) ||
            ((rx === 16) && (ry === 4 || ry === 12));
          const rustPatch = n1 * 0.65 + n2 * 0.35;
          const isRust = rustPatch > 0.56;
          const streak = Math.sin(u * 12 * TAU + n1 * 2.0) * 0.04;
          let lum = 0.86 + (n2 - 0.5) * 0.16 + streak + grain;
          if (seamX || seamY) lum -= 0.28;
          if (rivet) lum += 0.22;
          if (isRust) {
            r = lum + 0.16;
            g = lum - 0.06;
            b = lum - 0.18;
          } else {
            r = lum - 0.04;
            g = lum - 0.01;
            b = lum + 0.05;
          }
          break;
        }
      }

      const idx = (y * size + x) * 4;
      buf[idx] = Math.round(clamp(r, 0, 1) * 255);
      buf[idx + 1] = Math.round(clamp(g, 0, 1) * 255);
      buf[idx + 2] = Math.round(clamp(b, 0, 1) * 255);
      buf[idx + 3] = 255;
    }
  }
  return buf;
}

/**
 * Generates and uploads the 4x4 (256x256) PS2 pixel texture atlas as a WebGL2 TEXTURE_2D.
 */
export function createPS2TextureAtlas(gl) {
  const tileSize = 64;
  const cols = 4;
  const rows = 4;
  const atlasW = tileSize * cols;
  const atlasH = tileSize * rows;
  const atlas = new Uint8Array(atlasW * atlasH * 4);

  for (let tileId = 0; tileId < 16; tileId++) {
    const tile = makeTilePixels(tileId, tileSize);
    const tx = (tileId % cols) * tileSize;
    const ty = Math.floor(tileId / cols) * tileSize;

    for (let y = 0; y < tileSize; y++) {
      for (let x = 0; x < tileSize; x++) {
        const src = (y * tileSize + x) * 4;
        const dst = ((ty + y) * atlasW + (tx + x)) * 4;
        atlas[dst] = tile[src];
        atlas[dst + 1] = tile[src + 1];
        atlas[dst + 2] = tile[src + 2];
        atlas[dst + 3] = 255;
      }
    }
  }

  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, atlasW, atlasH, 0, gl.RGBA, gl.UNSIGNED_BYTE, atlas);
  // NEAREST filtering gives authentic PS2 crunchy pixel-art low-poly texture look!
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return tex;
}
