import {
  COLORS,
  FONT_MONO,
  RingBuffer,
  attachCanvasDrag,
  clamp,
  createSimLoop,
  drawArrow,
  drawPanel,
  drawRadarChart,
  drawStripChart,
  matDiag,
  matEye,
  matMul,
  matAdd,
  roundRect,
  solveDARE,
} from './sim-utils.js';

export const SEC2_CONSTANTS = {
  M: 1.6,
  G: 9.81,
  L: 0.55,
  I: 0.22,
  T_MAX: 16.5,
  C_V: 0.16,
  C_W: 0.12,
  X_MIN: -11,
  X_MAX: 11,
  Z_MIN: 1.0,
  Z_MAX: 12.5,
};

export const LQR_PRESETS = {
  racer: { qPos: 22.0, qTilt: 6.0, qVel: 3.0, rEffort: 0.14, label: 'Agile Racer' },
  balanced: { qPos: 8.0, qTilt: 24.0, qVel: 4.5, rEffort: 0.55, label: 'Balanced LQR' },
  cinema: { qPos: 3.5, qTilt: 95.0, qVel: 7.5, rEffort: 0.85, label: 'Cinema Gimbal' },
  eco: { qPos: 2.2, qTilt: 22.0, qVel: 3.5, rEffort: 4.00, label: 'Battery Saver' },
};

const SAMPLE_WINDOW = 300;
const TRAIL_MAX = 200;

export function buildDroneLinearModel(dt = 0.025) {
  const C = SEC2_CONSTANTS;
  // State: [x, z, theta, vx, vz, omega]
  // Input: [dT_L, dT_R]
  const A = [
    [0, 0, 0, 1, 0, 0],
    [0, 0, 0, 0, 1, 0],
    [0, 0, 0, 0, 0, 1],
    [0, 0, C.G, -C.C_V, 0, 0],
    [0, 0, 0, 0, -C.C_V, 0],
    [0, 0, 0, 0, 0, -C.C_W],
  ];
  const B = [
    [0, 0],
    [0, 0],
    [0, 0],
    [0, 0],
    [1 / C.M, 1 / C.M],
    [C.L / C.I, -C.L / C.I],
  ];

  // 2nd-order Taylor discretization: Ad = I + A dt + 0.5 A^2 dt^2, Bd = (I dt + 0.5 A dt^2) B
  const I6 = matEye(6);
  const A2 = matMul(A, A);
  const Ad = matEye(6);
  for (let i = 0; i < 6; i++) {
    for (let j = 0; j < 6; j++) {
      Ad[i][j] = I6[i][j] + A[i][j] * dt + 0.5 * A2[i][j] * dt * dt;
    }
  }
  const M_b = matEye(6);
  for (let i = 0; i < 6; i++) {
    for (let j = 0; j < 6; j++) {
      M_b[i][j] = I6[i][j] * dt + 0.5 * A[i][j] * dt * dt;
    }
  }
  const Bd = matMul(M_b, B);
  return { Ad, Bd };
}

const LINEAR_DRONE = buildDroneLinearModel(0.025);

export function solveDroneLQR(weights) {
  // Scale angular weights from rad^2 to match meter^2 error scale naturally
  const qThetaEff = weights.qTilt * 14.0;
  const Q = matDiag([
    weights.qPos,
    weights.qPos * 1.15,
    qThetaEff,
    weights.qVel,
    weights.qVel,
    qThetaEff * 0.14 + weights.qVel * 0.65,
  ]);
  const R = matDiag([weights.rEffort, weights.rEffort]);
  const { K } = solveDARE(LINEAR_DRONE.Ad, LINEAR_DRONE.Bd, Q, R, 360, 1e-7);
  return K;
}

