import {
  COLORS,
  FONT_MONO,
  RingBuffer,
  attachCanvasDrag,
  bindSegGroup,
  clamp,
  createSimLoop,
  drawArrow,
  drawPanel,
  drawStripChart,
  lerp,
  roundRect,
} from './sim-utils.js';

export const SEC1_CONSTANTS = {
  W: 120,
  H: 72,
  START_X: 12,
  START_Y: 46,
  A_MAX: 6.5,
  A_BRAKE: 7.5,
  A_LAT_MAX: 6.0,
  C_IDLE: 0.45,
  C_AERO: 0.00058,
  C_ACC: 0.095,
  C_LAT: 0.032,
  ZONE_R: 15.5,
};

const SAMPLE_WINDOW = 300;
const PATH_STEPS = 88;

export function ecoCruiseSpeed() {
  const { C_IDLE, C_AERO } = SEC1_CONSTANTS;
  return Math.cbrt(C_IDLE / (2 * C_AERO));
}

function zoneDragFactor(x, y, zone, windStrength) {
  if (!zone.enabled || windStrength <= 0) return 0;
  const dx = x - zone.x;
  const dy = y - zone.y;
  const r2 = zone.r * zone.r;
  return windStrength * Math.exp(-(dx * dx + dy * dy) / (1.15 * r2));
}

function buildBezierPath(p0, p1, ctrl, samples = PATH_STEPS) {
  const pts = new Array(samples + 1);
  let totalLen = 0;
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const mt = 1 - t;
    const x = mt * mt * p0.x + 2 * mt * t * ctrl.x + t * t * p1.x;
    const y = mt * mt * p0.y + 2 * mt * t * ctrl.y + t * t * p1.y;
    const dx = 2 * mt * (ctrl.x - p0.x) + 2 * t * (p1.x - ctrl.x);
    const dy = 2 * mt * (ctrl.y - p0.y) + 2 * t * (p1.y - ctrl.y);
    const ddx = 2 * (p1.x - 2 * ctrl.x + p0.x);
    const ddy = 2 * (p1.y - 2 * ctrl.y + p0.y);
    const speedNorm = Math.hypot(dx, dy) || 1e-6;
    const kappa = Math.abs(dx * ddy - dy * ddx) / Math.pow(speedNorm, 3);
    const heading = Math.atan2(dy, dx);
    if (i > 0) {
      totalLen += Math.hypot(x - pts[i - 1].x, y - pts[i - 1].y);
    }
    pts[i] = { x, y, s: totalLen, heading, kappa };
  }
  return { pts, totalLen };
}

/**
 * Evaluates a candidate 2D driving policy parameterized by:
 *   vCruise (m/s), accelFrac (0.2..1), detourOffset (m perpendicular to chord)
 * Returns exact time, fuel, peak speed, and sampled trajectory for replay.
 */
