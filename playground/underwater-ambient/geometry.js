// Procedural PS2 low-poly mesh builders with automatic triplanar/planar UVs & texture tile IDs.
// Interleaved vertex layout (14 floats = 56 bytes):
//   [px, py, pz,  nx, ny, nz,  r, g, b,  emissive, animWeight,  u, v, tileId]
// All swimming creatures face +Z, up is +Y, wings/fins span ±X.

import { clamp, createRng, lerp, v3Cross, v3Norm, v3Sub } from './math3d.js';
import { TEX } from './textures.js';

export const VERTEX_STRIDE_FLOATS = 14;

function autoUv(p, n, uvScale) {
  const ax = Math.abs(n[0]);
  const ay = Math.abs(n[1]);
  const az = Math.abs(n[2]);
  if (ay >= ax && ay >= az) {
    return [p[0] * uvScale, p[2] * uvScale];
  }
  if (ax >= az) {
    return [p[2] * uvScale, p[1] * uvScale];
  }
  return [p[0] * uvScale, p[1] * uvScale];
}

export class MeshBuilder {
  constructor(defaultTile = TEX.GRAIN_CLEAN, uvScale = 0.55) {
    this.data = [];
    this.vertexCount = 0;
    this.currentTile = defaultTile;
    this.uvScale = uvScale;
  }

  setMaterial(tileId, uvScale = this.uvScale) {
    this.currentTile = tileId;
    this.uvScale = uvScale;
    return this;
  }

  tri(a, b, c, color, emissive = 0.0, animA = 0, animB = animA, animC = animA, tile = this.currentTile, uvs = null) {
    const ab = v3Sub(b, a);
    const ac = v3Sub(c, a);
    const n = v3Norm(v3Cross(ab, ac));
    // Subtle retro PS2 facet shading variation
    const tint = 0.94 + 0.08 * ((n[0] * 0.37 + n[1] * 0.51 + n[2] * 0.29) * 0.5 + 0.5);
    const r = clamp(color[0] * tint, 0, 1);
    const g = clamp(color[1] * tint, 0, 1);
    const bl = clamp(color[2] * tint, 0, 1);

    const uvA = uvs ? uvs[0] : autoUv(a, n, this.uvScale);
    const uvB = uvs ? uvs[1] : autoUv(b, n, this.uvScale);
    const uvC = uvs ? uvs[2] : autoUv(c, n, this.uvScale);

    this._pushVert(a, n, r, g, bl, emissive, animA, uvA[0], uvA[1], tile);
    this._pushVert(b, n, r, g, bl, emissive, animB, uvB[0], uvB[1], tile);
    this._pushVert(c, n, r, g, bl, emissive, animC, uvC[0], uvC[1], tile);
  }

  quad(a, b, c, d, color, emissive = 0.0, animA = 0, animB = animA, animC = animA, animD = animA, tile = this.currentTile, uvs = null) {
    this.tri(a, b, c, color, emissive, animA, animB, animC, tile, uvs ? [uvs[0], uvs[1], uvs[2]] : null);
    this.tri(a, c, d, color, emissive, animA, animC, animD, tile, uvs ? [uvs[0], uvs[2], uvs[3]] : null);
  }

  doubleSidedTri(a, b, c, color, emissive = 0.0, animA = 0, animB = animA, animC = animA, tile = this.currentTile) {
    this.tri(a, b, c, color, emissive, animA, animB, animC, tile);
    this.tri(a, c, b, color, emissive, animA, animC, animB, tile);
  }

  doubleSidedQuad(a, b, c, d, color, emissive = 0.0, animA = 0, animB = animA, animC = animA, animD = animA, tile = this.currentTile) {
    this.quad(a, b, c, d, color, emissive, animA, animB, animC, animD, tile);
    this.quad(d, c, b, a, color, emissive, animD, animC, animB, animA, tile);
  }

  loftRings(rings, sides = 6, capEnds = true, tile = this.currentTile) {
    const ringPts = rings.map((rg) => {
      const pts = [];
      for (let s = 0; s < sides; s++) {
        const ang = (s / sides) * Math.PI * 2 + Math.PI / sides;
        const x = (rg.x || 0) + Math.cos(ang) * rg.rx;
        const y = (rg.y || 0) + Math.sin(ang) * rg.ry;
        const z = rg.z;
        pts.push([x, y, z]);
      }
      return pts;
    });

    for (let i = 0; i < rings.length - 1; i++) {
      const r0 = rings[i];
      const r1 = rings[i + 1];
      const p0 = ringPts[i];
      const p1 = ringPts[i + 1];
      const a0 = r0.anim ?? 0;
      const a1 = r1.anim ?? 0;
      const em = r0.emissive ?? 0;
      const v0 = (i / Math.max(1, rings.length - 1)) * 1.4;
      const v1 = ((i + 1) / Math.max(1, rings.length - 1)) * 1.4;

      for (let s = 0; s < sides; s++) {
        const sn = (s + 1) % sides;
        const ang = ((s + 0.5) / sides) * Math.PI * 2 + Math.PI / sides;
        let col = r0.color;
        if (r0.bellyColor && Math.sin(ang) < -0.15) {
          col = r0.bellyColor;
        } else if (r0.stripeColor && Math.abs(Math.sin(ang)) < 0.28) {
          col = r0.stripeColor;
        }
        const segEm = r0.stripeEmissive && Math.abs(Math.sin(ang)) < 0.28 ? r0.stripeEmissive : em;
        const u0 = s / sides;
        const u1 = (s + 1) / sides;
        this.quad(
          p0[s],
          p0[sn],
          p1[sn],
          p1[s],
          col,
          segEm,
          a0,
          a0,
          a1,
          a1,
          r0.tile ?? tile,
          [[v0, u0], [v0, u1], [v1, u1], [v1, u0]]
        );
      }
    }

    if (capEnds && rings.length >= 2) {
      const f = rings[0];
      const fCenter = [f.x || 0, f.y || 0, f.z + (f.noseTip ?? 0.15)];
      const fp = ringPts[0];
      for (let s = 0; s < sides; s++) {
        const sn = (s + 1) % sides;
        this.tri(fCenter, fp[sn], fp[s], f.color, f.emissive ?? 0, f.anim ?? 0, f.anim ?? 0, f.anim ?? 0, f.tile ?? tile);
      }
      const b = rings[rings.length - 1];
      const bCenter = [b.x || 0, b.y || 0, b.z - (b.tailTip ?? 0.12)];
      const bp = ringPts[rings.length - 1];
      for (let s = 0; s < sides; s++) {
        const sn = (s + 1) % sides;
        this.tri(bCenter, bp[s], bp[sn], b.color, b.emissive ?? 0, b.anim ?? 0, b.anim ?? 0, b.anim ?? 0, b.tile ?? tile);
      }
    }
  }

