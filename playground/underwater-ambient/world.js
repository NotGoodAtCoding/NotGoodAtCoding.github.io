// 4-Biome PS2 Underwater World (Lush Textured Edition):
// - Closed Catmull-Rom 3D scenic path looping seamlessly through:
//     0. Coral Reef   (shallow turquoise, swim-through coral arches, towers, fans, anemones, fish, seahorses, turtles, octopuses, eels)
//     1. Kelp Forest  (dense emerald cathedral, swaying kelp, sea ferns, nautiluses, octopuses, kelp eels, rockfish, eagle rays)
//     2. Open Ocean   (vast sapphire drop-off, sargassum rafts, playful dolphins, manta rays, tuna baitballs, sharks, whales)
//     3. Deep Ocean   (abyssal trench arches, vents, tube worms, jellyfish clouds, lanternfish shoals, anglerfish, squid, glowing eels)
// - Real-time SceneTelemetry snapshot driving the procedural Ambient Jungle & Liquid DnB engine.

import {
  buildAnemoneMesh,
  buildAnglerfishMesh,
  buildBarrelSpongeMesh,
  buildBiolumCoralMesh,
  buildBrainCoralMesh,
  buildCoralArchMesh,
  buildCoralTowerMesh,
  buildDolphinMesh,
  buildEelMesh,
  buildJellyfishMesh,
  buildKelpStalkMesh,
  buildLanternfishMesh,
  buildMantaRayMesh,
  buildNautilusMesh,
  buildOctopusMesh,
  buildReefFishMesh,
  buildSargassumRaftMesh,
  buildSeaFanMesh,
  buildSeagrassClumpMesh,
  buildSeahorseMesh,
  buildSeaTurtleMesh,
  buildSharkMesh,
  buildShipwreckMesh,
  buildSquidMesh,
  buildStaghornCoralMesh,
  buildStarfishMesh,
  buildTableCoralMesh,
  buildTerrainMesh,
  buildTubeWormClusterMesh,
  buildTunaMesh,
  buildVentSpireMesh,
  buildWhaleMesh,
  buildWreckDebrisMesh,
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
import { TEX } from './textures.js';

// Sunken steel freighter resting on a dark basalt shoal between Open Ocean & Deep Trench
export const WRECK_SITE = {
  x: -115,
  z: -70,
  uApproach: 0.624,
  radius: 66,
};

export const BIOMES = [
  {
    id: 'reef',
    name: 'Coral Reef',
    uCenter: 0.125,
    musicHint: 'Ethereal sunlit pads, twinkly chimes & melodic jungle',
    accentColor: '#38d9c0',
    waterTop: [0.22, 0.78, 0.86],
    waterMid: [0.10, 0.54, 0.66],
    waterBot: [0.06, 0.32, 0.44],
    fogColor: [0.10, 0.52, 0.62],
    fogDensity: 0.0115,
    sunColor: [0.96, 0.98, 0.84],
    ambientColor: [0.28, 0.58, 0.66],
    causticStrength: 1.0,
    surfaceGlow: 0.95,
    godRayIntensity: 0.95,
    particleColor: [0.76, 0.96, 0.98],
    biolumColor: [0.40, 0.95, 0.85],
    biolumMix: 0.14,
  },
  {
    id: 'kelp',
    name: 'Kelp Forest',
    uCenter: 0.375,
    musicHint: 'Liquid rolling breaks, tuned jungle toms & ethereal shimmer',
    accentColor: '#34d399',
    waterTop: [0.12, 0.56, 0.46],
    waterMid: [0.06, 0.34, 0.30],
    waterBot: [0.03, 0.17, 0.18],
    fogColor: [0.06, 0.33, 0.29],
    fogDensity: 0.0155,
    sunColor: [0.68, 0.92, 0.72],
    ambientColor: [0.18, 0.44, 0.38],
    causticStrength: 0.64,
    surfaceGlow: 0.55,
    godRayIntensity: 0.75,
    particleColor: [0.58, 0.88, 0.72],
    biolumColor: [0.42, 0.95, 0.68],
    biolumMix: 0.24,
  },
  {
    id: 'open',
    name: 'Open Ocean',
    uCenter: 0.625,
    musicHint: 'Deep 808s, wavy pelagic sub-bass & atmospheric DnB',
    accentColor: '#3b82f6',
    waterTop: [0.08, 0.36, 0.72],
    waterMid: [0.04, 0.19, 0.44],
    waterBot: [0.01, 0.07, 0.20],
    fogColor: [0.04, 0.18, 0.42],
    fogDensity: 0.0110,
    sunColor: [0.64, 0.82, 0.98],
    ambientColor: [0.14, 0.28, 0.52],
    causticStrength: 0.24,
    surfaceGlow: 0.44,
    godRayIntensity: 0.50,
    particleColor: [0.60, 0.80, 0.98],
    biolumColor: [0.35, 0.78, 1.0],
    biolumMix: 0.30,
  },
  {
    id: 'deep',
    name: 'Deep Ocean',
    uCenter: 0.875,
    musicHint: 'Deep 808 drops, abyssal Reese bass & biolum twinkles',
    accentColor: '#818cf8',
    waterTop: [0.03, 0.06, 0.16],
    waterMid: [0.015, 0.03, 0.09],
    waterBot: [0.005, 0.01, 0.035],
    fogColor: [0.015, 0.032, 0.09],
    fogDensity: 0.0175,
    sunColor: [0.24, 0.36, 0.60],
    ambientColor: [0.08, 0.12, 0.24],
    causticStrength: 0.0,
    surfaceGlow: 0.04,
    godRayIntensity: 0.0,
    particleColor: [0.28, 0.42, 0.62],
    biolumColor: [0.38, 0.92, 1.0],
    biolumMix: 0.96,
  },
];

export const SPECIES_META = {
  shipwreck:   { label: 'Steel Wreck',  motif: 'Industrial Metal', color: '#f97316', radius: 62 },
  reefFish:    { label: 'Reef Fish',    motif: 'Twinkly Chimes',   color: '#fbbf24', radius: 34 },
  seahorse:    { label: 'Seahorses',    motif: 'Sparkle Synth',    color: '#fb923c', radius: 34 },
  seaTurtle:   { label: 'Sea Turtles',  motif: 'Warm Rhodes Pad',  color: '#34d399', radius: 42 },
  octopus:     { label: 'Octopuses',    motif: 'Rolling Toms',     color: '#f87171', radius: 40 },
  eel:         { label: 'Eels',         motif: 'Sinuous Acid Arp', color: '#a3e635', radius: 38 },
  kelpFish:    { label: 'Kelp Bass',    motif: 'Woody Perc',       color: '#2dd4bf', radius: 34 },
  nautilus:    { label: 'Nautiluses',   motif: 'Ethereal Shimmer', color: '#fcd34d', radius: 40 },
  dolphin:     { label: 'Dolphins',     motif: 'Deep 808 Pulse',   color: '#38bdf8', radius: 52 },
  baitball:    { label: 'Tuna School',  motif: 'Shimmer Break',    color: '#7dd3fc', radius: 44 },
  mantaRay:    { label: 'Manta Rays',   motif: 'Wavy Sub-Bass',    color: '#60a5fa', radius: 52 },
  shark:       { label: 'Sharks',       motif: 'Amen Chop Push',   color: '#93c5fd', radius: 54 },
  whale:       { label: 'Whales',       motif: 'Deep Vocal Drone', color: '#818cf8', radius: 86 },
  lanternfish: { label: 'Lanternfish',  motif: 'Biolum Twinkles',  color: '#67e8f9', radius: 38 },
  jellyfish:   { label: 'Jellyfish',    motif: 'Glass Bell Arp',   color: '#e879f9', radius: 44 },
  anglerfish:  { label: 'Anglerfish',   motif: 'Abyssal Reese',    color: '#22d3ee', radius: 46 },
  squid:       { label: 'Deep Squid',   motif: 'Dub Tape Chords',  color: '#f472b6', radius: 46 },
};

export function getBiomeWeightsXZ(x, z) {
  const rawAng = Math.atan2(z, x);
  const u = (((rawAng / (Math.PI * 2)) + 0.125) % 1 + 1) % 1;
  return getBiomeWeightsU(u);
}

export function getBiomeWeightsU(u) {
  const wrapped = ((u % 1) + 1) % 1;
  const raw = BIOMES.map((b) => {
    let d = Math.abs(wrapped - b.uCenter);
    if (d > 0.5) d = 1 - d;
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

  // Closer, sculpted seabed in Reef and Kelp for an intimate, immersive view
  const hReef = -14.8 + (n1 - 0.5) * 6.4 + (n2 - 0.5) * 2.2;
  const hKelp = -24.2 + (n1 - 0.5) * 7.8 + (n2 - 0.5) * 2.6;
  const hOpen = -60.0 + (n1 - 0.5) * 14.0;
  const hDeep = -53.0 + (n1 - 0.5) * 10.2 + (n2 - 0.5) * 4.4;

  let h = w.reef * hReef + w.kelp * hKelp + w.open * hOpen + w.deep * hDeep;

  // Framing outer canyon walls in Reef, Kelp, and Deep Ocean
  const wallFactor = smoothstep(112, 162, r) * (1 - w.open * 0.85);
  h += wallFactor * 14.5;

  const centerRise = (1 - smoothstep(18, 74, r)) * (1 - w.open * 0.7);
  h += centerRise * 9.5;

  // Raised dark basalt shoal supporting the sunken steel shipwreck cleanly in Open Ocean
  const wdx = x - WRECK_SITE.x;
  const wdz = z - WRECK_SITE.z;
  const wreckShoal = Math.exp(-(wdx * wdx + wdz * wdz) / (24.0 * 24.0));
  h = lerp(h, -36.2 + (n2 - 0.5) * 2.4, wreckShoal);

  return h;
}

export function terrainColorAt(x, y, z) {
  const w = getBiomeWeightsXZ(x, z);
  const n = fbm2D(x * 0.08, z * 0.08, 2);

  const cReef = [lerp(0.78, 0.90, n), lerp(0.74, 0.84, n), lerp(0.54, 0.66, n)];
  const cKelp = [lerp(0.18, 0.30, n), lerp(0.38, 0.52, n), lerp(0.30, 0.40, n)];
  const cOpen = [lerp(0.08, 0.15, n), lerp(0.18, 0.28, n), lerp(0.34, 0.48, n)];
  const cDeep = [lerp(0.10, 0.17, n), lerp(0.11, 0.18, n), lerp(0.20, 0.28, n)];

  return [
    w.reef * cReef[0] + w.kelp * cKelp[0] + w.open * cOpen[0] + w.deep * cDeep[0],
    w.reef * cReef[1] + w.kelp * cKelp[1] + w.open * cOpen[1] + w.deep * cDeep[1],
    w.reef * cReef[2] + w.kelp * cKelp[2] + w.open * cOpen[2] + w.deep * cDeep[2],
  ];
}

export function terrainTileAt(x, y, z) {
  const wdx = x - WRECK_SITE.x;
  const wdz = z - WRECK_SITE.z;
  if (wdx * wdx + wdz * wdz < 24 * 24) return TEX.BASALT;
  const w = getBiomeWeightsXZ(x, z);
  if (w.deep >= w.reef && w.deep >= w.kelp && w.deep >= w.open) return TEX.BASALT;
  if (w.kelp >= w.reef && w.kelp >= w.open) return TEX.KELP_ROCK;
  return TEX.SAND;
}

export function buildTourSpline() {
  // Lower, closer, more immersive altitude through Reef & Kelp coral gardens and arches!
  const pts = [
    // Reef entry -> Coral Reef heart -> Reef exit
    [76, -10.8, -72],
    [104, -8.8, -34],
    [108, -8.4, 8],
    [98, -9.8, 48],

    // Kelp Forest entry -> Kelp cathedral -> Kelp exit
    [70, -13.6, 82],
    [28, -15.6, 105],
    [-16, -16.2, 108],
    [-60, -18.0, 90],

    // Open Ocean drop-off -> Pelagic blue expanse
    [-92, -22.2, 52],
    [-108, -25.5, 8],
    [-106, -27.0, -36],
    [-86, -31.5, -74],

    // Deep Ocean trench descent -> Abyssal hydrothermal floor -> Canyon ascent
    [-50, -39.5, -98],
    [-8, -43.5, -108],
    [36, -40.0, -102],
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
    this.rng = createRng(2002);

    // Camera tour state — default speed is now 0.5x (what was previously the slow option!)
    this.pathU = 0.085;
    this.cruiseSpeed = 0.0085;
    this.speedMultiplier = 0.5;
    this.paused = false;
    this.lookYawOffset = 0;
    this.lookPitchOffset = -0.06;
    this.camPos = this.spline.eval(this.pathU);
    this.camForward = this.spline.tangent(this.pathU);

    this.meshes = this._buildMeshes();
    this.staticProps = this._buildStaticProps();
    this.godRays = this._buildGodRays();
    this.creatures = this._spawnCreatures();

    this.drawables = [];
    this.telemetry = {
      pathU: this.pathU,
      depthMeters: 18,
      biomeWeights: getBiomeWeightsU(this.pathU),
      dominantBiome: BIOMES[0],
      nearbySpecies: {},
    };
    this.update(0, 0);
  }

  _buildMeshes() {
    const up = (m) => this.renderer.uploadMesh(m);
    return {
      terrain: up(buildTerrainMesh(340, 88, terrainHeightAt, terrainColorAt, terrainTileAt)),

      // Grand Coral & Biome Structures
      archReef: up(buildCoralArchMesh([0.76, 0.70, 0.54], [0.96, 0.44, 0.52], TEX.CORAL_POLYP)),
      archKelp: up(buildCoralArchMesh([0.24, 0.42, 0.34], [0.32, 0.66, 0.42], TEX.KELP_ROCK)),
      archDeep: up(buildCoralArchMesh([0.14, 0.15, 0.22], [0.34, 0.88, 0.96], TEX.BASALT)),
      towerCoralA: up(buildCoralTowerMesh([0.74, 0.68, 0.54], [0.96, 0.48, 0.38])),
      towerCoralB: up(buildCoralTowerMesh([0.66, 0.66, 0.58], [0.34, 0.84, 0.76])),
      towerOcean: up(buildCoralTowerMesh([0.16, 0.26, 0.44], [0.28, 0.44, 0.66])),
      shipwreck: up(buildShipwreckMesh()),
      wreckDebris: up(buildWreckDebrisMesh()),

      // Lush Corals, Sponges, Fans, Anemones, Seagrass, Kelp, Vents
      coralPink: up(buildStaghornCoralMesh([0.96, 0.42, 0.58], 11)),
      coralOrange: up(buildStaghornCoralMesh([0.98, 0.56, 0.24], 23)),
      coralGold: up(buildStaghornCoralMesh([0.95, 0.82, 0.26], 37)),
      coralViolet: up(buildStaghornCoralMesh([0.76, 0.42, 0.88], 53)),
      coralTable: up(buildTableCoralMesh([0.90, 0.48, 0.66])),
      coralTableMint: up(buildTableCoralMesh([0.32, 0.86, 0.72])),
      coralBrain: up(buildBrainCoralMesh([0.84, 0.76, 0.44])),
      spongeAmber: up(buildBarrelSpongeMesh([0.92, 0.62, 0.24])),
      spongeMagenta: up(buildBarrelSpongeMesh([0.84, 0.34, 0.62])),
      seaFanRed: up(buildSeaFanMesh([0.96, 0.36, 0.42])),
      seaFanGold: up(buildSeaFanMesh([0.96, 0.78, 0.28])),
      seaFanTeal: up(buildSeaFanMesh([0.28, 0.78, 0.64])),
      anemoneReef: up(buildAnemoneMesh([0.74, 0.32, 0.48], [0.98, 0.64, 0.78], 0.14)),
      anemoneMint: up(buildAnemoneMesh([0.26, 0.56, 0.48], [0.46, 0.96, 0.78], 0.18)),
      anemoneDeep: up(buildAnemoneMesh([0.16, 0.16, 0.32], [0.42, 0.94, 1.0], 0.92)),
      seagrass: up(buildSeagrassClumpMesh()),
      starfishOrange: up(buildStarfishMesh([0.98, 0.46, 0.20])),
      starfishBlue: up(buildStarfishMesh([0.24, 0.64, 0.96])),
      kelp: up(buildKelpStalkMesh()),
      sargassum: up(buildSargassumRaftMesh()),
      vent: up(buildVentSpireMesh()),
      tubeWorms: up(buildTubeWormClusterMesh()),
      biolumCyan: up(buildBiolumCoralMesh([0.28, 0.96, 1.0])),
      biolumViolet: up(buildBiolumCoralMesh([0.86, 0.42, 1.0])),

      // Creatures (14 distinct species!)
      fishYellow: up(buildReefFishMesh([0.98, 0.82, 0.18], [0.98, 0.94, 0.55], [0.18, 0.20, 0.26])),
      fishCyan: up(buildReefFishMesh([0.20, 0.74, 0.98], [0.98, 0.86, 0.24], [0.12, 0.28, 0.58])),
      fishCoral: up(buildReefFishMesh([0.98, 0.44, 0.24], [0.98, 0.95, 0.88], [0.98, 0.95, 0.88])),
      fishKelp: up(buildReefFishMesh([0.30, 0.66, 0.48], [0.54, 0.86, 0.56], [0.14, 0.30, 0.24])),
      seahorseGold: up(buildSeahorseMesh([0.98, 0.74, 0.22])),
      seahorseCoral: up(buildSeahorseMesh([0.96, 0.46, 0.38])),
      octoReef: up(buildOctopusMesh([0.90, 0.36, 0.26], [0.96, 0.68, 0.56], 0.0)),
      octoKelp: up(buildOctopusMesh([0.28, 0.64, 0.52], [0.58, 0.86, 0.70], 0.0)),
      octoDeep: up(buildOctopusMesh([0.52, 0.24, 0.82], [0.40, 0.96, 1.0], 0.82)),
      nautilus: up(buildNautilusMesh()),
      dolphin: up(buildDolphinMesh()),
      tuna: up(buildTunaMesh()),
      eelReef: up(buildEelMesh([0.52, 0.76, 0.26], [0.84, 0.92, 0.34], [0.22, 0.38, 0.14], 0.0)),
      eelKelp: up(buildEelMesh([0.24, 0.56, 0.38], [0.45, 0.82, 0.52], [0.14, 0.30, 0.22], 0.0)),
      eelAbyss: up(buildEelMesh([0.12, 0.12, 0.24], [0.30, 0.94, 0.98], [0.32, 0.96, 1.0], 0.95)),
      turtle: up(buildSeaTurtleMesh()),
      manta: up(buildMantaRayMesh([0.16, 0.28, 0.48], [0.84, 0.90, 0.96])),
      eagleRay: up(buildMantaRayMesh([0.18, 0.40, 0.38], [0.78, 0.88, 0.82])),
      shark: up(buildSharkMesh()),
      whale: up(buildWhaleMesh()),
      lanternCyan: up(buildLanternfishMesh([0.36, 0.96, 1.0])),
      lanternGold: up(buildLanternfishMesh([0.98, 0.86, 0.34])),
      jellyCyan: up(buildJellyfishMesh([0.26, 0.76, 0.96], [0.42, 0.98, 1.0])),
      jellyMagenta: up(buildJellyfishMesh([0.74, 0.32, 0.92], [1.0, 0.46, 0.88])),
      angler: up(buildAnglerfishMesh()),
      squid: up(buildSquidMesh([0.36, 0.16, 0.46], [1.0, 0.48, 0.78])),
    };
  }

  _buildStaticProps() {
    const props = [];
    const rng = this.rng;

    // Terrain heightfield
    props.push({
      mesh: this.meshes.terrain,
      model: mat4Identity(),
      animMode: 0,
      cull: true,
    });

    const placeAlongBiome = (u0, u1, count, minLat, maxLat, fn) => {
      for (let i = 0; i < count; i++) {
        const u = lerp(u0, u1, (i + rng() * 0.85) / count);
        const center = this.spline.eval(u);
        const tan = this.spline.tangent(u);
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

    // Helper: place grand natural archways straddling directly over the camera spline!
    const placeArchOverPath = (u, mesh, scale = [1.1, 1.05, 1.1]) => {
      const p = this.spline.eval(u);
      const tan = this.spline.tangent(u);
      const floorY = terrainHeightAt(p[0], p[2]);
      // Arch spans along local X, so align local Z with path tangent!
      const yaw = Math.atan2(tan[0], tan[2]);
      props.push({
        mesh,
        model: mat4TRS([p[0], floorY - 0.8, p[2]], yaw, scale),
        animMode: 0,
        cull: true,
      });
    };

    // ---- 1. CORAL REEF: Lush Coral Gardens, Archways, Pillar Towers, Fans, Sponges, Anemones, Seagrass ----
    placeArchOverPath(0.065, this.meshes.archReef, [1.08, 1.05, 1.1]);
    placeArchOverPath(0.145, this.meshes.archReef, [1.22, 1.12, 1.15]);
    placeArchOverPath(0.215, this.meshes.archReef, [1.05, 1.02, 1.08]);

    // Sculpted Coral Pillar Towers framing both sides closely
    placeAlongBiome(0.01, 0.25, 22, 6.2, 24.0, (x, y, z, _, i) => {
      const sc = lerp(0.85, 1.55, rng());
      props.push({
        mesh: i % 2 === 0 ? this.meshes.towerCoralA : this.meshes.towerCoralB,
        model: mat4TRS([x, y - 0.5, z], rng() * Math.PI * 2, [sc, sc * lerp(0.9, 1.35, rng()), sc]),
        animMode: 0,
        cull: true,
      });
    });

    // Dense coral beds right up close to the camera corridor!
    const reefCorals = [
      this.meshes.coralPink,
      this.meshes.coralOrange,
      this.meshes.coralGold,
      this.meshes.coralViolet,
      this.meshes.coralTable,
      this.meshes.coralTableMint,
      this.meshes.coralBrain,
    ];
    placeAlongBiome(0.005, 0.255, 108, 2.8, 30.0, (x, y, z) => {
      const mesh = reefCorals[Math.floor(rng() * reefCorals.length)];
      const sc = lerp(0.95, 2.45, rng());
      props.push({
        mesh,
        model: mat4TRS([x, y - 0.55, z], rng() * Math.PI * 2, [sc, sc * lerp(0.85, 1.28, rng()), sc]),
        animMode: 0,
        cull: true,
      });
    });

    // Barrel sponges & sea fans & swaying anemones & starfish & seagrass carpet!
    placeAlongBiome(0.01, 0.25, 36, 3.0, 22.0, (x, y, z, _, i) => {
      const sc = lerp(0.8, 1.65, rng());
      props.push({
        mesh: i % 2 === 0 ? this.meshes.spongeAmber : this.meshes.spongeMagenta,
        model: mat4TRS([x, y - 0.35, z], rng() * Math.PI * 2, [sc, sc, sc]),
        animMode: 0,
        cull: true,
      });
    });

    const reefFans = [this.meshes.seaFanRed, this.meshes.seaFanGold, this.meshes.seaFanTeal];
    placeAlongBiome(0.01, 0.25, 42, 2.5, 20.0, (x, y, z, _, i) => {
      const sc = lerp(0.9, 1.85, rng());
      props.push({
        mesh: reefFans[i % reefFans.length],
        model: mat4TRS([x, y - 0.25, z], rng() * Math.PI * 2, [sc, sc, sc]),
        animMode: 5,
        cull: false,
      });
    });

    placeAlongBiome(0.01, 0.25, 40, 2.2, 18.0, (x, y, z, _, i) => {
      const sc = lerp(0.75, 1.45, rng());
      props.push({
        mesh: i % 2 === 0 ? this.meshes.anemoneReef : this.meshes.anemoneMint,
        model: mat4TRS([x, y - 0.2, z], rng() * Math.PI * 2, [sc, sc, sc]),
        animMode: 5,
        cull: true,
      });
    });

    placeAlongBiome(0.005, 0.255, 76, 1.0, 24.0, (x, y, z) => {
      const sc = lerp(0.85, 1.75, rng());
      props.push({
        mesh: this.meshes.seagrass,
        model: mat4TRS([x, y - 0.15, z], rng() * Math.PI * 2, [sc, sc * lerp(0.85, 1.35, rng()), sc]),
        animMode: 5,
        cull: false,
      });
    });

    placeAlongBiome(0.02, 0.24, 24, 1.2, 14.0, (x, y, z, _, i) => {
      const sc = lerp(0.65, 1.25, rng());
      props.push({
        mesh: i % 2 === 0 ? this.meshes.starfishOrange : this.meshes.starfishBlue,
        model: mat4TRS([x, y + 0.05, z], rng() * Math.PI * 2, [sc, sc, sc]),
        animMode: 0,
        cull: false,
      });
    });

    // ---- 2. KELP FOREST: Towering Dense Emerald Cathedral + Rock Arches + Understory ----
    placeArchOverPath(0.33, this.meshes.archKelp, [1.35, 1.35, 1.3]);
    placeArchOverPath(0.44, this.meshes.archKelp, [1.45, 1.4, 1.35]);

    placeAlongBiome(0.24, 0.51, 155, 4.4, 28.0, (x, y, z) => {
      const scXZ = lerp(0.95, 1.55, rng());
      const scY = lerp(1.0, 1.85, rng());
      props.push({
        mesh: this.meshes.kelp,
        model: mat4TRS([x, y - 0.4, z], rng() * Math.PI * 2, [scXZ, scY, scXZ]),
        animMode: 5,
        cull: false,
      });
    });

    placeAlongBiome(0.25, 0.50, 62, 1.5, 22.0, (x, y, z) => {
      const sc = lerp(1.1, 2.0, rng());
      props.push({
        mesh: this.meshes.seagrass,
        model: mat4TRS([x, y - 0.2, z], rng() * Math.PI * 2, [sc, sc * 1.2, sc]),
        animMode: 5,
        cull: false,
      });
    });

    placeAlongBiome(0.26, 0.49, 28, 3.2, 20.0, (x, y, z, _, i) => {
      const sc = lerp(1.0, 1.8, rng());
      props.push({
        mesh: i % 2 === 0 ? this.meshes.seaFanTeal : this.meshes.anemoneMint,
        model: mat4TRS([x, y - 0.25, z], rng() * Math.PI * 2, [sc, sc, sc]),
        animMode: 5,
        cull: false,
      });
    });

    // ---- 3. OPEN OCEAN: Floating Sargassum Canopies & Rising Seamount Pillars ----
    for (let i = 0; i < 14; i++) {
      const u = lerp(0.51, 0.74, (i + 0.3) / 14);
      const center = this.spline.eval(u);
      const x = center[0] + lerp(-22, 22, rng());
      const z = center[2] + lerp(-22, 22, rng());
      const y = center[1] + lerp(7.5, 15.0, rng());
      const sc = lerp(1.1, 2.1, rng());
      props.push({
        mesh: this.meshes.sargassum,
        model: mat4TRS([x, y, z], rng() * Math.PI * 2, [sc, sc, sc]),
        animMode: 5,
        cull: false,
      });
    }

    placeAlongBiome(0.52, 0.74, 12, 16.0, 42.0, (x, y, z) => {
      const sc = lerp(2.2, 3.8, rng());
      props.push({
        mesh: this.meshes.towerOcean,
        model: mat4TRS([x, y - 1.5, z], rng() * Math.PI * 2, [sc, sc * 1.6, sc]),
        animMode: 0,
        cull: true,
      });
    });

    // ---- 3B. SUNKEN STEEL SHIPWRECK LANDMARK (tilted freighter + scattered containers on shoal) ----
    const wreckFloor = terrainHeightAt(WRECK_SITE.x, WRECK_SITE.z);
    this.wreckPos = [WRECK_SITE.x, wreckFloor + 3.2, WRECK_SITE.z];
    // Orient tilted freighter dramatically across the camera's starboard view (bow pointing slightly up & toward camera!)
    const wreckFwd = v3Norm([0.48, 0.16, 0.86]);
    props.push({
      mesh: this.meshes.shipwreck,
      model: mat4FromBasis([WRECK_SITE.x, wreckFloor + 2.2, WRECK_SITE.z], wreckFwd, [1.22, 1.22, 1.22], 0.26),
      animMode: 0,
      cull: false,
    });

    // Scattered rusted steel containers & girders resting around the hull
    const debrisOffsets = [
      [11.5, 9.0, 0.4],
      [-10.5, 7.5, 1.8],
      [8.5, -12.0, -0.7],
      [-9.0, -10.5, 2.4],
    ];
    for (const [dx, dz, yaw] of debrisOffsets) {
      const rx = WRECK_SITE.x + dx;
      const rz = WRECK_SITE.z + dz;
      const ry = terrainHeightAt(rx, rz);
      props.push({
        mesh: this.meshes.wreckDebris,
        model: mat4TRS([rx, ry - 0.15, rz], yaw, [1.15, 1.15, 1.15]),
        animMode: 0,
        cull: true,
      });
    }
    // A few swaying kelp fronds & sea fans clinging to the shoal around the wreck
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const fx = WRECK_SITE.x + Math.cos(a) * lerp(9, 17, rng());
      const fz = WRECK_SITE.z + Math.sin(a) * lerp(9, 17, rng());
      const fy = terrainHeightAt(fx, fz);
      props.push({
        mesh: i % 2 === 0 ? this.meshes.seaFanTeal : this.meshes.kelp,
        model: mat4TRS([fx, fy - 0.25, fz], a, [1.0, i % 2 === 0 ? 1.4 : 0.72, 1.0]),
        animMode: 5,
        cull: false,
      });
    }

    // ---- 4. DEEP OCEAN: Basalt Arches, Hydrothermal Vents, Tube Worms & Biolum Meadows ----
    placeArchOverPath(0.81, this.meshes.archDeep, [1.55, 1.5, 1.4]);
    placeArchOverPath(0.89, this.meshes.archDeep, [1.65, 1.6, 1.5]);

    placeAlongBiome(0.75, 0.96, 26, 7.2, 30.0, (x, y, z) => {
      const sc = lerp(1.15, 2.35, rng());
      props.push({
        mesh: this.meshes.vent,
        model: mat4TRS([x, y - 0.4, z], rng() * Math.PI * 2, [sc, sc * lerp(0.95, 1.6, rng()), sc]),
        animMode: 0,
        cull: true,
      });
    });

    placeAlongBiome(0.75, 0.96, 44, 4.0, 26.0, (x, y, z) => {
      const sc = lerp(0.95, 1.85, rng());
      props.push({
        mesh: this.meshes.tubeWorms,
        model: mat4TRS([x, y - 0.25, z], rng() * Math.PI * 2, [sc, sc, sc]),
        animMode: 5,
        cull: true,
      });
    });

    placeAlongBiome(0.74, 0.97, 68, 3.8, 28.0, (x, y, z, _, i) => {
      const sc = lerp(0.95, 2.1, rng());
      props.push({
        mesh: i % 2 === 0 ? this.meshes.biolumCyan : this.meshes.biolumViolet,
        model: mat4TRS([x, y - 0.2, z], rng() * Math.PI * 2, [sc, sc, sc]),
        animMode: 5,
        cull: true,
      });
    });

    placeAlongBiome(0.76, 0.96, 32, 3.2, 22.0, (x, y, z) => {
      const sc = lerp(0.9, 1.65, rng());
      props.push({
        mesh: this.meshes.anemoneDeep,
        model: mat4TRS([x, y - 0.2, z], rng() * Math.PI * 2, [sc, sc, sc]),
        animMode: 5,
        cull: true,
      });
    });

    return props;
  }

  _buildGodRays() {
    const rays = [];
    const rng = this.rng;
    for (let i = 0; i < 32; i++) {
      const u = lerp(0.01, 0.73, i / 32);
      const p = this.spline.eval(u);
      const x = p[0] + lerp(-20, 20, rng());
      const z = p[2] + lerp(-20, 20, rng());
      const w = lerp(3.4, 7.2, rng());
      const h = lerp(24, 40, rng());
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
    // 6 lively close-up schools of tropical reef fish (72 fish!)
    const schoolCenters = [0.03, 0.07, 0.11, 0.15, 0.19, 0.23];
    const fishMeshes = [this.meshes.fishYellow, this.meshes.fishCyan, this.meshes.fishCoral];
    schoolCenters.forEach((uC, si) => {
      const base = this.spline.eval(uC);
      const mesh = fishMeshes[si % fishMeshes.length];
      for (let i = 0; i < 12; i++) {
        const sc = lerp(0.55, 0.98, rng());
        addOrbitCreature({
          species: 'reefFish',
          mesh,
          anchor: [
            base[0] + lerp(-8, 8, rng()),
            base[1] + lerp(-3.2, 2.2, rng()),
            base[2] + lerp(-8, 8, rng()),
          ],
          orbitRx: lerp(4.2, 10.5, rng()),
          orbitRz: lerp(4.2, 10.5, rng()),
          orbitSpeed: lerp(0.40, 0.72, rng()) * (si % 2 === 0 ? 1 : -1),
          bobAmp: lerp(0.45, 1.1, rng()),
          bobFreq: lerp(0.9, 1.5, rng()),
          scale: [sc, sc, sc],
          animMode: 1,
          animFreq: lerp(7.5, 11.0, rng()),
          animAmp: 0.24,
        });
      }
    });

    // 10 Bobbing Reef Seahorses (NEW!)
    for (let i = 0; i < 10; i++) {
      const base = this.spline.eval(lerp(0.03, 0.24, i / 9.5));
      const sc = lerp(0.65, 1.05, rng());
      addOrbitCreature({
        species: 'seahorse',
        mesh: i % 2 === 0 ? this.meshes.seahorseGold : this.meshes.seahorseCoral,
        anchor: [base[0] + lerp(-8, 8, rng()), base[1] + lerp(-3.2, 0.8, rng()), base[2] + lerp(-8, 8, rng())],
        orbitRx: lerp(1.6, 4.2, rng()),
        orbitRz: lerp(1.6, 4.2, rng()),
        orbitSpeed: lerp(0.14, 0.26, rng()) * (i % 2 === 0 ? 1 : -1),
        bobAmp: lerp(0.6, 1.2, rng()),
        bobFreq: lerp(1.1, 1.7, rng()),
        scale: [sc, sc, sc],
        animMode: 1,
        animFreq: 9.0,
        animAmp: 0.14,
        upright: true,
      });
    }

    // 6 Graceful Sea Turtles gliding right over the coral gardens
    for (let i = 0; i < 6; i++) {
      const base = this.spline.eval(lerp(0.03, 0.23, i / 5.4));
      const sc = lerp(1.05, 1.5, rng());
      addOrbitCreature({
        species: 'seaTurtle',
        mesh: this.meshes.turtle,
        anchor: [base[0] + lerp(-8, 8, rng()), base[1] + lerp(-1.5, 2.2, rng()), base[2] + lerp(-8, 8, rng())],
        orbitRx: lerp(9, 16, rng()),
        orbitRz: lerp(9, 15, rng()),
        orbitSpeed: lerp(0.15, 0.23, rng()) * (i % 2 === 0 ? 1 : -1),
        bobAmp: 0.9,
        bobFreq: 0.45,
        scale: [sc, sc, sc],
        animMode: 2,
        animFreq: 2.3,
        animAmp: 0.44,
      });
    }

    // 6 Playful Reef Octopuses (NEW!)
    for (let i = 0; i < 6; i++) {
      const base = this.spline.eval(lerp(0.04, 0.23, i / 5.4));
      const ox = base[0] + lerp(-9, 9, rng());
      const oz = base[2] + lerp(-9, 9, rng());
      const oy = terrainHeightAt(ox, oz) + lerp(2.0, 4.4, rng());
      const sc = lerp(0.85, 1.3, rng());
      addOrbitCreature({
        species: 'octopus',
        mesh: this.meshes.octoReef,
        anchor: [ox, oy, oz],
        orbitRx: lerp(4.5, 9.5, rng()),
        orbitRz: lerp(4.5, 9.5, rng()),
        orbitSpeed: lerp(0.18, 0.30, rng()) * (i % 2 === 0 ? 1 : -1),
        bobAmp: 1.0,
        bobFreq: 0.75,
        scale: [sc, sc, sc],
        animMode: 4,
        animFreq: 2.6,
        animAmp: 0.26,
        upright: true,
      });
    }

    // 7 Reef Moray Eels
    for (let i = 0; i < 7; i++) {
      const base = this.spline.eval(lerp(0.02, 0.24, i / 6.5));
      const ex = base[0] + lerp(-10, 10, rng());
      const ez = base[2] + lerp(-10, 10, rng());
      const ey = terrainHeightAt(ex, ez) + lerp(1.5, 3.6, rng());
      const sc = lerp(0.85, 1.28, rng());
      addOrbitCreature({
        species: 'eel',
        mesh: this.meshes.eelReef,
        anchor: [ex, ey, ez],
        orbitRx: lerp(6, 11, rng()),
        orbitRz: lerp(6, 11, rng()),
        orbitSpeed: lerp(0.24, 0.36, rng()) * (i % 2 === 0 ? 1 : -1),
        bobAmp: 0.65,
        bobFreq: 0.7,
        scale: [sc, sc, sc],
        animMode: 1,
        animFreq: 4.8,
        animAmp: 0.52,
      });
    }

    // ---- BIOME 1: KELP FOREST ----
    // 10 Sinuous Kelp Eels
    for (let i = 0; i < 10; i++) {
      const base = this.spline.eval(lerp(0.26, 0.49, i / 9.5));
      const sc = lerp(0.95, 1.45, rng());
      addOrbitCreature({
        species: 'eel',
        mesh: this.meshes.eelKelp,
        anchor: [base[0] + lerp(-9, 9, rng()), base[1] + lerp(-4.0, 2.5, rng()), base[2] + lerp(-9, 9, rng())],
        orbitRx: lerp(7, 13, rng()),
        orbitRz: lerp(7, 13, rng()),
        orbitSpeed: lerp(0.22, 0.34, rng()) * (i % 2 === 0 ? 1 : -1),
        bobAmp: 1.6,
        bobFreq: 0.55,
        scale: [sc, sc, sc],
        animMode: 1,
        animFreq: 4.4,
        animAmp: 0.58,
      });
    }

    // 36 Kelp Bass hovering through the emerald stalks
    for (let i = 0; i < 36; i++) {
      const base = this.spline.eval(lerp(0.25, 0.50, rng()));
      const sc = lerp(0.65, 1.05, rng());
      addOrbitCreature({
        species: 'kelpFish',
        mesh: this.meshes.fishKelp,
        anchor: [base[0] + lerp(-11, 11, rng()), base[1] + lerp(-4.5, 4.0, rng()), base[2] + lerp(-11, 11, rng())],
        orbitRx: lerp(4.5, 10.5, rng()),
        orbitRz: lerp(4.5, 10.5, rng()),
        orbitSpeed: lerp(0.32, 0.56, rng()) * (i % 2 === 0 ? 1 : -1),
        bobAmp: 0.85,
        bobFreq: 0.95,
        scale: [sc, sc, sc],
        animMode: 1,
        animFreq: 7.5,
        animAmp: 0.25,
      });
    }

    // 7 Chambered Nautiluses (NEW!) bobbing gracefully in the Kelp Forest
    for (let i = 0; i < 7; i++) {
      const base = this.spline.eval(lerp(0.27, 0.48, i / 6.4));
      const sc = lerp(0.85, 1.35, rng());
      addOrbitCreature({
        species: 'nautilus',
        mesh: this.meshes.nautilus,
        anchor: [base[0] + lerp(-9, 9, rng()), base[1] + lerp(-2.5, 2.5, rng()), base[2] + lerp(-9, 9, rng())],
        orbitRx: lerp(4.5, 9.0, rng()),
        orbitRz: lerp(4.5, 9.0, rng()),
        orbitSpeed: lerp(0.14, 0.24, rng()) * (i % 2 === 0 ? 1 : -1),
        bobAmp: 1.1,
        bobFreq: 0.65,
        scale: [sc, sc, sc],
        animMode: 4,
        animFreq: 2.8,
        animAmp: 0.16,
      });
    }

    // 5 Kelp Octopuses & 6 Kelp Seahorses
    for (let i = 0; i < 5; i++) {
      const base = this.spline.eval(lerp(0.28, 0.48, i / 4.4));
      const sc = lerp(0.95, 1.4, rng());
      addOrbitCreature({
        species: 'octopus',
        mesh: this.meshes.octoKelp,
        anchor: [base[0] + lerp(-9, 9, rng()), base[1] + lerp(-4.0, 1.0, rng()), base[2] + lerp(-9, 9, rng())],
        orbitRx: lerp(5.5, 10.5, rng()),
        orbitRz: lerp(5.5, 10.5, rng()),
        orbitSpeed: lerp(0.18, 0.28, rng()),
        bobAmp: 1.2,
        bobFreq: 0.7,
        scale: [sc, sc, sc],
        animMode: 4,
        animFreq: 2.5,
        animAmp: 0.25,
        upright: true,
      });
    }

    for (let i = 0; i < 6; i++) {
      const base = this.spline.eval(lerp(0.27, 0.48, i / 5.4));
      const sc = lerp(0.75, 1.15, rng());
      addOrbitCreature({
        species: 'seahorse',
        mesh: this.meshes.seahorseGold,
        anchor: [base[0] + lerp(-8, 8, rng()), base[1] + lerp(-3.0, 1.8, rng()), base[2] + lerp(-8, 8, rng())],
        orbitRx: lerp(2.0, 5.0, rng()),
        orbitRz: lerp(2.0, 5.0, rng()),
        orbitSpeed: lerp(0.14, 0.22, rng()),
        bobAmp: 0.9,
        bobFreq: 1.2,
        scale: [sc, sc, sc],
        animMode: 1,
        animFreq: 9.0,
        animAmp: 0.14,
        upright: true,
      });
    }

    // 5 Spotted Eagle Rays gliding between kelp pillars
    for (let i = 0; i < 5; i++) {
      const base = this.spline.eval(lerp(0.29, 0.48, i / 4.4));
      const sc = lerp(0.95, 1.35, rng());
      addOrbitCreature({
        species: 'mantaRay',
        mesh: this.meshes.eagleRay,
        anchor: [base[0] + lerp(-8, 8, rng()), base[1] + lerp(-1.5, 3.0, rng()), base[2] + lerp(-8, 8, rng())],
        orbitRx: lerp(12, 20, rng()),
        orbitRz: lerp(12, 20, rng()),
        orbitSpeed: lerp(0.18, 0.25, rng()) * (i % 2 === 0 ? 1 : -1),
        bobAmp: 1.4,
        bobFreq: 0.42,
        scale: [sc, sc, sc],
        animMode: 2,
        animFreq: 2.1,
        animAmp: 0.65,
      });
    }

    // ---- BIOME 2: OPEN OCEAN ----
    // 8 Playful Dolphins (NEW!) in two gliding pods sweeping right past the camera
    const podCenters = [0.55, 0.66];
    podCenters.forEach((uP, pi) => {
      const base = this.spline.eval(uP);
      for (let i = 0; i < 4; i++) {
        const sc = lerp(0.95, 1.25, rng());
        addOrbitCreature({
          species: 'dolphin',
          mesh: this.meshes.dolphin,
          anchor: [
            base[0] + lerp(-8, 8, rng()),
            base[1] + lerp(-2.5, 4.5, rng()),
            base[2] + lerp(-8, 8, rng()),
          ],
          orbitRx: lerp(12, 20, rng()),
          orbitRz: lerp(12, 20, rng()),
          orbitSpeed: lerp(0.32, 0.42, rng()) * (pi === 0 ? 1 : -1),
          phase: i * 0.45 + pi * 2.0,
          bobAmp: lerp(1.8, 3.0, rng()),
          bobFreq: lerp(0.65, 0.85, rng()),
          scale: [sc, sc, sc],
          animMode: 3,
          animFreq: 4.2,
          animAmp: 0.42,
        });
      }
    });

    // 8 Giant Pelagic Manta Rays
    for (let i = 0; i < 8; i++) {
      const base = this.spline.eval(lerp(0.51, 0.74, i / 7.4));
      const sc = lerp(1.3, 1.95, rng());
      addOrbitCreature({
        species: 'mantaRay',
        mesh: this.meshes.manta,
        anchor: [base[0] + lerp(-12, 12, rng()), base[1] + lerp(-4, 5, rng()), base[2] + lerp(-12, 12, rng())],
        orbitRx: lerp(14, 24, rng()),
        orbitRz: lerp(14, 24, rng()),
        orbitSpeed: lerp(0.15, 0.23, rng()) * (i % 2 === 0 ? 1 : -1),
        bobAmp: 2.0,
        bobFreq: 0.35,
        scale: [sc, sc, sc],
        animMode: 2,
        animFreq: 1.85,
        animAmp: 0.78,
      });
    }

    // Two swirling Silver Tuna Baitballs (48 fish!)
    for (const uB of [0.59, 0.69]) {
      const baitBase = this.spline.eval(uB);
      for (let i = 0; i < 24; i++) {
        const sc = lerp(0.75, 1.08, rng());
        const ringR = lerp(5.0, 12.5, rng());
        addOrbitCreature({
          species: 'baitball',
          mesh: this.meshes.tuna,
          anchor: [baitBase[0] + 4, baitBase[1] + lerp(-4.5, 4.5, rng()), baitBase[2] - 3],
          orbitRx: ringR,
          orbitRz: ringR * lerp(0.85, 1.15, rng()),
          orbitSpeed: lerp(0.65, 0.92, rng()),
          bobAmp: 1.4,
          bobFreq: 0.8,
          scale: [sc, sc, sc],
          animMode: 1,
          animFreq: 10.5,
          animAmp: 0.22,
        });
      }
    }

    // 6 Sleek Pelagic Sharks
    for (let i = 0; i < 6; i++) {
      const base = this.spline.eval(lerp(0.53, 0.73, i / 5.4));
      const sc = lerp(1.15, 1.55, rng());
      addOrbitCreature({
        species: 'shark',
        mesh: this.meshes.shark,
        anchor: [base[0] + lerp(-12, 12, rng()), base[1] + lerp(-5, 3, rng()), base[2] + lerp(-12, 12, rng())],
        orbitRx: lerp(15, 26, rng()),
        orbitRz: lerp(15, 26, rng()),
        orbitSpeed: lerp(0.22, 0.30, rng()) * (i % 2 === 0 ? 1 : -1),
        bobAmp: 1.2,
        bobFreq: 0.32,
        scale: [sc, sc, sc],
        animMode: 1,
        animFreq: 3.4,
        animAmp: 0.38,
      });
    }

    // 3 Majestic Humpback Whales
    for (let i = 0; i < 3; i++) {
      const base = this.spline.eval(lerp(0.56, 0.71, i / 2));
      const sc = lerp(1.5, 1.95, i / 2);
      addOrbitCreature({
        species: 'whale',
        mesh: this.meshes.whale,
        anchor: [base[0] + (i % 2 === 0 ? -16 : 18), base[1] + (i === 1 ? 5 : -6), base[2] + (i === 0 ? -10 : 12)],
        orbitRx: 30,
        orbitRz: 26,
        orbitSpeed: 0.08 * (i % 2 === 0 ? 1 : -1),
        bobAmp: 2.4,
        bobFreq: 0.22,
        scale: [sc, sc, sc],
        animMode: 3,
        animFreq: 1.15,
        animAmp: 0.95,
      });
    }

    // ---- BIOME 3: DEEP OCEAN / ABYSSAL TRENCH ----
    // 22 Pulsing Bioluminescent Jellyfish clouds right around the camera corridor
    for (let i = 0; i < 22; i++) {
      const base = this.spline.eval(lerp(0.75, 0.97, i / 21.5));
      const sc = lerp(0.85, 1.85, rng());
      addOrbitCreature({
        species: 'jellyfish',
        mesh: i % 2 === 0 ? this.meshes.jellyCyan : this.meshes.jellyMagenta,
        anchor: [base[0] + lerp(-13, 13, rng()), base[1] + lerp(-4.5, 5.5, rng()), base[2] + lerp(-13, 13, rng())],
        orbitRx: lerp(2.5, 8.0, rng()),
        orbitRz: lerp(2.5, 8.0, rng()),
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

    // 42 Darting Neon Lanternfish (NEW!) in 3 glowing deep-sea shoals!
    const lanternCenters = [0.79, 0.86, 0.93];
    lanternCenters.forEach((uL, li) => {
      const base = this.spline.eval(uL);
      const mesh = li % 2 === 0 ? this.meshes.lanternCyan : this.meshes.lanternGold;
      for (let i = 0; i < 14; i++) {
        const sc = lerp(0.65, 1.05, rng());
        addOrbitCreature({
          species: 'lanternfish',
          mesh,
          anchor: [base[0] + lerp(-8, 8, rng()), base[1] + lerp(-3.5, 3.5, rng()), base[2] + lerp(-8, 8, rng())],
          orbitRx: lerp(5.0, 11.5, rng()),
          orbitRz: lerp(5.0, 11.5, rng()),
          orbitSpeed: lerp(0.45, 0.72, rng()) * (li % 2 === 0 ? 1 : -1),
          bobAmp: lerp(0.8, 1.6, rng()),
          bobFreq: lerp(0.9, 1.4, rng()),
          scale: [sc, sc, sc],
          animMode: 1,
          animFreq: 9.5,
          animAmp: 0.24,
        });
      }
    });

    // 7 Abyssal Anglerfish
    for (let i = 0; i < 7; i++) {
      const base = this.spline.eval(lerp(0.77, 0.95, i / 6.4));
      const sc = lerp(1.05, 1.5, rng());
      addOrbitCreature({
        species: 'anglerfish',
        mesh: this.meshes.angler,
        anchor: [base[0] + lerp(-12, 12, rng()), base[1] + lerp(-4.5, 2.0, rng()), base[2] + lerp(-12, 12, rng())],
        orbitRx: lerp(8, 15, rng()),
        orbitRz: lerp(8, 15, rng()),
        orbitSpeed: lerp(0.16, 0.24, rng()) * (i % 2 === 0 ? 1 : -1),
        bobAmp: 1.2,
        bobFreq: 0.45,
        scale: [sc, sc, sc],
        animMode: 1,
        animFreq: 3.6,
        animAmp: 0.30,
      });
    }

    // 8 Glowing Abyssal Ribbon Eels, 7 Deep Squid, 5 Biolum Octopuses, 5 Deep Nautiluses
    for (let i = 0; i < 8; i++) {
      const base = this.spline.eval(lerp(0.76, 0.96, i / 7.5));
      const sc = lerp(1.0, 1.45, rng());
      addOrbitCreature({
        species: 'eel',
        mesh: this.meshes.eelAbyss,
        anchor: [base[0] + lerp(-11, 11, rng()), base[1] + lerp(-6.0, 1.5, rng()), base[2] + lerp(-11, 11, rng())],
        orbitRx: lerp(8, 15, rng()),
        orbitRz: lerp(8, 15, rng()),
        orbitSpeed: lerp(0.22, 0.32, rng()) * (i % 2 === 0 ? 1 : -1),
        bobAmp: 1.6,
        bobFreq: 0.6,
        scale: [sc, sc, sc],
        animMode: 1,
        animFreq: 4.5,
        animAmp: 0.60,
      });
    }

    for (let i = 0; i < 7; i++) {
      const base = this.spline.eval(lerp(0.78, 0.95, i / 6.4));
      const sc = lerp(1.05, 1.5, rng());
      addOrbitCreature({
        species: 'squid',
        mesh: this.meshes.squid,
        anchor: [base[0] + lerp(-11, 11, rng()), base[1] + lerp(-3, 5, rng()), base[2] + lerp(-11, 11, rng())],
        orbitRx: lerp(9, 16, rng()),
        orbitRz: lerp(9, 16, rng()),
        orbitSpeed: lerp(0.20, 0.30, rng()) * (i % 2 === 0 ? 1 : -1),
        bobAmp: 1.9,
        bobFreq: 0.65,
        scale: [sc, sc, sc],
        animMode: 1,
        animFreq: 4.2,
        animAmp: 0.32,
      });
    }

    for (let i = 0; i < 5; i++) {
      const base = this.spline.eval(lerp(0.79, 0.94, i / 4.4));
      const sc = lerp(1.0, 1.5, rng());
      addOrbitCreature({
        species: 'octopus',
        mesh: this.meshes.octoDeep,
        anchor: [base[0] + lerp(-10, 10, rng()), base[1] + lerp(-4.5, 2.0, rng()), base[2] + lerp(-10, 10, rng())],
        orbitRx: lerp(6, 12, rng()),
        orbitRz: lerp(6, 12, rng()),
        orbitSpeed: lerp(0.15, 0.24, rng()),
        bobAmp: 1.4,
        bobFreq: 0.6,
        scale: [sc, sc, sc],
        animMode: 4,
        animFreq: 2.3,
        animAmp: 0.26,
        upright: true,
      });
    }

    for (let i = 0; i < 5; i++) {
      const base = this.spline.eval(lerp(0.78, 0.94, i / 4.4));
      const sc = lerp(0.95, 1.4, rng());
      addOrbitCreature({
        species: 'nautilus',
        mesh: this.meshes.nautilus,
        anchor: [base[0] + lerp(-10, 10, rng()), base[1] + lerp(-3.0, 3.0, rng()), base[2] + lerp(-10, 10, rng())],
        orbitRx: lerp(5, 10, rng()),
        orbitRz: lerp(5, 10, rng()),
        orbitSpeed: lerp(0.14, 0.22, rng()),
        bobAmp: 1.1,
        bobFreq: 0.65,
        scale: [sc, sc, sc],
        animMode: 4,
        animFreq: 2.6,
        animAmp: 0.16,
      });
    }

    return creatures;
  }

  jumpToBiome(biomeId) {
    if (biomeId === 'wreck') {
      this.jumpToShipwreck();
      return;
    }
    const b = BIOMES.find((item) => item.id === biomeId);
    if (!b) return;
    this.pathU = ((b.uCenter - 0.03) + 1) % 1;
    this.lookYawOffset = 0;
    this.lookPitchOffset = -0.06;
  }

  jumpToShipwreck() {
    this.pathU = WRECK_SITE.uApproach;
    // Center the camera squarely on the sunken steel freighter looming on the shoal ahead
    this.lookYawOffset = 0.52;
    this.lookPitchOffset = -0.10;
  }

  setPathU(u) {
    this.pathU = ((u % 1) + 1) % 1;
  }

  update(dt, time) {
    if (!this.paused) {
      this.pathU = (this.pathU + dt * this.cruiseSpeed * this.speedMultiplier) % 1;
    }

    const basePos = this.spline.eval(this.pathU);
    const swayY = Math.sin(time * 0.55) * 0.32;
    this.camPos = [basePos[0], basePos[1] + swayY, basePos[2]];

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

    const proximityAccum = {};
    for (const key of Object.keys(SPECIES_META)) {
      proximityAccum[key] = 0;
    }

    // Spatial proximity to the sunken steel shipwreck landmark
    if (this.wreckPos) {
      const wreckDist = v3Dist(this.camPos, this.wreckPos);
      if (wreckDist < WRECK_SITE.radius * 1.45) {
        proximityAccum.shipwreck = Math.exp(-Math.pow(wreckDist / (WRECK_SITE.radius * 0.68), 2)) * 5.2;
      }
    }

    for (let i = 0; i < this.creatures.length; i++) {
      const c = this.creatures[i];
      const ang = time * c.orbitSpeed + c.phase;
      const x = c.anchor[0] + Math.cos(ang) * c.orbitRx;
      const z = c.anchor[2] + Math.sin(ang) * c.orbitRz;
      let y = c.anchor[1] + Math.sin(time * c.bobFreq + c.phase) * c.bobAmp;

      const floorY = terrainHeightAt(x, z) + 1.4;
      if (y < floorY) y = floorY;

      c.pos[0] = x;
      c.pos[1] = y;
      c.pos[2] = z;

      if (c.upright) {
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

      const dist = v3Dist(this.camPos, c.pos);
      const radius = SPECIES_META[c.species].radius;
      if (dist < radius * 1.4) {
        const contrib = Math.exp(-Math.pow(dist / (radius * 0.62), 2));
        proximityAccum[c.species] += contrib;
      }
    }

    const nearbySpecies = {};
    for (const key of Object.keys(SPECIES_META)) {
      const raw = proximityAccum[key];
      nearbySpecies[key] = clamp(1 - Math.exp(-raw * 0.72), 0, 1);
    }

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

    const maxDrawDist = 175;
    this.drawables.length = 0;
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
