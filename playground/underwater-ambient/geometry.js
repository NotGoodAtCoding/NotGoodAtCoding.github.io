// Procedural PS2 low-poly mesh builders.
// Interleaved vertex layout (11 floats = 44 bytes):
//   [px, py, pz,  nx, ny, nz,  r, g, b,  emissive, animWeight]
// All creatures face +Z, up is +Y, wings/fins span ±X.

import { clamp, createRng, lerp, v3Cross, v3Norm, v3Sub } from './math3d.js';

export const VERTEX_STRIDE_FLOATS = 11;

export class MeshBuilder {
  constructor() {
    this.data = [];
    this.vertexCount = 0;
  }

  tri(a, b, c, color, emissive = 0.0, animA = 0, animB = animA, animC = animA) {
    const ab = v3Sub(b, a);
    const ac = v3Sub(c, a);
    const n = v3Norm(v3Cross(ab, ac));
    // Subtle retro PS2 facet shading jitter derived from normal direction
    const tint = 0.94 + 0.08 * ((n[0] * 0.37 + n[1] * 0.51 + n[2] * 0.29) * 0.5 + 0.5);
    const r = clamp(color[0] * tint, 0, 1);
    const g = clamp(color[1] * tint, 0, 1);
    const bl = clamp(color[2] * tint, 0, 1);

    this._pushVert(a, n, r, g, bl, emissive, animA);
    this._pushVert(b, n, r, g, bl, emissive, animB);
    this._pushVert(c, n, r, g, bl, emissive, animC);
  }

  quad(a, b, c, d, color, emissive = 0.0, animA = 0, animB = animA, animC = animA, animD = animA) {
    this.tri(a, b, c, color, emissive, animA, animB, animC);
    this.tri(a, c, d, color, emissive, animA, animC, animD);
  }

  doubleSidedTri(a, b, c, color, emissive = 0.0, animA = 0, animB = animA, animC = animA) {
    this.tri(a, b, c, color, emissive, animA, animB, animC);
    this.tri(a, c, b, color, emissive, animA, animC, animB);
  }

  doubleSidedQuad(a, b, c, d, color, emissive = 0.0, animA = 0, animB = animA, animC = animA, animD = animA) {
    this.quad(a, b, c, d, color, emissive, animA, animB, animC, animD);
    this.quad(d, c, b, a, color, emissive, animD, animC, animB, animA);
  }

  /**
   * Builds a tapered segmented tube along an array of rings:
   *   rings: [{ z, y, rx, ry, color, emissive?, anim? }]
   */
  loftRings(rings, sides = 6, capEnds = true) {
    const ringPts = rings.map((rg) => {
      const pts = [];
      for (let s = 0; s < sides; s++) {
        const ang = (s / sides) * Math.PI * 2 + Math.PI / sides;
        const x = Math.cos(ang) * rg.rx;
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

      for (let s = 0; s < sides; s++) {
        const sn = (s + 1) % sides;
        // Blend dorsal / ventral color if bellyColor provided
        const ang = ((s + 0.5) / sides) * Math.PI * 2 + Math.PI / sides;
        let col = r0.color;
        if (r0.bellyColor && Math.sin(ang) < -0.15) {
          col = r0.bellyColor;
        } else if (r0.stripeColor && Math.abs(Math.sin(ang)) < 0.28) {
          col = r0.stripeColor;
        }
        const segEm = r0.stripeEmissive && Math.abs(Math.sin(ang)) < 0.28 ? r0.stripeEmissive : em;
        // Outward winding when z decreases from front (+Z) to tail (-Z)
        this.quad(p0[s], p0[sn], p1[sn], p1[s], col, segEm, a0, a0, a1, a1);
      }
    }

    if (capEnds && rings.length >= 2) {
      const f = rings[0];
      const fCenter = [0, f.y || 0, f.z + (f.noseTip ?? 0.15)];
      const fp = ringPts[0];
      for (let s = 0; s < sides; s++) {
        const sn = (s + 1) % sides;
        this.tri(fCenter, fp[sn], fp[s], f.color, f.emissive ?? 0, f.anim ?? 0, f.anim ?? 0, f.anim ?? 0);
      }
      const b = rings[rings.length - 1];
      const bCenter = [0, b.y || 0, b.z - (b.tailTip ?? 0.12)];
      const bp = ringPts[rings.length - 1];
      for (let s = 0; s < sides; s++) {
        const sn = (s + 1) % sides;
        this.tri(bCenter, bp[s], bp[sn], b.color, b.emissive ?? 0, b.anim ?? 0, b.anim ?? 0, b.anim ?? 0);
      }
    }
  }

  /**
   * Builds a vertical tapered prism/cone (used for coral branches, rock spires, vents).
   */
  addCylinder(basePos, topPos, rBase, rTop, sides, color, emissive = 0, animBase = 0, animTop = 0) {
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
      this.quad(bPts[i], bPts[inx], tPts[inx], tPts[i], color, emissive, animBase, animBase, animTop, animTop);
    }
    if (rTop > 0.01) {
      for (let i = 0; i < sides; i++) {
        const inx = (i + 1) % sides;
        this.tri(topPos, tPts[i], tPts[inx], color, emissive, animTop, animTop, animTop);
      }
    }
  }

  addIcoBlob(center, rx, ry, rz, color, emissive = 0, anim = 0) {
    // Low-poly octahedron/bipyramid diamond blob (very PS2!)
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
      this.tri(top, ring[inx], ring[i], color, emissive, anim);
      this.tri(bot, ring[i], ring[inx], color, emissive, anim);
    }
  }