  addCylinder(basePos, topPos, rBase, rTop, sides, color, emissive = 0, animBase = 0, animTop = 0, tile = this.currentTile) {
    const dir = v3Norm(v3Sub(topPos, basePos));
    const ref = Math.abs(dir[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const u = v3Norm(v3Cross(ref, dir));
    const v = v3Cross(dir, u);

    const bPts = [];
    const tPts = [];
    for (let i = 0; i < sides; i++) {
      const ang = (i / sides) * Math.PI * 2;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      bPts.push([
        basePos[0] + (u[0] * ca + v[0] * sa) * rBase,
        basePos[1] + (u[1] * ca + v[1] * sa) * rBase,
        basePos[2] + (u[2] * ca + v[2] * sa) * rBase,
      ]);
      tPts.push([
        topPos[0] + (u[0] * ca + v[0] * sa) * rTop,
        topPos[1] + (u[1] * ca + v[1] * sa) * rTop,
        topPos[2] + (u[2] * ca + v[2] * sa) * rTop,
      ]);
    }
    for (let i = 0; i < sides; i++) {
      const inx = (i + 1) % sides;
      const u0 = i / sides;
      const u1 = (i + 1) / sides;
      this.quad(
        bPts[i],
        bPts[inx],
        tPts[inx],
        tPts[i],
        color,
        emissive,
        animBase,
        animBase,
        animTop,
        animTop,
        tile,
        [[u0, 0], [u1, 0], [u1, 1], [u0, 1]]
      );
    }
    if (rTop > 0.01) {
      for (let i = 0; i < sides; i++) {
        const inx = (i + 1) % sides;
        this.tri(topPos, tPts[i], tPts[inx], color, emissive, animTop, animTop, animTop, tile);
      }
    }
  }

  addIcoBlob(center, rx, ry, rz, color, emissive = 0, anim = 0, tile = this.currentTile) {
    const [cx, cy, cz] = center;
    const top = [cx, cy + ry, cz];
    const bot = [cx, cy - ry, cz];
    const ring = [
      [cx + rx, cy, cz],
      [cx, cy, cz + rz],
      [cx - rx, cy, cz],
      [cx, cy, cz - rz],
    ];
    for (let i = 0; i < 4; i++) {
      const inx = (i + 1) % 4;
      this.tri(top, ring[inx], ring[i], color, emissive, anim, anim, anim, tile);
      this.tri(bot, ring[i], ring[inx], color, emissive, anim, anim, anim, tile);
    }
  }

  _pushVert(p, n, r, g, b, emissive, anim, u, v, tile) {
    this.data.push(p[0], p[1], p[2], n[0], n[1], n[2], r, g, b, emissive, anim, u, v, tile);
    this.vertexCount += 1;
  }

  build() {
    return {
      vertices: new Float32Array(this.data),
      vertexCount: this.vertexCount,
    };
  }
}

// ---- 1. TEXTURED BIOME TERRAIN HEIGHTFIELD ----

export function buildTerrainMesh(size, divisions, heightFn, colorFn, tileFn) {
  const mb = new MeshBuilder(TEX.SAND, 0.14);
  const half = size * 0.5;
  const step = size / divisions;

  const gridP = [];
  for (let iz = 0; iz <= divisions; iz++) {
    const row = [];
    const z = -half + iz * step;
    for (let ix = 0; ix <= divisions; ix++) {
      const x = -half + ix * step;
      row.push([x, heightFn(x, z), z]);
    }
    gridP.push(row);
  }

  const uvS = 0.14;
  for (let iz = 0; iz < divisions; iz++) {
    for (let ix = 0; ix < divisions; ix++) {
      const p00 = gridP[iz][ix];
      const p10 = gridP[iz][ix + 1];
      const p01 = gridP[iz + 1][ix];
      const p11 = gridP[iz + 1][ix + 1];

      const mx = 0.25 * (p00[0] + p10[0] + p01[0] + p11[0]);
      const my = 0.25 * (p00[1] + p10[1] + p01[1] + p11[1]);
      const mz = 0.25 * (p00[2] + p10[2] + p01[2] + p11[2]);
      const col = colorFn(mx, my, mz);
      const tile = tileFn ? tileFn(mx, my, mz) : TEX.SAND;

      const u00 = [p00[0] * uvS, p00[2] * uvS];
      const u10 = [p10[0] * uvS, p10[2] * uvS];
      const u01 = [p01[0] * uvS, p01[2] * uvS];
      const u11 = [p11[0] * uvS, p11[2] * uvS];

      if ((ix + iz) % 2 === 0) {
        mb.tri(p00, p01, p11, col, 0, 0, 0, 0, tile, [u00, u01, u11]);
        mb.tri(p00, p11, p10, col, 0, 0, 0, 0, tile, [u00, u11, u10]);
      } else {
        mb.tri(p00, p01, p10, col, 0, 0, 0, 0, tile, [u00, u01, u10]);
        mb.tri(p10, p01, p11, col, 0, 0, 0, 0, tile, [u10, u01, u11]);
      }
    }
  }
  return mb.build();
}

// ---- 2. TROPICAL REEF FISH ----

export function buildReefFishMesh(bodyCol, finCol, accentCol) {
  const mb = new MeshBuilder(TEX.FISH_STRIPES, 0.85);
  mb.loftRings(
    [
      { z: 0.62, rx: 0.08, ry: 0.14, color: bodyCol, anim: 0.02, noseTip: 0.18 },
      { z: 0.22, rx: 0.20, ry: 0.42, color: bodyCol, stripeColor: accentCol, anim: 0.12 },
      { z: -0.22, rx: 0.16, ry: 0.36, color: bodyCol, stripeColor: accentCol, anim: 0.35 },
      { z: -0.62, rx: 0.06, ry: 0.12, color: finCol, anim: 0.68, tailTip: 0.06 },
    ],
    6,
    true,
    TEX.FISH_STRIPES
  );

  mb.doubleSidedTri([0, 0.02, -0.58], [0, 0.44, -1.10], [0, 0.04, -0.84], finCol, 0, 0.68, 1.0, 0.88, TEX.SILVER_SCALES);
  mb.doubleSidedTri([0, -0.02, -0.58], [0, -0.44, -1.10], [0, -0.04, -0.84], finCol, 0, 0.68, 1.0, 0.88, TEX.SILVER_SCALES);
  mb.doubleSidedTri([0, 0.36, 0.24], [0, 0.74, -0.18], [0, 0.24, -0.42], finCol, 0, 0.15, 0.42, 0.52, TEX.SILVER_SCALES);
  mb.doubleSidedTri([0, -0.34, 0.12], [0, -0.64, -0.22], [0, -0.20, -0.42], finCol, 0, 0.18, 0.42, 0.52, TEX.SILVER_SCALES);
  mb.doubleSidedTri([0.16, -0.04, 0.18], [0.44, -0.14, -0.05], [0.14, -0.10, -0.10], finCol, 0, 0.15, 0.30, 0.22, TEX.SILVER_SCALES);
  mb.doubleSidedTri([-0.16, -0.04, 0.18], [-0.44, -0.14, -0.05], [-0.14, -0.10, -0.10], finCol, 0, 0.15, 0.30, 0.22, TEX.SILVER_SCALES);

  mb.addIcoBlob([0.11, 0.10, 0.48], 0.045, 0.045, 0.045, [0.06, 0.08, 0.12], 0, 0.04, TEX.GRAIN_CLEAN);
  mb.addIcoBlob([-0.11, 0.10, 0.48], 0.045, 0.045, 0.045, [0.06, 0.08, 0.12], 0, 0.04, TEX.GRAIN_CLEAN);
  return mb.build();
}

// ---- 3. PELAGIC SILVER TUNA ----

export function buildTunaMesh() {
  const mb = new MeshBuilder(TEX.SILVER_SCALES, 0.9);
  const top = [0.28, 0.54, 0.80];
  const belly = [0.84, 0.92, 0.98];
  const fin = [0.44, 0.68, 0.88];

  mb.loftRings(
    [
      { z: 0.85, rx: 0.08, ry: 0.10, color: top, bellyColor: belly, anim: 0.02, noseTip: 0.22 },
      { z: 0.32, rx: 0.22, ry: 0.28, color: top, bellyColor: belly, anim: 0.12 },
      { z: -0.28, rx: 0.18, ry: 0.24, color: top, bellyColor: belly, anim: 0.38 },
      { z: -0.78, rx: 0.05, ry: 0.08, color: top, bellyColor: belly, anim: 0.74, tailTip: 0.06 },
    ],
    6,
    true,
    TEX.SILVER_SCALES
  );
  mb.doubleSidedTri([0, 0, -0.76], [0, 0.44, -1.24], [0, 0.03, -0.96], fin, 0, 0.74, 1.0, 0.90);
  mb.doubleSidedTri([0, 0, -0.76], [0, -0.44, -1.24], [0, -0.03, -0.96], fin, 0, 0.74, 1.0, 0.90);
  mb.doubleSidedTri([0, 0.24, 0.18], [0, 0.46, -0.14], [0, 0.18, -0.30], fin, 0, 0.18, 0.35, 0.42);
  return mb.build();
}

// ---- 4. SINUOUS EEL ----

export function buildEelMesh(bodyCol, finCol, stripeCol = null, stripeEmissive = 0.0) {
  const tile = stripeEmissive > 0 ? TEX.BIOLUM_MEMBRANE : TEX.SKIN_MOTTLE;
  const mb = new MeshBuilder(tile, 0.65);
  const segs = 12;
  const totalLen = 6.2;
  const rings = [];

  for (let i = 0; i <= segs; i++) {
    const f = i / segs;
    const z = totalLen * 0.42 - f * totalLen;
    const taper = f < 0.12 ? lerp(0.58, 1.0, f / 0.12) : Math.pow(1 - (f - 0.12) / 0.88, 0.65);
    const rx = Math.max(0.03, 0.20 * taper);
    const ry = Math.max(0.04, 0.26 * taper);
    rings.push({
      z,
      y: 0,
      rx,
      ry,
      color: bodyCol,
      stripeColor: stripeCol,
      stripeEmissive,
      anim: Math.pow(f, 0.85),
      noseTip: 0.26,
      tailTip: 0.22,
    });
  }
  mb.loftRings(rings, 6, true, tile);

  for (let i = 1; i < segs; i++) {
    const r0 = rings[i];
    const r1 = rings[i + 1];
    const h0 = r0.ry * 1.9 + 0.06;
    const h1 = r1.ry * 1.9 + 0.06;
    mb.doubleSidedQuad(
      [0, r0.ry * 0.85, r0.z],
      [0, h0, r0.z],
      [0, h1, r1.z],
      [0, r1.ry * 0.85, r1.z],
      finCol,
      stripeEmissive * 0.72,
      r0.anim,
      r0.anim,
      r1.anim,
      r1.anim,
      tile
    );
  }

  const eyeEm = stripeEmissive > 0 ? 1.0 : 0.15;
  const eyeCol = stripeEmissive > 0 ? stripeCol : [0.95, 0.88, 0.35];
  mb.addIcoBlob([0.12, 0.09, rings[0].z - 0.04], 0.05, 0.05, 0.05, eyeCol, eyeEm, 0.02, TEX.GRAIN_CLEAN);
  mb.addIcoBlob([-0.12, 0.09, rings[0].z - 0.04], 0.05, 0.05, 0.05, eyeCol, eyeEm, 0.02, TEX.GRAIN_CLEAN);
  return mb.build();
}

// ---- 5. SEA TURTLE ----

export function buildSeaTurtleMesh() {
  const mb = new MeshBuilder(TEX.TURTLE_SHELL, 0.65);
  const shell = [0.28, 0.50, 0.30];
  const shellRim = [0.64, 0.50, 0.24];
  const skin = [0.36, 0.60, 0.38];
  const belly = [0.78, 0.74, 0.50];

  mb.loftRings(
    [
      { z: 1.05, y: 0.02, rx: 0.45, ry: 0.18, color: shellRim, bellyColor: belly, anim: 0.05, noseTip: 0.18 },
      { z: 0.35, y: 0.12, rx: 0.92, ry: 0.40, color: shell, bellyColor: belly, anim: 0.02 },
      { z: -0.45, y: 0.10, rx: 0.88, ry: 0.36, color: shell, bellyColor: belly, anim: 0.02 },
      { z: -1.10, y: 0.02, rx: 0.42, ry: 0.16, color: shellRim, bellyColor: belly, anim: 0.06, tailTip: 0.20 },
    ],
    6,
    true,
    TEX.TURTLE_SHELL
  );

  mb.setMaterial(TEX.SKIN_MOTTLE, 0.8);
  mb.addIcoBlob([0, 0.06, 1.48], 0.24, 0.20, 0.34, skin, 0, 0.08);
  mb.addIcoBlob([0.14, 0.12, 1.62], 0.05, 0.05, 0.05, [0.05, 0.06, 0.08], 0, 0.08, TEX.GRAIN_CLEAN);
  mb.addIcoBlob([-0.14, 0.12, 1.62], 0.05, 0.05, 0.05, [0.05, 0.06, 0.08], 0, 0.08, TEX.GRAIN_CLEAN);

  for (const side of [-1, 1]) {
    const sh = [side * 0.72, -0.02, 0.65];
    const midF = [side * 1.62, -0.06, 0.35];
    const tip = [side * 2.15, -0.08, -0.35];
    const back = [side * 0.82, -0.04, 0.10];
    mb.doubleSidedQuad(sh, midF, tip, back, skin, 0, 0.1, 0.65, 1.0, 0.2);

    mb.doubleSidedTri(
      [side * 0.42, -0.04, -0.92],
      [side * 0.92, -0.06, -1.42],
      [side * 0.25, -0.04, -1.35],
      skin,
      0,
      0.1,
      0.45,
      0.25
    );
  }
  return mb.build();
}

// ---- 6. MANTA / EAGLE RAY ----

export function buildMantaRayMesh(topCol, bellyCol) {
  const mb = new MeshBuilder(TEX.SKIN_MOTTLE, 0.42);

  mb.loftRings(
    [
      { z: 1.55, rx: 0.45, ry: 0.14, color: topCol, bellyColor: bellyCol, anim: 0.04, noseTip: 0.25 },
      { z: 0.25, rx: 0.95, ry: 0.26, color: topCol, bellyColor: bellyCol, anim: 0.06 },
      { z: -1.15, rx: 0.55, ry: 0.16, color: topCol, bellyColor: bellyCol, anim: 0.12 },
      { z: -2.05, rx: 0.10, ry: 0.08, color: topCol, bellyColor: bellyCol, anim: 0.24, tailTip: 2.2 },
    ],
    6,
    true,
    TEX.SKIN_MOTTLE
  );

  const spans = [
    { x: 0.72, zF: 1.15, zB: -0.95, thick: 0.14, anim: 0.10 },
    { x: 1.75, zF: 0.68, zB: -0.75, thick: 0.10, anim: 0.38 },
    { x: 2.85, zF: 0.18, zB: -0.52, thick: 0.06, anim: 0.72 },
    { x: 3.75, zF: -0.22, zB: -0.34, thick: 0.02, anim: 1.00 },
  ];

  for (const side of [-1, 1]) {
    for (let i = 0; i < spans.length - 1; i++) {
      const a = spans[i];
      const b = spans[i + 1];
      const x0 = side * a.x;
      const x1 = side * b.x;

      const t0F = [x0, a.thick, a.zF];
      const t0B = [x0, a.thick * 0.7, a.zB];
      const t1F = [x1, b.thick, b.zF];
      const t1B = [x1, b.thick * 0.7, b.zB];

      const b0F = [x0, -a.thick * 0.6, a.zF];
      const b0B = [x0, -a.thick * 0.5, a.zB];
      const b1F = [x1, -b.thick * 0.6, b.zF];
      const b1B = [x1, -b.thick * 0.5, b.zB];

      if (side > 0) {
        mb.quad(t0F, t1F, t1B, t0B, topCol, 0, a.anim, b.anim, b.anim, a.anim);
        mb.quad(b0B, b1B, b1F, b0F, bellyCol, 0, a.anim, b.anim, b.anim, a.anim);
      } else {
        mb.quad(t0B, t1B, t1F, t0F, topCol, 0, a.anim, b.anim, b.anim, a.anim);
        mb.quad(b0F, b1F, b1B, b0B, bellyCol, 0, a.anim, b.anim, b.anim, a.anim);
      }
    }

    mb.doubleSidedTri(
      [side * 0.34, 0.0, 1.45],
      [side * 0.52, -0.06, 2.05],
      [side * 0.16, -0.02, 1.85],
      topCol,
      0,
      0.06,
      0.16,
      0.12
    );
  }
  return mb.build();
}

// ---- 7. PELAGIC SHARK ----

export function buildSharkMesh() {
  const mb = new MeshBuilder(TEX.SKIN_MOTTLE, 0.45);
  const top = [0.30, 0.44, 0.56];
  const belly = [0.82, 0.88, 0.92];

  mb.loftRings(
    [
      { z: 2.35, rx: 0.22, ry: 0.18, color: top, bellyColor: belly, anim: 0.02, noseTip: 0.65 },
      { z: 1.20, rx: 0.52, ry: 0.48, color: top, bellyColor: belly, anim: 0.08 },
      { z: -0.25, rx: 0.48, ry: 0.44, color: top, bellyColor: belly, anim: 0.24 },
      { z: -1.65, rx: 0.24, ry: 0.26, color: top, bellyColor: belly, anim: 0.56 },
      { z: -2.65, rx: 0.09, ry: 0.13, color: top, bellyColor: belly, anim: 0.82, tailTip: 0.15 },
    ],
    6,
    true
  );

  mb.doubleSidedTri([0, 0.42, 0.65], [0, 1.38, -0.10], [0, 0.38, -0.45], top, 0, 0.14, 0.24, 0.28);
  for (const side of [-1, 1]) {
    mb.doubleSidedTri(
      [side * 0.44, -0.14, 0.85],
      [side * 1.55, -0.34, -0.12],
      [side * 0.42, -0.18, -0.15],
      top,
      0,
      0.10,
      0.22,
      0.20
    );
  }
  mb.doubleSidedTri([0, 0.04, -2.55], [0, 1.15, -3.55], [0, 0.02, -3.05], top, 0, 0.80, 1.0, 0.92);
  mb.doubleSidedTri([0, -0.04, -2.55], [0, -0.68, -3.28], [0, -0.02, -3.05], belly, 0, 0.80, 0.98, 0.92);
  return mb.build();
}

// ---- 8. PLAYFUL PELAGIC DOLPHIN (NEW!) ----

export function buildDolphinMesh() {
  const mb = new MeshBuilder(TEX.SKIN_MOTTLE, 0.55);
  const top = [0.34, 0.58, 0.78];
  const belly = [0.84, 0.92, 0.96];

  mb.loftRings(
    [
      { z: 1.95, y: -0.06, rx: 0.09, ry: 0.07, color: top, bellyColor: belly, anim: 0.02, noseTip: 0.32 }, // rostrum beak
      { z: 1.35, y: 0.06, rx: 0.28, ry: 0.30, color: top, bellyColor: belly, anim: 0.05 }, // melon forehead
      { z: 0.30, y: 0.05, rx: 0.40, ry: 0.42, color: top, bellyColor: belly, anim: 0.12 },
      { z: -0.95, y: 0.00, rx: 0.26, ry: 0.28, color: top, bellyColor: belly, anim: 0.42 },
      { z: -1.95, y: -0.02, rx: 0.10, ry: 0.12, color: top, bellyColor: belly, anim: 0.78, tailTip: 0.12 },
    ],
    7,
    true
  );

  // Curved swept dorsal fin
  mb.doubleSidedTri([0, 0.36, 0.35], [0, 0.96, -0.28], [0, 0.30, -0.45], top, 0, 0.16, 0.28, 0.30);
  // Swept pectoral fins & horizontal tail flukes (animMode=3 vertical swim!)
  for (const side of [-1, 1]) {
    mb.doubleSidedTri(
      [side * 0.34, -0.10, 0.72],
      [side * 1.05, -0.32, 0.02],
      [side * 0.32, -0.14, 0.08],
      top,
      0,
      0.08,
      0.18,
      0.15
    );
    mb.doubleSidedQuad(
      [0, -0.02, -1.85],
      [side * 0.98, 0.0, -2.42],
      [side * 0.76, 0.0, -2.58],
      [0, -0.02, -2.18],
      top,
      0,
      0.78,
      1.0,
      1.0,
      0.88
    );
  }
  return mb.build();
}

// ---- 9. GIANT HUMPBACK WHALE ----

export function buildWhaleMesh() {
  const mb = new MeshBuilder(TEX.SKIN_MOTTLE, 0.18);
  const top = [0.18, 0.30, 0.48];
  const belly = [0.62, 0.72, 0.82];

  mb.loftRings(
    [
      { z: 6.2, rx: 1.05, ry: 0.72, color: top, bellyColor: belly, anim: 0.02, noseTip: 1.5 },
      { z: 3.4, rx: 1.95, ry: 1.65, color: top, bellyColor: belly, anim: 0.04 },
      { z: 0.2, rx: 1.80, ry: 1.55, color: top, bellyColor: belly, anim: 0.12 },
      { z: -3.4, rx: 1.05, ry: 0.95, color: top, bellyColor: belly, anim: 0.36 },
      { z: -6.4, rx: 0.45, ry: 0.42, color: top, bellyColor: belly, anim: 0.70, tailTip: 0.4 },
    ],
    8,
    true
  );

  for (const side of [-1, 1]) {
    mb.doubleSidedQuad(
      [0, 0, -6.1],
      [side * 2.95, 0.05, -7.8],
      [side * 2.35, 0.0, -8.35],
      [0, 0, -7.2],
      top,
      0,
      0.72,
      1.0,
      1.0,
      0.86
    );
    mb.doubleSidedQuad(
      [side * 1.65, -0.55, 2.8],
      [side * 4.85, -1.25, 0.3],
      [side * 4.35, -1.25, -0.55],
      [side * 1.55, -0.60, 0.9],
      belly,
      0,
      0.06,
      0.22,
      0.24,
      0.10
    );
  }
  return mb.build();
}

// ---- 10. OCTOPUS (NEW! Bulbous head + 8 waving curved arms) ----

export function buildOctopusMesh(bodyCol, underCol, emissive = 0.0) {
  const tile = emissive > 0 ? TEX.BIOLUM_MEMBRANE : TEX.OCTO_SPOTS;
  const mb = new MeshBuilder(tile, 0.75);

  // Bulbous mantle dome tilted slightly backward
  mb.loftRings(
    [
      { z: 0.55, y: 0.25, rx: 0.48, ry: 0.44, color: bodyCol, emissive, anim: 0.08, noseTip: 0.22 },
      { z: 0.05, y: 0.65, rx: 0.66, ry: 0.60, color: bodyCol, emissive, anim: 0.10 },
      { z: -0.62, y: 0.92, rx: 0.52, ry: 0.48, color: bodyCol, emissive, anim: 0.14, tailTip: 0.35 },
    ],
    7,
    true,
    tile
  );

  // Expressive wide eyes
  mb.addIcoBlob([0.36, 0.32, 0.48], 0.11, 0.11, 0.10, [0.98, 0.88, 0.34], emissive > 0 ? 0.9 : 0.18, 0.08, TEX.GRAIN_CLEAN);
  mb.addIcoBlob([-0.36, 0.32, 0.48], 0.11, 0.11, 0.10, [0.98, 0.88, 0.34], emissive > 0 ? 0.9 : 0.18, 0.08, TEX.GRAIN_CLEAN);

  // 8 curving articulated tentacles radiating outward & downward!
  for (let arm = 0; arm < 8; arm++) {
    const ang = (arm / 8) * Math.PI * 2 + 0.2;
    const dx = Math.cos(ang);
    const dz = Math.sin(ang);
    let prev = [dx * 0.28, 0.02, 0.25 + dz * 0.28];
    const segs = 5;
    for (let s = 1; s <= segs; s++) {
      const f = s / segs;
      const rad = 0.28 + f * 1.45;
      const curl = Math.sin(f * Math.PI * 1.1) * 0.28;
      const next = [dx * rad, 0.02 - f * 0.95 + curl, 0.25 + dz * rad];
      const r0 = lerp(0.16, 0.04, (s - 1) / segs);
      const r1 = lerp(0.16, 0.03, f);
      mb.addCylinder(prev, next, r0, r1, 4, s % 2 === 0 ? underCol : bodyCol, emissive * 0.85, (s - 1) / segs, f, tile);
      prev = next;
    }
  }
  return mb.build();
}

// ---- 11. CHAMBERED NAUTILUS (NEW! Spiral banded shell + trailing tentacles) ----

export function buildNautilusMesh() {
  const mb = new MeshBuilder(TEX.NAUTILUS_BAND, 0.8);
  const shellCol = [0.96, 0.86, 0.72];
  const hoodCol = [0.76, 0.42, 0.28];
  const tentCol = [0.92, 0.78, 0.62];

  // Low-poly logarithmic spiral shell built from 10 angled radial segments
  const segs = 10;
  let prev = [0, 0.2, 0];
  for (let i = 1; i <= segs; i++) {
    const f = i / segs;
    const theta = f * Math.PI * 2.15;
    const rad = 0.15 + Math.pow(f, 1.35) * 0.78;
    const next = [0, 0.22 + Math.sin(theta) * rad, Math.cos(theta) * rad];
    const thick0 = 0.10 + ((i - 1) / segs) * 0.36;
    const thick1 = 0.10 + f * 0.36;
    mb.addCylinder(prev, next, thick0, thick1, 6, shellCol, 0, 0.06, 0.08, TEX.NAUTILUS_BAND);
    prev = next;
  }

  // Hood + eyes + fluttering tentacle cluster
  mb.addIcoBlob([0, -0.05, 0.72], 0.32, 0.26, 0.28, hoodCol, 0, 0.10, TEX.OCTO_SPOTS);
  mb.addIcoBlob([0.24, 0.02, 0.82], 0.07, 0.07, 0.07, [0.06, 0.08, 0.10], 0, 0.10, TEX.GRAIN_CLEAN);
  mb.addIcoBlob([-0.24, 0.02, 0.82], 0.07, 0.07, 0.07, [0.06, 0.08, 0.10], 0, 0.10, TEX.GRAIN_CLEAN);

  for (let t = 0; t < 7; t++) {
    const a = ((t - 3) / 3) * 0.65;
    const tx = Math.sin(a) * 0.28;
    const ty = -0.18 + Math.cos(a * 2) * 0.10;
    mb.addCylinder([tx * 0.6, ty, 0.78], [tx * 1.4, ty - 0.18, 1.48], 0.04, 0.015, 4, tentCol, 0, 0.2, 1.0, TEX.GRAIN_CLEAN);
  }
  return mb.build();
}

// ---- 12. SEAHORSE (NEW! Upright bobbing reef/kelp gem) ----

export function buildSeahorseMesh(color) {
  const mb = new MeshBuilder(TEX.CORAL_POLYP, 1.1);
  const accent = [clamp(color[0] * 1.2, 0, 1), clamp(color[1] * 1.2, 0, 1), clamp(color[2] * 0.8, 0, 1)];
  // Spine curve from crown -> arched chest -> curled prehensile tail
  const spine = [
    { p: [0, 1.15, 0.10], r: 0.16 },
    { p: [0, 0.88, -0.04], r: 0.14 },
    { p: [0, 0.50, 0.18], r: 0.24 },
    { p: [0, 0.05, 0.14], r: 0.20 },
    { p: [0, -0.45, -0.04], r: 0.12 },
    { p: [0, -0.88, 0.10], r: 0.08 },
    { p: [0, -1.04, 0.34], r: 0.05 },
    { p: [0, -0.84, 0.44], r: 0.03 },
  ];
  for (let i = 0; i < spine.length - 1; i++) {
    const a = spine[i];
    const b = spine[i + 1];
    mb.addCylinder(a.p, b.p, a.r, b.r, 5, color, 0, i / spine.length * 0.45, (i + 1) / spine.length * 0.55, TEX.CORAL_POLYP);
  }
  // Long tubular seahorse snout
  mb.addCylinder([0, 1.10, 0.18], [0, 1.02, 0.66], 0.09, 0.045, 5, accent, 0, 0.06, 0.08);
  // Crown crest & tiny fluttering dorsal fin
  mb.doubleSidedTri([0, 1.24, 0.10], [0, 1.44, -0.05], [0, 1.16, -0.14], accent, 0, 0.05, 0.1, 0.05);
  mb.doubleSidedTri([0, 0.32, -0.04], [0, 0.46, -0.42], [0, 0.02, -0.18], accent, 0, 0.2, 1.0, 0.35);
  // Eyes
  mb.addIcoBlob([0.13, 1.15, 0.18], 0.04, 0.04, 0.04, [0.05, 0.06, 0.08], 0, 0.05, TEX.GRAIN_CLEAN);
  mb.addIcoBlob([-0.13, 1.15, 0.18], 0.04, 0.04, 0.04, [0.05, 0.06, 0.08], 0, 0.05, TEX.GRAIN_CLEAN);
  return mb.build();
}

// ---- 13. DEEP-SEA BIOLUMINESCENT LANTERNFISH (NEW!) ----

export function buildLanternfishMesh(glowCol) {
  const mb = new MeshBuilder(TEX.BIOLUM_MEMBRANE, 1.0);
  const dark = [0.10, 0.14, 0.28];
  mb.loftRings(
    [
      { z: 0.55, rx: 0.08, ry: 0.12, color: dark, stripeColor: glowCol, stripeEmissive: 1.0, anim: 0.04, noseTip: 0.14 },
      { z: 0.15, rx: 0.16, ry: 0.22, color: dark, stripeColor: glowCol, stripeEmissive: 1.0, anim: 0.14 },
      { z: -0.35, rx: 0.11, ry: 0.16, color: dark, stripeColor: glowCol, stripeEmissive: 1.0, anim: 0.45 },
      { z: -0.72, rx: 0.04, ry: 0.07, color: glowCol, emissive: 0.9, anim: 0.78, tailTip: 0.05 },
    ],
    6,
    true,
    TEX.BIOLUM_MEMBRANE
  );
  mb.doubleSidedTri([0, 0, -0.70], [0, 0.30, -1.06], [0, 0, -0.88], glowCol, 0.85, 0.78, 1.0, 0.90);
  mb.doubleSidedTri([0, 0, -0.70], [0, -0.30, -1.06], [0, 0, -0.88], glowCol, 0.85, 0.78, 1.0, 0.90);
  return mb.build();
}

// ---- 14. BIOLUMINESCENT JELLYFISH ----

export function buildJellyfishMesh(bellCol, glowCol) {
  const mb = new MeshBuilder(TEX.BIOLUM_MEMBRANE, 0.75);
  const sides = 8;
  const rings = [
    { y: 0.85, r: 0.08, anim: 0.05, col: glowCol, em: 0.95 },
    { y: 0.65, r: 0.62, anim: 0.18, col: bellCol, em: 0.76 },
    { y: 0.25, r: 0.95, anim: 0.42, col: bellCol, em: 0.82 },
    { y: -0.08, r: 0.86, anim: 0.62, col: glowCol, em: 0.96 },
  ];

  const rPts = rings.map((rg) => {
    const pts = [];
    for (let i = 0; i < sides; i++) {
      const ang = (i / sides) * Math.PI * 2;
      pts.push([Math.cos(ang) * rg.r, rg.y, Math.sin(ang) * rg.r]);
    }
    return pts;
  });

  for (let i = 0; i < rings.length - 1; i++) {
    const a = rings[i];
    const b = rings[i + 1];
    for (let s = 0; s < sides; s++) {
      const sn = (s + 1) % sides;
      mb.doubleSidedQuad(rPts[i][s], rPts[i][sn], rPts[i + 1][sn], rPts[i + 1][s], b.col, b.em, a.anim, a.anim, b.anim, b.anim);
    }
  }

  for (let t = 0; t < 6; t++) {
    const ang = (t / 6) * Math.PI * 2 + 0.3;
    const rad = t % 2 === 0 ? 0.45 : 0.22;
    const tx = Math.cos(ang) * rad;
    const tz = Math.sin(ang) * rad;
    const segs = 5;
    for (let k = 0; k < segs; k++) {
      const y0 = -0.05 - k * 0.56;
      const y1 = y0 - 0.56;
      const w = 0.06 * (1 - k / (segs + 1));
      const a0 = 0.45 + (k / segs) * 0.55;
      const a1 = 0.45 + ((k + 1) / segs) * 0.55;
      mb.doubleSidedQuad(
        [tx - w, y0, tz],
        [tx + w, y0, tz],
        [tx + w * 0.8, y1, tz],
        [tx - w * 0.8, y1, tz],
        glowCol,
        0.92,
        a0,
        a0,
        a1,
        a1
      );
    }
  }
  return mb.build();
}

// ---- 15. ABYSSAL ANGLERFISH ----

export function buildAnglerfishMesh() {
  const mb = new MeshBuilder(TEX.OCTO_SPOTS, 0.75);
  const body = [0.16, 0.12, 0.24];
  const fin = [0.24, 0.16, 0.34];
  const teeth = [0.92, 0.90, 0.80];
  const lureGlow = [0.42, 0.96, 1.0];

  mb.loftRings(
    [
      { z: 0.78, rx: 0.52, ry: 0.56, color: body, anim: 0.04, noseTip: 0.18 },
      { z: 0.15, rx: 0.68, ry: 0.72, color: body, anim: 0.10 },
      { z: -0.58, rx: 0.42, ry: 0.46, color: body, anim: 0.38 },
      { z: -1.18, rx: 0.12, ry: 0.18, color: fin, anim: 0.74, tailTip: 0.10 },
    ],
    7,
    true
  );

  mb.doubleSidedTri([0, 0.04, -1.12], [0, 0.52, -1.78], [0, 0.02, -1.52], fin, 0.12, 0.72, 1.0, 0.90);
  mb.doubleSidedTri([0, -0.04, -1.12], [0, -0.48, -1.75], [0, -0.02, -1.52], fin, 0.12, 0.72, 1.0, 0.90);

  for (let i = -2; i <= 2; i++) {
    const x = i * 0.16;
    mb.doubleSidedTri([x - 0.04, -0.26, 0.88], [x + 0.04, -0.26, 0.88], [x, -0.02, 0.98], teeth, 0.35, 0.04, 0.04, 0.04, TEX.GRAIN_CLEAN);
    mb.doubleSidedTri([x - 0.03, 0.12, 0.86], [x + 0.03, 0.12, 0.86], [x, -0.08, 0.96], teeth, 0.35, 0.04, 0.04, 0.04, TEX.GRAIN_CLEAN);
  }

  mb.addIcoBlob([0.38, 0.28, 0.52], 0.09, 0.09, 0.09, [0.95, 0.90, 0.45], 0.85, 0.06, TEX.GRAIN_CLEAN);
  mb.addIcoBlob([-0.38, 0.28, 0.52], 0.09, 0.09, 0.09, [0.95, 0.90, 0.45], 0.85, 0.06, TEX.GRAIN_CLEAN);

  mb.addCylinder([0, 0.56, 0.32], [0, 1.12, 0.92], 0.04, 0.025, 4, fin, 0.25, 0.08, 0.22);
  mb.addCylinder([0, 1.12, 0.92], [0, 0.68, 1.48], 0.025, 0.02, 4, fin, 0.35, 0.22, 0.38);
  mb.addIcoBlob([0, 0.56, 1.54], 0.18, 0.22, 0.18, lureGlow, 1.0, 0.45, TEX.BIOLUM_MEMBRANE);
  return mb.build();
}

// ---- 16. BIOLUMINESCENT DEEP SQUID ----

export function buildSquidMesh(bodyCol, glowCol) {
  const mb = new MeshBuilder(TEX.BIOLUM_MEMBRANE, 0.8);
  mb.loftRings(
    [
      { z: 1.55, rx: 0.06, ry: 0.06, color: glowCol, emissive: 0.85, anim: 0.06, noseTip: 0.25 },
      { z: 0.65, rx: 0.34, ry: 0.32, color: bodyCol, stripeColor: glowCol, stripeEmissive: 0.92, anim: 0.12 },
      { z: -0.35, rx: 0.30, ry: 0.28, color: bodyCol, stripeColor: glowCol, stripeEmissive: 0.88, anim: 0.24 },
      { z: -0.75, rx: 0.22, ry: 0.22, color: bodyCol, anim: 0.35, tailTip: 0.1 },
    ],
    6,
    true
  );

  for (const side of [-1, 1]) {
    mb.doubleSidedTri([side * 0.20, 0, 1.35], [side * 0.78, 0, 0.82], [side * 0.26, 0, 0.48], glowCol, 0.65, 0.08, 0.28, 0.16);
  }

  for (let i = 0; i < 6; i++) {
    const ang = (i / 6) * Math.PI * 2;
    const x = Math.cos(ang) * 0.14;
    const y = Math.sin(ang) * 0.14;
    mb.doubleSidedQuad(
      [x - 0.03, y, -0.72],
      [x + 0.03, y, -0.72],
      [x + 0.02, y, -2.35],
      [x - 0.02, y, -2.35],
      i % 2 === 0 ? glowCol : bodyCol,
      i % 2 === 0 ? 0.88 : 0.35,
      0.38,
      0.38,
      1.0,
      1.0
    );
  }
  return mb.build();
}

// ---- 17. SEABED STARFISH (NEW!) ----

export function buildStarfishMesh(color) {
  const mb = new MeshBuilder(TEX.CORAL_POLYP, 1.0);
  const centerTop = [0, 0.24, 0];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const aL = a - Math.PI / 5;
    const aR = a + Math.PI / 5;
    const tip = [Math.cos(a) * 1.15, 0.04, Math.sin(a) * 1.15];
    const inL = [Math.cos(aL) * 0.38, 0.10, Math.sin(aL) * 0.38];
    const inR = [Math.cos(aR) * 0.38, 0.10, Math.sin(aR) * 0.38];
    mb.doubleSidedTri(centerTop, inL, tip, color, 0);
    mb.doubleSidedTri(centerTop, tip, inR, color, 0);
  }
  return mb.build();
}

// ---- 18. LUSH CORAL STRUCTURES, ARCHWAYS, SPONGES, FANS, ANEMONES, KELP & VENTS ----

export function buildCoralArchMesh(rockCol, coralCol, tileId = TEX.KELP_ROCK) {
  // Grand sculpted underwater natural arch (~18 units wide, ~12.5 units tall) that the camera swims through!
  const mb = new MeshBuilder(tileId, 0.28);
  const segs = 12;
  const spanX = 9.5;
  const heightY = 12.2;

  let prev = [-spanX, -2.0, 0];
  for (let i = 1; i <= segs; i++) {
    const f = i / segs;
    const ang = Math.PI * (1 - f);
    const x = Math.cos(ang) * spanX;
    const y = Math.sin(ang) * heightY - 1.2 * Math.pow(Math.cos(ang), 2);
    const z = Math.sin(f * Math.PI * 2) * 0.8;
    const next = [x, y, z];
    const r0 = lerp(2.6, 1.55, Math.sin(((i - 1) / segs) * Math.PI));
    const r1 = lerp(2.6, 1.55, Math.sin(f * Math.PI));
    mb.addCylinder(prev, next, r0, r1, 6, rockCol, 0, 0, 0, tileId);

    // Encrusting coral clusters along the arch shoulders
    if (i >= 2 && i <= segs - 2 && i % 2 === 0) {
      mb.addIcoBlob([x * 0.94, y + r1 * 0.72, z + 0.6], 1.1, 0.8, 1.0, coralCol, 0, 0, TEX.CORAL_POLYP);
    }
    prev = next;
  }
  return mb.build();
}

export function buildCoralTowerMesh(baseCol, accentCol) {
  // Tall terraced organ-pipe / pillar reef spire (~9.5 units tall)
  const mb = new MeshBuilder(TEX.CORAL_POLYP, 0.42);
  mb.addCylinder([0, -1.2, 0], [0.2, 5.2, -0.1], 2.1, 1.35, 7, baseCol, 0, 0, 0, TEX.KELP_ROCK);
  mb.addCylinder([0.2, 4.8, -0.1], [0.0, 8.8, 0.2], 1.4, 0.75, 6, baseCol, 0, 0, 0, TEX.CORAL_POLYP);

  // Terraced coral shelf ledges jutting out at multiple heights
  const ledges = [
    { pos: [1.3, 2.4, 0.5], r: 1.55, col: accentCol },
    { pos: [-1.2, 4.5, -0.6], r: 1.65, col: accentCol },
    { pos: [0.8, 6.8, -0.4], r: 1.25, col: accentCol },
    { pos: [0.0, 8.8, 0.2], r: 1.35, col: accentCol },
  ];
  for (const lg of ledges) {
    mb.addCylinder(
      [lg.pos[0], lg.pos[1] - 0.22, lg.pos[2]],
      [lg.pos[0], lg.pos[1] + 0.16, lg.pos[2]],
      lg.r * 0.88,
      lg.r,
      7,
      lg.col,
      0,
      0,
      0,
      TEX.BRAIN_MAZE
    );
  }
  // Clustered side organ pipes
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.4;
    const h = 3.2 + (i % 2) * 1.9;
    mb.addCylinder([Math.cos(a) * 1.35, -1.0, Math.sin(a) * 1.35], [Math.cos(a) * 1.55, h, Math.sin(a) * 1.55], 0.45, 0.34, 5, accentCol, 0, 0, 0, TEX.SPONGE_PORES);
  }
  return mb.build();
}