function stepDronePhysics(st, targetX, targetZ, K, dt, gustX = 0) {
  const C = SEC2_CONSTANTS;
  const tHover = (C.M * C.G) / 2;
  const err = [
    st.x - targetX,
    st.z - targetZ,
    st.theta,
    st.vx,
    st.vz,
    st.omega,
  ];

  let dTL = 0;
  let dTR = 0;
  for (let j = 0; j < 6; j++) {
    dTL -= K[0][j] * err[j];
    dTR -= K[1][j] * err[j];
  }

  const tL = clamp(tHover + dTL, 0, C.T_MAX);
  const tR = clamp(tHover + dTR, 0, C.T_MAX);
  const totalT = tL + tR;

  const ax = (totalT * Math.sin(st.theta)) / C.M - C.C_V * st.vx + gustX;
  const az = (totalT * Math.cos(st.theta)) / C.M - C.G - C.C_V * st.vz;
  const alpha = (C.L * (tL - tR)) / C.I - C.C_W * st.omega;

  st.vx += ax * dt;
  st.vz += az * dt;
  st.omega += alpha * dt;
  st.x += st.vx * dt;
  st.z += st.vz * dt;
  st.theta = clamp(st.theta + st.omega * dt, -1.05, 1.05);

  if (st.x < C.X_MIN) {
    st.x = C.X_MIN;
    if (st.vx < 0) st.vx = 0;
  } else if (st.x > C.X_MAX) {
    st.x = C.X_MAX;
    if (st.vx > 0) st.vx = 0;
  }
  if (st.z < C.Z_MIN) {
    st.z = C.Z_MIN;
    if (st.vz < 0) st.vz = 0;
  } else if (st.z > C.Z_MAX) {
    st.z = C.Z_MAX;
    if (st.vz > 0) st.vz = 0;
  }

  st.tL = tL;
  st.tR = tR;
  return { tL, tR, dTL: tL - tHover, dTR: tR - tHover };
}

/**
 * Deterministic 6-second step benchmark to quantify the 4D output space tradeoffs
 * instantaneously as the user adjusts Q and R.
 */
export function evaluateLQRBenchmark(K) {
  const C = SEC2_CONSTANTS;
  const st = { x: -5.0, z: 4.5, theta: 0, vx: 0, vz: 0, omega: 0, tL: 0, tR: 0 };
  const tx = 5.0;
  const tz = 8.0;
  const dt = 0.01;
  const totalT = 7.0;
  const steps = Math.round(totalT / dt);

  let lastUnsettled = 0;
  let peakTiltDeg = 0;
  let energy = 0;
  let peakThrust = 0;

  for (let i = 0; i < steps; i++) {
    const t = i * dt;
    const { tL, tR, dTL, dTR } = stepDronePhysics(st, tx, tz, K, dt, 0);
    const dist = Math.hypot(st.x - tx, st.z - tz);
    if (dist > 0.3) lastUnsettled = t;
    const deg = Math.abs((st.theta * 180) / Math.PI);
    if (deg > peakTiltDeg) peakTiltDeg = deg;
    energy += (dTL * dTL + dTR * dTR) * dt;
    peakThrust = Math.max(peakThrust, tL, tR);
  }

  const settlingTime = lastUnsettled + dt;
  const headroomPct = Math.max(0, (1 - peakThrust / C.T_MAX) * 100);

  // Normalized 0..1 scores (higher = better) for radar visualization
  const scoreSpeed = clamp(1 - (settlingTime - 1.3) / 4.8, 0.08, 1.0);
  const scoreLevel = clamp(1 - peakTiltDeg / 42.0, 0.08, 1.0);
  const scoreEconomy = clamp(1 - Math.log10(1 + energy / 15) / 1.55, 0.08, 1.0);
  const scoreMargin = clamp(headroomPct / 50.0, 0.08, 1.0);

  return {
    settlingTime,
    peakTiltDeg,
    energy,
    peakThrust,
    headroomPct,
    radar: [scoreSpeed, scoreLevel, scoreEconomy, scoreMargin],
  };
}

const BALANCED_REF_BENCH = evaluateLQRBenchmark(solveDroneLQR(LQR_PRESETS.balanced));

export function createSec2Model() {
  const weights = { ...LQR_PRESETS.balanced };
  const K = solveDroneLQR(weights);
  const bench = evaluateLQRBenchmark(K);
  return {
    ...weights,
    K,
    bench,
    targetX: 5.0,
    targetZ: 8.0,
    x: -5.0,
    z: 4.5,
    theta: 0,
    vx: 0,
    vz: 0,
    omega: 0,
    tL: (SEC2_CONSTANTS.M * SEC2_CONSTANTS.G) / 2,
    tR: (SEC2_CONSTANTS.M * SEC2_CONSTANTS.G) / 2,
    gustTimer: 0,
    gustDir: 1,
    rotorPhase: 0,
    t: 0,
    sampleAcc: 0,
    trailAcc: 0,
    trail: new RingBuffer(TRAIL_MAX),
    histTL: new RingBuffer(SAMPLE_WINDOW),
    histTR: new RingBuffer(SAMPLE_WINDOW),
    histTilt: new RingBuffer(SAMPLE_WINDOW),
  };
}