export function evaluateCarPolicy(params, env) {
  const C = SEC1_CONSTANTS;
  const p0 = { x: C.START_X, y: C.START_Y };
  const p1 = { x: env.targetX, y: env.targetY };
  const mx = 0.5 * (p0.x + p1.x);
  const my = 0.5 * (p0.y + p1.y);
  const cdx = p1.x - p0.x;
  const cdy = p1.y - p0.y;
  const chordLen = Math.hypot(cdx, cdy) || 1;
  // Unit normal perpendicular to chord; pick side away from drag zone center
  let nx = -cdy / chordLen;
  let ny = cdx / chordLen;
  if (env.zone.enabled) {
    const zDot = (env.zone.x - mx) * nx + (env.zone.y - my) * ny;
    if (zDot > 0) {
      nx = -nx;
      ny = -ny;
    }
  }

  const ctrl = {
    x: clamp(mx + nx * params.detour, 8, C.W - 8),
    y: clamp(my + ny * params.detour, 6, C.H - 6),
  };

  const { pts, totalLen } = buildBezierPath(p0, p1, ctrl, PATH_STEPS);
  const n = pts.length;
  const aAccel = C.A_MAX * params.accelFrac;
  const aBrake = C.A_BRAKE * params.brakeFrac;

  // Backward-forward speed profile along arc length (exact kinematic feasibility)
  const vLim = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const vCorner = Math.sqrt(C.A_LAT_MAX / Math.max(pts[i].kappa, 1e-4));
    vLim[i] = Math.min(params.vCruise, vCorner);
  }
  vLim[0] = 0.4;
  vLim[n - 1] = 0.0;

  // Forward acceleration pass
  const vFwd = new Float64Array(n);
  vFwd[0] = 0.4;
  for (let i = 1; i < n; i++) {
    const ds = Math.max(1e-4, pts[i].s - pts[i - 1].s);
    const vMaxReach = Math.sqrt(vFwd[i - 1] * vFwd[i - 1] + 2 * aAccel * ds);
    vFwd[i] = Math.min(vLim[i], vMaxReach);
  }

  // Backward braking pass (exact stop at destination)
  const vProf = new Float64Array(n);
  vProf[n - 1] = 0.0;
  for (let i = n - 2; i >= 0; i--) {
    const ds = Math.max(1e-4, pts[i + 1].s - pts[i].s);
    const vMaxBrake = Math.sqrt(vProf[i + 1] * vProf[i + 1] + 2 * aBrake * ds);
    vProf[i] = Math.min(vFwd[i], vMaxBrake);
  }
  vProf[0] = 0.4;

  // Integrate time & fuel along the path
  let time = 0;
  let fuel = 0;
  let peakV = 0;
  const frames = new Array(n);
  frames[0] = {
    t: 0,
    x: pts[0].x,
    y: pts[0].y,
    heading: pts[0].heading,
    v: vProf[0],
    a: aAccel,
    fuel: 0,
    fuelRate: C.C_IDLE,
    dragFactor: zoneDragFactor(pts[0].x, pts[0].y, env.zone, env.windStrength),
  };

  for (let i = 1; i < n; i++) {
    const ds = Math.max(1e-4, pts[i].s - pts[i - 1].s);
    const v0 = vProf[i - 1];
    const v1 = vProf[i];
    const vAvg = Math.max(0.35, 0.5 * (v0 + v1));
    const dt = ds / vAvg;
    const aLong = (v1 * v1 - v0 * v0) / (2 * ds);
    const xm = 0.5 * (pts[i - 1].x + pts[i].x);
    const ym = 0.5 * (pts[i - 1].y + pts[i].y);
    const km = 0.5 * (pts[i - 1].kappa + pts[i].kappa);
    const zDrag = zoneDragFactor(xm, ym, env.zone, env.windStrength);

    const aeroRate = C.C_AERO * (1 + zDrag) * vAvg * vAvg * vAvg;
    const posAcc = Math.max(0, aLong);
    const accRate = C.C_ACC * posAcc * posAcc + 0.028 * posAcc * vAvg;
    const latAcc = vAvg * vAvg * km;
    const latRate = C.C_LAT * latAcc * latAcc;
    let regenCredit = 0;
    if (env.regen && aLong < 0) {
      // Regenerative braking recovers portion of kinetic energy deceleration
      regenCredit = 0.017 * Math.min(Math.abs(aLong), C.A_BRAKE) * vAvg;
    }

    const fuelRate = Math.max(0.12, C.C_IDLE + aeroRate + accRate + latRate - regenCredit);
    time += dt;
    fuel += fuelRate * dt;
    if (v1 > peakV) peakV = v1;

    frames[i] = {
      t: time,
      x: pts[i].x,
      y: pts[i].y,
      heading: pts[i].heading,
      v: v1,
      a: aLong,
      fuel,
      fuelRate,
      dragFactor: zDrag,
    };
  }

  return {
    params,
    time,
    fuel,
    peakV,
    distance: totalLen,
    frames,
  };
}

export function computeParetoSet(env) {
  const candidates = [];
  const speeds = [4.0, 5.5, 6.8, 7.8, 8.8, 10.0, 11.4, 13.0, 14.8, 16.8, 19.0, 21.5, 24.0];
  const detours = env.zone.enabled ? [0, 8, 16, 24, 32] : [0, 6];
  const accelProfiles = [
    { accelFrac: 0.25, brakeFrac: 0.25 },
    { accelFrac: 0.45, brakeFrac: 0.42 },
    { accelFrac: 0.70, brakeFrac: 0.68 },
    { accelFrac: 1.0, brakeFrac: 1.0 },
  ];

  for (const vCruise of speeds) {
    for (const detour of detours) {
      for (const prof of accelProfiles) {
        candidates.push(
          evaluateCarPolicy(
            {
              vCruise,
              detour,
              accelFrac: prof.accelFrac,
              brakeFrac: prof.brakeFrac,
            },
            env
          )
        );
      }
    }
  }

  // Sort by ascending time, then ascending fuel
  candidates.sort((a, b) => a.time - b.time || a.fuel - b.fuel);

  const pareto = [];
  const dominated = [];
  let bestFuelSoFar = Infinity;
  for (const c of candidates) {
    if (c.fuel < bestFuelSoFar - 1e-4) {
      pareto.push(c);
      bestFuelSoFar = c.fuel;
    } else {
      dominated.push(c);
    }
  }

  // Subsample dominated points nicely for visual scatter without clutter
  const step = Math.max(1, Math.floor(dominated.length / 42));
  const dominatedSample = [];
  for (let i = 0; i < dominated.length; i += step) {
    dominatedSample.push(dominated[i]);
  }

  const tMin = pareto[0].time;
  const tMax = pareto[pareto.length - 1].time;
  const fMin = pareto[pareto.length - 1].fuel;
  const fMax = pareto[0].fuel;

  return {
    pareto,
    dominated: dominatedSample,
    bounds: {
      tMin,
      tMax: Math.max(tMax, tMin + 0.5),
      fMin,
      fMax: Math.max(fMax, fMin + 0.5),
    },
  };
}