export function buildBarrelSpongeMesh(color) {
  const mb = new MeshBuilder(TEX.SPONGE_PORES, 0.65);
  const rimCol = [clamp(color[0] * 1.22, 0, 1), clamp(color[1] * 1.22, 0, 1), clamp(color[2] * 1.15, 0, 1)];
  const tubes = [
    { x: 0, z: 0, h: 2.6, r: 0.85 },
    { x: 0.95, z: 0.35, h: 1.9, r: 0.55 },
    { x: -0.75, z: -0.45, h: 1.55, r: 0.48 },
    { x: -0.35, z: 0.82, h: 1.35, r: 0.42 },
  ];
  for (const tb of tubes) {
    mb.addCylinder([tb.x, -0.6, tb.z], [tb.x, tb.h * 0.65, tb.z], tb.r * 0.85, tb.r, 6, color, 0);
    mb.addCylinder([tb.x, tb.h * 0.65, tb.z], [tb.x, tb.h, tb.z], tb.r, tb.r * 0.72, 6, rimCol, 0);
  }
  return mb.build();
}

export function buildSeaFanMesh(color) {
  const mb = new MeshBuilder(TEX.SEA_FAN_LACE, 0.65);
  // Wide ornate swaying gorgonian fan blades (animMode = 5)
  mb.addCylinder([0, -0.4, 0], [0, 0.65, 0], 0.16, 0.10, 4, color, 0, 0, 0.12);
  const lobes = [
    { x: 0, y: 2.8, w: 1.15, a: 0.85 },
    { x: -1.35, y: 2.2, w: 0.95, a: 0.75 },
    { x: 1.35, y: 2.1, w: 0.95, a: 0.75 },
  ];
  for (const lb of lobes) {
    const base = [0, 0.55, 0];
    const lPt = [lb.x - lb.w * 0.65, lb.y * 0.72, 0.12];
    const rPt = [lb.x + lb.w * 0.65, lb.y * 0.72, -0.12];
    const top = [lb.x, lb.y, 0];
    mb.doubleSidedQuad(base, lPt, top, rPt, color, 0, 0.12, lb.a * 0.7, lb.a, lb.a * 0.7, TEX.SEA_FAN_LACE);
  }
  return mb.build();
}