export function resetSec2Model(s, startX = -5.0, startZ = 4.5) {
  const tHover = (SEC2_CONSTANTS.M * SEC2_CONSTANTS.G) / 2;
  s.x = startX;
  s.z = startZ;
  s.theta = 0;
  s.vx = 0;
  s.vz = 0;
  s.omega = 0;
  s.tL = tHover;
  s.tR = tHover;
  s.gustTimer = 0;
  s.t = 0;
  s.sampleAcc = 0;
  s.trailAcc = 0;
  s.trail.clear();
  s.histTL.clear();
  s.histTR.clear();
  s.histTilt.clear();
  s.trail.push({ x: s.x, z: s.z });
  s.histTL.push(tHover);
  s.histTR.push(tHover);
  s.histTilt.push(0);
}

export function recomputeSec2LQR(s) {
  s.K = solveDroneLQR(s);
  s.bench = evaluateLQRBenchmark(s.K);
}

export function stepSec2Model(s, dt) {
  let gustX = 0;
  if (s.gustTimer > 0) {
    gustX = s.gustDir * 6.5;
    s.gustTimer = Math.max(0, s.gustTimer - dt);
  }
  stepDronePhysics(s, s.targetX, s.targetZ, s.K, dt, gustX);
  s.t += dt;
  s.rotorPhase += dt * (18 + 0.9 * (s.tL + s.tR));

  s.sampleAcc += dt;
  if (s.sampleAcc >= 1 / 30) {
    s.sampleAcc -= 1 / 30;
    s.histTL.push(s.tL);
    s.histTR.push(s.tR);
    s.histTilt.push((s.theta * 180) / Math.PI);
  }
  s.trailAcc += dt;
  if (s.trailAcc >= 1 / 24) {
    s.trailAcc -= 1 / 24;
    s.trail.push({ x: s.x, z: s.z });
  }
}

