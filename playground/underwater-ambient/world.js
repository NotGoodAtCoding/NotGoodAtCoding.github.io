// 4-Biome PS2 Underwater World:
// - Closed Catmull-Rom 3D scenic path looping seamlessly through:
//     0. Coral Reef   (shallow, sunlit turquoise, bright corals, tropical fish, turtles, moray eels)
//     1. Kelp Forest  (mid-depth emerald cathedral, swaying kelp, kelp eels, rockfish, eagle rays)
//     2. Open Ocean   (vast sapphire pelagic drop-off, manta rays, baitball tuna, sharks, whales)
//     3. Deep Ocean   (midnight abyssal trench, hydrothermal vents, jellyfish, anglerfish, glowing eels, squid)
// - Real-time SceneTelemetry snapshot (biome weights + per-species proximity [0..1])
//   designed to drive the upcoming Web Audio API Ambient Jungle & DnB generator.

import {
  buildAnglerfishMesh,
  buildBiolumCoralMesh,
  buildBrainCoralMesh,
  buildEelMesh,
  buildJellyfishMesh,
  buildKelpStalkMesh,
  buildMantaRayMesh,
  buildReefFishMesh,
  buildSeaTurtleMesh,
  buildSharkMesh,
  buildSquidMesh,
  buildStaghornCoralMesh,
  buildTableCoralMesh,
  buildTerrainMesh,
  buildTunaMesh,
  buildVentSpireMesh,
  buildWhaleMesh,
} from './geometry.js';
import {
  ClosedSpline3D,
  clamp,
  createRng,
  fbm2D,
  lerp,
  mat4FromBasis,
  mat4Identity,
  mat4TRS,
  smoothstep,
  v3Dist,
  v3Norm,
  v3Sub,
} from './math3d.js';

export const BIOMES = [
  {
    id: 'reef',
    name: 'Coral Reef',
    uCenter: 0.125,
    musicHint: 'Light melodic pads & sunlit jungle chimes',
    accentColor: '#38d9c0',
    waterTop: [0.22, 0.78, 0.86],
    waterMid: [0.10, 0.54, 0.66],
    waterBot: [0.06, 0.32, 0.44],
    fogColor: [0.10, 0.52, 0.62],
    fogDensity: 0.0115,
    sunColor: [0.96, 0.98, 0.84],
    ambientColor: [0.26, 0.56, 0.64],
    causticStrength: 1.0,
    surfaceGlow: 0.95,
    godRayIntensity: 0.95,
    particleColor: [0.76, 0.96, 0.98],
    biolumColor: [0.40, 0.95, 0.85],
    biolumMix: 0.12,
  },
  {
    id: 'kelp',
    name: 'Kelp Forest',
    uCenter: 0.375,
    musicHint: 'Liquid rolling breaks & woody flute motifs',
    accentColor: '#34d399',
    waterTop: [0.12, 0.56, 0.46],
    waterMid: [0.06, 0.34, 0.30],
    waterBot: [0.03, 0.17, 0.18],
    fogColor: [0.06, 0.33, 0.29],
    fogDensity: 0.0155,
    sunColor: [0.68, 0.92, 0.72],
    ambientColor: [0.16, 0.42, 0.36],
    causticStrength: 0.62,
    surfaceGlow: 0.55,
    godRayIntensity: 0.72,
    particleColor: [0.58, 0.88, 0.72],
    biolumColor: [0.42, 0.95, 0.68],
    biolumMix: 0.22,
  },
  {
    id: 'open',
    name: 'Open Ocean',
    uCenter: 0.625,
    musicHint: 'Wavy pelagic sub-bass & wide atmospheric DnB',
    accentColor: '#3b82f6',
    waterTop: [0.08, 0.36, 0.72],
    waterMid: [0.04, 0.19, 0.44],
    waterBot: [0.01, 0.07, 0.20],
    fogColor: [0.04, 0.18, 0.42],
    fogDensity: 0.0110,
    sunColor: [0.64, 0.82, 0.98],
    ambientColor: [0.12, 0.26, 0.50],
    causticStrength: 0.22,
    surfaceGlow: 0.42,
    godRayIntensity: 0.48,
    particleColor: [0.60, 0.80, 0.98],
    biolumColor: [0.35, 0.78, 1.0],
    biolumMix: 0.28,
  },
  {
    id: 'deep',
    name: 'Deep Ocean',
    uCenter: 0.875,
    musicHint: 'Abyssal reese bass, dub echoes & biolum arps',
    accentColor: '#818cf8',
    waterTop: [0.03, 0.06, 0.16],
    waterMid: [0.015, 0.03, 0.09],
    waterBot: [0.005, 0.01, 0.035],
    fogColor: [0.015, 0.032, 0.09],
    fogDensity: 0.0185,
    sunColor: [0.22, 0.34, 0.58],
    ambientColor: [0.07, 0.11, 0.22],
    causticStrength: 0.0,
    surfaceGlow: 0.04,
    godRayIntensity: 0.0,
    particleColor: [0.28, 0.42, 0.62],
    biolumColor: [0.38, 0.92, 1.0],
    biolumMix: 0.95,
  },
];