export function buildAnemoneMesh(baseCol, tipCol, emissive = 0.0) {
  const mb = new MeshBuilder(TEX.CORAL_POLYP, 0.9);
  mb.addCylinder([0, -0.5, 0], [0, 0.55, 0], 0.85, 0.75, 7, baseCol, emissive * 0.25, 0, 0.08);
  const count = 11;
  for (let i = 0; i < count; i++) {
    const ang = (i / count) * Math.PI * 2 + (i % 2) * 0.25;
    const ringR = i % 2 === 0 ? 0.55 : 0.25;
    const bx = Math.cos(ang) * ringR;
    const bz = Math.sin(ang) * ringR;
    const h = 1.15 + (i % 3) * 0.35;
    const tx = bx * 2.15;
    const tz = bz * 2.15;
    mb.addCylinder([bx, 0.45, bz], [tx, 0.45 + h, tz], 0.12, 0.06, 4, tipCol, emissive, 0.12, 0.95, TEX.BIOLUM_MEMBRANE);
    mb.addIcoBlob([tx, 0.48 + h, tz], 0.10, 0.10, 0.10, tipCol, Math.max(emissive, 0.22), 0.95, TEX.GRAIN_CLEAN);
  }
  return mb.build();
}

export function buildSeagrassClumpMesh() {
  const mb = new MeshBuilder(TEX.KELP_VEIN, 0.7);
  const colA = [0.20, 0.64, 0.32];
  const colB = [0.34, 0.76, 0.38];
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2 + 0.15;
    const dx = Math.cos(ang);
    const dz = Math.sin(ang);
    const px = -dz;
    const pz = dx;
    const bx = dx * 0.35;
    const bz = dz * 0.35;
    const h = 1.9 + (i % 3) * 0.85;
    const lean = 0.55 + (i % 2) * 0.35;
    const w = 0.18;
    const col = i % 2 === 0 ? colA : colB;
    mb.doubleSidedTri(
      [bx - px * w, -0.25, bz - pz * w],
      [bx + px * w, -0.25, bz + pz * w],
      [bx + dx * lean, h, bz + dz * lean],
      col,
      0,
      0.0,
      0.0,
      1.0,
      TEX.KELP_VEIN
    );
  }
  return mb.build();
}