export function initSection2(rootEl) {
  const s = createSec2Model();
  resetSec2Model(s);

  rootEl.innerHTML = `
    <div class="sim-header">
      <h3 class="sim-title">Lab 2 · Coupled MIMO LQR: 6-State Twin-Rotor Cargo Drone</h3>
      <div class="sim-header-actions">
        <button type="button" class="sim-btn warn-btn" data-role="gust">Crosswind Gust</button>
        <button type="button" class="sim-btn" data-role="step">Step Test (&minus;5 &rarr; +5)</button>
        <button type="button" class="sim-btn reset-btn" data-role="reset">Reset</button>
      </div>
    </div>
    <div class="metrics-bar">
      <span class="metric-pill mo-badge-info">Settling Time <strong data-m="ts">--</strong></span>
      <span class="metric-pill" data-pill="tilt">Peak Tilt |&theta;| <strong data-m="tilt">--</strong></span>
      <span class="metric-pill mo-badge-feasible">Control Energy <strong data-m="energy">--</strong></span>
      <span class="metric-pill">Thrust Headroom <strong data-m="margin">--</strong></span>
      <span class="metric-pill">Gain K<sub>x</sub> / K<sub>&theta;</sub> <strong data-m="gain">--</strong></span>
    </div>
    <div class="sim-canvas-wrap tall">
      <canvas aria-label="Interactive MIMO LQR twin-rotor drone simulation"></canvas>
    </div>
    <div class="sim-controls">
      <div class="ctrl-row">
        <span class="ctrl-row-label">MIMO Cost Presets:</span>
        <button type="button" class="sim-btn" data-preset="racer">Agile Racer</button>
        <button type="button" class="sim-btn" data-preset="balanced">Balanced LQR</button>
        <button type="button" class="sim-btn" data-preset="cinema">Cinema Gimbal (Flat)</button>
        <button type="button" class="sim-btn" data-preset="eco">Battery Saver</button>
        <span class="ctrl-hint">Drag target crosshairs anywhere in arena</span>
      </div>
      <label class="ctrl-group">
        <span class="ctrl-label"><span>Position Priority Q<sub>pos</sub></span><span class="ctrl-val" data-val="qPos">8.0</span></span>
        <input type="range" data-slider="qPos" min="0.5" max="40" step="0.5" value="8.0">
      </label>
      <label class="ctrl-group">
        <span class="ctrl-label"><span>Tilt Penalty Q<sub>&theta;</sub></span><span class="ctrl-val" data-val="qTilt">24.0</span></span>
        <input type="range" data-slider="qTilt" min="0.5" max="120" step="0.5" value="24.0">
      </label>
      <label class="ctrl-group">
        <span class="ctrl-label"><span>Damping Priority Q<sub>vel</sub></span><span class="ctrl-val" data-val="qVel">3.5</span></span>
        <input type="range" data-slider="qVel" min="0.5" max="18" step="0.5" value="3.5">
      </label>
      <label class="ctrl-group">
        <span class="ctrl-label"><span>Actuator Effort Cost R</span><span class="ctrl-val" data-val="rEffort">0.55</span></span>
        <input type="range" data-slider="rEffort" min="0.06" max="5.0" step="0.02" value="0.55">
      </label>
    </div>
    <div class="try-box">
      <strong>Try this:</strong>
      <ul>
        <li>Click <strong>Agile Racer</strong> then <strong>Step Test</strong>: the Riccati solver immediately cranks up tilt authority so the drone pitches steeply to sprint across the arena, spilling its yellow level-indicator while using heavy rotor thrust.</li>
        <li>Click <strong>Cinema Gimbal (Flat)</strong> (high <code>Q<sub>&theta;</sub></code>): watch the 4-axis Radar Chart expand on <em>Levelness</em> and <em>Headroom</em> while shrinking on <em>Speed</em> — the drone glides horizontally while keeping its payload nearly flat!</li>
        <li>Hit <strong>Crosswind Gust</strong> while hovering: notice how the coupled <code>2&times;6</code> gain matrix <code>K</code> automatically tilts <em>into</em> the wind using differential thrust <code>(T<sub>L</sub> &minus; T<sub>R</sub>)</code> without losing altitude.</li>
      </ul>
    </div>
  `;

  const canvas = rootEl.querySelector('canvas');
  const sliders = {
    qPos: rootEl.querySelector('[data-slider="qPos"]'),
    qTilt: rootEl.querySelector('[data-slider="qTilt"]'),
    qVel: rootEl.querySelector('[data-slider="qVel"]'),
    rEffort: rootEl.querySelector('[data-slider="rEffort"]'),
  };
  const vals = {
    qPos: rootEl.querySelector('[data-val="qPos"]'),
    qTilt: rootEl.querySelector('[data-val="qTilt"]'),
    qVel: rootEl.querySelector('[data-val="qVel"]'),
    rEffort: rootEl.querySelector('[data-val="rEffort"]'),
  };
  const mEls = {
    ts: rootEl.querySelector('[data-m="ts"]'),
    tilt: rootEl.querySelector('[data-m="tilt"]'),
    energy: rootEl.querySelector('[data-m="energy"]'),
    margin: rootEl.querySelector('[data-m="margin"]'),
    gain: rootEl.querySelector('[data-m="gain"]'),
    tiltPill: rootEl.querySelector('[data-pill="tilt"]'),
  };

  function syncUI() {
    sliders.qPos.value = s.qPos;
    sliders.qTilt.value = s.qTilt;
    sliders.qVel.value = s.qVel;
    sliders.rEffort.value = s.rEffort;
    vals.qPos.textContent = s.qPos.toFixed(1);
    vals.qTilt.textContent = s.qTilt.toFixed(1);
    vals.qVel.textContent = s.qVel.toFixed(1);
    vals.rEffort.textContent = s.rEffort.toFixed(2);

    const b = s.bench;
    mEls.ts.textContent = b.settlingTime >= 6.9 ? '>7.0 s' : `${b.settlingTime.toFixed(2)} s`;
    mEls.tilt.textContent = `${b.peakTiltDeg.toFixed(1)}°`;
    mEls.energy.textContent = `${b.energy.toFixed(0)} N²s`;
    mEls.margin.textContent = `${b.headroomPct.toFixed(0)}%`;
    mEls.gain.textContent = `${Math.abs(s.K[0][0]).toFixed(1)} / ${Math.abs(s.K[0][2]).toFixed(1)}`;

    mEls.tiltPill.classList.remove('mo-badge-feasible', 'mo-badge-warn', 'mo-badge-infeasible');
    if (b.peakTiltDeg <= 14) mEls.tiltPill.classList.add('mo-badge-feasible');
    else if (b.peakTiltDeg <= 26) mEls.tiltPill.classList.add('mo-badge-warn');
    else mEls.tiltPill.classList.add('mo-badge-infeasible');
  }

  for (const key of Object.keys(sliders)) {
    sliders[key].addEventListener('input', () => {
      s[key] = parseFloat(sliders[key].value);
      recomputeSec2LQR(s);
      syncUI();
    });
  }

  for (const btn of rootEl.querySelectorAll('[data-preset]')) {
    btn.addEventListener('click', () => {
      const p = LQR_PRESETS[btn.dataset.preset];
      s.qPos = p.qPos;
      s.qTilt = p.qTilt;
      s.qVel = p.qVel;
      s.rEffort = p.rEffort;
      recomputeSec2LQR(s);
      syncUI();
    });
  }

  rootEl.querySelector('[data-role="gust"]').addEventListener('click', () => {
    s.gustDir = -s.gustDir;
    s.gustTimer = 0.75;
  });

  rootEl.querySelector('[data-role="step"]').addEventListener('click', () => {
    s.targetX = 5.0;
    s.targetZ = 8.0;
    resetSec2Model(s, -5.0, 4.5);
  });

  rootEl.querySelector('[data-role="reset"]').addEventListener('click', () => {
    s.targetX = 5.0;
    s.targetZ = 8.0;
    resetSec2Model(s, -5.0, 4.5);
    loop.resetAccumulator();
  });

  let layout = { arena: null, radar: null, chart: null };

  function worldToArena(wx, wz) {
    const a = layout.arena;
    const padX = 18;
    const padT = 30;
    const padB = 22;
    const C = SEC2_CONSTANTS;
    const px = a.x + padX + ((wx - C.X_MIN) / (C.X_MAX - C.X_MIN)) * (a.w - padX * 2);
    const py = a.y + padT + (1 - (wz - 0) / (C.Z_MAX + 1.0)) * (a.h - padT - padB);
    return { x: px, y: py };
  }

  function arenaToWorld(px, py) {
    const a = layout.arena;
    const padX = 18;
    const padT = 30;
    const padB = 22;
    const C = SEC2_CONSTANTS;
    const wx = C.X_MIN + ((px - (a.x + padX)) / Math.max(1, a.w - padX * 2)) * (C.X_MAX - C.X_MIN);
    const wz = (1 - (py - (a.y + padT)) / Math.max(1, a.h - padT - padB)) * (C.Z_MAX + 1.0);
    return { x: wx, z: wz };
  }

  let draggingTarget = false;
  attachCanvasDrag(canvas, {
    onStart(pos) {
      const a = layout.arena;
      if (!a || pos.x < a.x || pos.x > a.x + a.w || pos.y < a.y || pos.y > a.y + a.h) return false;
      draggingTarget = true;
      const w = arenaToWorld(pos.x, pos.y);
      s.targetX = clamp(w.x, -9.5, 9.5);
      s.targetZ = clamp(w.z, 2.2, 11.2);
      return true;
    },
    onMove(pos) {
      if (!draggingTarget) return;
      const w = arenaToWorld(pos.x, pos.y);
      s.targetX = clamp(w.x, -9.5, 9.5);
      s.targetZ = clamp(w.z, 2.2, 11.2);
    },
    onEnd() {
      draggingTarget = false;
    },
  });

  function render(ctx, W, H) {
    ctx.fillStyle = COLORS.bg;
    ctx.fillRect(0, 0, W, H);

    const pad = 10;
    const gap = 10;
    if (W < 560) {
      const aH = Math.round((H - pad * 2 - gap * 2) * 0.42);
      const rH = Math.round((H - pad * 2 - gap * 2) * 0.34);
      const cH = H - pad * 2 - gap * 2 - aH - rH;
      layout.arena = { x: pad, y: pad, w: W - pad * 2, h: aH };
      layout.radar = { x: pad, y: pad + aH + gap, w: W - pad * 2, h: rH };
      layout.chart = { x: pad, y: pad + aH + gap + rH + gap, w: W - pad * 2, h: cH };
    } else {
      const leftW = Math.round((W - pad * 2 - gap) * 0.56);
      const rightW = W - pad * 2 - gap - leftW;
      const rightTopH = Math.round((H - pad * 2 - gap) * 0.54);
      const rightBotH = H - pad * 2 - gap - rightTopH;

      layout.arena = { x: pad, y: pad, w: leftW, h: H - pad * 2 };
      layout.radar = { x: pad + leftW + gap, y: pad, w: rightW, h: rightTopH };
      layout.chart = { x: pad + leftW + gap, y: pad + rightTopH + gap, w: rightW, h: rightBotH };
    }

    // ---- LEFT: 2D DRONE FLIGHT ARENA ----
    const a = layout.arena;
    drawPanel(ctx, a.x, a.y, a.w, a.h, '2D Twin-Rotor Cargo Drone · Coupled (x, z, θ) Dynamics');

    ctx.save();
    ctx.beginPath();
    ctx.rect(a.x + 1, a.y + 24, a.w - 2, a.h - 25);
    ctx.clip();

    // Grid & ground line
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 1;
    for (let gx = -10; gx <= 10; gx += 2.5) {
      const p1 = worldToArena(gx, 0);
      const p2 = worldToArena(gx, SEC2_CONSTANTS.Z_MAX + 1);
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
    }
    for (let gz = 2; gz <= 12; gz += 2) {
      const p1 = worldToArena(SEC2_CONSTANTS.X_MIN, gz);
      const p2 = worldToArena(SEC2_CONSTANTS.X_MAX, gz);
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
    }

    const groundP = worldToArena(0, 0.35);
    ctx.fillStyle = 'rgba(148, 163, 184, 0.1)';
    ctx.fillRect(a.x, groundP.y, a.w, a.y + a.h - groundP.y);
    ctx.strokeStyle = COLORS.axis;
    ctx.beginPath();
    ctx.moveTo(a.x, groundP.y);
    ctx.lineTo(a.x + a.w, groundP.y);
    ctx.stroke();

    // Gust arrows
    if (s.gustTimer > 0) {
      for (let i = 0; i < 4; i++) {
        const gy = a.y + 55 + i * ((a.h - 110) / 3);
        const x1 = s.gustDir > 0 ? a.x + 28 : a.x + a.w - 28;
        const x2 = x1 + s.gustDir * 68;
        drawArrow(ctx, x1, gy, x2, gy, 'rgba(248, 113, 113, 0.72)', 2, 7);
      }
      ctx.fillStyle = COLORS.danger;
      ctx.font = `600 10px ${FONT_MONO}`;
      ctx.textAlign = 'center';
      ctx.fillText('CROSSWIND GUST', a.x + a.w * 0.5, a.y + 38);
    }

    // Flight trail
    if (s.trail.length > 1) {
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      for (let i = 0; i < s.trail.length; i++) {
        const pt = s.trail.get(i);
        const sp = worldToArena(pt.x, pt.z);
        if (i === 0) ctx.moveTo(sp.x, sp.y);
        else ctx.lineTo(sp.x, sp.y);
      }
      ctx.stroke();
    }

    // Target waypoint
    const tp = worldToArena(s.targetX, s.targetZ);
    ctx.strokeStyle = COLORS.target;
    ctx.lineWidth = 1.6;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.arc(tp.x, tp.y, 12, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(tp.x - 16, tp.y);
    ctx.lineTo(tp.x + 16, tp.y);
    ctx.moveTo(tp.x, tp.y - 16);
    ctx.lineTo(tp.x, tp.y + 16);
    ctx.stroke();
    ctx.fillStyle = COLORS.target;
    ctx.font = `600 10px ${FONT_MONO}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`target (${s.targetX.toFixed(1)}, ${s.targetZ.toFixed(1)})`, tp.x + 14, tp.y - 6);

    // Draw Twin-Rotor Drone
    const dp = worldToArena(s.x, s.z);
    const armPx = 30;
    ctx.save();
    ctx.translate(dp.x, dp.y);
    ctx.rotate(s.theta); // positive theta = clockwise (tilted right)

    // Thrust flames below left (-armPx) and right (+armPx) rotors
    const drawPlume = (rx, thrust) => {
      const frac = clamp(thrust / SEC2_CONSTANTS.T_MAX, 0, 1);
      const len = 8 + frac * 34;
      const grad = ctx.createLinearGradient(rx, 4, rx, 4 + len);
      grad.addColorStop(0, frac > 0.9 ? 'rgba(248, 113, 113, 0.95)' : 'rgba(56, 189, 248, 0.92)');
      grad.addColorStop(1, 'rgba(56, 189, 248, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(rx - 5.5, 4);
      ctx.lineTo(rx + 5.5, 4);
      ctx.lineTo(rx, 4 + len);
      ctx.closePath();
      ctx.fill();
    };
    drawPlume(-armPx, s.tL);
    drawPlume(armPx, s.tR);

    // Main crossbar
    ctx.strokeStyle = COLORS.text;
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-armPx, 0);
    ctx.lineTo(armPx, 0);
    ctx.stroke();

    // Rotor hubs & spinning blades
    for (const side of [-1, 1]) {
      const rx = side * armPx;
      ctx.fillStyle = COLORS.muted;
      ctx.fillRect(rx - 3, -7, 6, 8);
      const span = 12 + Math.sin(s.rotorPhase + side) * 4;
      ctx.strokeStyle = COLORS.primary;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(rx - span, -7);
      ctx.lineTo(rx + span, -7);
      ctx.stroke();
    }

    // Center payload housing + fragile level-vial
    const deg = Math.abs((s.theta * 180) / Math.PI);
    const levelColor = deg < 14 ? COLORS.good : deg < 24 ? COLORS.warn : COLORS.danger;
    ctx.fillStyle = COLORS.panel;
    ctx.strokeStyle = levelColor;
    ctx.lineWidth = 1.8;
    roundRect(ctx, -13, -11, 26, 16, 4);
    ctx.fill();
    ctx.stroke();

    // Level bubble inside payload
    const bubbleOffset = clamp((s.theta / 0.55) * 8, -8, 8);
    ctx.fillStyle = levelColor;
    ctx.beginPath();
    ctx.arc(bubbleOffset, -3, 3.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();

    // Live telemetry footer inside arena
    ctx.fillStyle = 'rgba(11, 14, 20, 0.78)';
    roundRect(ctx, a.x + 10, a.y + a.h - 28, a.w - 20, 20, 4);
    ctx.fill();
    ctx.fillStyle = COLORS.text;
    ctx.font = `10px ${FONT_MONO}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const tiltDegNow = (s.theta * 180) / Math.PI;
    ctx.fillText(
      `θ=${tiltDegNow >= 0 ? '+' : ''}${tiltDegNow.toFixed(1)}°   T_L=${s.tL.toFixed(1)}N   T_R=${s.tR.toFixed(1)}N   (max ${SEC2_CONSTANTS.T_MAX}N)`,
      a.x + 16,
      a.y + a.h - 18
    );

    ctx.restore();

    // ---- RIGHT TOP: 4-AXIS MULTI-OUTPUT RADAR CHART ----
    const b = s.bench;
    drawRadarChart(
      ctx,
      layout.radar,
      [
        { label: 'Speed', value: b.radar[0], rawText: `${b.settlingTime.toFixed(1)}s` },
        { label: 'Levelness', value: b.radar[1], rawText: `${b.peakTiltDeg.toFixed(0)}°` },
        { label: 'Economy', value: b.radar[2], rawText: `${b.energy.toFixed(0)}J` },
        { label: 'Headroom', value: b.radar[3], rawText: `${b.headroomPct.toFixed(0)}%` },
      ],
      {
        title: '4D Output Tradeoffs (vs Balanced dashed)',
        color: COLORS.primary,
        ghostValues: BALANCED_REF_BENCH.radar,
        ghostColor: 'rgba(245, 158, 11, 0.55)',
      }
    );

    // ---- RIGHT BOTTOM: ROTOR THRUSTS & TILT STRIP CHART ----
    drawStripChart(ctx, layout.chart, {
      title: 'Coupled Actuators T_L, T_R (N)',
      min: 0,
      max: SEC2_CONSTANTS.T_MAX + 1,
      yTicks: 3,
      unit: 'N',
      windowSamples: SAMPLE_WINDOW,
      refLines: [
        { value: (SEC2_CONSTANTS.M * SEC2_CONSTANTS.G) / 2, color: 'rgba(148, 163, 184, 0.45)', dash: [3, 3] },
        { value: SEC2_CONSTANTS.T_MAX, color: 'rgba(248, 113, 113, 0.55)', dash: [4, 4] },
      ],
      traces: [
        { buffer: s.histTL, color: COLORS.primary, label: 'T_L', width: 1.8 },
        { buffer: s.histTR, color: COLORS.good, label: 'T_R', width: 1.8 },
      ],
    });
  }

  syncUI();
  const loop = createSimLoop({
    canvas,
    step: (dt) => stepSec2Model(s, dt),
    render,
  });
}