  _pushVert(p, n, r, g, b, emissive, anim) {
    this.data.push(p[0], p[1], p[2], n[0], n[1], n[2], r, g, b, emissive, anim);
    this.vertexCount += 1;
  }

  build() {
    return {
      vertices: new Float32Array(this.data),
      vertexCount: this.vertexCount,
    };
  }
}

// ---- 1. TERRAIN HEIGHTFIELD ----

export function buildTerrainMesh(size, divisions, heightFn, colorFn) {
  const mb = new MeshBuilder();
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

      // Alternate diagonal for organic PS2 faceted triangulation
      if ((ix + iz) % 2 === 0) {
        mb.tri(p00, p01, p11, col, 0);
        mb.tri(p00, p11, p10, col, 0);
      } else {
        mb.tri(p00, p01, p10, col, 0);
        mb.tri(p10, p01, p11, col, 0);
      }
    }
  }
  return mb.build();
}

// ---- 2. TROPICAL REEF FISH ----

export function buildReefFishMesh(bodyCol, finCol, accentCol) {
  const mb = new MeshBuilder();
  mb.loftRings(
    [
      { z: 0.62, rx: 0.08, ry: 0.14, color: bodyCol, anim: 0.02, noseTip: 0.18 },
      { z: 0.22, rx: 0.20, ry: 0.42, color: bodyCol, stripeColor: accentCol, anim: 0.12 },
      { z: -0.22, rx: 0.16, ry: 0.36, color: bodyCol, stripeColor: accentCol, anim: 0.35 },
      { z: -0.62, rx: 0.06, ry: 0.12, color: finCol, anim: 0.68, tailTip: 0.06 },
    ],
    6,
    true
  );

  // Forked tail fin
  mb.doubleSidedTri([0, 0.02, -0.58], [0, 0.42, -1.08], [0, 0.04, -0.84], finCol, 0, 0.68, 1.0, 0.88);
  mb.doubleSidedTri([0, -0.02, -0.58], [0, -0.42, -1.08], [0, -0.04, -0.84], finCol, 0, 0.68, 1.0, 0.88);

  // Tall sweeping dorsal & ventral fins
  mb.doubleSidedTri([0, 0.36, 0.24], [0, 0.72, -0.18], [0, 0.24, -0.42], finCol, 0, 0.15, 0.42, 0.52);
  mb.doubleSidedTri([0, -0.34, 0.12], [0, -0.62, -0.22], [0, -0.20, -0.42], finCol, 0, 0.18, 0.42, 0.52);

  // Small pectoral fins
  mb.doubleSidedTri([0.16, -0.04, 0.18], [0.44, -0.14, -0.05], [0.14, -0.10, -0.10], finCol, 0, 0.15, 0.30, 0.22);
  mb.doubleSidedTri([-0.16, -0.04, 0.18], [-0.44, -0.14, -0.05], [-0.14, -0.10, -0.10], finCol, 0, 0.15, 0.30, 0.22);

  // Tiny dark eyes
  mb.addIcoBlob([0.11, 0.10, 0.48], 0.045, 0.045, 0.045, [0.06, 0.08, 0.12], 0, 0.04);
  mb.addIcoBlob([-0.11, 0.10, 0.48], 0.045, 0.045, 0.045, [0.06, 0.08, 0.12], 0, 0.04);

  return mb.build();
}