export function buildStaghornCoralMesh(color, seed = 42) {
  const mb = new MeshBuilder(TEX.CORAL_POLYP, 0.8);
  const rng = createRng(seed);
  const tipCol = [
    clamp(color[0] * 1.28 + 0.12, 0, 1),
    clamp(color[1] * 1.22 + 0.10, 0, 1),
    clamp(color[2] * 1.18 + 0.08, 0, 1),
  ];

  const branches = 6;
  for (let i = 0; i < branches; i++) {
    const ang = (i / branches) * Math.PI * 2 + rng() * 0.5;
    const spread = 0.70 + rng() * 0.85;
    const h1 = 1.25 + rng() * 1.05;
    const mid = [Math.cos(ang) * spread * 0.55, h1 * 0.55, Math.sin(ang) * spread * 0.55];
    const top = [Math.cos(ang) * spread, h1, Math.sin(ang) * spread];
    mb.addCylinder([0, -0.6, 0], mid, 0.25, 0.15, 5, color, 0);
    mb.addCylinder(mid, top, 0.15, 0.07, 5, tipCol, 0);

    const ang2 = ang + (rng() > 0.5 ? 0.7 : -0.7);
    const fork = [mid[0] + Math.cos(ang2) * 0.58, mid[1] + 0.7 + rng() * 0.4, mid[2] + Math.sin(ang2) * 0.58];
    mb.addCylinder(mid, fork, 0.12, 0.06, 4, tipCol, 0);
  }
  return mb.build();
}

export function buildTableCoralMesh(color) {
  const mb = new MeshBuilder(TEX.CORAL_POLYP, 0.55);
  const stemCol = [color[0] * 0.65, color[1] * 0.65, color[2] * 0.7];
  mb.addCylinder([0, -0.75, 0], [0, 0.85, 0], 0.42, 0.28, 6, stemCol, 0, 0, 0, TEX.KELP_ROCK);
  mb.addCylinder([0, 0.78, 0], [0, 1.08, 0], 1.65, 1.85, 8, color, 0, 0, 0, TEX.BRAIN_MAZE);
  mb.addCylinder([0.45, 1.08, -0.2], [0.45, 1.38, -0.2], 0.90, 1.02, 7, color, 0, 0, 0, TEX.CORAL_POLYP);
  return mb.build();
}

