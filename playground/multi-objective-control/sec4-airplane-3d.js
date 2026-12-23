import {
  COLORS,
  FONT_MONO,
  attachCanvasDrag,
  bindSegGroup,
  clamp,
  createOrbitCamera,
  createSimLoop,
  drawPanel,
  drawParallelCoordinates,
  getCameraBasis,
  lerp,
  projectPoint3D,
  roundRect,
} from './sim-utils.js';

export const SEC4_CONSTANTS = {
  G: 9.81,
  START: [-240, -130, 85],
  V0: 56,
  SAMPLES: 76,
};

const STRATEGY_DEFS = [
  {
    id: 'fast',
    label: '1. Bank & Burn',
    color: '#f87171',
    params: { vCmd: 76, turnTightness: 0.34, climbBias: 0.14, directMix: 0.08 },
  },
  {
    id: 'eco',
    label: '2. Eco Cruise-Climb',
    color: '#34d399',
    params: { vCmd: 50, turnTightness: 0.16, climbBias: -0.05, directMix: 0.06 },
  },
  {
    id: 'comfort',
    label: '3. Low-G Smooth',
    color: '#38bdf8',
    params: { vCmd: 60, turnTightness: 0.24, climbBias: 0.02, directMix: 0.22 },
  },
  {
    id: 'flat',
    label: '4. Flat-Deck 3D TV',
    color: '#a78bfa',
    params: { vCmd: 61, turnTightness: 0.36, climbBias: 0.10, directMix: 0.90 },
  },
];

function evalCubicBezier3D(p0, p1, p2, p3, t) {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  const b0 = mt2 * mt;
  const b1 = 3 * mt2 * t;
  const b2 = 3 * mt * t2;
  const b3 = t2 * t;
  return [
    b0 * p0[0] + b1 * p1[0] + b2 * p2[0] + b3 * p3[0],
    b0 * p0[1] + b1 * p1[1] + b2 * p2[1] + b3 * p3[1],
    b0 * p0[2] + b1 * p1[2] + b2 * p2[2] + b3 * p3[2],
  ];
}

/**
 * Evaluates a candidate 3D flight trajectory + 6-effector bounded control allocation.
 * Actuator health modes: 'full' | 'no_tv' | 'half_aileron'
 */