export const SPECIES_META = {
  reefFish:   { label: 'Reef Fish',   motif: 'Melodic Chimes',   color: '#fbbf24', radius: 34 },
  seaTurtle:  { label: 'Sea Turtle',  motif: 'Warm Rhodes Pad',  color: '#34d399', radius: 42 },
  eel:        { label: 'Eels',        motif: 'Sinuous Acid Arp', color: '#a3e635', radius: 38 },
  kelpFish:   { label: 'Kelp Bass',   motif: 'Liquid Perc',      color: '#2dd4bf', radius: 34 },
  baitball:   { label: 'Tuna School', motif: 'Shimmer Break',    color: '#38bdf8', radius: 44 },
  mantaRay:   { label: 'Manta Rays',  motif: 'Wavy Sub-Bass',    color: '#60a5fa', radius: 52 },
  shark:      { label: 'Sharks',      motif: 'Rolling Amen Chop',color: '#93c5fd', radius: 54 },
  whale:      { label: 'Whales',      motif: 'Deep Swell Drone', color: '#818cf8', radius: 85 },
  jellyfish:  { label: 'Jellyfish',   motif: 'Biolum Bell Arp',  color: '#e879f9', radius: 42 },
  anglerfish: { label: 'Anglerfish',  motif: 'Abyssal Reese',    color: '#22d3ee', radius: 44 },
  squid:      { label: 'Deep Squid',  motif: 'Dub Delay Echo',   color: '#f472b6', radius: 46 },
};

/**
 * Returns normalized smooth biome weights { reef, kelp, open, deep } for any world (x, z)
 * based on azimuthal angle around the world loop (so terrain, props, and atmosphere match!).
 */
export function getBiomeWeightsXZ(x, z) {
  // Angle in [0, 1): 0.0 = +X/south-east transition, 0.125 = +X (Reef), 0.375 = +Z (Kelp),
  // 0.625 = -X (Open Ocean), 0.875 = -Z (Deep Ocean)
  const rawAng = Math.atan2(z, x); // -PI..PI
  // Shift so +X (0 rad) maps to u = 0.125
  const u = (((rawAng / (Math.PI * 2)) + 0.125) % 1 + 1) % 1;
  return getBiomeWeightsU(u);
}

export function getBiomeWeightsU(u) {
  const wrapped = ((u % 1) + 1) % 1;
  const raw = BIOMES.map((b) => {
    let d = Math.abs(wrapped - b.uCenter);
    if (d > 0.5) d = 1 - d;
    // Smooth overlapping Gaussian-like cosine lobe across adjacent biomes
    return Math.pow(Math.max(0, Math.cos(Math.min(1, d / 0.25) * Math.PI * 0.5)), 2.2);
  });
  const sum = raw[0] + raw[1] + raw[2] + raw[3] || 1;
  return {
    reef: raw[0] / sum,
    kelp: raw[1] / sum,
    open: raw[2] / sum,
    deep: raw[3] / sum,
  };
}

export function terrainHeightAt(x, z) {
  const w = getBiomeWeightsXZ(x, z);
  const r = Math.hypot(x, z);
  const n1 = fbm2D(x * 0.022 + 11.3, z * 0.022 - 7.1, 3);
  const n2 = fbm2D(x * 0.065 - 4.2, z * 0.065 + 19.7, 2);

  // Base floor elevation per biome
  const hReef = -16.2 + (n1 - 0.5) * 6.8 + (n2 - 0.5) * 2.2;
  const hKelp = -25.8 + (n1 - 0.5) * 8.2 + (n2 - 0.5) * 2.8;
  const hOpen = -62.0 + (n1 - 0.5) * 14.0;
  const hDeep = -55.5 + (n1 - 0.5) * 10.5 + (n2 - 0.5) * 4.5;

  let h = w.reef * hReef + w.kelp * hKelp + w.open * hOpen + w.deep * hDeep;

  // Raise outer canyon walls slightly in Reef, Kelp, and Deep Ocean to frame the vista
  const wallFactor = smoothstep(115, 165, r) * (1 - w.open * 0.85);
  h += wallFactor * 14.0;

  // Gentle central seamount island away from the tour ring
  const centerRise = (1 - smoothstep(18, 72, r)) * (1 - w.open * 0.7);
  h += centerRise * 9.5;

  return h;
}

export function terrainColorAt(x, y, z) {
  const w = getBiomeWeightsXZ(x, z);
  const n = fbm2D(x * 0.08, z * 0.08, 2);

  // Warm sunlit sand & limestone in Coral Reef
  const cReef = [lerp(0.76, 0.88, n), lerp(0.72, 0.82, n), lerp(0.52, 0.64, n)];
  // Mossy emerald-olive stone in Kelp Forest
  const cKelp = [lerp(0.16, 0.28, n), lerp(0.36, 0.50, n), lerp(0.28, 0.38, n)];
  // Deep cobalt silt in Open Ocean
  const cOpen = [lerp(0.08, 0.14, n), lerp(0.18, 0.28, n), lerp(0.34, 0.48, n)];
  // Dark obsidian volcanic rock in Deep Ocean trench
  const cDeep = [lerp(0.09, 0.16, n), lerp(0.10, 0.16, n), lerp(0.18, 0.26, n)];

  return [
    w.reef * cReef[0] + w.kelp * cKelp[0] + w.open * cOpen[0] + w.deep * cDeep[0],
    w.reef * cReef[1] + w.kelp * cKelp[1] + w.open * cOpen[1] + w.deep * cDeep[1],
    w.reef * cReef[2] + w.kelp * cKelp[2] + w.open * cOpen[2] + w.deep * cDeep[2],
  ];
}