export function buildBrainCoralMesh(color) {
  const mb = new MeshBuilder(TEX.BRAIN_MAZE, 0.65);
  const sides = 8;
  const levels = [
    { y: -0.85, r: 1.08 },
    { y: 0.35, r: 1.18 },
    { y: 0.84, r: 0.84 },
    { y: 1.10, r: 0.34 },
  ];
  const pts = levels.map((lv, li) => {
    const row = [];
    for (let i = 0; i < sides; i++) {
      const ang = (i / sides) * Math.PI * 2 + li * 0.25;
      const bump = 1 + 0.08 * Math.sin(i * 3 + li);
      row.push([Math.cos(ang) * lv.r * bump, lv.y, Math.sin(ang) * lv.r * bump]);
    }
    return row;
  });
  for (let l = 0; l < levels.length - 1; l++) {
    for (let i = 0; i < sides; i++) {
      const inx = (i + 1) % sides;
      mb.quad(pts[l][i], pts[l][inx], pts[l + 1][inx], pts[l + 1][i], color, 0);
    }
  }
  const apex = [0, 1.18, 0];
  for (let i = 0; i < sides; i++) {
    const inx = (i + 1) % sides;
    mb.tri(apex, pts[levels.length - 1][i], pts[levels.length - 1][inx], color, 0);
  }
  return mb.build();
}

export function buildKelpStalkMesh() {
  const mb = new MeshBuilder(TEX.KELP_VEIN, 0.65);
  const stalkCol = [0.16, 0.44, 0.22];
  const leafCol = [0.20, 0.60, 0.28];
  const tipCol = [0.36, 0.74, 0.30];

  const segs = 11;
  const height = 15.0;
  for (let i = 0; i < segs; i++) {
    const f0 = i / segs;
    const f1 = (i + 1) / segs;
    const y0 = f0 * height;
    const y1 = f1 * height;
    const r0 = lerp(0.18, 0.07, f0);
    const r1 = lerp(0.18, 0.07, f1);
    mb.addCylinder([0, y0, 0], [0, y1, 0], r0, r1, 4, stalkCol, 0, f0 * f0, f1 * f1);

    if (i >= 1) {
      const ang = i * 1.95;
      const dx = Math.cos(ang);
      const dz = Math.sin(ang);
      const px = -dz;
      const pz = dx;
      const len = lerp(1.9, 1.15, f0);
      const w = 0.30;
      const col = i > segs - 3 ? tipCol : leafCol;
      const aBase = f0 * f0;
      const aTip = clamp(f1 * f1 + 0.14, 0, 1.25);

      const p0 = [0, y0 + 0.2, 0];
      const pL = [dx * len * 0.45 + px * w, y0 + 0.65, dz * len * 0.45 + pz * w];
      const pR = [dx * len * 0.45 - px * w, y0 + 0.50, dz * len * 0.45 - pz * w];
      const pTip = [dx * len, y0 + 0.35, dz * len];

      mb.doubleSidedTri(p0, pL, pTip, col, 0, aBase, aTip * 0.85, aTip);
      mb.doubleSidedTri(p0, pTip, pR, col, 0, aBase, aTip, aTip * 0.85);
    }
  }
  return mb.build();
}

export function buildVentSpireMesh() {
  const mb = new MeshBuilder(TEX.BASALT, 0.36);
  const rock = [0.14, 0.15, 0.20];
  const rockTop = [0.22, 0.18, 0.22];
  const glow = [0.98, 0.46, 0.14];

  mb.addCylinder([0, -1.2, 0], [0, 4.2, 0], 2.2, 1.1, 6, rock, 0);
  mb.addCylinder([0.2, 3.8, -0.1], [0.1, 6.8, 0], 1.2, 0.62, 6, rockTop, 0);
  mb.addCylinder([-1.15, -0.8, 0.6], [-0.95, 3.2, 0.55], 1.0, 0.45, 5, rock, 0);
  mb.addIcoBlob([0.1, 6.78, 0], 0.52, 0.18, 0.52, glow, 0.96, 0, TEX.BIOLUM_MEMBRANE);
  mb.addIcoBlob([-0.95, 3.18, 0.55], 0.32, 0.14, 0.32, glow, 0.92, 0, TEX.BIOLUM_MEMBRANE);
  return mb.build();
}

export function buildTubeWormClusterMesh() {
  const mb = new MeshBuilder(TEX.SPONGE_PORES, 0.85);
  const stalk = [0.76, 0.78, 0.82];
  const plume = [0.98, 0.24, 0.46];
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    const rad = i === 0 ? 0 : 0.45 + (i % 2) * 0.3;
    const h = 1.6 + (i % 3) * 0.75;
    const bx = Math.cos(a) * rad;
    const bz = Math.sin(a) * rad;
    mb.addCylinder([bx, -0.4, bz], [bx * 1.35, h, bz * 1.35], 0.12, 0.09, 5, stalk, 0.12, 0, 0.55);
    mb.addIcoBlob([bx * 1.35, h + 0.22, bz * 1.35], 0.16, 0.28, 0.16, plume, 0.95, 0.7, TEX.BIOLUM_MEMBRANE);
  }
  return mb.build();
}

export function buildBiolumCoralMesh(glowCol) {
  const mb = new MeshBuilder(TEX.BIOLUM_MEMBRANE, 0.8);
  const stem = [0.12, 0.18, 0.30];
  for (let i = 0; i < 5; i++) {
    const ang = (i / 5) * Math.PI * 2 + 0.4;
    const h = 1.8 + (i % 2) * 1.05;
    const tip = [Math.cos(ang) * 0.85, h, Math.sin(ang) * 0.85];
    mb.addCylinder([0, -0.4, 0], tip, 0.14, 0.06, 4, stem, 0.18, 0, 0.55, TEX.BASALT);
    mb.addIcoBlob(tip, 0.26, 0.36, 0.26, glowCol, 0.98, 0.65, TEX.BIOLUM_MEMBRANE);
  }
  return mb.build();
}

export function buildSargassumRaftMesh() {
  // Floating golden-green pelagic weed cluster drifting gently in Open Ocean
  const mb = new MeshBuilder(TEX.KELP_VEIN, 0.5);
  const topCol = [0.36, 0.58, 0.24];
  const hangCol = [0.22, 0.46, 0.24];
  mb.addIcoBlob([0, 0, 0], 3.2, 0.55, 2.4, topCol, 0, 0.25);
  mb.addIcoBlob([1.8, -0.1, 0.9], 2.0, 0.45, 1.7, topCol, 0, 0.32);
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    const x = Math.cos(a) * 1.8;
    const z = Math.sin(a) * 1.3;
    const len = 2.6 + (i % 3) * 1.1;
    mb.doubleSidedQuad([x - 0.18, -0.2, z], [x + 0.18, -0.2, z], [x + 0.08, -len, z], [x - 0.08, -len, z], hangCol, 0, 0.15, 0.15, 1.0, 1.0);
  }
  return mb.build();
}