// ---- 3. PELAGIC SILVER TUNA / BAITBALL FISH ----

export function buildTunaMesh() {
  const mb = new MeshBuilder();
  const top = [0.28, 0.52, 0.76];
  const belly = [0.80, 0.90, 0.96];
  const fin = [0.42, 0.64, 0.84];

  mb.loftRings(
    [
      { z: 0.85, rx: 0.08, ry: 0.10, color: top, bellyColor: belly, anim: 0.02, noseTip: 0.22 },
      { z: 0.32, rx: 0.22, ry: 0.28, color: top, bellyColor: belly, anim: 0.12 },
      { z: -0.28, rx: 0.18, ry: 0.24, color: top, bellyColor: belly, anim: 0.38 },
      { z: -0.78, rx: 0.05, ry: 0.08, color: top, bellyColor: belly, anim: 0.74, tailTip: 0.06 },
    ],
    6,
    true
  );
  // Crescent tail
  mb.doubleSidedTri([0, 0, -0.76], [0, 0.44, -1.24], [0, 0.03, -0.96], fin, 0, 0.74, 1.0, 0.90);
  mb.doubleSidedTri([0, 0, -0.76], [0, -0.44, -1.24], [0, -0.03, -0.96], fin, 0, 0.74, 1.0, 0.90);
  mb.doubleSidedTri([0, 0.24, 0.18], [0, 0.46, -0.14], [0, 0.18, -0.30], fin, 0, 0.18, 0.35, 0.42);
  return mb.build();
}

// ---- 4. SINUOUS MULTI-SEGMENT EEL (Reef Moray, Kelp Eel, Abyssal Glowing Eel) ----

export function buildEelMesh(bodyCol, finCol, stripeCol = null, stripeEmissive = 0.0) {
  const mb = new MeshBuilder();
  const segs = 12;
  const totalLen = 6.2;
  const rings = [];

  for (let i = 0; i <= segs; i++) {
    const f = i / segs; // 0 = nose, 1 = tail tip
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
  mb.loftRings(rings, 6, true);

  // Continuous ribbon dorsal fin ridge along entire spine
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
      stripeEmissive * 0.7,
      r0.anim,
      r0.anim,
      r1.anim,
      r1.anim
    );
  }

  // Glowing or pale eyes at head
  const eyeEm = stripeEmissive > 0 ? 1.0 : 0.1;
  const eyeCol = stripeEmissive > 0 ? stripeCol : [0.95, 0.88, 0.35];
  mb.addIcoBlob([0.12, 0.09, rings[0].z - 0.04], 0.05, 0.05, 0.05, eyeCol, eyeEm, 0.02);
  mb.addIcoBlob([-0.12, 0.09, rings[0].z - 0.04], 0.05, 0.05, 0.05, eyeCol, eyeEm, 0.02);

  return mb.build();
}

// ---- 5. SEA TURTLE ----