export function buildTourSpline() {
  // 16 smooth control points looping counterclockwise around the 4 biomes:
  // u=0.00..0.25 Reef -> 0.25..0.50 Kelp -> 0.50..0.75 Open Ocean -> 0.75..1.00 Deep Ocean
  const pts = [
    // Reef entry -> Coral Reef heart -> Reef exit (angles -45° to +45°)
    [76, -11.5, -72],
    [104, -8.5, -34],
    [108, -7.8, 8],
    [98, -9.5, 48],

    // Kelp Forest entry -> Kelp cathedral -> Kelp exit (angles +45° to +135°)
    [70, -13.2, 82],
    [28, -14.8, 105],
    [-16, -15.4, 108],
    [-60, -17.5, 90],

    // Open Ocean drop-off -> Pelagic blue expanse (angles +135° to +225°)
    [-92, -22.0, 52],
    [-108, -25.5, 8],
    [-106, -27.0, -36],
    [-86, -31.5, -74],

    // Deep Ocean trench descent -> Abyssal hydrothermal floor -> Canyon ascent (angles +225° to +315°)
    [-50, -39.5, -98],
    [-8, -44.0, -108],
    [36, -40.5, -102],
    [66, -24.5, -88],
  ];
  return new ClosedSpline3D(pts);
}

export function blendEnvironment(weights) {
  const blendVec3 = (key) => [
    BIOMES[0][key][0] * weights.reef + BIOMES[1][key][0] * weights.kelp + BIOMES[2][key][0] * weights.open + BIOMES[3][key][0] * weights.deep,
    BIOMES[0][key][1] * weights.reef + BIOMES[1][key][1] * weights.kelp + BIOMES[2][key][1] * weights.open + BIOMES[3][key][1] * weights.deep,
    BIOMES[0][key][2] * weights.reef + BIOMES[1][key][2] * weights.kelp + BIOMES[2][key][2] * weights.open + BIOMES[3][key][2] * weights.deep,
  ];
  const blendScalar = (key) =>
    BIOMES[0][key] * weights.reef +
    BIOMES[1][key] * weights.kelp +
    BIOMES[2][key] * weights.open +
    BIOMES[3][key] * weights.deep;

  return {
    waterTop: blendVec3('waterTop'),
    waterMid: blendVec3('waterMid'),
    waterBot: blendVec3('waterBot'),
    fogColor: blendVec3('fogColor'),
    sunColor: blendVec3('sunColor'),
    ambientColor: blendVec3('ambientColor'),
    particleColor: blendVec3('particleColor'),
    biolumColor: blendVec3('biolumColor'),
    fogDensity: blendScalar('fogDensity'),
    causticStrength: blendScalar('causticStrength'),
    surfaceGlow: blendScalar('surfaceGlow'),
    godRayIntensity: blendScalar('godRayIntensity'),
    biolumMix: blendScalar('biolumMix'),
  };
}

export class UnderwaterWorld {
  constructor(renderer) {
    this.renderer = renderer;
    this.spline = buildTourSpline();
    this.rng = createRng(2001);

    // Camera tour state
    this.pathU = 0.09; // Start right inside the sunlit Coral Reef!
    this.cruiseSpeed = 0.0085; // Full 4-biome loop ~ 118 s at 1.0x
    this.speedMultiplier = 1.0;
    this.paused = false;
    this.lookYawOffset = 0;
    this.lookPitchOffset = -0.05;
    this.camPos = this.spline.eval(this.pathU);
    this.camForward = this.spline.tangent(this.pathU);

    // Build & upload GPU meshes
    this.meshes = this._buildMeshes();
    this.staticProps = this._buildStaticProps();
    this.godRays = this._buildGodRays();
    this.creatures = this._spawnCreatures();

    // Reusable draw list & telemetry snapshot (for HUD + future ambient jungle/DnB audio engine)
    this.drawables = [];
    this.telemetry = {
      pathU: this.pathU,
      depthMeters: 12,
      biomeWeights: getBiomeWeightsU(this.pathU),
      dominantBiome: BIOMES[0],
      nearbySpecies: {},
    };
    this.update(0, 0);
  }