export function evaluate3DFlightOption(params, env) {
  const C = SEC4_CONSTANTS;
  const p0 = C.START;
  const p3 = [260, env.targetY, env.targetZ];
  const dx = p3[0] - p0[0];
  const dy = p3[1] - p0[1];
  const dz = p3[2] - p0[2];

  // Smooth C2-like aircraft entry along +X and exit aligned with target gate
  // Higher turnTightness bends sharper through the midpoint; lower sweeps gently
  const lead = lerp(0.50, 0.30, params.turnTightness);
  const trail = lerp(0.46, 0.24, params.turnTightness);

  const p1 = [
    p0[0] + dx * lead,
    p0[1] + dy * lerp(0.06, 0.0, params.turnTightness),
    clamp(p0[2] + dz * (0.28 + 0.32 * params.climbBias), 35, 360),
  ];
  const p2 = [
    p3[0] - dx * trail,
    p3[1] - dy * lerp(0.06, 0.0, params.turnTightness),
    clamp(p0[2] + dz * (0.74 + 0.22 * params.climbBias), 45, 365),
  ];

  const N = C.SAMPLES;
  const pts = new Array(N + 1);
  const arcS = new Float64Array(N + 1);
  for (let i = 0; i <= N; i++) {
    pts[i] = evalCubicBezier3D(p0, p1, p2, p3, i / N);
    if (i > 0) {
      arcS[i] =
        arcS[i - 1] +
        Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]);
    }
  }
  const totalDist = Math.max(1, arcS[N]);

  // Precompute tangents & smoothed curvature along arc-length
  const tangents = new Array(N + 1);
  for (let i = 0; i <= N; i++) {
    const i0 = Math.max(0, i - 1);
    const i1 = Math.min(N, i + 1);
    const ds = Math.max(1e-3, arcS[i1] - arcS[i0]);
    const tx = (pts[i1][0] - pts[i0][0]) / ds;
    const ty = (pts[i1][1] - pts[i0][1]) / ds;
    const tz = (pts[i1][2] - pts[i0][2]) / ds;
    const tn = Math.hypot(tx, ty, tz) || 1;
    tangents[i] = [tx / tn, ty / tn, tz / tn];
  }

  const curvRaw = new Array(N + 1);
  for (let i = 0; i <= N; i++) {
    const i0 = Math.max(0, i - 1);
    const i1 = Math.min(N, i + 1);
    const ds = Math.max(1e-3, arcS[i1] - arcS[i0]);
    curvRaw[i] = [
      (tangents[i1][0] - tangents[i0][0]) / ds,
      (tangents[i1][1] - tangents[i0][1]) / ds,
      (tangents[i1][2] - tangents[i0][2]) / ds,
    ];
  }

  // Smooth curvature with a 5-point window & smooth endpoint taper (realistic control transition)
  const curv = new Array(N + 1);
  for (let i = 0; i <= N; i++) {
    let sx = 0;
    let sy = 0;
    let sz = 0;
    let wSum = 0;
    for (let k = -2; k <= 2; k++) {
      const idx = clamp(i + k, 0, N);
      const w = 3 - Math.abs(k);
      sx += curvRaw[idx][0] * w;
      sy += curvRaw[idx][1] * w;
      sz += curvRaw[idx][2] * w;
      wSum += w;
    }
    const edgeTaper = Math.min(1, i / 5, (N - i) / 5);
    curv[i] = [(sx / wSum) * edgeTaper, (sy / wSum) * edgeTaper, (sz / wSum) * edgeTaper];
  }

  const frames = new Array(N + 1);
  let t = 0;
  let fuel = 0;
  let peakG = 1.0;
  let peakBankDeg = 0.0;
  let peakAct = 0.0;

  const tvCap = env.actMode === 'no_tv' ? 0.0 : 1.0;
  const ailCap = env.actMode === 'half_aileron' ? 0.45 : 1.0;

  let smoothBank = 0;
  let prevHeading = Math.atan2(tangents[0][1], tangents[0][0]);

  for (let i = 0; i <= N; i++) {
    const frac = arcS[i] / totalDist;
    const ramp = Math.min(1, frac / 0.45);
    const v = lerp(C.V0, params.vCmd, ramp * ramp * (3 - 2 * ramp));

    const [ux, uy, uz] = tangents[i];
    const heading = Math.atan2(uy, ux);
    const gamma = Math.asin(clamp(uz, -0.82, 0.82));

    // Lateral acceleration perpendicular to heading in horizontal plane
    const lx = -Math.sin(heading);
    const ly = Math.cos(heading);
    const turnGain = 0.50;
    const aLat = (curv[i][0] * lx + curv[i][1] * ly) * v * v * turnGain;
    const aVert = curv[i][2] * v * v * turnGain;

    const dsStep = i > 0 ? arcS[i] - arcS[i - 1] : totalDist / N;
    const dt = dsStep / Math.max(15, v);
    if (i > 0) t += dt;
    const aTang = i > 0 ? (v - frames[i - 1].v) / Math.max(1e-3, dt) : 0;

    // ---- 6-Effector Control Allocation (Full 3D Actuation) ----
    // Split lateral centripetal acceleration between Wing Banking and Direct Sideforce (TV + Rudder)
    const wantDirectLat = aLat * params.directMix;
    const maxDirectLat = (tvCap * 8.0 + 2.2) * (v / 56);
    const actualDirectLat = clamp(wantDirectLat, -maxDirectLat, maxDirectLat);
    const bankLat = aLat - actualDirectLat;

    const fVert = C.G * Math.cos(gamma) + aVert;
    const targetBank = Math.atan2(-bankLat, Math.max(4.0, fVert));

    // First-order airframe roll dynamics for smooth, physical roll rate
    const alphaRoll = i === 0 ? 1.0 : clamp(dt / 0.36, 0, 1);
    const prevBank = smoothBank;
    smoothBank = smoothBank + (targetBank - smoothBank) * alphaRoll;
    const rollRate = i > 0 ? (smoothBank - prevBank) / Math.max(1e-3, dt) : 0;
    const yawRate = i > 0 ? wrapAngle(heading - prevHeading) / Math.max(1e-3, dt) : 0;
    prevHeading = heading;

    // Total load factor (g)
    const loadG = Math.hypot(fVert, aLat) / C.G;

    // Wing aerodynamic lift vs Direct-Lift Flaps
    const wingLiftG = Math.hypot(fVert, bankLat) / C.G;
    const directFlapShare = clamp((wingLiftG - 1.0) * (0.20 + 0.55 * params.directMix), -0.85, 0.85);
    const uFlap = directFlapShare / 0.90 + params.directMix * Math.sin(gamma) * 0.50;

    // Elevator trims pitch/AoA for remaining wing lift
    const dynScale = Math.pow(56 / Math.max(30, v), 1.2);
    const uElev = ((wingLiftG - 1.0 - directFlapShare * 0.5) * 0.34 + gamma * 0.42) * dynScale;

    // Aileron drives roll rate + aerodynamic bank damping (scaled by aileron health)
    const uAil = (rollRate * 0.36 + smoothBank * 0.24) / Math.max(0.15, ailCap);

    // Split direct sideforce between Thrust Vectoring and Rudder
    let uTv = 0;
    let uRud = 0;
    if (tvCap > 0.01) {
      uTv = (actualDirectLat / 8.5) * 0.86 + Math.max(0, wingLiftG - 1.25) * params.directMix * 0.25;
      uRud = (actualDirectLat / 10.5) * 0.50 + yawRate * 0.22;
    } else {
      // Without thrust vectoring, rudder tries to supply direct sideforce and quickly saturates!
      uTv = 0;
      uRud = wantDirectLat / 3.0 + yawRate * 0.35;
    }

    // Drag & Throttle model
    const qNorm = (v / 56) * (v / 56);
    const dParasitic = 1.65 * qNorm;
    const dInduced = (1.10 * (wingLiftG * wingLiftG)) / Math.max(0.45, qNorm);
    const dSide = 0.18 * Math.abs(actualDirectLat) + 0.28 * Math.abs(uFlap);
    const dragAcc = dParasitic + dInduced + dSide;
    const thrustAcc = dragAcc + C.G * Math.sin(gamma) + aTang;
    const uThrottle = Math.max(0.05, thrustAcc / 16.5);

    const abPenalty = uThrottle > 0.62 ? 6.5 * (uThrottle - 0.62) * (uThrottle - 0.62) : 0;
    const fuelRate = 0.35 + 2.4 * Math.max(0, uThrottle) + 2.2 * abPenalty + 0.000045 * v * v * v / 10 + 0.22 * Math.abs(uTv);
    if (i > 0) fuel += fuelRate * dt;

    const actLoads = [
      uThrottle,
      Math.abs(uElev),
      Math.abs(uAil),
      Math.abs(uRud),
      Math.abs(uTv),
      Math.abs(uFlap),
    ];
    const stepPeakAct = Math.max(...actLoads) * 100;

    if (loadG > peakG) peakG = loadG;
    const bankDeg = Math.abs((smoothBank * 180) / Math.PI);
    if (bankDeg > peakBankDeg) peakBankDeg = bankDeg;
    if (stepPeakAct > peakAct) peakAct = stepPeakAct;

    frames[i] = {
      t,
      pos: pts[i],
      v,
      heading,
      gamma,
      bank: smoothBank,
      loadG,
      fuel,
      u: {
        throttle: uThrottle,
        elev: uElev,
        ail: uAil,
        rud: uRud,
        tv: uTv,
        flap: uFlap,
      },
    };
  }

  // Evaluate feasibility against hard operational bounds
  const violations = [];
  if (peakG > env.boundG + 1e-3) violations.push('G-LIMIT');
  if (peakBankDeg > env.boundBank + 0.2) violations.push('BANK');
  if (peakAct > 100.5) violations.push('ACT SAT');

  const violationScore =
    Math.max(0, peakG - env.boundG) * 2.5 +
    Math.max(0, peakBankDeg - env.boundBank) * 0.08 +
    Math.max(0, peakAct - 100) * 0.06;

  return {
    params,
    time: t,
    fuel,
    peakG,
    peakBankDeg,
    peakAct,
    distance: totalDist,
    feasible: violations.length === 0,
    violations,
    violationScore,
    frames,
  };
}