export function selectParetoByWeight(paretoData, weightTime) {
  const { pareto, bounds } = paretoData;
  let bestIdx = 0;
  let bestScore = Infinity;
  const tSpan = Math.max(1e-4, bounds.tMax - bounds.tMin);
  const fSpan = Math.max(1e-4, bounds.fMax - bounds.fMin);

  for (let i = 0; i < pareto.length; i++) {
    const p = pareto[i];
    const tn = (p.time - bounds.tMin) / tSpan;
    const fn = (p.fuel - bounds.fMin) / fSpan;
    const score = weightTime * tn + (1 - weightTime) * fn;
    if (score < bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return { policy: pareto[bestIdx], index: bestIdx };
}

function samplePolicyAtTime(policy, t) {
  const frames = policy.frames;
  if (t <= 0) return { ...frames[0], finished: false };
  const last = frames[frames.length - 1];
  if (t >= last.t) return { ...last, t: last.t, v: 0, a: 0, fuelRate: 0, finished: true };

  // Binary search frame index
  let lo = 0;
  let hi = frames.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const f0 = frames[lo];
  const f1 = frames[hi];
  const alpha = (t - f0.t) / Math.max(1e-6, f1.t - f0.t);
  return {
    t,
    x: lerp(f0.x, f1.x, alpha),
    y: lerp(f0.y, f1.y, alpha),
    heading: lerpAngle(f0.heading, f1.heading, alpha),
    v: lerp(f0.v, f1.v, alpha),
    a: lerp(f0.a, f1.a, alpha),
    fuel: lerp(f0.fuel, f1.fuel, alpha),
    fuelRate: lerp(f0.fuelRate, f1.fuelRate, alpha),
    dragFactor: lerp(f0.dragFactor, f1.dragFactor, alpha),
    finished: false,
  };
}

function lerpAngle(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

export function createSec1Model() {
  const model = {
    mode: 'single', // 'single' | 'race'
    weightTime: 0.5, // 0 = pure Eco (min Fuel), 1 = pure Fast (min Time)
    targetX: 106,
    targetY: 22,
    windStrength: 2.2,
    regen: false,
    zone: {
      enabled: true,
      x: 59,
      y: 35,
      r: SEC1_CONSTANTS.ZONE_R,
    },
    paretoData: null,
    activePolicy: null,
    activeIndex: 0,
    fastPolicy: null,
    balPolicy: null,
    ecoPolicy: null,
    t: 0,
    pauseTimer: 0,
    sampleAcc: 0,
    histV: new RingBuffer(SAMPLE_WINDOW),
    histF: new RingBuffer(SAMPLE_WINDOW),
  };
  recomputeSec1Pareto(model);
  return model;
}

export function recomputeSec1Pareto(s) {
  s.paretoData = computeParetoSet({
    targetX: s.targetX,
    targetY: s.targetY,
    windStrength: s.windStrength,
    regen: s.regen,
    zone: s.zone,
  });
  s.fastPolicy = s.paretoData.pareto[0];
  s.ecoPolicy = s.paretoData.pareto[s.paretoData.pareto.length - 1];
  s.balPolicy = selectParetoByWeight(s.paretoData, 0.5).policy;
  const sel = selectParetoByWeight(s.paretoData, s.weightTime);
  s.activePolicy = sel.policy;
  s.activeIndex = sel.index;
}

export function resetSec1Replay(s) {
  s.t = 0;
  s.pauseTimer = 0;
  s.sampleAcc = 0;
  s.histV.clear();
  s.histF.clear();
  const st = samplePolicyAtTime(s.activePolicy, 0);
  s.histV.push(st.v);
  s.histF.push(st.fuelRate);
}

export function stepSec1Model(s, dt) {
  const maxDur =
    s.mode === 'race'
      ? Math.max(s.fastPolicy.time, s.balPolicy.time, s.ecoPolicy.time, s.activePolicy.time)
      : s.activePolicy.time;

  if (s.t >= maxDur) {
    s.pauseTimer += dt;
    if (s.pauseTimer >= 2.2) {
      resetSec1Replay(s);
    }
    return;
  }

  s.t = Math.min(maxDur, s.t + dt * 1.35);
  s.sampleAcc += dt;
  if (s.sampleAcc >= 1 / 30) {
    s.sampleAcc -= 1 / 30;
    const st = samplePolicyAtTime(s.activePolicy, s.t);
    s.histV.push(st.v);
    s.histF.push(st.fuelRate);
  }
}

export function initSection1(rootEl) {
  const s = createSec1Model();
  resetSec1Replay(s);

  rootEl.innerHTML = `
    <div class="sim-header">
      <h3 class="sim-title">Lab 1 · 2D Car: Time vs. Fuel Pareto Frontier</h3>
      <div class="sim-header-actions">
        <div class="seg-group" role="group" aria-label="Display mode">
          <button type="button" class="seg-btn" data-mode="single" data-value="single" aria-pressed="true">Single Policy</button>
          <button type="button" class="seg-btn" data-mode="race" data-value="race" aria-pressed="false">Race All 3 (Fast / Bal / Eco)</button>
        </div>
        <button type="button" class="sim-btn reset-btn" data-role="reset">Replay</button>
      </div>
    </div>
    <div class="metrics-bar">
      <span class="metric-pill mo-badge-info">Arrival Time <strong data-m="time">--</strong></span>
      <span class="metric-pill mo-badge-feasible">Total Fuel <strong data-m="fuel">--</strong></span>
      <span class="metric-pill">Peak Speed <strong data-m="vpeak">--</strong></span>
      <span class="metric-pill">Path Length <strong data-m="dist">--</strong></span>
      <span class="metric-pill">Eco Cruise v<sub>eco</sub> <strong data-m="veco">--</strong></span>
    </div>
    <div class="sim-canvas-wrap tall">
      <canvas aria-label="Interactive 2D car multi-objective Pareto optimization simulation"></canvas>
    </div>
    <div class="sim-controls">
      <div class="ctrl-row">
        <span class="ctrl-row-label">Presets:</span>
        <button type="button" class="sim-btn" data-preset="eco">Eco Min-Fuel (w = 0)</button>
        <button type="button" class="sim-btn" data-preset="balanced">Balanced (w = 0.50)</button>
        <button type="button" class="sim-btn" data-preset="fast">Fastest Arrival (w = 1)</button>
        <label class="ctrl-check">
          <input type="checkbox" data-role="zone" checked>
          <span>Headwind / Grade Zone</span>
        </label>
        <label class="ctrl-check">
          <input type="checkbox" data-role="regen">
          <span>Regen Braking (EV)</span>
        </label>
        <span class="ctrl-hint">Drag destination, wind zone, or click Pareto curve</span>
      </div>
      <label class="ctrl-group" style="grid-column: span 2;">
        <span class="ctrl-label"><span>Objective Preference (0 = Min Fuel &harr; 1 = Min Time)</span><span class="ctrl-val" data-val="weight">w = 0.50</span></span>
        <input type="range" data-slider="weight" min="0" max="1" step="0.01" value="0.50">
      </label>
      <label class="ctrl-group">
        <span class="ctrl-label"><span>Headwind Penalty</span><span class="ctrl-val" data-val="wind">2.2&times; drag</span></span>
        <input type="range" data-slider="wind" min="0" max="4.5" step="0.1" value="2.2">
      </label>
    </div>
    <div class="try-box">
      <strong>Try this:</strong>
      <ul>
        <li>Switch to <strong>Race All 3</strong>: watch the <strong>Fast</strong> car blast straight through the headwind zone at peak throttle while the <strong>Eco</strong> car takes a longer curved detour around the drag pocket and glides in using less than half the fuel.</li>
        <li><strong>Click directly on the Pareto Frontier plot</strong> (top-right): notice that every point on the blue curve is non-dominated — you cannot cut time without burning more fuel, and all grey dots above-right are strictly suboptimal.</li>
        <li>Toggle <strong>Regen Braking (EV)</strong> and drag the orange <strong>Headwind Zone</strong> across the map to watch the entire Pareto frontier shift in real time.</li>
      </ul>
    </div>
  `;

  const canvas = rootEl.querySelector('canvas');
  const modeBtns = [...rootEl.querySelectorAll('[data-mode]')];
  const resetBtn = rootEl.querySelector('[data-role="reset"]');
  const zoneCheck = rootEl.querySelector('[data-role="zone"]');
  const regenCheck = rootEl.querySelector('[data-role="regen"]');
  const weightSlider = rootEl.querySelector('[data-slider="weight"]');
  const windSlider = rootEl.querySelector('[data-slider="wind"]');
  const weightVal = rootEl.querySelector('[data-val="weight"]');
  const windVal = rootEl.querySelector('[data-val="wind"]');

  const mEls = {
    time: rootEl.querySelector('[data-m="time"]'),
    fuel: rootEl.querySelector('[data-m="fuel"]'),
    vpeak: rootEl.querySelector('[data-m="vpeak"]'),
    dist: rootEl.querySelector('[data-m="dist"]'),
    veco: rootEl.querySelector('[data-m="veco"]'),
  };

  function updateReadouts() {
    weightVal.textContent = `w = ${s.weightTime.toFixed(2)}`;
    windVal.textContent = `${s.windStrength.toFixed(1)}× drag`;
    const p = s.activePolicy;
    mEls.time.textContent = `${p.time.toFixed(2)} s`;
    mEls.fuel.textContent = `${p.fuel.toFixed(1)} u`;
    mEls.vpeak.textContent = `${p.peakV.toFixed(1)} m/s`;
    mEls.dist.textContent = `${p.distance.toFixed(1)} m`;
    mEls.veco.textContent = `${ecoCruiseSpeed().toFixed(1)} m/s`;
  }

  let layout = { map: null, pareto: null, plot: null };
  let dragMode = null; // 'target' | 'zone' | 'pareto'

  function mapToWorld(px, py) {
    const m = layout.map;
    if (!m) return { x: s.targetX, y: s.targetY };
    const pad = 16;
    const wx = ((px - (m.x + pad)) / Math.max(1, m.w - pad * 2)) * SEC1_CONSTANTS.W;
    const wy = ((py - (m.y + 28)) / Math.max(1, m.h - 42)) * SEC1_CONSTANTS.H;
    return { x: wx, y: wy };
  }

  function worldToMap(wx, wy) {
    const m = layout.map;
    const pad = 16;
    return {
      x: m.x + pad + (wx / SEC1_CONSTANTS.W) * (m.w - pad * 2),
      y: m.y + 28 + (wy / SEC1_CONSTANTS.H) * (m.h - 42),
    };
  }

  function paretoPointToCanvas(p) {
    const r = layout.pareto;
    const { tMin, tMax, fMin, fMax } = s.paretoData.bounds;
    const padL = 44;
    const padR = 14;
    const padT = 28;
    const padB = 26;
    const pw = Math.max(20, r.w - padL - padR);
    const ph = Math.max(20, r.h - padT - padB);
    const tHi = tMax + (tMax - tMin) * 0.18;
    const tLo = Math.max(0, tMin - (tMax - tMin) * 0.08);
    const fHi = fMax + (fMax - fMin) * 0.22;
    const fLo = Math.max(0, fMin - (fMax - fMin) * 0.10);
    return {
      x: r.x + padL + ((p.time - tLo) / Math.max(1e-4, tHi - tLo)) * pw,
      y: r.y + padT + ph - ((p.fuel - fLo) / Math.max(1e-4, fHi - fLo)) * ph,
      plotRect: { x: r.x + padL, y: r.y + padT, w: pw, h: ph, tLo, tHi, fLo, fHi },
    };
  }

  function pickParetoFromPointer(px, py) {
    const pareto = s.paretoData.pareto;
    let bestI = 0;
    let bestD = Infinity;
    for (let i = 0; i < pareto.length; i++) {
      const pt = paretoPointToCanvas(pareto[i]);
      const d = Math.hypot(px - pt.x, py - pt.y);
      if (d < bestD) {
        bestD = d;
        bestI = i;
      }
    }
    s.activeIndex = bestI;
    s.activePolicy = pareto[bestI];
    // Approximate equivalent weight w from frontier position
    s.weightTime = pareto.length > 1 ? 1 - bestI / (pareto.length - 1) : 0.5;
    weightSlider.value = s.weightTime.toFixed(2);
    resetSec1Replay(s);
    updateReadouts();
  }

  bindSegGroup(modeBtns, (val) => {
    s.mode = val;
    resetSec1Replay(s);
    loop.drawNow();
  });

  for (const btn of rootEl.querySelectorAll('[data-preset]')) {
    btn.addEventListener('click', () => {
      const p = btn.dataset.preset;
      s.weightTime = p === 'eco' ? 0.0 : p === 'fast' ? 1.0 : 0.5;
      weightSlider.value = s.weightTime.toFixed(2);
      const sel = selectParetoByWeight(s.paretoData, s.weightTime);
      s.activePolicy = sel.policy;
      s.activeIndex = sel.index;
      resetSec1Replay(s);
      updateReadouts();
      loop.drawNow();
    });
  }

  weightSlider.addEventListener('input', () => {
    s.weightTime = parseFloat(weightSlider.value);
    const sel = selectParetoByWeight(s.paretoData, s.weightTime);
    s.activePolicy = sel.policy;
    s.activeIndex = sel.index;
    resetSec1Replay(s);
    updateReadouts();
  });

  windSlider.addEventListener('input', () => {
    s.windStrength = parseFloat(windSlider.value);
    recomputeSec1Pareto(s);
    resetSec1Replay(s);
    updateReadouts();
  });

  zoneCheck.addEventListener('change', () => {
    s.zone.enabled = zoneCheck.checked;
    windSlider.disabled = !s.zone.enabled;
    recomputeSec1Pareto(s);
    resetSec1Replay(s);
    updateReadouts();
  });

  regenCheck.addEventListener('change', () => {
    s.regen = regenCheck.checked;
    recomputeSec1Pareto(s);
    resetSec1Replay(s);
    updateReadouts();
  });

  resetBtn.addEventListener('click', () => {
    resetSec1Replay(s);
    loop.resetAccumulator();
  });

  attachCanvasDrag(canvas, {
    onStart(pos) {
      if (layout.pareto) {
        const r = layout.pareto;
        if (pos.x >= r.x && pos.x <= r.x + r.w && pos.y >= r.y && pos.y <= r.y + r.h) {
          dragMode = 'pareto';
          pickParetoFromPointer(pos.x, pos.y);
          return true;
        }
      }
      if (layout.map) {
        const m = layout.map;
        if (pos.x >= m.x && pos.x <= m.x + m.w && pos.y >= m.y && pos.y <= m.y + m.h) {
          const tp = worldToMap(s.targetX, s.targetY);
          const zp = worldToMap(s.zone.x, s.zone.y);
          const dT = Math.hypot(pos.x - tp.x, pos.y - tp.y);
          const dZ = s.zone.enabled ? Math.hypot(pos.x - zp.x, pos.y - zp.y) : Infinity;
          if (dT <= 26 || (dT < dZ && dZ > 36)) {
            dragMode = 'target';
          } else if (dZ <= 42) {
            dragMode = 'zone';
          } else {
            dragMode = 'target';
          }
          handleMapDrag(pos);
          return true;
        }
      }
      return false;
    },
    onMove(pos) {
      if (dragMode === 'pareto') {
        pickParetoFromPointer(pos.x, pos.y);
      } else if (dragMode === 'target' || dragMode === 'zone') {
        handleMapDrag(pos);
      }
    },
    onEnd() {
      dragMode = null;
    },
  });

  function handleMapDrag(pos) {
    const wpt = mapToWorld(pos.x, pos.y);
    if (dragMode === 'target') {
      s.targetX = clamp(wpt.x, 42, SEC1_CONSTANTS.W - 8);
      s.targetY = clamp(wpt.y, 10, SEC1_CONSTANTS.H - 10);
    } else if (dragMode === 'zone') {
      s.zone.x = clamp(wpt.x, 26, SEC1_CONSTANTS.W - 22);
      s.zone.y = clamp(wpt.y, 12, SEC1_CONSTANTS.H - 12);
    }
    recomputeSec1Pareto(s);
    resetSec1Replay(s);
    updateReadouts();
  }

  function drawCarSprite(ctx, px, py, heading, color, accel, label, labelOffsetY = -12) {
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(heading);

    // Subtle brake or throttle glow
    if (accel > 0.6) {
      ctx.fillStyle = 'rgba(251, 191, 36, 0.75)';
      ctx.beginPath();
      ctx.moveTo(-11, -3);
      ctx.lineTo(-17 - Math.min(8, accel * 1.1), 0);
      ctx.lineTo(-11, 3);
      ctx.closePath();
      ctx.fill();
    } else if (accel < -0.6) {
      ctx.fillStyle = 'rgba(248, 113, 113, 0.9)';
      ctx.fillRect(-12, -5.5, 2.5, 3);
      ctx.fillRect(-12, 2.5, 2.5, 3);
    }

    // Chassis
    ctx.fillStyle = color;
    ctx.strokeStyle = '#0b0e14';
    ctx.lineWidth = 1.4;
    roundRect(ctx, -11, -6, 22, 12, 3.5);
    ctx.fill();
    ctx.stroke();

    // Windshield
    ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
    roundRect(ctx, 1, -4.2, 5.5, 8.4, 1.5);
    ctx.fill();
    ctx.restore();

    if (label) {
      ctx.save();
      ctx.fillStyle = color;
      ctx.font = `600 10px ${FONT_MONO}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = labelOffsetY < 0 ? 'bottom' : 'top';
      ctx.fillText(label, px, py + labelOffsetY);
      ctx.restore();
    }
  }

  function drawPathRibbon(ctx, policy, color, width, dash = null, alpha = 1) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.globalAlpha = alpha;
    if (dash) ctx.setLineDash(dash);
    ctx.beginPath();
    for (let i = 0; i < policy.frames.length; i++) {
      const pt = worldToMap(policy.frames[i].x, policy.frames[i].y);
      if (i === 0) ctx.moveTo(pt.x, pt.y);
      else ctx.lineTo(pt.x, pt.y);
    }
    ctx.stroke();
    ctx.restore();
  }

  function render(ctx, W, H) {
    ctx.fillStyle = COLORS.bg;
    ctx.fillRect(0, 0, W, H);

    const pad = 10;
    const gap = 10;
    const stacked = W < 560;
    if (stacked) {
      const mapH = Math.round((H - pad * 2 - gap * 2) * 0.42);
      const parH = Math.round((H - pad * 2 - gap * 2) * 0.34);
      const plotH = H - pad * 2 - gap * 2 - mapH - parH;
      layout.map = { x: pad, y: pad, w: W - pad * 2, h: mapH };
      layout.pareto = { x: pad, y: pad + mapH + gap, w: W - pad * 2, h: parH };
      layout.plot = { x: pad, y: pad + mapH + gap + parH + gap, w: W - pad * 2, h: plotH };
    } else {
      const leftW = Math.round((W - pad * 2 - gap) * 0.56);
      const rightW = W - pad * 2 - gap - leftW;
      const rightTopH = Math.round((H - pad * 2 - gap) * 0.58);
      const rightBotH = H - pad * 2 - gap - rightTopH;

      layout.map = { x: pad, y: pad, w: leftW, h: H - pad * 2 };
      layout.pareto = { x: pad + leftW + gap, y: pad, w: rightW, h: rightTopH };
      layout.plot = { x: pad + leftW + gap, y: pad + rightTopH + gap, w: rightW, h: rightBotH };
    }

    // ---- LEFT PANEL: 2D DRIVING ARENA ----
    const m = layout.map;
    drawPanel(ctx, m.x, m.y, m.w, m.h, '2D Driving Plane · Trajectory & Drag');

    // Subtle spatial grid
    ctx.save();
    ctx.beginPath();
    ctx.rect(m.x + 1, m.y + 24, m.w - 2, m.h - 25);
    ctx.clip();

    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 1;
    for (let gx = 0; gx <= SEC1_CONSTANTS.W; gx += 20) {
      const pTop = worldToMap(gx, 0);
      const pBot = worldToMap(gx, SEC1_CONSTANTS.H);
      ctx.beginPath();
      ctx.moveTo(pTop.x, pTop.y);
      ctx.lineTo(pBot.x, pBot.y);
      ctx.stroke();
    }
    for (let gy = 0; gy <= SEC1_CONSTANTS.H; gy += 18) {
      const pL = worldToMap(0, gy);
      const pR = worldToMap(SEC1_CONSTANTS.W, gy);
      ctx.beginPath();
      ctx.moveTo(pL.x, pL.y);
      ctx.lineTo(pR.x, pR.y);
      ctx.stroke();
    }

    // Headwind / Grade Zone
    if (s.zone.enabled && s.windStrength > 0.05) {
      const zc = worldToMap(s.zone.x, s.zone.y);
      const zEdge = worldToMap(s.zone.x + s.zone.r, s.zone.y);
      const rPx = Math.abs(zEdge.x - zc.x);
      const intensity = clamp(s.windStrength / 4.5, 0.15, 1);

      const grad = ctx.createRadialGradient(zc.x, zc.y, rPx * 0.1, zc.x, zc.y, rPx * 1.45);
      grad.addColorStop(0, `rgba(245, 158, 11, ${0.34 * intensity})`);
      grad.addColorStop(0.65, `rgba(245, 158, 11, ${0.14 * intensity})`);
      grad.addColorStop(1, 'rgba(245, 158, 11, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(zc.x, zc.y, rPx * 1.45, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = 'rgba(245, 158, 11, 0.55)';
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.arc(zc.x, zc.y, rPx, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Wind arrows inside zone
      for (let row = -1; row <= 1; row++) {
        const wy = zc.y + row * rPx * 0.45;
        drawArrow(ctx, zc.x + rPx * 0.35, wy, zc.x - rPx * 0.35, wy, 'rgba(251, 191, 36, 0.5)', 1.2, 5);
      }
      ctx.fillStyle = COLORS.warn;
      ctx.font = `600 10px ${FONT_MONO}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(`HIGH DRAG (${s.windStrength.toFixed(1)}×)`, zc.x, zc.y + rPx + 4);
    }

    // Ghost paths (Fast, Balanced, Eco)
    drawPathRibbon(ctx, s.fastPolicy, COLORS.danger, s.mode === 'race' ? 2.0 : 1.3, [5, 4], s.mode === 'race' ? 0.65 : 0.35);
    drawPathRibbon(ctx, s.ecoPolicy, COLORS.good, s.mode === 'race' ? 2.0 : 1.3, [5, 4], s.mode === 'race' ? 0.65 : 0.35);
    if (s.mode === 'race') {
      drawPathRibbon(ctx, s.balPolicy, COLORS.primary, 2.0, [5, 4], 0.65);
    }

    // Active selected path
    if (s.mode === 'single') {
      drawPathRibbon(ctx, s.activePolicy, COLORS.primary, 2.8, null, 0.92);
    }

    // Start & Destination markers
    const pStart = worldToMap(SEC1_CONSTANTS.START_X, SEC1_CONSTANTS.START_Y);
    ctx.fillStyle = COLORS.muted;
    ctx.beginPath();
    ctx.arc(pStart.x, pStart.y, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = `600 10px ${FONT_MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText('START', pStart.x, pStart.y + 8);

    const pDest = worldToMap(s.targetX, s.targetY);
    ctx.strokeStyle = COLORS.target;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(pDest.x, pDest.y, 9, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(245, 158, 11, 0.25)';
    ctx.fill();
    ctx.fillStyle = COLORS.target;
    ctx.beginPath();
    ctx.arc(pDest.x, pDest.y, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.textBaseline = 'bottom';
    ctx.fillText('DEST (v=0)', pDest.x, pDest.y - 12);

    // Draw live car(s)
    if (s.mode === 'race') {
      const racers = [
        { pol: s.fastPolicy, color: COLORS.danger, tag: 'FAST', dy: -22 },
        { pol: s.balPolicy, color: COLORS.primary, tag: 'BAL', dy: 13 },
        { pol: s.ecoPolicy, color: COLORS.good, tag: 'ECO', dy: 25 },
      ];
      for (const r of racers) {
        const st = samplePolicyAtTime(r.pol, s.t);
        const cp = worldToMap(st.x, st.y);
        drawCarSprite(ctx, cp.x, cp.y, st.heading, r.color, st.a, `${r.tag} ${st.fuel.toFixed(0)}u`, r.dy);
      }
    } else {
      const st = samplePolicyAtTime(s.activePolicy, s.t);
      const cp = worldToMap(st.x, st.y);
      // Velocity vector
      if (st.v > 0.5) {
        const vLen = st.v * 2.0;
        drawArrow(
          ctx,
          cp.x,
          cp.y,
          cp.x + Math.cos(st.heading) * vLen,
          cp.y + Math.sin(st.heading) * vLen,
          COLORS.good,
          1.8,
          6
        );
      }
      drawCarSprite(ctx, cp.x, cp.y, st.heading, COLORS.primary, st.a, `${st.v.toFixed(1)} m/s`, -12);
    }

    // Bottom status bar inside map
    const stAct = samplePolicyAtTime(s.activePolicy, s.t);
    ctx.fillStyle = 'rgba(11, 14, 20, 0.78)';
    roundRect(ctx, m.x + 10, m.y + m.h - 28, m.w - 20, 20, 4);
    ctx.fill();
    ctx.fillStyle = COLORS.text;
    ctx.font = `10px ${FONT_MONO}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      `t=${stAct.t.toFixed(1)}s / ${s.activePolicy.time.toFixed(1)}s   fuel=${stAct.fuel.toFixed(1)}u   burn=${stAct.fuelRate.toFixed(2)} u/s`,
      m.x + 16,
      m.y + m.h - 18
    );

    ctx.restore();

    // ---- RIGHT TOP: PARETO FRONTIER (Time vs Fuel) ----
    const pr = layout.pareto;
    drawPanel(ctx, pr.x, pr.y, pr.w, pr.h, 'Pareto Frontier (Click to Pick)');

    const pareto = s.paretoData.pareto;
    const samplePt = paretoPointToCanvas(pareto[0]);
    const box = samplePt.plotRect;

    ctx.save();
    // Grid lines
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 1;
    for (let i = 0; i <= 3; i++) {
      const f = i / 3;
      const gx = box.x + f * box.w;
      const gy = box.y + f * box.h;
      ctx.beginPath();
      ctx.moveTo(gx, box.y);
      ctx.lineTo(gx, box.y + box.h);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(box.x, gy);
      ctx.lineTo(box.x + box.w, gy);
      ctx.stroke();
    }

    // Clip plot region
    ctx.save();
    ctx.beginPath();
    ctx.rect(box.x, box.y, box.w, box.h);
    ctx.clip();

    // Shade Infeasible Region (below-left of Pareto curve)
    ctx.fillStyle = 'rgba(248, 113, 113, 0.08)';
    ctx.beginPath();
    ctx.moveTo(box.x, box.y + box.h);
    ctx.lineTo(box.x, box.y);
    for (let i = 0; i < pareto.length; i++) {
      const pt = paretoPointToCanvas(pareto[i]);
      ctx.lineTo(pt.x, pt.y);
    }
    const lastPt = paretoPointToCanvas(pareto[pareto.length - 1]);
    ctx.lineTo(box.x + box.w, lastPt.y);
    ctx.lineTo(box.x + box.w, box.y + box.h);
    ctx.closePath();
    ctx.fill();

    // Dominated suboptimal candidates
    ctx.fillStyle = 'rgba(148, 163, 184, 0.36)';
    for (const d of s.paretoData.dominated) {
      const pt = paretoPointToCanvas(d);
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 2.3, 0, Math.PI * 2);
      ctx.fill();
    }

    // Pareto frontier curve
    ctx.strokeStyle = COLORS.primary;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    for (let i = 0; i < pareto.length; i++) {
      const pt = paretoPointToCanvas(pareto[i]);
      if (i === 0) ctx.moveTo(pt.x, pt.y);
      else ctx.lineTo(pt.x, pt.y);
    }
    ctx.stroke();

    // Pareto vertices
    for (let i = 0; i < pareto.length; i++) {
      const pt = paretoPointToCanvas(pareto[i]);
      ctx.fillStyle = i === 0 ? COLORS.danger : i === pareto.length - 1 ? COLORS.good : COLORS.primary;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, i === 0 || i === pareto.length - 1 ? 3.5 : 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Active selected marker
    const actPt = paretoPointToCanvas(s.activePolicy);
    ctx.strokeStyle = COLORS.target;
    ctx.lineWidth = 1.2;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(actPt.x, box.y + box.h);
    ctx.lineTo(actPt.x, actPt.y);
    ctx.lineTo(box.x, actPt.y);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = COLORS.target;
    ctx.beginPath();
    ctx.arc(actPt.x, actPt.y, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = COLORS.bg;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Region labels
    ctx.font = `600 9px ${FONT_MONO}`;
    ctx.fillStyle = 'rgba(248, 113, 113, 0.72)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText('INFEASIBLE', box.x + 6, box.y + box.h - 6);

    ctx.fillStyle = 'rgba(148, 163, 184, 0.72)';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillText('DOMINATED (suboptimal)', box.x + box.w - 6, box.y + 6);

    ctx.restore(); // end clip

    // Axes border + tick labels
    ctx.strokeStyle = COLORS.axis;
    ctx.strokeRect(box.x, box.y, box.w, box.h);

    ctx.fillStyle = COLORS.muted;
    ctx.font = `9px ${FONT_MONO}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let i = 0; i <= 2; i++) {
      const f = i / 2;
      const val = box.fLo + f * (box.fHi - box.fLo);
      const gy = box.y + box.h - f * box.h;
      ctx.fillText(`${val.toFixed(0)}u`, box.x - 4, gy);
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let i = 0; i <= 2; i++) {
      const f = i / 2;
      const val = box.tLo + f * (box.tHi - box.tLo);
      const gx = box.x + f * box.w;
      ctx.fillText(`${val.toFixed(1)}s`, gx, box.y + box.h + 4);
    }
    ctx.fillStyle = COLORS.text;
    ctx.font = `600 9.5px ${FONT_MONO}`;
    ctx.fillText('Time to Arrival T (s) →', box.x + box.w * 0.5, box.y + box.h + 15);
    ctx.restore();

    // ---- RIGHT BOTTOM: SPEED & FUEL RATE STRIP CHART ----
    drawStripChart(ctx, layout.plot, {
      title: 'Speed & Burn',
      min: 0,
      max: 26,
      yTicks: 3,
      unit: '',
      windowSamples: SAMPLE_WINDOW,
      refLines: [
        { value: ecoCruiseSpeed(), color: 'rgba(52, 211, 153, 0.65)', dash: [4, 4], width: 1.2 },
      ],
      traces: [
        { buffer: s.histV, color: COLORS.primary, label: 'v (m/s)', width: 1.8 },
        { buffer: s.histF, color: COLORS.warn, label: 'fuel/s', width: 1.5 },
      ],
    });
  }

  updateReadouts();
  const loop = createSimLoop({
    canvas,
    step: (dt) => stepSec1Model(s, dt),
    render,
  });
}