  _buildMeshes() {
    const up = (m) => this.renderer.uploadMesh(m);
    return {
      terrain: up(buildTerrainMesh(340, 86, terrainHeightAt, terrainColorAt)),
      // Coral varieties
      coralPink: up(buildStaghornCoralMesh([0.96, 0.42, 0.56], 11)),
      coralOrange: up(buildStaghornCoralMesh([0.98, 0.56, 0.24], 23)),
      coralGold: up(buildStaghornCoralMesh([0.94, 0.80, 0.26], 37)),
      coralTable: up(buildTableCoralMesh([0.88, 0.48, 0.66])),
      coralTableMint: up(buildTableCoralMesh([0.32, 0.84, 0.72])),
      coralBrain: up(buildBrainCoralMesh([0.82, 0.74, 0.42])),
      // Kelp & Deep Sea props
      kelp: up(buildKelpStalkMesh()),
      vent: up(buildVentSpireMesh()),
      biolumCyan: up(buildBiolumCoralMesh([0.28, 0.96, 1.0])),
      biolumViolet: up(buildBiolumCoralMesh([0.82, 0.42, 1.0])),
      // Creatures
      fishYellow: up(buildReefFishMesh([0.98, 0.82, 0.18], [0.98, 0.94, 0.55], [0.18, 0.20, 0.26])),
      fishCyan: up(buildReefFishMesh([0.20, 0.72, 0.96], [0.98, 0.86, 0.24], [0.12, 0.28, 0.58])),
      fishCoral: up(buildReefFishMesh([0.98, 0.44, 0.24], [0.98, 0.95, 0.88], [0.98, 0.95, 0.88])),
      fishKelp: up(buildReefFishMesh([0.30, 0.64, 0.48], [0.54, 0.84, 0.56], [0.14, 0.30, 0.24])),
      tuna: up(buildTunaMesh()),
      eelReef: up(buildEelMesh([0.52, 0.76, 0.26], [0.84, 0.92, 0.34], [0.22, 0.38, 0.14], 0.0)),
      eelKelp: up(buildEelMesh([0.24, 0.54, 0.38], [0.45, 0.80, 0.52], [0.14, 0.30, 0.22], 0.0)),
      eelAbyss: up(buildEelMesh([0.12, 0.12, 0.24], [0.30, 0.94, 0.98], [0.32, 0.96, 1.0], 0.95)),
      turtle: up(buildSeaTurtleMesh()),
      manta: up(buildMantaRayMesh([0.16, 0.26, 0.44], [0.82, 0.88, 0.94])),
      eagleRay: up(buildMantaRayMesh([0.18, 0.38, 0.36], [0.76, 0.86, 0.80])),
      shark: up(buildSharkMesh()),
      whale: up(buildWhaleMesh()),
      jellyCyan: up(buildJellyfishMesh([0.26, 0.76, 0.96], [0.42, 0.98, 1.0])),
      jellyMagenta: up(buildJellyfishMesh([0.74, 0.32, 0.92], [1.0, 0.46, 0.88])),
      angler: up(buildAnglerfishMesh()),
      squid: up(buildSquidMesh([0.36, 0.16, 0.46], [1.0, 0.48, 0.78])),
    };
  }

  _buildStaticProps() {
    const props = [];
    const rng = this.rng;

    // Terrain itself
    props.push({
      mesh: this.meshes.terrain,
      model: mat4Identity(),
      animMode: 0,
      cull: true,
    });

    // Helper to sample positions flanking the tour spline in a biome range [u0, u1]
    const placeAlongBiome = (u0, u1, count, minLat, maxLat, fn) => {
      for (let i = 0; i < count; i++) {
        const u = lerp(u0, u1, (i + rng() * 0.8) / count);
        const center = this.spline.eval(u);
        const tan = this.spline.tangent(u);
        // Horizontal perpendicular right vector
        const rx = -tan[2];
        const rz = tan[0];
        const rl = Math.hypot(rx, rz) || 1;
        const side = rng() > 0.5 ? 1 : -1;
        const lat = lerp(minLat, maxLat, rng()) * side;
        const x = center[0] + (rx / rl) * lat;
        const z = center[2] + (rz / rl) * lat;
        const y = terrainHeightAt(x, z);
        fn(x, y, z, u, i);
      }
    };

    // 1. Coral Reef props (rich coral garden flanking both sides of the shallow path)
    const reefCorals = [
      this.meshes.coralPink,
      this.meshes.coralOrange,
      this.meshes.coralGold,
      this.meshes.coralTable,
      this.meshes.coralTableMint,
      this.meshes.coralBrain,
    ];
    placeAlongBiome(0.01, 0.25, 72, 4.5, 36.0, (x, y, z) => {
      const mesh = reefCorals[Math.floor(rng() * reefCorals.length)];
      const sc = lerp(0.95, 2.55, rng());
      props.push({
        mesh,
        model: mat4TRS([x, y - 0.55, z], rng() * Math.PI * 2, [sc, sc * lerp(0.85, 1.25, rng()), sc]),
        animMode: 0,
        cull: true,
      });
    });

    // 2. Kelp Forest stalks (towering cathedral swaying in current, keeping a clean swim lane!)
    placeAlongBiome(0.24, 0.51, 92, 6.2, 34.0, (x, y, z) => {
      const scXZ = lerp(0.9, 1.45, rng());
      const scY = lerp(0.95, 1.65, rng());
      props.push({
        mesh: this.meshes.kelp,
        model: mat4TRS([x, y - 0.3, z], rng() * Math.PI * 2, [scXZ, scY, scXZ]),
        animMode: 5,
        cull: false,
      });
    });

    // 3. Deep Ocean Hydrothermal Vents & Bioluminescent Coral Clusters
    placeAlongBiome(0.76, 0.96, 18, 9.5, 36.0, (x, y, z) => {
      const sc = lerp(1.1, 2.2, rng());
      props.push({
        mesh: this.meshes.vent,
        model: mat4TRS([x, y - 0.3, z], rng() * Math.PI * 2, [sc, sc * lerp(0.95, 1.5, rng()), sc]),
        animMode: 0,
        cull: true,
      });
    });

    placeAlongBiome(0.75, 0.97, 46, 5.5, 32.0, (x, y, z, _, i) => {
      const sc = lerp(0.85, 1.9, rng());
      props.push({
        mesh: i % 2 === 0 ? this.meshes.biolumCyan : this.meshes.biolumViolet,
        model: mat4TRS([x, y - 0.1, z], rng() * Math.PI * 2, [sc, sc, sc]),
        animMode: 5,
        cull: true,
      });
    });

    return props;
  }