export function buildSeaTurtleMesh() {
  const mb = new MeshBuilder();
  const shell = [0.24, 0.44, 0.26];
  const shellRim = [0.58, 0.46, 0.22];
  const skin = [0.34, 0.56, 0.36];
  const belly = [0.76, 0.72, 0.48];

  // Domed carapace
  mb.loftRings(
    [
      { z: 1.05, y: 0.02, rx: 0.45, ry: 0.18, color: shellRim, bellyColor: belly, anim: 0.05, noseTip: 0.18 },
      { z: 0.35, y: 0.12, rx: 0.92, ry: 0.40, color: shell, bellyColor: belly, anim: 0.02 },
      { z: -0.45, y: 0.10, rx: 0.88, ry: 0.36, color: shell, bellyColor: belly, anim: 0.02 },
      { z: -1.10, y: 0.02, rx: 0.42, ry: 0.16, color: shellRim, bellyColor: belly, anim: 0.06, tailTip: 0.20 },
    ],
    6,
    true
  );

  // Head extending forward
  mb.addIcoBlob([0, 0.06, 1.48], 0.24, 0.20, 0.34, skin, 0, 0.08);
  mb.addIcoBlob([0.14, 0.12, 1.62], 0.05, 0.05, 0.05, [0.05, 0.06, 0.08], 0, 0.08);
  mb.addIcoBlob([-0.14, 0.12, 1.62], 0.05, 0.05, 0.05, [0.05, 0.06, 0.08], 0, 0.08);

  // Wide paddling front flippers (animWeight = 1 at tips for animMode=2!)
  for (const side of [-1, 1]) {
    const sh = [side * 0.72, -0.02, 0.65];
    const midF = [side * 1.62, -0.06, 0.35];
    const tip = [side * 2.15, -0.08, -0.35];
    const back = [side * 0.82, -0.04, 0.10];
    mb.doubleSidedQuad(sh, midF, tip, back, skin, 0, 0.1, 0.65, 1.0, 0.2);

    // Rear flippers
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
  const mb = new MeshBuilder();

  // Central fusiform body ridge
  mb.loftRings(
    [
      { z: 1.55, rx: 0.45, ry: 0.14, color: topCol, bellyColor: bellyCol, anim: 0.04, noseTip: 0.25 },
      { z: 0.25, rx: 0.95, ry: 0.26, color: topCol, bellyColor: bellyCol, anim: 0.06 },
      { z: -1.15, rx: 0.55, ry: 0.16, color: topCol, bellyColor: bellyCol, anim: 0.12 },
      { z: -2.05, rx: 0.10, ry: 0.08, color: topCol, bellyColor: bellyCol, anim: 0.24, tailTip: 2.2 },
    ],
    6,
    true
  );

  // Sweeping multi-segment triangular wings (left and right) for smooth wing-wave undulation!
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

      // Top wing surface
      const t0F = [x0, a.thick, a.zF];
      const t0B = [x0, a.thick * 0.7, a.zB];
      const t1F = [x1, b.thick, b.zF];
      const t1B = [x1, b.thick * 0.7, b.zB];

      // Bottom wing surface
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

    // Cephalic head horns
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
  const mb = new MeshBuilder();
  const top = [0.30, 0.42, 0.54];
  const belly = [0.80, 0.86, 0.90];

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

  // Iconic tall dorsal fin
  mb.doubleSidedTri([0, 0.42, 0.65], [0, 1.38, -0.10], [0, 0.38, -0.45], top, 0, 0.14, 0.24, 0.28);
  // Pectoral fins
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
  // Asymmetrical shark tail fin (tall upper lobe)
  mb.doubleSidedTri([0, 0.04, -2.55], [0, 1.15, -3.55], [0, 0.02, -3.05], top, 0, 0.80, 1.0, 0.92);
  mb.doubleSidedTri([0, -0.04, -2.55], [0, -0.68, -3.28], [0, -0.02, -3.05], belly, 0, 0.80, 0.98, 0.92);
  return mb.build();
}

// ---- 8. GIANT PELAGIC HUMPBACK WHALE ----

export function buildWhaleMesh() {
  const mb = new MeshBuilder();
  const top = [0.16, 0.26, 0.42];
  const belly = [0.58, 0.68, 0.78];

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

  // Sweeping horizontal tail fluke (animMode = 3 vertical whale swim)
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
    // Long humpback pectoral flippers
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

// ---- 9. BIOLUMINESCENT JELLYFISH ----

export function buildJellyfishMesh(bellCol, glowCol) {
  const mb = new MeshBuilder();
  const sides = 8;
  const rings = [
    { y: 0.85, r: 0.08, anim: 0.05, col: glowCol, em: 0.95 },
    { y: 0.65, r: 0.62, anim: 0.18, col: bellCol, em: 0.72 },
    { y: 0.25, r: 0.95, anim: 0.42, col: bellCol, em: 0.78 },
    { y: -0.08, r: 0.86, anim: 0.62, col: glowCol, em: 0.95 },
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

  // 6 glowing trailing tentacles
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

// ---- 10. ABYSSAL ANGLERFISH ----

export function buildAnglerfishMesh() {
  const mb = new MeshBuilder();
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

  // Ragged tail fin
  mb.doubleSidedTri([0, 0.04, -1.12], [0, 0.52, -1.78], [0, 0.02, -1.52], fin, 0.12, 0.72, 1.0, 0.90);
  mb.doubleSidedTri([0, -0.04, -1.12], [0, -0.48, -1.75], [0, -0.02, -1.52], fin, 0.12, 0.72, 1.0, 0.90);

  // Jagged pale fangs around the front jaw
  for (let i = -2; i <= 2; i++) {
    const x = i * 0.16;
    mb.doubleSidedTri([x - 0.04, -0.26, 0.88], [x + 0.04, -0.26, 0.88], [x, -0.02, 0.98], teeth, 0.35, 0.04);
    mb.doubleSidedTri([x - 0.03, 0.12, 0.86], [x + 0.03, 0.12, 0.86], [x, -0.08, 0.96], teeth, 0.35, 0.04);
  }

  // Pale eerie eyes
  mb.addIcoBlob([0.38, 0.28, 0.52], 0.09, 0.09, 0.09, [0.95, 0.90, 0.45], 0.85, 0.06);
  mb.addIcoBlob([-0.38, 0.28, 0.52], 0.09, 0.09, 0.09, [0.95, 0.90, 0.45], 0.85, 0.06);

  // Arched bioluminescent illicium stalk + glowing esca bulb!
  mb.addCylinder([0, 0.56, 0.32], [0, 1.12, 0.92], 0.04, 0.025, 4, fin, 0.25, 0.08, 0.22);
  mb.addCylinder([0, 1.12, 0.92], [0, 0.68, 1.48], 0.025, 0.02, 4, fin, 0.35, 0.22, 0.38);
  mb.addIcoBlob([0, 0.56, 1.54], 0.18, 0.22, 0.18, lureGlow, 1.0, 0.45);

  return mb.build();
}

// ---- 11. BIOLUMINESCENT DEEP SQUID ----

export function buildSquidMesh(bodyCol, glowCol) {
  const mb = new MeshBuilder();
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

  // Diamond mantle fins near apex
  for (const side of [-1, 1]) {
    mb.doubleSidedTri(
      [side * 0.20, 0, 1.35],
      [side * 0.78, 0, 0.82],
      [side * 0.26, 0, 0.48],
      glowCol,
      0.65,
      0.08,
      0.28,
      0.16
    );
  }

  // Trailing tentacles backward (-Z)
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

// ---- 12. BIOME PROPS: CORALS, KELP, HYDROTHERMAL VENTS, GOD RAYS ----

export function buildStaghornCoralMesh(color, seed = 42) {
  const mb = new MeshBuilder();
  const rng = createRng(seed);
  const tipCol = [
    clamp(color[0] * 1.28 + 0.12, 0, 1),
    clamp(color[1] * 1.22 + 0.10, 0, 1),
    clamp(color[2] * 1.18 + 0.08, 0, 1),
  ];

  const branches = 5;
  for (let i = 0; i < branches; i++) {
    const ang = (i / branches) * Math.PI * 2 + rng() * 0.5;
    const spread = 0.65 + rng() * 0.75;
    const h1 = 1.1 + rng() * 0.9;
    const mid = [Math.cos(ang) * spread * 0.55, h1 * 0.55, Math.sin(ang) * spread * 0.55];
    const top = [Math.cos(ang) * spread, h1, Math.sin(ang) * spread];
    mb.addCylinder([0, -0.2, 0], mid, 0.24, 0.15, 5, color, 0);
    mb.addCylinder(mid, top, 0.15, 0.07, 5, tipCol, 0);

    // Secondary fork
    const ang2 = ang + (rng() > 0.5 ? 0.7 : -0.7);
    const fork = [mid[0] + Math.cos(ang2) * 0.55, mid[1] + 0.65 + rng() * 0.35, mid[2] + Math.sin(ang2) * 0.55];
    mb.addCylinder(mid, fork, 0.12, 0.06, 4, tipCol, 0);
  }
  return mb.build();
}

export function buildTableCoralMesh(color) {
  const mb = new MeshBuilder();
  const stemCol = [color[0] * 0.65, color[1] * 0.65, color[2] * 0.7];
  mb.addCylinder([0, -0.25, 0], [0, 0.85, 0], 0.38, 0.26, 6, stemCol, 0);
  mb.addCylinder([0, 0.78, 0], [0, 1.05, 0], 1.55, 1.75, 8, color, 0);
  mb.addCylinder([0.45, 1.05, -0.2], [0.45, 1.32, -0.2], 0.85, 0.95, 7, color, 0);
  return mb.build();
}

export function buildBrainCoralMesh(color) {
  const mb = new MeshBuilder();
  const sides = 8;
  const levels = [
    { y: -0.8, r: 1.05 },
    { y: 0.35, r: 1.15 },
    { y: 0.82, r: 0.82 },
    { y: 1.08, r: 0.32 },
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
  const apex = [0, 1.16, 0];
  for (let i = 0; i < sides; i++) {
    const inx = (i + 1) % sides;
    mb.tri(apex, pts[levels.length - 1][i], pts[levels.length - 1][inx], color, 0);
  }
  return mb.build();
}

export function buildKelpStalkMesh() {
  const mb = new MeshBuilder();
  const stalkCol = [0.14, 0.42, 0.20];
  const leafCol = [0.18, 0.56, 0.26];
  const tipCol = [0.32, 0.68, 0.28];

  const segs = 11;
  const height = 14.5;
  for (let i = 0; i < segs; i++) {
    const f0 = i / segs;
    const f1 = (i + 1) / segs;
    const y0 = f0 * height;
    const y1 = f1 * height;
    const r0 = lerp(0.16, 0.06, f0);
    const r1 = lerp(0.16, 0.06, f1);
    mb.addCylinder([0, y0, 0], [0, y1, 0], r0, r1, 4, stalkCol, 0, f0 * f0, f1 * f1);

    // Alternating lush low-poly kelp blades along stalk
    if (i >= 1) {
      const ang = i * 1.95;
      const dx = Math.cos(ang);
      const dz = Math.sin(ang);
      const px = -dz;
      const pz = dx;
      const len = lerp(1.6, 1.0, f0);
      const w = 0.26;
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
  const mb = new MeshBuilder();
  const rock = [0.11, 0.12, 0.16];
  const rockTop = [0.18, 0.16, 0.20];
  const glow = [0.98, 0.44, 0.14];

  mb.addCylinder([0, -0.8, 0], [0, 3.8, 0], 2.1, 1.05, 6, rock, 0);
  mb.addCylinder([0.2, 3.5, -0.1], [0.1, 6.2, 0], 1.15, 0.58, 6, rockTop, 0);
  // Secondary side chimney
  mb.addCylinder([-1.1, -0.5, 0.6], [-0.95, 2.9, 0.55], 0.95, 0.42, 5, rock, 0);
  // Glowing hydrothermal crater ember rim
  mb.addIcoBlob([0.1, 6.18, 0], 0.48, 0.16, 0.48, glow, 0.95, 0);
  mb.addIcoBlob([-0.95, 2.88, 0.55], 0.30, 0.12, 0.30, glow, 0.90, 0);
  return mb.build();
}

export function buildBiolumCoralMesh(glowCol) {
  const mb = new MeshBuilder();
  const stem = [0.10, 0.16, 0.28];
  for (let i = 0; i < 4; i++) {
    const ang = (i / 4) * Math.PI * 2 + 0.4;
    const h = 1.6 + (i % 2) * 0.9;
    const tip = [Math.cos(ang) * 0.75, h, Math.sin(ang) * 0.75];
    mb.addCylinder([0, -0.1, 0], tip, 0.12, 0.05, 4, stem, 0.15, 0, 0.55);
    mb.addIcoBlob(tip, 0.24, 0.32, 0.24, glowCol, 0.98, 0.65);
  }
  return mb.build();
}

export function buildGodRayMesh() {
  // Open-ended tapered hexagonal shaft descending from y=0 down to y=-1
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
    // Vertex format for god rays: [px, py, pz, alphaFade]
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