function wrapAngle(a) {
  let d = a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * Searches over the 4D trajectory & allocation parameter space to find the optimal
 * FEASIBLE 3D flight plan for the user's current objective weights and hard bounds.
 */
export function solveCustom3DOption(weights, env) {
  const speeds = [48, 55, 63, 72, 82];
  const turns = [0.20, 0.42, 0.65, 0.86];
  const mixes = env.actMode === 'no_tv' ? [0.06, 0.22, 0.45] : [0.08, 0.30, 0.62, 0.90];
  const climbs = [-0.08, 0.16];

  const cands = [];
  for (const vCmd of speeds) {
    for (const turnTightness of turns) {
      for (const directMix of mixes) {
        for (const climbBias of climbs) {
          cands.push(
            evaluate3DFlightOption({ vCmd, turnTightness, climbBias, directMix }, env)
          );
        }
      }
    }
  }

  const feasible = cands.filter((c) => c.feasible);
  const pool = feasible.length > 0 ? feasible : cands;

  const wSum = Math.max(1e-4, weights.wTime + weights.wFuel + weights.wComfort + weights.wMargin);
  const wt = weights.wTime / wSum;
  const wf = weights.wFuel / wSum;
  const wc = weights.wComfort / wSum;
  const wm = weights.wMargin / wSum;

  let best = pool[0];
  let bestScore = Infinity;

  for (const c of pool) {
    const nT = clamp((c.time - 6.0) / 8.0, 0, 1.5);
    const nF = clamp((c.fuel - 10.0) / 28.0, 0, 1.5);
    const nG = clamp((c.peakG - 1.0) / 2.2, 0, 1.5);
    const nA = clamp(c.peakAct / 100.0, 0, 1.5);
    const penalty = c.feasible ? 0 : 10 + c.violationScore * 5;
    const score = wt * nT + wf * nF + wc * nG + wm * nA + penalty;
    if (score < bestScore) {
      bestScore = score;
      best = c;
    }
  }

  return best;
}

function sampleFlightFrame(option, t) {
  const frames = option.frames;
  if (t <= 0) return frames[0];
  const last = frames[frames.length - 1];
  if (t >= last.t) return last;

  let lo = 0;
  let hi = frames.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const f0 = frames[lo];
  const f1 = frames[hi];
  const a = (t - f0.t) / Math.max(1e-6, f1.t - f0.t);
  return {
    t,
    pos: [
      lerp(f0.pos[0], f1.pos[0], a),
      lerp(f0.pos[1], f1.pos[1], a),
      lerp(f0.pos[2], f1.pos[2], a),
    ],
    v: lerp(f0.v, f1.v, a),
    heading: f0.heading + wrapAngle(f1.heading - f0.heading) * a,
    gamma: lerp(f0.gamma, f1.gamma, a),
    bank: lerp(f0.bank, f1.bank, a),
    loadG: lerp(f0.loadG, f1.loadG, a),
    fuel: lerp(f0.fuel, f1.fuel, a),
    u: {
      throttle: lerp(f0.u.throttle, f1.u.throttle, a),
      elev: lerp(f0.u.elev, f1.u.elev, a),
      ail: lerp(f0.u.ail, f1.u.ail, a),
      rud: lerp(f0.u.rud, f1.u.rud, a),
      tv: lerp(f0.u.tv, f1.u.tv, a),
      flap: lerp(f0.u.flap, f1.u.flap, a),
    },
  };
}

export function createSec4Model() {
  const s = {
    activeId: 'custom', // 'fast' | 'eco' | 'comfort' | 'flat' | 'custom'
    actMode: 'full', // 'full' | 'no_tv' | 'half_aileron'
    targetY: 165,
    targetZ: 235,
    boundG: 2.5,
    boundBank: 56,
    wTime: 0.45,
    wFuel: 0.55,
    wComfort: 0.50,
    wMargin: 0.35,
    options: [],
    activeOption: null,
    t: 0,
    pauseTimer: 0,
    cam: createOrbitCamera({
      target: [15, 10, 145],
      distance: 840,
      yaw: -1.08,
      pitch: 0.39,
      fov: 0.72,
    }),
  };
  recomputeSec4Options(s);
  return s;
}

export function recomputeSec4Options(s) {
  const env = {
    targetY: s.targetY,
    targetZ: s.targetZ,
    boundG: s.boundG,
    boundBank: s.boundBank,
    actMode: s.actMode,
  };
  const opts = STRATEGY_DEFS.map((def) => ({
    id: def.id,
    label: def.label,
    color: def.color,
    ...evaluate3DFlightOption(def.params, env),
  }));

  const customRes = solveCustom3DOption(
    { wTime: s.wTime, wFuel: s.wFuel, wComfort: s.wComfort, wMargin: s.wMargin },
    env
  );
  opts.push({
    id: 'custom',
    label: '5. Custom Optimal ★',
    color: '#fbbf24',
    ...customRes,
  });

  s.options = opts;
  s.activeOption = opts.find((o) => o.id === s.activeId) || opts[opts.length - 1];
}

export function initSection4(rootEl) {
  const s = createSec4Model();

  rootEl.innerHTML = `
    <div class="sim-header">
      <h3 class="sim-title">Lab 4 · 3D Fully-Actuated Airplane: Multiple Bounded Solutions</h3>
      <div class="sim-header-actions">
        <div class="seg-group" role="group" aria-label="Camera preset">
          <button type="button" class="seg-btn" data-cam="iso" data-value="iso" aria-pressed="true">3D Iso</button>
          <button type="button" class="seg-btn" data-cam="top" data-value="top" aria-pressed="false">Top-Down</button>
          <button type="button" class="seg-btn" data-cam="side" data-value="side" aria-pressed="false">Side Climb</button>
        </div>
        <button type="button" class="sim-btn reset-btn" data-role="replay">Replay Flight</button>
      </div>
    </div>
    <div class="metrics-bar">
      <span class="metric-pill" data-pill="feas">Status <strong data-m="feas">FEASIBLE</strong></span>
      <span class="metric-pill mo-badge-info">Time T <strong data-m="time">--</strong></span>
      <span class="metric-pill mo-badge-feasible">Fuel <strong data-m="fuel">--</strong></span>
      <span class="metric-pill">Peak Load <strong data-m="peakG">--</strong></span>
      <span class="metric-pill">Peak Bank <strong data-m="bank">--</strong></span>
      <span class="metric-pill">Feasible Options <strong data-m="count">5/5</strong></span>
    </div>
    <div class="sim-canvas-wrap extra-tall">
      <canvas aria-label="Interactive 3D fully-actuated airplane bounded multi-objective simulation"></canvas>
    </div>
    <div class="sim-controls">
      <div class="ctrl-row">
        <span class="ctrl-row-label">Select 3D Solution:</span>
        <div class="strategy-chips" data-role="chips"></div>
      </div>

      <div class="ctrl-row">
        <span class="ctrl-row-label">Actuation Mode:</span>
        <div class="seg-group" role="group" aria-label="Actuator health mode">
          <button type="button" class="seg-btn" data-act="full" data-value="full" aria-pressed="true">Full 3D (6 Effectors)</button>
          <button type="button" class="seg-btn" data-act="no_tv" data-value="no_tv" aria-pressed="false">Disable Thrust Vectoring</button>
          <button type="button" class="seg-btn" data-act="half_aileron" data-value="half_aileron" aria-pressed="false">50% Aileron Fault</button>
        </div>
        <span class="ctrl-hint">Drag 3D viewport to orbit camera</span>
      </div>

      <div class="ctrl-section-divider">Hard Operational Bounds (Prunes Infeasible Solutions)</div>
      <label class="ctrl-group">
        <span class="ctrl-label"><span>Max G-Load Bound</span><span class="ctrl-val" data-val="boundG">2.50 g</span></span>
        <input type="range" data-slider="boundG" min="1.25" max="3.8" step="0.05" value="2.50">
      </label>
      <label class="ctrl-group">
        <span class="ctrl-label"><span>Max Bank Angle Bound</span><span class="ctrl-val" data-val="boundBank">56°</span></span>
        <input type="range" data-slider="boundBank" min="12" max="62" step="1" value="56">
      </label>
      <label class="ctrl-group">
        <span class="ctrl-label"><span>Target Gate Altitude z*</span><span class="ctrl-val" data-val="targetZ">235 m</span></span>
        <input type="range" data-slider="targetZ" min="110" max="320" step="5" value="235">
      </label>
      <label class="ctrl-group">
        <span class="ctrl-label"><span>Target Lateral Offset y*</span><span class="ctrl-val" data-val="targetY">165 m</span></span>
        <input type="range" data-slider="targetY" min="40" max="240" step="5" value="165">
      </label>

      <div class="ctrl-section-divider">4D Output Priorities (Drives Option 5: Custom Optimal ★)</div>
      <label class="ctrl-group">
        <span class="ctrl-label"><span>Weight: Fast Time</span><span class="ctrl-val" data-val="wTime">0.45</span></span>
        <input type="range" data-slider="wTime" min="0" max="1" step="0.05" value="0.45">
      </label>
      <label class="ctrl-group">
        <span class="ctrl-label"><span>Weight: Fuel Efficiency</span><span class="ctrl-val" data-val="wFuel">0.55</span></span>
        <input type="range" data-slider="wFuel" min="0" max="1" step="0.05" value="0.55">
      </label>
      <label class="ctrl-group">
        <span class="ctrl-label"><span>Weight: Low-G Comfort</span><span class="ctrl-val" data-val="wComfort">0.50</span></span>
        <input type="range" data-slider="wComfort" min="0" max="1" step="0.05" value="0.50">
      </label>
      <label class="ctrl-group">
        <span class="ctrl-label"><span>Weight: Actuator Margin</span><span class="ctrl-val" data-val="wMargin">0.35</span></span>
        <input type="range" data-slider="wMargin" min="0" max="1" step="0.05" value="0.35">
      </label>
    </div>
    <div class="try-box">
      <strong>Try this:</strong>
      <ul>
        <li>Lower <strong>Max Bank Angle Bound</strong> to <code>16°</code>: watch all classic banking turns turn <strong>dashed red (BANK)</strong> in both 3D and the 4D Parallel Coordinates plot, while <strong>4. Flat-Deck 3D TV</strong> and <strong>5. Custom Optimal ★</strong> remain feasible by flying wings-level with thrust vectoring, rudder, and direct-lift flaps!</li>
        <li>Now click <strong>Disable Thrust Vectoring</strong>: suddenly the flat-deck maneuver hits rudder saturation (<strong>ACT SAT</strong>) while banking solutions survive — showing how extra actuators expand the feasible solution space.</li>
        <li>Drag the <strong>3D viewport</strong> to inspect the climb-and-turn ribbons from any angle, then shift the 4 objective weight sliders to watch <strong>Option 5 (gold)</strong> morph continuously across the feasible set.</li>
      </ul>
    </div>
  `;

  const canvas = rootEl.querySelector('canvas');
  const chipsContainer = rootEl.querySelector('[data-role="chips"]');
  const camBtns = [...rootEl.querySelectorAll('[data-cam]')];
  const actBtns = [...rootEl.querySelectorAll('[data-act]')];

  const sliderKeys = ['boundG', 'boundBank', 'targetZ', 'targetY', 'wTime', 'wFuel', 'wComfort', 'wMargin'];
  const sliders = {};
  const vals = {};
  for (const k of sliderKeys) {
    sliders[k] = rootEl.querySelector(`[data-slider="${k}"]`);
    vals[k] = rootEl.querySelector(`[data-val="${k}"]`);
  }

  const mEls = {
    feasPill: rootEl.querySelector('[data-pill="feas"]'),
    feas: rootEl.querySelector('[data-m="feas"]'),
    time: rootEl.querySelector('[data-m="time"]'),
    fuel: rootEl.querySelector('[data-m="fuel"]'),
    peakG: rootEl.querySelector('[data-m="peakG"]'),
    bank: rootEl.querySelector('[data-m="bank"]'),
    count: rootEl.querySelector('[data-m="count"]'),
  };

  function renderChips() {
    chipsContainer.innerHTML = '';
    for (const opt of s.options) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'strategy-chip';
      btn.setAttribute('aria-pressed', opt.id === s.activeId ? 'true' : 'false');
      btn.dataset.feasible = opt.feasible ? 'true' : 'false';

      const dot = document.createElement('span');
      dot.className = 'strategy-dot';
      dot.style.background = opt.feasible ? opt.color : COLORS.danger;
      btn.appendChild(dot);

      const text = document.createElement('span');
      text.textContent = opt.label;
      btn.appendChild(text);

      if (!opt.feasible) {
        const badge = document.createElement('span');
        badge.className = 'strategy-status';
        badge.textContent = opt.violations[0];
        btn.appendChild(badge);
      }

      btn.addEventListener('click', () => {
        s.activeId = opt.id;
        s.activeOption = opt;
        s.t = 0;
        s.pauseTimer = 0;
        syncUI();
      });
      chipsContainer.appendChild(btn);
    }
  }

  function syncUI() {
    vals.boundG.textContent = `${s.boundG.toFixed(2)} g`;
    vals.boundBank.textContent = `${s.boundBank.toFixed(0)}°`;
    vals.targetZ.textContent = `${s.targetZ.toFixed(0)} m`;
    vals.targetY.textContent = `${s.targetY.toFixed(0)} m`;
    vals.wTime.textContent = s.wTime.toFixed(2);
    vals.wFuel.textContent = s.wFuel.toFixed(2);
    vals.wComfort.textContent = s.wComfort.toFixed(2);
    vals.wMargin.textContent = s.wMargin.toFixed(2);

    const opt = s.activeOption;
    const feasCount = s.options.filter((o) => o.feasible).length;
    mEls.time.textContent = `${opt.time.toFixed(2)} s`;
    mEls.fuel.textContent = `${opt.fuel.toFixed(1)} kg`;
    mEls.peakG.textContent = `${opt.peakG.toFixed(2)} g`;
    mEls.bank.textContent = `${opt.peakBankDeg.toFixed(1)}°`;
    mEls.count.textContent = `${feasCount}/${s.options.length}`;

    mEls.feasPill.classList.remove('mo-badge-feasible', 'mo-badge-infeasible');
    if (opt.feasible) {
      mEls.feas.textContent = 'FEASIBLE';
      mEls.feasPill.classList.add('mo-badge-feasible');
    } else {
      mEls.feas.textContent = `INFEASIBLE (${opt.violations.join(', ')})`;
      mEls.feasPill.classList.add('mo-badge-infeasible');
    }

    renderChips();
  }

  for (const k of sliderKeys) {
    sliders[k].addEventListener('input', () => {
      s[k] = parseFloat(sliders[k].value);
      if (k.startsWith('w')) {
        s.activeId = 'custom';
      }
      recomputeSec4Options(s);
      s.t = Math.min(s.t, s.activeOption.time);
      syncUI();
    });
  }

  bindSegGroup(camBtns, (val) => {
    if (val === 'iso') {
      s.cam.yaw = -1.08;
      s.cam.pitch = 0.39;
      s.cam.distance = 840;
    } else if (val === 'top') {
      s.cam.yaw = -Math.PI * 0.5;
      s.cam.pitch = 1.44;
      s.cam.distance = 880;
    } else if (val === 'side') {
      s.cam.yaw = -Math.PI * 0.5;
      s.cam.pitch = 0.08;
      s.cam.distance = 820;
    }
  });

  bindSegGroup(actBtns, (val) => {
    s.actMode = val;
    recomputeSec4Options(s);
    syncUI();
  });

  rootEl.querySelector('[data-role="replay"]').addEventListener('click', () => {
    s.t = 0;
    s.pauseTimer = 0;
    loop.resetAccumulator();
  });

  let layout = { view3d: null, parallel: null, bars: null };
  let lastDrag = null;

  attachCanvasDrag(canvas, {
    onStart(pos) {
      const v = layout.view3d;
      if (v && pos.x >= v.x && pos.x <= v.x + v.w && pos.y >= v.y && pos.y <= v.y + v.h) {
        lastDrag = { x: pos.x, y: pos.y };
        return true;
      }
      return false;
    },
    onMove(pos) {
      if (!lastDrag) return;
      const dx = pos.x - lastDrag.x;
      const dy = pos.y - lastDrag.y;
      lastDrag = { x: pos.x, y: pos.y };
      s.cam.yaw -= dx * 0.0075;
      s.cam.pitch = clamp(s.cam.pitch + dy * 0.0065, 0.05, 1.48);
    },
    onEnd() {
      lastDrag = null;
    },
  });

  function draw3DAircraft(ctx, frame, basis, rect, color) {
    // Local aircraft axes: forward (f), right-wing (r), up (u) with heading, gamma, bank
    const ch = Math.cos(frame.heading);
    const sh = Math.sin(frame.heading);
    const cg = Math.cos(frame.gamma);
    const sg = Math.sin(frame.gamma);
    const cb = Math.cos(frame.bank);
    const sb = Math.sin(frame.bank);

    // Forward unit vector along flight path
    const fwd = [ch * cg, sh * cg, sg];
    // Horizontal right vector (starboard before roll)
    const r0 = [sh, -ch, 0];
    // Pitch-aligned up vector (before roll)
    const u0 = [-ch * sg, -sh * sg, cg];

    // Apply roll (bank > 0 rolls right wing down toward -u0)
    const right = [
      r0[0] * cb - u0[0] * sb,
      r0[1] * cb - u0[1] * sb,
      r0[2] * cb - u0[2] * sb,
    ];
    const up = [
      u0[0] * cb + r0[0] * sb,
      u0[1] * cb + r0[1] * sb,
      u0[2] * cb + r0[2] * sb,
    ];

    const p = frame.pos;
    const S = 26; // visual wingspan scale in meters
    const toWorld = (fx, ry, uz) => [
      p[0] + fwd[0] * fx * S + right[0] * ry * S + up[0] * uz * S,
      p[1] + fwd[1] * fx * S + right[1] * ry * S + up[1] * uz * S,
      p[2] + fwd[2] * fx * S + right[2] * ry * S + up[2] * uz * S,
    ];

    const proj = (pt) => projectPoint3D(pt, basis, s.cam, rect);
    const nose = proj(toWorld(1.25, 0, 0));
    const tail = proj(toWorld(-1.1, 0, 0));
    const wingL = proj(toWorld(-0.15, -1.25, 0));
    const wingR = proj(toWorld(-0.15, 1.25, 0));
    const tailL = proj(toWorld(-0.98, -0.45, 0));
    const tailR = proj(toWorld(-0.98, 0.45, 0));
    const finTop = proj(toWorld(-1.05, 0, 0.55));
    const mid = proj(toWorld(0.15, 0, 0));

    if (!nose || !tail || !wingL || !wingR || !mid) return;

    // Thrust vectoring exhaust plume
    const tvYaw = clamp(frame.u.tv, -1, 1) * 0.45;
    const plumeLen = 0.6 + clamp(frame.u.throttle, 0, 1.2) * 1.1;
    const nozzleEnd = proj(toWorld(-1.1 - plumeLen, tvYaw * 0.65, -Math.abs(tvYaw) * 0.12));
    if (nozzleEnd) {
      ctx.save();
      ctx.strokeStyle = Math.abs(frame.u.tv) > 0.2 ? COLORS.purple : COLORS.warn;
      ctx.lineWidth = 4.0;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(tail.x, tail.y);
      ctx.lineTo(nozzleEnd.x, nozzleEnd.y);
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    // Main swept wing polygon
    ctx.fillStyle = color;
    ctx.strokeStyle = '#0b0e14';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(nose.x, nose.y);
    ctx.lineTo(wingR.x, wingR.y);
    ctx.lineTo(tail.x, tail.y);
    ctx.lineTo(wingL.x, wingL.y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Horizontal stabilizer
    if (tailL && tailR) {
      ctx.fillStyle = '#e2e8f0';
      ctx.beginPath();
      ctx.moveTo(mid.x * 0.25 + tail.x * 0.75, mid.y * 0.25 + tail.y * 0.75);
      ctx.lineTo(tailR.x, tailR.y);
      ctx.lineTo(tail.x, tail.y);
      ctx.lineTo(tailL.x, tailL.y);
      ctx.closePath();
      ctx.fill();
    }

    // Vertical tail fin
    if (finTop) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(tail.x, tail.y);
      ctx.lineTo(finTop.x, finTop.y);
      ctx.stroke();
    }

    // Fuselage spine
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(nose.x, nose.y);
    ctx.lineTo(tail.x, tail.y);
    ctx.stroke();
    ctx.restore();
  }

  function render(ctx, W, H) {
    ctx.fillStyle = COLORS.bg;
    ctx.fillRect(0, 0, W, H);

    const pad = 10;
    const gap = 10;
    if (W < 560) {
      const vH = Math.round((H - pad * 2 - gap * 2) * 0.44);
      const pH = Math.round((H - pad * 2 - gap * 2) * 0.32);
      const bH = H - pad * 2 - gap * 2 - vH - pH;
      layout.view3d = { x: pad, y: pad, w: W - pad * 2, h: vH };
      layout.parallel = { x: pad, y: pad + vH + gap, w: W - pad * 2, h: pH };
      layout.bars = { x: pad, y: pad + vH + gap + pH + gap, w: W - pad * 2, h: bH };
    } else {
      const leftW = Math.round((W - pad * 2 - gap) * 0.58);
      const rightW = W - pad * 2 - gap - leftW;
      const rightTopH = Math.round((H - pad * 2 - gap) * 0.56);
      const rightBotH = H - pad * 2 - gap - rightTopH;

      layout.view3d = { x: pad, y: pad, w: leftW, h: H - pad * 2 };
      layout.parallel = { x: pad + leftW + gap, y: pad, w: rightW, h: rightTopH };
      layout.bars = { x: pad + leftW + gap, y: pad + rightTopH + gap, w: rightW, h: rightBotH };
    }

    // ---- LEFT: 3D PERSPECTIVE FLIGHT CORRIDOR ----
    const v3 = layout.view3d;
    drawPanel(ctx, v3.x, v3.y, v3.w, v3.h, '3D Airspace · All Candidate Solutions (Drag to Orbit)');

    const basis = getCameraBasis(s.cam);
    const proj = (pt) => projectPoint3D(pt, basis, s.cam, v3);

    ctx.save();
    ctx.beginPath();
    ctx.rect(v3.x + 1, v3.y + 24, v3.w - 2, v3.h - 25);
    ctx.clip();

    // Ground grid (z = 0)
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.lineWidth = 1;
    for (let gx = -260; gx <= 300; gx += 70) {
      const a = proj([gx, -200, 0]);
      const b = proj([gx, 260, 0]);
      if (a && b) {
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    }
    for (let gy = -200; gy <= 260; gy += 65) {
      const a = proj([-260, gy, 0]);
      const b = proj([300, gy, 0]);
      if (a && b) {
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    }

    // Start & Target altitude pillars + 3D Target Gate Ring
    const startPt = SEC4_CONSTANTS.START;
    const endPt = [250, s.targetY, s.targetZ];

    const drawPillar = (pt, label, color) => {
      const g = proj([pt[0], pt[1], 0]);
      const top = proj(pt);
      if (!g || !top) return;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.55;
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(g.x, g.y);
      ctx.lineTo(top.x, top.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(g.x, g.y, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = `600 10px ${FONT_MONO}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(label, top.x, top.y - 24);
      ctx.restore();
    };

    drawPillar(startPt, `START z=${startPt[2]}m`, COLORS.muted);
    drawPillar(endPt, `GATE (${endPt[1]}m, z=${endPt[2]}m)`, COLORS.target);

    // Target 3D Gate Ring (in Y-Z plane at x = 250)
    ctx.save();
    ctx.strokeStyle = COLORS.target;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    const ringR = 26;
    let firstGate = true;
    for (let k = 0; k <= 24; k++) {
      const ang = (k / 24) * Math.PI * 2;
      const gp = proj([endPt[0], endPt[1] + Math.cos(ang) * ringR, endPt[2] + Math.sin(ang) * ringR]);
      if (!gp) continue;
      if (firstGate) {
        ctx.moveTo(gp.x, gp.y);
        firstGate = false;
      } else {
        ctx.lineTo(gp.x, gp.y);
      }
    }
    ctx.stroke();
    ctx.restore();

    // Draw all candidate 3D trajectories (inactive first, active on top)
    const ordered = [...s.options].sort((a, b) => (a.id === s.activeId ? 1 : 0) - (b.id === s.activeId ? 1 : 0));

    for (const opt of ordered) {
      const isAct = opt.id === s.activeId;
      const col = opt.feasible ? opt.color : COLORS.danger;

      // Ground shadow + altitude drop-lines for active trajectory
      if (isAct) {
        ctx.save();
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        let started = false;
        for (let i = 0; i < opt.frames.length; i += 2) {
          const p = opt.frames[i].pos;
          const gp = proj([p[0], p[1], 0]);
          if (!gp) continue;
          if (!started) {
            ctx.moveTo(gp.x, gp.y);
            started = true;
          } else {
            ctx.lineTo(gp.x, gp.y);
          }
        }
        ctx.stroke();

        // Sparse vertical drop pillars for clear 3D altitude reading
        ctx.strokeStyle = opt.feasible ? 'rgba(56, 189, 248, 0.2)' : 'rgba(248, 113, 113, 0.2)';
        ctx.lineWidth = 1;
        for (let i = 6; i < opt.frames.length; i += 10) {
          const p = opt.frames[i].pos;
          const gp = proj([p[0], p[1], 0]);
          const tp = proj(p);
          if (gp && tp) {
            ctx.beginPath();
            ctx.moveTo(gp.x, gp.y);
            ctx.lineTo(tp.x, tp.y);
            ctx.stroke();
          }
        }
        ctx.restore();
      }

      // 3D Flight Path Curve
      ctx.save();
      ctx.strokeStyle = col;
      ctx.globalAlpha = isAct ? 0.98 : opt.feasible ? 0.42 : 0.34;
      ctx.lineWidth = isAct ? 3.0 : 1.5;
      if (!opt.feasible) ctx.setLineDash([5, 5]);
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < opt.frames.length; i++) {
        const sp = proj(opt.frames[i].pos);
        if (!sp) continue;
        if (!started) {
          ctx.moveTo(sp.x, sp.y);
          started = true;
        } else {
          ctx.lineTo(sp.x, sp.y);
        }
      }
      ctx.stroke();
      ctx.restore();
    }

    // Draw live 3D Aircraft along the active trajectory
    const curFrame = sampleFlightFrame(s.activeOption, s.t);
    const activeCol = s.activeOption.feasible ? s.activeOption.color : COLORS.danger;
    draw3DAircraft(ctx, curFrame, basis, v3, activeCol);

    // Live 3D flight telemetry HUD footer
    ctx.fillStyle = 'rgba(11, 14, 20, 0.80)';
    roundRect(ctx, v3.x + 10, v3.y + v3.h - 28, v3.w - 20, 20, 4);
    ctx.fill();
    ctx.fillStyle = COLORS.text;
    ctx.font = `10px ${FONT_MONO}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const bankDeg = (curFrame.bank * 180) / Math.PI;
    const climbDeg = (curFrame.gamma * 180) / Math.PI;
    ctx.fillText(
      `${s.activeOption.label}  V=${curFrame.v.toFixed(0)}m/s  bank=${bankDeg >= 0 ? '+' : ''}${bankDeg.toFixed(0)}°  climb=${climbDeg >= 0 ? '+' : ''}${climbDeg.toFixed(0)}°  G=${curFrame.loadG.toFixed(2)}g`,
      v3.x + 16,
      v3.y + v3.h - 18
    );

    ctx.restore();

    // ---- RIGHT TOP: 4D OUTPUT SPACE PARALLEL COORDINATES ----
    const axes = [
      { key: 'time', label: 'Time', min: 6.0, max: 14.5, format: (v) => `${v.toFixed(1)}s` },
      { key: 'fuel', label: 'Fuel', min: 10, max: 42, format: (v) => `${v.toFixed(0)}kg` },
      { key: 'peakG', label: 'Peak G', min: 1.0, max: 3.8, boundMax: s.boundG, format: (v) => `${v.toFixed(1)}g` },
      { key: 'peakAct', label: 'Act %', min: 25, max: 135, boundMax: 100, format: (v) => `${v.toFixed(0)}%` },
    ];
    const lines = s.options.map((o) => ({
      id: o.id,
      label: o.label,
      color: o.color,
      feasible: o.feasible,
      active: o.id === s.activeId,
      values: {
        time: o.time,
        fuel: o.fuel,
        peakG: o.peakG,
        peakAct: o.peakAct,
      },
    }));
    drawParallelCoordinates(ctx, layout.parallel, axes, lines, {
      title: '4D Output Space · Parallel Coordinates',
    });

    // ---- RIGHT BOTTOM: LIVE 6-ACTUATOR ENVELOPE BARS ----
    const b = layout.bars;
    drawPanel(ctx, b.x, b.y, b.w, b.h, 'Live 6-Effector Control Inputs (Bounded ±100%)');

    const effectors = [
      { label: 'Throt', val: curFrame.u.throttle, bipolar: false, disabled: false },
      { label: 'Elev', val: curFrame.u.elev, bipolar: true, disabled: false },
      { label: 'Ail', val: curFrame.u.ail, bipolar: true, disabled: false, warn: s.actMode === 'half_aileron' },
      { label: 'Rud', val: curFrame.u.rud, bipolar: true, disabled: false },
      { label: 'TVec', val: curFrame.u.tv, bipolar: true, disabled: s.actMode === 'no_tv' },
      { label: 'Flap', val: curFrame.u.flap, bipolar: true, disabled: false },
    ];

    const padL = 16;
    const padR = 14;
    const padT = 28;
    const padB = 22;
    const bw = b.w - padL - padR;
    const bh = Math.max(24, b.h - padT - padB);
    const colW = bw / effectors.length;

    ctx.save();
    // Center zero line for bipolar effectors
    const midY = b.y + padT + bh * 0.5;
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(b.x + padL, midY);
    ctx.lineTo(b.x + b.w - padR, midY);
    ctx.stroke();

    // Saturation rails (top & bottom)
    ctx.strokeStyle = 'rgba(248, 113, 113, 0.45)';
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(b.x + padL, b.y + padT);
    ctx.lineTo(b.x + b.w - padR, b.y + padT);
    ctx.stroke();
    ctx.setLineDash([]);

    for (let i = 0; i < effectors.length; i++) {
      const ef = effectors[i];
      const bx = b.x + padL + i * colW + colW * 0.17;
      const barW = colW * 0.66;

      ctx.fillStyle = ef.disabled ? 'rgba(248, 113, 113, 0.12)' : 'rgba(148, 163, 184, 0.12)';
      roundRect(ctx, bx, b.y + padT, barW, bh, 3);
      ctx.fill();

      const absLoad = Math.abs(ef.val);
      const sat = absLoad > 1.0;
      const fillCol = ef.disabled
        ? COLORS.danger
        : sat
        ? COLORS.danger
        : ef.label === 'TVec' || ef.label === 'Flap'
        ? COLORS.purple
        : COLORS.primary;

      if (!ef.disabled) {
        if (!ef.bipolar) {
          const h = clamp(ef.val, 0, 1.05) * bh;
          ctx.fillStyle = fillCol;
          roundRect(ctx, bx, b.y + padT + bh - Math.min(bh, h), barW, Math.min(bh, h), 3);
          ctx.fill();
        } else {
          const vClamped = clamp(ef.val, -1, 1);
          const halfH = bh * 0.5;
          const h = Math.abs(vClamped) * halfH;
          ctx.fillStyle = fillCol;
          if (vClamped >= 0) {
            ctx.fillRect(bx, midY - h, barW, h);
          } else {
            ctx.fillRect(bx, midY, barW, h);
          }
        }
      }

      ctx.fillStyle = ef.disabled ? COLORS.danger : ef.warn ? COLORS.warn : COLORS.text;
      ctx.font = `600 9.5px ${FONT_MONO}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(ef.label, bx + barW * 0.5, b.y + padT + bh + 5);

      ctx.fillStyle = sat || ef.disabled ? COLORS.danger : COLORS.muted;
      ctx.font = `8.5px ${FONT_MONO}`;
      ctx.textBaseline = 'bottom';
      ctx.fillText(ef.disabled ? 'OFF' : `${Math.round(absLoad * 100)}%`, bx + barW * 0.5, b.y + padT - 2);
    }
    ctx.restore();
  }

  syncUI();
  const loop = createSimLoop({
    canvas,
    step: (dt) => {
      const dur = s.activeOption.time;
      if (s.t >= dur) {
        s.pauseTimer += dt;
        if (s.pauseTimer >= 1.8) {
          s.t = 0;
          s.pauseTimer = 0;
        }
      } else {
        s.t = Math.min(dur, s.t + dt * 1.15);
      }
    },
    render,
  });
}