  _buildGodRays() {
    const rays = [];
    const rng = this.rng;
    // Place sunlit god-ray cones across Reef, Kelp, and Open Ocean
    for (let i = 0; i < 24; i++) {
      const u = lerp(0.02, 0.72, i / 24);
      const p = this.spline.eval(u);
      const x = p[0] + lerp(-24, 24, rng());
      const z = p[2] + lerp(-24, 24, rng());
      const w = lerp(3.8, 7.5, rng());
      const h = lerp(24, 38, rng());
      rays.push({
        model: mat4TRS([x, 4.0, z], rng() * Math.PI * 2, [w, h, w]),
        phase: rng() * Math.PI * 2,
      });
    }
    return rays;
  }

  _spawnCreatures() {
    const creatures = [];
    const rng = this.rng;

    const addOrbitCreature = (cfg) => {
      creatures.push({
        species: cfg.species,
        mesh: cfg.mesh,
        anchor: cfg.anchor,
        orbitRx: cfg.orbitRx,
        orbitRz: cfg.orbitRz,
        orbitSpeed: cfg.orbitSpeed,
        phase: cfg.phase ?? rng() * Math.PI * 2,
        bobAmp: cfg.bobAmp ?? 0.8,
        bobFreq: cfg.bobFreq ?? 0.8,
        scale: cfg.scale ?? [1, 1, 1],
        animMode: cfg.animMode ?? 1,
        animFreq: cfg.animFreq ?? 4.5,
        animAmp: cfg.animAmp ?? 0.25,
        animPhase: rng() * Math.PI * 2,
        bankGain: cfg.bankGain ?? 0.28,
        upright: cfg.upright ?? false,
        pos: [...cfg.anchor],
        model: mat4Identity(),
        cull: cfg.cull ?? false,
      });
    };

    // ---- BIOME 0: CORAL REEF ----
    // 3 lively schools of tropical reef fish (36 fish total)
    const schoolCenters = [0.06, 0.13, 0.20];
    const fishMeshes = [this.meshes.fishYellow, this.meshes.fishCyan, this.meshes.fishCoral];
    schoolCenters.forEach((uC, si) => {
      const base = this.spline.eval(uC);
      const mesh = fishMeshes[si % fishMeshes.length];
      for (let i = 0; i < 12; i++) {
        const sc = lerp(0.55, 0.92, rng());
        addOrbitCreature({
          species: 'reefFish',
          mesh,
          anchor: [
            base[0] + lerp(-12, 12, rng()),
            base[1] + lerp(-3.5, 2.2, rng()),
            base[2] + lerp(-12, 12, rng()),
          ],
          orbitRx: lerp(5.5, 13.0, rng()),
          orbitRz: lerp(5.5, 13.0, rng()),
          orbitSpeed: lerp(0.42, 0.72, rng()) * (si % 2 === 0 ? 1 : -1),
          bobAmp: lerp(0.5, 1.3, rng()),
          bobFreq: lerp(0.9, 1.5, rng()),
          scale: [sc, sc, sc],
          animMode: 1,
          animFreq: lerp(7.5, 11.0, rng()),
          animAmp: 0.24,
        });
      }
    });

    // 4 graceful gliding Reef Sea Turtles
    for (let i = 0; i < 4; i++) {
      const base = this.spline.eval(lerp(0.04, 0.23, i / 3.5));
      const sc = lerp(1.05, 1.45, rng());
      addOrbitCreature({
        species: 'seaTurtle',
        mesh: this.meshes.turtle,
        anchor: [base[0] + lerp(-10, 10, rng()), base[1] + lerp(-1.5, 2.5, rng()), base[2] + lerp(-10, 10, rng())],
        orbitRx: lerp(12, 20, rng()),
        orbitRz: lerp(10, 18, rng()),
        orbitSpeed: lerp(0.16, 0.24, rng()) * (i % 2 === 0 ? 1 : -1),
        bobAmp: 1.1,
        bobFreq: 0.45,
        scale: [sc, sc, sc],
        animMode: 2,
        animFreq: 2.3,
        animAmp: 0.42,
      });
    }

    // 5 Reef Moray Eels winding near the coral seabed
    for (let i = 0; i < 5; i++) {
      const base = this.spline.eval(lerp(0.03, 0.24, i / 4.5));
      const ex = base[0] + lerp(-14, 14, rng());
      const ez = base[2] + lerp(-14, 14, rng());
      const ey = terrainHeightAt(ex, ez) + lerp(1.6, 3.8, rng());
      const sc = lerp(0.85, 1.25, rng());
      addOrbitCreature({
        species: 'eel',
        mesh: this.meshes.eelReef,
        anchor: [ex, ey, ez],
        orbitRx: lerp(7, 13, rng()),
        orbitRz: lerp(7, 13, rng()),
        orbitSpeed: lerp(0.24, 0.36, rng()) * (i % 2 === 0 ? 1 : -1),
        bobAmp: 0.7,
        bobFreq: 0.7,
        scale: [sc, sc, sc],
        animMode: 1,
        animFreq: 4.8,
        animAmp: 0.52,
      });
    }

    // ---- BIOME 1: KELP FOREST ----
    // 8 Long Sinuous Kelp Eels threading between the stalks
    for (let i = 0; i < 8; i++) {
      const base = this.spline.eval(lerp(0.26, 0.49, i / 7.5));
      const sc = lerp(0.95, 1.45, rng());
      addOrbitCreature({
        species: 'eel',
        mesh: this.meshes.eelKelp,
        anchor: [base[0] + lerp(-12, 12, rng()), base[1] + lerp(-4.5, 2.5, rng()), base[2] + lerp(-12, 12, rng())],
        orbitRx: lerp(8, 16, rng()),
        orbitRz: lerp(8, 16, rng()),
        orbitSpeed: lerp(0.22, 0.35, rng()) * (i % 2 === 0 ? 1 : -1),
        bobAmp: 1.8,
        bobFreq: 0.55,
        scale: [sc, sc, sc],
        animMode: 1,
        animFreq: 4.4,
        animAmp: 0.58,
      });
    }

    // 22 Kelp Bass / Rockfish cruising around the emerald fronds
    for (let i = 0; i < 22; i++) {
      const base = this.spline.eval(lerp(0.26, 0.49, rng()));
      const sc = lerp(0.65, 1.05, rng());
      addOrbitCreature({
        species: 'kelpFish',
        mesh: this.meshes.fishKelp,
        anchor: [base[0] + lerp(-15, 15, rng()), base[1] + lerp(-5, 4, rng()), base[2] + lerp(-15, 15, rng())],
        orbitRx: lerp(5, 12, rng()),
        orbitRz: lerp(5, 12, rng()),
        orbitSpeed: lerp(0.32, 0.58, rng()) * (i % 2 === 0 ? 1 : -1),
        bobAmp: 0.9,
        bobFreq: 0.95,
        scale: [sc, sc, sc],
        animMode: 1,
        animFreq: 7.5,
        animAmp: 0.25,
      });
    }

    // 3 Spotted Eagle Rays gliding between kelp pillars
    for (let i = 0; i < 3; i++) {
      const base = this.spline.eval(lerp(0.30, 0.47, i / 2.4));
      const sc = lerp(0.95, 1.25, rng());
      addOrbitCreature({
        species: 'mantaRay',
        mesh: this.meshes.eagleRay,
        anchor: [base[0] + lerp(-10, 10, rng()), base[1] + lerp(-1.5, 3.0, rng()), base[2] + lerp(-10, 10, rng())],
        orbitRx: lerp(14, 22, rng()),
        orbitRz: lerp(14, 22, rng()),
        orbitSpeed: lerp(0.18, 0.25, rng()),
        bobAmp: 1.4,
        bobFreq: 0.42,
        scale: [sc, sc, sc],
        animMode: 2,
        animFreq: 2.1,
        animAmp: 0.65,
      });
    }

    // ---- BIOME 2: OPEN OCEAN ----
    // 5 Giant Pelagic Manta Rays soaring through the sapphire water column
    for (let i = 0; i < 5; i++) {
      const base = this.spline.eval(lerp(0.52, 0.74, i / 4.4));
      const sc = lerp(1.35, 1.95, rng());
      addOrbitCreature({
        species: 'mantaRay',
        mesh: this.meshes.manta,
        anchor: [base[0] + lerp(-14, 14, rng()), base[1] + lerp(-4, 5, rng()), base[2] + lerp(-14, 14, rng())],
        orbitRx: lerp(16, 28, rng()),
        orbitRz: lerp(16, 26, rng()),
        orbitSpeed: lerp(0.15, 0.23, rng()) * (i % 2 === 0 ? 1 : -1),
        bobAmp: 2.2,
        bobFreq: 0.35,
        scale: [sc, sc, sc],
        animMode: 2,
        animFreq: 1.85,
        animAmp: 0.78,
      });
    }

    // Swirling Silver Tuna Baitball (36 sleek pelagic fish)
    const baitBase = this.spline.eval(0.61);
    for (let i = 0; i < 36; i++) {
      const sc = lerp(0.75, 1.05, rng());
      const ringR = lerp(5.5, 13.5, rng());
      addOrbitCreature({
        species: 'baitball',
        mesh: this.meshes.tuna,
        anchor: [baitBase[0] + 6, baitBase[1] + lerp(-5, 5, rng()), baitBase[2] - 4],
        orbitRx: ringR,
        orbitRz: ringR * lerp(0.85, 1.15, rng()),
        orbitSpeed: lerp(0.68, 0.92, rng()),
        bobAmp: 1.4,
        bobFreq: 0.8,
        scale: [sc, sc, sc],
        animMode: 1,
        animFreq: 10.5,
        animAmp: 0.22,
      });
    }

    // 4 Sleek Pelagic Sharks circling the drop-off
    for (let i = 0; i < 4; i++) {
      const base = this.spline.eval(lerp(0.54, 0.73, i / 3.4));
      const sc = lerp(1.15, 1.55, rng());
      addOrbitCreature({
        species: 'shark',
        mesh: this.meshes.shark,
        anchor: [base[0] + lerp(-14, 14, rng()), base[1] + lerp(-6, 3, rng()), base[2] + lerp(-14, 14, rng())],
        orbitRx: lerp(18, 30, rng()),
        orbitRz: lerp(18, 28, rng()),
        orbitSpeed: lerp(0.22, 0.30, rng()) * (i % 2 === 0 ? 1 : -1),
        bobAmp: 1.2,
        bobFreq: 0.32,
        scale: [sc, sc, sc],
        animMode: 1,
        animFreq: 3.4,
        animAmp: 0.38,
      });
    }

    // 2 Majestic Humpback Whales cruising slowly through the blue expanse
    for (let i = 0; i < 2; i++) {
      const base = this.spline.eval(i === 0 ? 0.59 : 0.69);
      const sc = i === 0 ? 1.85 : 1.55;
      addOrbitCreature({
        species: 'whale',
        mesh: this.meshes.whale,
        anchor: [base[0] + (i === 0 ? -18 : 20), base[1] + (i === 0 ? 4 : -8), base[2] + (i === 0 ? -10 : 12)],
        orbitRx: 34,
        orbitRz: 28,
        orbitSpeed: 0.08 * (i === 0 ? 1 : -1),
        bobAmp: 2.6,
        bobFreq: 0.22,
        scale: [sc, sc, sc],
        animMode: 3,
        animFreq: 1.15,
        animAmp: 0.95,
      });
    }

    // ---- BIOME 3: DEEP OCEAN / ABYSSAL TRENCH ----
    // 14 Pulsing Bioluminescent Jellyfish drifting ethereally in the midnight water
    for (let i = 0; i < 14; i++) {
      const base = this.spline.eval(lerp(0.76, 0.96, i / 13.5));
      const sc = lerp(0.85, 1.75, rng());
      addOrbitCreature({
        species: 'jellyfish',
        mesh: i % 2 === 0 ? this.meshes.jellyCyan : this.meshes.jellyMagenta,
        anchor: [base[0] + lerp(-16, 16, rng()), base[1] + lerp(-5, 6, rng()), base[2] + lerp(-16, 16, rng())],
        orbitRx: lerp(3.0, 9.0, rng()),
        orbitRz: lerp(3.0, 9.0, rng()),
        orbitSpeed: lerp(0.08, 0.16, rng()) * (i % 2 === 0 ? 1 : -1),
        bobAmp: lerp(1.8, 3.6, rng()),
        bobFreq: lerp(0.55, 0.85, rng()),
        scale: [sc, sc, sc],
        animMode: 4,
        animFreq: lerp(2.0, 2.8, rng()),
        animAmp: 0.22,
        upright: true,
      });
    }

    // 5 Eerie Abyssal Anglerfish patrolling with bright glowing lures
    for (let i = 0; i < 5; i++) {
      const base = this.spline.eval(lerp(0.78, 0.94, i / 4.4));
      const sc = lerp(1.05, 1.45, rng());
      addOrbitCreature({
        species: 'anglerfish',
        mesh: this.meshes.angler,
        anchor: [base[0] + lerp(-14, 14, rng()), base[1] + lerp(-5, 1.5, rng()), base[2] + lerp(-14, 14, rng())],
        orbitRx: lerp(9, 17, rng()),
        orbitRz: lerp(9, 17, rng()),
        orbitSpeed: lerp(0.16, 0.24, rng()) * (i % 2 === 0 ? 1 : -1),
        bobAmp: 1.2,
        bobFreq: 0.45,
        scale: [sc, sc, sc],
        animMode: 1,
        animFreq: 3.6,
        animAmp: 0.30,
      });
    }

    // 6 Glowing Abyssal Ribbon Eels gliding around the hydrothermal vents
    for (let i = 0; i < 6; i++) {
      const base = this.spline.eval(lerp(0.77, 0.95, i / 5.5));
      const sc = lerp(1.0, 1.45, rng());
      addOrbitCreature({
        species: 'eel',
        mesh: this.meshes.eelAbyss,
        anchor: [base[0] + lerp(-14, 14, rng()), base[1] + lerp(-6.5, 1.5, rng()), base[2] + lerp(-14, 14, rng())],
        orbitRx: lerp(10, 18, rng()),
        orbitRz: lerp(10, 18, rng()),
        orbitSpeed: lerp(0.22, 0.32, rng()) * (i % 2 === 0 ? 1 : -1),
        bobAmp: 1.6,
        bobFreq: 0.6,
        scale: [sc, sc, sc],
        animMode: 1,
        animFreq: 4.5,
        animAmp: 0.60,
      });
    }

    // 5 Glowing Deep-Sea Squid pulsing through the trench
    for (let i = 0; i < 5; i++) {
      const base = this.spline.eval(lerp(0.79, 0.95, i / 4.4));
      const sc = lerp(1.05, 1.45, rng());
      addOrbitCreature({
        species: 'squid',
        mesh: this.meshes.squid,
        anchor: [base[0] + lerp(-14, 14, rng()), base[1] + lerp(-3, 5, rng()), base[2] + lerp(-14, 14, rng())],
        orbitRx: lerp(10, 18, rng()),
        orbitRz: lerp(10, 18, rng()),
        orbitSpeed: lerp(0.20, 0.30, rng()) * (i % 2 === 0 ? 1 : -1),
        bobAmp: 1.9,
        bobFreq: 0.65,
        scale: [sc, sc, sc],
        animMode: 1,
        animFreq: 4.2,
        animAmp: 0.32,
      });
    }

    return creatures;
  }