export function buildShipwreckMesh() {
  // Dramatic ~28-unit sunken rusted steel freighter / trawler:
  // Bow points +Z, stern -Z, rests embedded on a sunken shoal with broken hull ribs,
  // bridge tower, funnel, tilted mast, propeller, and glowing amber beacon.
  const mb = new MeshBuilder(TEX.RUST_STEEL, 0.26);

  const hullSteel = [0.34, 0.38, 0.42];
  const hullRust = [0.54, 0.30, 0.20];
  const darkIron = [0.18, 0.20, 0.24];
  const deckPlate = [0.28, 0.32, 0.34];
  const funnelRed = [0.68, 0.24, 0.18];
  const bronze = [0.64, 0.48, 0.26];
  const windowDark = [0.06, 0.09, 0.14];
  const beaconAmber = [1.0, 0.56, 0.16];
  const beaconCyan = [0.32, 0.94, 0.88];

  // ---- 1. MAIN STEEL HULL (lofted hull cross-sections from pointed bow to square stern) ----
  const sections = [
    { z: 14.0, wTop: 0.18, wBot: 0.12, yTop: 4.8, yBot: -0.6 }, // sharp bow prow
    { z: 10.5, wTop: 2.35, wBot: 1.45, yTop: 4.3, yBot: -1.8 }, // fore hull
    { z: 5.5,  wTop: 3.75, wBot: 2.65, yTop: 3.7, yBot: -2.2 }, // forward hold
    { z: 0.0,  wTop: 3.95, wBot: 2.85, yTop: 3.2, yBot: -2.4 }, // torn midship
    { z: -6.0, wTop: 3.85, wBot: 2.75, yTop: 3.6, yBot: -2.2 }, // aft hull
    { z: -11.5, wTop: 3.15, wBot: 1.95, yTop: 4.0, yBot: -1.5 }, // stern taper
    { z: -13.8, wTop: 2.35, wBot: 1.15, yTop: 4.1, yBot: -0.6 }, // transom stern
  ];

  for (let i = 0; i < sections.length - 1; i++) {
    const a = sections[i];
    const b = sections[i + 1];
    const isMidBreach = i === 2 || i === 3; // torn rusted midship section

    // Starboard (+X) & Port (-X) upper steel hull and lower rusted belly
    for (const s of [-1, 1]) {
      const aTop = [s * a.wTop, a.yTop, a.z];
      const bTop = [s * b.wTop, b.yTop, b.z];
      const aMid = [s * lerp(a.wTop, a.wBot, 0.45), lerp(a.yTop, a.yBot, 0.45), a.z];
      const bMid = [s * lerp(b.wTop, b.wBot, 0.45), lerp(b.yTop, b.yBot, 0.45), b.z];
      const aBot = [s * a.wBot, a.yBot, a.z];
      const bBot = [s * b.wBot, b.yBot, b.z];

      // Leave a jagged gap on the starboard midship upper hull so exposed ribs shine through!
      if (!(isMidBreach && s > 0)) {
        mb.doubleSidedQuad(aTop, bTop, bMid, aMid, i % 2 === 0 ? hullSteel : hullRust, 0, 0, 0, 0, 0, TEX.RUST_STEEL);
      }
      mb.doubleSidedQuad(aMid, bMid, bBot, aBot, hullRust, 0, 0, 0, 0, 0, TEX.RUST_STEEL);
    }

    // Bottom keel plate
    mb.doubleSidedQuad(
      [-a.wBot, a.yBot, a.z],
      [a.wBot, a.yBot, a.z],
      [b.wBot, b.yBot, b.z],
      [-b.wBot, b.yBot, b.z],
      darkIron,
      0
    );

    // Main deck (leave open cargo hatch breach midship!)
    if (!isMidBreach) {
      mb.doubleSidedQuad(
        [-a.wTop, a.yTop - 0.35, a.z],
        [a.wTop, a.yTop - 0.35, a.z],
        [b.wTop, b.yTop - 0.35, b.z],
        [-b.wTop, b.yTop - 0.35, b.z],
        deckPlate,
        0
      );
    }
  }

  // Stern transom wall
  const st = sections[sections.length - 1];
  mb.doubleSidedQuad(
    [-st.wTop, st.yTop, st.z],
    [st.wTop, st.yTop, st.z],
    [st.wBot, st.yBot, st.z],
    [-st.wBot, st.yBot, st.z],
    hullSteel,
    0
  );

  // ---- 2. EXPOSED TORN STEEL HULL RIBS (midship breach z = -4..+5) ----
  for (let r = 0; r < 6; r++) {
    const rz = lerp(-4.2, 4.6, r / 5);
    const ribTop = 3.6 + Math.sin(r * 1.4) * 0.55;
    mb.addCylinder([3.55, -1.6, rz], [3.85, ribTop, rz], 0.24, 0.16, 4, hullRust, 0);
    mb.addCylinder([3.85, ribTop, rz], [2.45, ribTop + 0.35, rz], 0.16, 0.10, 4, darkIron, 0);
    // Floor cross-beams inside exposed hold
    mb.addCylinder([-3.2, -0.5, rz], [3.2, -0.5, rz], 0.18, 0.18, 4, darkIron, 0);
  }

  // ---- 3. AFT BRIDGE / WHEELHOUSE SUPERSTRUCTURE ----
  const addBox = (cx, cy, cz, hx, hy, hz, col, em = 0, tile = TEX.RUST_STEEL) => {
    const p = [
      [cx - hx, cy - hy, cz - hz],
      [cx + hx, cy - hy, cz - hz],
      [cx + hx, cy + hy, cz - hz],
      [cx - hx, cy + hy, cz - hz],
      [cx - hx, cy - hy, cz + hz],
      [cx + hx, cy - hy, cz + hz],
      [cx + hx, cy + hy, cz + hz],
      [cx - hx, cy + hy, cz + hz],
    ];
    mb.quad(p[4], p[5], p[6], p[7], col, em, 0, 0, 0, 0, tile); // +Z front
    mb.quad(p[1], p[0], p[3], p[2], col, em, 0, 0, 0, 0, tile); // -Z back
    mb.quad(p[5], p[1], p[2], p[6], col, em, 0, 0, 0, 0, tile); // +X
    mb.quad(p[0], p[4], p[7], p[3], col, em, 0, 0, 0, 0, tile); // -X
    mb.quad(p[7], p[6], p[2], p[3], col, em, 0, 0, 0, 0, tile); // +Y roof
    mb.quad(p[0], p[1], p[5], p[4], col, em, 0, 0, 0, 0, tile); // -Y
  };

  // Lower deckhouse cabin
  addBox(0, 4.9, -7.8, 2.75, 1.55, 2.85, hullSteel, 0);
  // Upper wheelhouse bridge
  addBox(0, 7.2, -7.4, 2.15, 1.15, 2.05, [0.42, 0.46, 0.48], 0);
  // Recessed dark bridge windows + faint eerie cockpit glow strip
  addBox(0, 7.35, -5.32, 1.75, 0.42, 0.08, windowDark, 0, TEX.BASALT);
  addBox(0, 7.28, -5.28, 0.55, 0.14, 0.05, beaconCyan, 0.78, TEX.BIOLUM_MEMBRANE);

  // ---- 4. LEANING SMOKESTACK / FUNNEL ----
  mb.addCylinder([0, 6.2, -9.8], [-0.4, 10.6, -10.3], 1.05, 0.92, 7, darkIron, 0);
  mb.addCylinder([-0.22, 8.6, -10.08], [-0.34, 9.75, -10.22], 1.02, 0.98, 7, funnelRed, 0);

  // ---- 5. TALL TILTED STEEL MAST, CROSS-BOOM & GLOWING BEACON ----
  mb.addCylinder([0, 3.4, 7.8], [0.85, 13.8, 8.6], 0.34, 0.14, 6, darkIron, 0);
  // Tilted cross-yardarm
  mb.addCylinder([-3.2, 9.8, 8.2], [4.5, 10.7, 8.3], 0.14, 0.11, 5, hullRust, 0);
  // Collapsed cargo crane boom reaching over the hold
  mb.addCylinder([0.2, 4.6, 6.8], [-1.8, 7.2, 1.4], 0.22, 0.14, 5, hullRust, 0);
  // Eerie glowing amber emergency masthead beacon (visible from far away in Open Ocean!)
  mb.addIcoBlob([0.85, 14.0, 8.6], 0.38, 0.44, 0.38, beaconAmber, 1.0, 0, TEX.BIOLUM_MEMBRANE);
  mb.addIcoBlob([0, 8.6, -7.2], 0.28, 0.28, 0.28, beaconAmber, 0.95, 0, TEX.BIOLUM_MEMBRANE);

  // ---- 6. STERN RUDDER & 4-BLADE BRONZE PROPELLER ----
  addBox(0, -0.3, -14.2, 0.16, 1.65, 0.85, hullRust, 0);
  mb.addCylinder([0, -0.7, -12.2], [0, -0.7, -13.5], 0.32, 0.26, 6, bronze, 0);
  for (let b = 0; b < 4; b++) {
    const a = (b / 4) * Math.PI * 2 + 0.35;
    const tip = [Math.cos(a) * 1.45, -0.7 + Math.sin(a) * 1.45, -13.15];
    const side = [-Math.sin(a) * 0.32, Math.cos(a) * 0.32, 0.15];
    mb.doubleSidedTri([0, -0.7, -13.1], [tip[0] + side[0], tip[1] + side[1], tip[2] + side[2]], [tip[0] - side[0], tip[1] - side[1], tip[2] - side[2]], bronze, 0);
  }

  // ---- 7. CORAL & BARNACLE ENCRUSTATIONS ON THE HULL ----
  mb.addIcoBlob([2.9, 3.8, 9.2], 1.1, 0.7, 1.0, [0.24, 0.56, 0.48], 0, 0, TEX.CORAL_POLYP);
  mb.addIcoBlob([-3.1, 3.6, -3.5], 1.3, 0.8, 1.1, [0.76, 0.44, 0.34], 0, 0, TEX.SPONGE_PORES);
  mb.addIcoBlob([2.2, 4.1, -11.0], 1.0, 0.6, 0.9, [0.26, 0.54, 0.44], 0, 0, TEX.KELP_ROCK);

  return mb.build();
}

export function buildWreckDebrisMesh() {
  // Sunken rusted shipping container + bent steel I-beam scattered near the shipwreck
  const mb = new MeshBuilder(TEX.RUST_STEEL, 0.38);
  const col = [0.46, 0.28, 0.22];
  const beam = [0.26, 0.30, 0.34];
  const p = [
    [-2.4, -0.6, -1.2], [2.4, -0.6, -1.2], [2.4, 1.8, -1.2], [-2.4, 1.8, -1.2],
    [-2.4, -0.6, 1.2],  [2.4, -0.6, 1.2],  [2.4, 1.8, 1.2],  [-2.4, 1.8, 1.2],
  ];
  mb.quad(p[4], p[5], p[6], p[7], col, 0);
  mb.quad(p[1], p[0], p[3], p[2], col, 0);
  mb.quad(p[5], p[1], p[2], p[6], col, 0);
  mb.quad(p[0], p[4], p[7], p[3], col, 0);
  mb.quad(p[7], p[6], p[2], p[3], beam, 0);
  // Protruding twisted steel girder
  mb.addCylinder([1.2, 0.6, 0.4], [4.2, 2.8, 1.8], 0.22, 0.16, 4, beam, 0);
  return mb.build();
}

// ---- 20. VOLCANIC LAVA-TUBE TUNNEL (Deep Ocean -> Coral Reef ascending cavern) ----

export function buildVolcanicTunnelMesh(spline, terrainHeightAt, uStart = 0.935, uSpan = 0.082) {
  const mb = new MeshBuilder(TEX.BASALT, 0.16);
  const rng = createRng(7711);

  const rings = 12;
  const sides = 12;
  const darkRock = [0.16, 0.14, 0.18];
  const warmRock = [0.24, 0.16, 0.15];
  const outerRock = [0.12, 0.11, 0.16];
  const lavaHot = [1.0, 0.36, 0.08];
  const lavaCore = [1.0, 0.68, 0.18];

  const innerRings = [];
  const outerRings = [];
  const frames = [];

  for (let r = 0; r <= rings; r++) {
    const f = r / rings;
    const u = (uStart + f * uSpan) % 1;
    const center = spline.eval(u);
    const fwd = spline.tangent(u);
    let right = v3Cross(fwd, [0, 1, 0]);
    if (Math.hypot(right[0], right[1], right[2]) < 1e-4) right = [1, 0, 0];
    else right = v3Norm(right);
    const up = v3Norm(v3Cross(right, fwd));

    // Flare both tunnel portals slightly wider for dramatic entry & sunlit reef exit
    const portalFlare = 1.0 + 0.24 * Math.pow(Math.abs(f * 2 - 1), 2.4);
    const baseRx = 10.8 * portalFlare;
    const baseRy = 9.4 * portalFlare;

    const inPts = [];
    const outPts = [];
    for (let s = 0; s < sides; s++) {
      const ang = (s / sides) * Math.PI * 2;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      // Flatten the cavern floor slightly so creatures & anemones sit naturally on the bottom
      const floorFlat = sa < -0.35 ? 0.78 : 1.0;
      const crag = 0.90 + 0.20 * Math.sin(r * 2.1 + s * 1.7) + (rng() - 0.5) * 0.12;
      const rx = baseRx * crag;
      const ry = baseRy * floorFlat * crag;
      const wallThick = 3.8 + (rng() - 0.5) * 1.1;

      const ix = center[0] + right[0] * (ca * rx) + up[0] * (sa * ry);
      const iy = center[1] + right[1] * (ca * rx) + up[1] * (sa * ry);
      const iz = center[2] + right[2] * (ca * rx) + up[2] * (sa * ry);
      inPts.push([ix, iy, iz]);

      const ox = center[0] + right[0] * (ca * (rx + wallThick)) + up[0] * (sa * (ry + wallThick));
      const oy = center[1] + right[1] * (ca * (rx + wallThick)) + up[1] * (sa * (ry + wallThick));
      const oz = center[2] + right[2] * (ca * (rx + wallThick)) + up[2] * (sa * (ry + wallThick));
      outPts.push([ox, oy, oz]);
    }
    innerRings.push(inPts);
    outerRings.push(outPts);
    frames.push({ center, right, up, f, u });
  }

  for (let r = 0; r < rings; r++) {
    const inA = innerRings[r];
    const inB = innerRings[r + 1];
    const outA = outerRings[r];
    const outB = outerRings[r + 1];

    for (let s = 0; s < sides; s++) {
      const sn = (s + 1) % sides;
      // Glowing molten magma fissure seams inlaid into selected inner basalt facets!
      const isFloorCrack = s === 8 || s === 9;
      const isWallVein = (r % 2 === 1 && (s === 0 || s === 5 || s === 6)) || (r % 3 === 0 && (s === 1 || s === 4));
      const isLava = (isFloorCrack && r % 2 === 0) || isWallVein;

      const inCol = isLava ? (isFloorCrack ? lavaCore : lavaHot) : (r + s) % 2 === 0 ? darkRock : warmRock;
      const inEm = isLava ? (isFloorCrack ? 0.92 : 0.78) : 0.0;
      const inTile = isLava ? TEX.BIOLUM_MEMBRANE : TEX.BASALT;

      // Inner cavern surface (winding facing inward toward the camera)
      mb.quad(inA[s], inB[s], inB[sn], inA[sn], inCol, inEm, 0, 0, 0, 0, inTile);
      // Outer rugged volcanic ridge shell (winding facing outward)
      mb.quad(outA[sn], outB[sn], outB[s], outA[s], outerRock, 0, 0, 0, 0, 0, TEX.BASALT);
    }

    // Hanging volcanic stalactites along upper crown (kept high above the camera path)
    if (r >= 1 && r <= rings - 2) {
      const fr = frames[r];
      for (const sideS of [2, 3, 4]) {
        if ((r + sideS) % 2 !== 0) continue;
        const basePt = inA[sideS];
        const tipPt = [
          basePt[0] - fr.up[0] * 1.9,
          basePt[1] - fr.up[1] * 1.9,
          basePt[2] - fr.up[2] * 1.9,
        ];
        mb.addCylinder(basePt, tipPt, 0.95, 0.14, 5, warmRock, 0, 0, 0, TEX.BASALT);
      }

      // Grounding volcanic buttress columns dropping from tunnel underside into the seafloor
      if (r % 2 === 0) {
        for (const sideSign of [-1, 1]) {
          const bx = fr.center[0] + fr.right[0] * (sideSign * 7.2);
          const bz = fr.center[2] + fr.right[2] * (sideSign * 7.2);
          const topY = fr.center[1] - 6.8;
          const botY = terrainHeightAt(bx, bz) - 3.5;
          if (topY > botY + 1.0) {
            mb.addCylinder([bx, botY, bz], [bx, topY, bz], 4.2, 3.0, 6, outerRock, 0, 0, 0, TEX.BASALT);
          }
        }
      }
    }
  }

  // Cap entry (r = 0) and exit (r = rings) portal rims so the rock walls look thick & solid
  for (let s = 0; s < sides; s++) {
    const sn = (s + 1) % sides;
    mb.quad(outerRings[0][s], innerRings[0][s], innerRings[0][sn], outerRings[0][sn], warmRock, 0, 0, 0, 0, 0, TEX.BASALT);
    mb.quad(innerRings[rings][s], outerRings[rings][s], outerRings[rings][sn], innerRings[rings][sn], warmRock, 0, 0, 0, 0, 0, TEX.BASALT);
  }

  return mb.build();
}