  jumpToBiome(biomeId) {
    const b = BIOMES.find((item) => item.id === biomeId);
    if (!b) return;
    this.pathU = ((b.uCenter - 0.03) + 1) % 1;
    this.lookYawOffset = 0;
    this.lookPitchOffset = -0.05;
  }

  setPathU(u) {
    this.pathU = ((u % 1) + 1) % 1;
  }

  update(dt, time) {
    if (!this.paused) {
      this.pathU = (this.pathU + dt * this.cruiseSpeed * this.speedMultiplier) % 1;
    }

    // Evaluate camera rail position & gentle underwater buoyancy sway
    const basePos = this.spline.eval(this.pathU);
    const swayY = Math.sin(time * 0.65) * 0.35;
    this.camPos = [basePos[0], basePos[1] + swayY, basePos[2]];

    // Smooth look-ahead tangent along path + user mouse look-around offset
    const lookAheadPos = this.spline.eval(this.pathU + 0.022);
    const baseFwd = v3Norm(v3Sub(lookAheadPos, this.camPos));
    const baseYaw = Math.atan2(baseFwd[0], baseFwd[2]);
    const basePitch = Math.asin(clamp(baseFwd[1], -0.75, 0.75));

    const yaw = baseYaw + this.lookYawOffset;
    const pitch = clamp(basePitch + this.lookPitchOffset, -0.78, 0.72);
    this.camPitch = pitch;
    this.camForward = [
      Math.sin(yaw) * Math.cos(pitch),
      Math.sin(pitch),
      Math.cos(yaw) * Math.cos(pitch),
    ];

    // Update all creatures & measure spatial proximity to camera per species
    const proximityAccum = {};
    for (const key of Object.keys(SPECIES_META)) {
      proximityAccum[key] = 0;
    }

    for (let i = 0; i < this.creatures.length; i++) {
      const c = this.creatures[i];
      const ang = time * c.orbitSpeed + c.phase;
      const x = c.anchor[0] + Math.cos(ang) * c.orbitRx;
      const z = c.anchor[2] + Math.sin(ang) * c.orbitRz;
      let y = c.anchor[1] + Math.sin(time * c.bobFreq + c.phase) * c.bobAmp;

      // Keep swimming creatures above the seabed
      const floorY = terrainHeightAt(x, z) + 1.5;
      if (y < floorY) y = floorY;

      c.pos[0] = x;
      c.pos[1] = y;
      c.pos[2] = z;

      if (c.upright) {
        // Jellyfish stay upright and gently tilt with drift
        const tilt = Math.sin(time * 0.8 + c.phase) * 0.14;
        mat4FromBasis(c.pos, [Math.sin(ang), tilt, Math.cos(ang)], c.scale, 0, c.model);
      } else {
        const vx = -Math.sin(ang) * c.orbitRx * c.orbitSpeed;
        const vz = Math.cos(ang) * c.orbitRz * c.orbitSpeed;
        const vy = Math.cos(time * c.bobFreq + c.phase) * c.bobAmp * c.bobFreq;
        const fwd = v3Norm([vx, vy * 0.55, vz]);
        const bank = (c.orbitSpeed >= 0 ? 1 : -1) * c.bankGain;
        mat4FromBasis(c.pos, fwd, c.scale, bank, c.model);
      }

      // Accumulate smooth proximity score for future ambient music motif weighting
      const dist = v3Dist(this.camPos, c.pos);
      const radius = SPECIES_META[c.species].radius;
      if (dist < radius * 1.4) {
        const contrib = Math.exp(-Math.pow(dist / (radius * 0.62), 2));
        proximityAccum[c.species] += contrib;
      }
    }

    // Saturate species proximity smoothly into [0..1]
    const nearbySpecies = {};
    for (const key of Object.keys(SPECIES_META)) {
      const raw = proximityAccum[key];
      nearbySpecies[key] = clamp(1 - Math.exp(-raw * 0.75), 0, 1);
    }

    // Biome weights & blended atmosphere
    const biomeWeights = getBiomeWeightsU(this.pathU);
    let dom = BIOMES[0];
    let bestW = -1;
    for (const b of BIOMES) {
      if (biomeWeights[b.id] > bestW) {
        bestW = biomeWeights[b.id];
        dom = b;
      }
    }

    this.env = blendEnvironment(biomeWeights);
    this.telemetry = {
      pathU: this.pathU,
      depthMeters: Math.max(4, Math.round(-this.camPos[1] * 2.4)),
      biomeWeights,
      dominantBiome: dom,
      nearbySpecies,
    };

    // Assemble drawables list (frustum/distance culled gently against fog horizon)
    const maxDrawDist = 175;
    this.drawables.length = 0;
    // Terrain is always first
    this.drawables.push(this.staticProps[0]);
    for (let i = 1; i < this.staticProps.length; i++) {
      const p = this.staticProps[i];
      const dx = p.model[12] - this.camPos[0];
      const dz = p.model[14] - this.camPos[2];
      if (dx * dx + dz * dz < maxDrawDist * maxDrawDist) {
        this.drawables.push(p);
      }
    }
    for (let i = 0; i < this.creatures.length; i++) {
      const c = this.creatures[i];
      const dx = c.pos[0] - this.camPos[0];
      const dz = c.pos[2] - this.camPos[2];
      if (dx * dx + dz * dz < maxDrawDist * maxDrawDist) {
        this.drawables.push(c);
      }
    }
  }
}