// ---- 21. CHOPPY VOLCANIC LOBSTER (Articulated carapace, big snapping claws, legs & antennae) ----

export function buildLobsterMesh() {
  const mb = new MeshBuilder(TEX.CORAL_POLYP, 0.85);
  const shell = [0.88, 0.22, 0.12];
  const shellDark = [0.64, 0.14, 0.10];
  const accent = [0.98, 0.56, 0.18];

  // Segmented carapace & curled lobster tail (+Z head -> -Z tail fan)
  mb.loftRings(
    [
      { z: 1.22, y: 0.08, rx: 0.14, ry: 0.12, color: accent, anim: 0.04, noseTip: 0.34 },
      { z: 0.65, y: 0.14, rx: 0.42, ry: 0.30, color: shell, anim: 0.06 },
      { z: -0.08, y: 0.12, rx: 0.38, ry: 0.26, color: shellDark, anim: 0.12 },
      { z: -0.68, y: 0.06, rx: 0.30, ry: 0.20, color: shell, anim: 0.26 },
      { z: -1.18, y: -0.02, rx: 0.22, ry: 0.14, color: shellDark, anim: 0.48 },
      { z: -1.55, y: -0.08, rx: 0.14, ry: 0.08, color: accent, anim: 0.72, tailTip: 0.14 },
    ],
    6,
    true,
    TEX.CORAL_POLYP
  );

  // Broad fan tail flippers
  for (const s of [-1, 0, 1]) {
    mb.doubleSidedTri(
      [0, -0.06, -1.48],
      [s * 0.48 - 0.16, -0.14, -2.05],
      [s * 0.48 + 0.16, -0.14, -2.05],
      accent,
      0,
      0.65,
      1.0,
      1.0
    );
  }

  // Two chunky forward-reaching articulated pincer claws!
  for (const side of [-1, 1]) {
    const shoulder = [side * 0.34, 0.04, 0.78];
    const elbow = [side * 0.78, 0.06, 1.28];
    const wrist = [side * 0.62, 0.10, 1.85];
    mb.addCylinder(shoulder, elbow, 0.11, 0.10, 5, shellDark, 0, 0.08, 0.22);
    mb.addCylinder(elbow, wrist, 0.11, 0.16, 5, shell, 0, 0.22, 0.45);
    // Crusher/pincer claw palm & snapping jaws
    mb.addIcoBlob([side * 0.56, 0.12, 2.08], 0.22, 0.16, 0.32, shell, 0, 0.55);
    mb.addCylinder([side * 0.50, 0.12, 2.24], [side * 0.34, 0.14, 2.66], 0.09, 0.03, 4, accent, 0, 0.60, 0.92);
    mb.addCylinder([side * 0.64, 0.10, 2.24], [side * 0.54, 0.08, 2.62], 0.08, 0.03, 4, shellDark, 0, 0.60, 0.92);

    // 3 jointed walking legs per side
    for (let l = 0; l < 3; l++) {
      const lz = 0.35 - l * 0.44;
      const hip = [side * 0.36, -0.04, lz];
      const knee = [side * 0.84, 0.04, lz - 0.08];
      const foot = [side * 1.05, -0.44, lz - 0.18];
      mb.addCylinder(hip, knee, 0.06, 0.05, 4, shellDark, 0, 0.12, 0.38);
      mb.addCylinder(knee, foot, 0.05, 0.025, 4, accent, 0, 0.38, 0.72);
    }

    // Long dramatic swept-back crimson antennae + bright eyes
    mb.addCylinder([side * 0.14, 0.16, 1.18], [side * 0.95, 0.68, -0.45], 0.03, 0.012, 4, accent, 0.18, 0.1, 0.95);
    mb.addIcoBlob([side * 0.18, 0.24, 1.15], 0.06, 0.06, 0.06, [0.98, 0.90, 0.28], 0.55, 0.04, TEX.GRAIN_CLEAN);
  }

  return mb.build();
}

// ---- 22. CHOPPY VOLCANIC ROCK CRAB (Wide armored carapace, snapping pincers & 6 splayed legs) ----

export function buildCrabMesh() {
  const mb = new MeshBuilder(TEX.CORAL_POLYP, 0.9);
  const shell = [0.94, 0.34, 0.16];
  const shellRim = [0.68, 0.18, 0.12];
  const clawCol = [1.0, 0.62, 0.22];

  // Wide flattened armored carapace
  mb.addIcoBlob([0, 0.18, 0], 0.95, 0.38, 0.72, shell, 0, 0.06, TEX.CORAL_POLYP);
  mb.addIcoBlob([0, 0.06, -0.06], 0.86, 0.22, 0.64, shellRim, 0, 0.06, TEX.SPONGE_PORES);

  for (const side of [-1, 1]) {
    // Raised stalked eyes
    mb.addCylinder([side * 0.26, 0.36, 0.52], [side * 0.30, 0.62, 0.62], 0.05, 0.04, 4, shellRim, 0, 0.06, 0.14);
    mb.addIcoBlob([side * 0.30, 0.66, 0.64], 0.075, 0.075, 0.075, [0.98, 0.94, 0.34], 0.55, 0.14, TEX.GRAIN_CLEAN);

    // Big curved snapping front claws
    mb.addCylinder([side * 0.68, 0.10, 0.44], [side * 1.12, 0.16, 0.92], 0.13, 0.12, 5, shellRim, 0, 0.12, 0.35);
    mb.addIcoBlob([side * 0.88, 0.22, 1.18], 0.26, 0.20, 0.28, clawCol, 0, 0.48);
    mb.addCylinder([side * 0.76, 0.24, 1.30], [side * 0.38, 0.26, 1.46], 0.09, 0.03, 4, clawCol, 0, 0.55, 0.90);
    mb.addCylinder([side * 0.82, 0.14, 1.30], [side * 0.44, 0.14, 1.44], 0.08, 0.03, 4, shellRim, 0, 0.55, 0.90);

    // 3 splayed scuttling legs per side
    for (let l = 0; l < 3; l++) {
      const lz = 0.22 - l * 0.34;
      const hip = [side * 0.82, 0.04, lz];
      const knee = [side * 1.42, 0.24, lz - 0.06];
      const foot = [side * 1.72, -0.36, lz - 0.14];
      mb.addCylinder(hip, knee, 0.08, 0.06, 4, shellRim, 0, 0.14, 0.48);
      mb.addCylinder(knee, foot, 0.06, 0.025, 4, clawCol, 0, 0.48, 0.88);
    }
  }

  return mb.build();
}

// ---- 23. CRUNCHY SPIKY SEA URCHIN (Obsidian test bristling with glowing spines) ----

export function buildSeaUrchinMesh(bodyCol = [0.16, 0.08, 0.24], tipCol = [1.0, 0.32, 0.58]) {
  const mb = new MeshBuilder(TEX.BASALT, 0.8);
  const midCol = [lerp(bodyCol[0], tipCol[0], 0.38), lerp(bodyCol[1], tipCol[1], 0.38), lerp(bodyCol[2], tipCol[2], 0.38)];

  // Flattened spherical obsidian shell (test)
  mb.addIcoBlob([0, 0.32, 0], 0.62, 0.44, 0.62, bodyCol, 0.12, 0.06, TEX.BASALT);

  // 28 sharp radiating volcanic spines distributed cleanly across upper dome & equator (golden angle)
  const count = 28;
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const t = (i + 0.5) / count;
    const yDir = lerp(0.06, 0.99, t); // mostly upper hemisphere & outward rim
    const rHoriz = Math.sqrt(Math.max(0, 1 - yDir * yDir));
    const theta = i * golden;
    const dx = Math.cos(theta) * rHoriz;
    const dz = Math.sin(theta) * rHoriz;

    const spineLen = 1.25 + (i % 3) * 0.28;
    const base = [dx * 0.46, 0.30 + yDir * 0.32, dz * 0.46];
    const mid = [dx * (0.46 + spineLen * 0.65), 0.30 + yDir * (0.32 + spineLen * 0.65), dz * (0.46 + spineLen * 0.65)];
    const tip = [dx * (0.46 + spineLen), 0.30 + yDir * (0.32 + spineLen), dz * (0.46 + spineLen)];

    mb.addCylinder(base, mid, 0.085, 0.042, 4, midCol, 0.20, 0.08, 0.58, TEX.BASALT);
    mb.addCylinder(mid, tip, 0.042, 0.010, 4, tipCol, 0.88, 0.58, 1.0, TEX.BIOLUM_MEMBRANE);
  }

  return mb.build();
}

export function buildGodRayMesh() {
  const sides = 6;
  const data = [];
  let vertexCount = 0;
  const rTop = 0.32;
  const rBot = 1.0;

  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    const t0 = [Math.cos(a0) * rTop, 0, Math.sin(a0) * rTop];
    const t1 = [Math.cos(a1) * rTop, 0, Math.sin(a1) * rTop];
    const b0 = [Math.cos(a0) * rBot, -1, Math.sin(a0) * rBot];
    const b1 = [Math.cos(a1) * rBot, -1, Math.sin(a1) * rBot];
    data.push(
      t0[0], t0[1], t0[2], 1.0,
      b0[0], b0[1], b0[2], 0.0,
      b1[0], b1[1], b1[2], 0.0,
      t0[0], t0[1], t0[2], 1.0,
      b1[0], b1[1], b1[2], 0.0,
      t1[0], t1[1], t1[2], 1.0
    );
    vertexCount += 6;
  }
  return { vertices: new Float32Array(data), vertexCount };
}
