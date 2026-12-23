import {
  COLORS,
  FONT_MONO,
  attachCanvasDrag,
  bindSegGroup,
  clamp,
  createSimLoop,
  drawArrow,
  drawPanel,
  roundRect,
} from './sim-utils.js';

export const SEC3_CONSTANTS = {
  N_THRUSTERS: 6,
  CANT_RAD: (28 * Math.PI) / 180,
};

/**
 * Builds the 6-thruster hexagonal spacecraft geometry & 3x6 effectiveness matrix B:
 *   v = [Fx, Fy, tauZ]^T = B * u,  with 0 <= u_i <= 1.
 */
export function buildThrusterGeometry() {
  const N = SEC3_CONSTANTS.N_THRUSTERS;
  const cant = SEC3_CONSTANTS.CANT_RAD;
  const thrusters = [];
  const B = [new Float64Array(N), new Float64Array(N), new Float64Array(N)];

  for (let i = 0; i < N; i++) {
    const phi = (i * Math.PI) / 3; // 0, 60, 120, 180, 240, 300 deg
    const delta = i % 2 === 0 ? cant : -cant;
    const rx = Math.cos(phi);
    const ry = Math.sin(phi);
    // Exhaust direction points outward at phi + delta; thrust force pushes inward
    const ex = Math.cos(phi + delta);
    const ey = Math.sin(phi + delta);
    const fx = -ex;
    const fy = -ey;
    const tau = rx * fy - ry * fx; // = -sin(delta)

    B[0][i] = fx;
    B[1][i] = fy;
    B[2][i] = tau;

    thrusters.push({
      id: i,
      label: `T${i + 1}`,
      phi,
      delta,
      rx,
      ry,
      ex,
      ey,
      fx,
      fy,
      tau,
    });
  }
  return { thrusters, B };
}

const GEOM = buildThrusterGeometry();

export function computeWrench(u) {
  const { B } = GEOM;
  let fx = 0;
  let fy = 0;
  let tz = 0;
  for (let i = 0; i < 6; i++) {
    fx += B[0][i] * u[i];
    fy += B[1][i] * u[i];
    tz += B[2][i] * u[i];
  }
  return [fx, fy, tz];
}

function solveBoxCD(vCmd, upper, objective, lambda = 0.0025, iters = 140) {
  const { B } = GEOM;
  const rho = 1.0;
  const u = new Float64Array(6);
  const colNorm2 = new Float64Array(6);
  for (let i = 0; i < 6; i++) {
    colNorm2[i] = B[0][i] * B[0][i] + B[1][i] * B[1][i] + B[2][i] * B[2][i];
  }

  let r0 = vCmd[0];
  let r1 = vCmd[1];
  let r2 = vCmd[2];

  for (let it = 0; it < iters; it++) {
    for (let i = 0; i < 6; i++) {
      const uMax = upper[i];
      if (uMax <= 1e-9) {
        if (u[i] !== 0) {
          r0 += B[0][i] * u[i];
          r1 += B[1][i] * u[i];
          r2 += B[2][i] * u[i];
          u[i] = 0;
        }
        continue;
      }
      const old = u[i];
      const p0 = r0 + B[0][i] * old;
      const p1 = r1 + B[1][i] * old;
      const p2 = r2 + B[2][i] * old;
      const dot = B[0][i] * p0 + B[1][i] * p1 + B[2][i] * p2;

      let next;
      if (objective === 'l1') {
        next = clamp((rho * dot - lambda) / (rho * colNorm2[i]), 0, uMax);
      } else {
        // 'l2' or feasibility check ('feas')
        const reg = objective === 'feas' ? 1e-6 : lambda;
        next = clamp((rho * dot) / (rho * colNorm2[i] + reg), 0, uMax);
      }
      const diff = next - old;
      if (diff !== 0) {
        u[i] = next;
        r0 -= B[0][i] * diff;
        r1 -= B[1][i] * diff;
        r2 -= B[2][i] * diff;
      }
    }
  }

  const errNorm = Math.hypot(r0, r1, r2);
  return { u, errNorm };
}

/**
 * Exact control allocation for L2 (min energy), L1 (min fuel), or L_inf (min peak load).
 */
export function solveControlAllocation(vCmd, healthy, objective = 'l2') {
  const upper = new Float64Array(6);
  for (let i = 0; i < 6; i++) upper[i] = healthy[i] ? 1.0 : 0.0;

  let baseU;
  let errNorm;

  if (objective === 'linf') {
    // Check feasibility at t = 1 first
    const fullCheck = solveBoxCD(vCmd, upper, 'feas', 0, 140);
    if (fullCheck.errNorm > 0.015) {
      // Infeasible: return closest projection with L2 tie-break
      const fallback = solveBoxCD(vCmd, upper, 'l2', 0.004, 160);
      baseU = fallback.u;
      errNorm = fallback.errNorm;
    } else {
      // Exact bisection on peak bound t in [0, 1]
      let lo = 0.0;
      let hi = 1.0;
      let bestU = fullCheck.u;
      const scaled = new Float64Array(6);
      for (let b = 0; b < 14; b++) {
        const mid = 0.5 * (lo + hi);
        for (let i = 0; i < 6; i++) scaled[i] = healthy[i] ? mid : 0.0;
        const res = solveBoxCD(vCmd, scaled, 'feas', 0, 90);
        if (res.errNorm <= 0.008) {
          hi = mid;
          bestU = res.u;
        } else {
          lo = mid;
        }
      }
      // Polish with tiny L2 tie-break inside [0, hi]
      for (let i = 0; i < 6; i++) scaled[i] = healthy[i] ? hi : 0.0;
      const pol = solveBoxCD(vCmd, scaled, 'l2', 0.0008, 120);
      baseU = pol.errNorm <= 0.012 ? pol.u : bestU;
      const w = computeWrench(baseU);
      errNorm = Math.hypot(w[0] - vCmd[0], w[1] - vCmd[1], w[2] - vCmd[2]);
    }
  } else if (objective === 'l1') {
    const res = solveBoxCD(vCmd, upper, 'l1', 0.006, 180);
    baseU = res.u;
    errNorm = res.errNorm;
  } else {
    const res = solveBoxCD(vCmd, upper, 'l2', 0.005, 180);
    baseU = res.u;
    errNorm = res.errNorm;
  }

  return {
    u: baseU,
    wrench: computeWrench(baseU),
    errNorm,
    feasible: errNorm <= 0.025,
  };
}

/**
 * Finds a clean nullspace direction n (B*n = 0, n_i = 0 for faulted thrusters)
 * and the exact feasible interval [alphaMin, alphaMax] around u0 so 0 <= u0 + alpha*n <= h.
 */
export function computeNullspaceFreedom(u0, healthy) {
  const { B } = GEOM;
  // Prefer the uniform preload vector [1,1,1,1,1,1] projected onto null(B_healthy)
  const activeIdx = [];
  for (let i = 0; i < 6; i++) if (healthy[i]) activeIdx.push(i);
  const k = activeIdx.length;
  if (k <= 3) {
    return { dir: new Float64Array(6), alphaMin: 0, alphaMax: 0, dim: 0 };
  }

  // Project seed vector d0 = [1, 1, ..., 1] onto nullspace of B_active via Gram-Schmidt on rows of B_active
  const rows = [];
  for (let r = 0; r < 3; r++) {
    const v = new Float64Array(k);
    for (let j = 0; j < k; j++) v[j] = B[r][activeIdx[j]];
    for (const prev of rows) {
      let dot = 0;
      for (let j = 0; j < k; j++) dot += v[j] * prev[j];
      for (let j = 0; j < k; j++) v[j] -= dot * prev[j];
    }
    let norm = 0;
    for (let j = 0; j < k; j++) norm += v[j] * v[j];
    norm = Math.sqrt(norm);
    if (norm > 1e-8) {
      for (let j = 0; j < k; j++) v[j] /= norm;
      rows.push(v);
    }
  }

  const nullDim = Math.max(0, k - rows.length);
  if (nullDim === 0) {
    return { dir: new Float64Array(6), alphaMin: 0, alphaMax: 0, dim: 0 };
  }

  // Try seed [1,1,...] first, fallback to alternating if orthogonal
  const seeds = [
    Array(k).fill(1),
    Array.from({ length: k }, (_, idx) => (idx % 2 === 0 ? 1 : -0.5)),
    Array.from({ length: k }, (_, idx) => Math.cos(idx * 1.1)),
  ];

  let bestDir = new Float64Array(6);
  let bestSpan = 0;

  for (const seed of seeds) {
    const d = Float64Array.from(seed);
    for (const row of rows) {
      let dot = 0;
      for (let j = 0; j < k; j++) dot += d[j] * row[j];
      for (let j = 0; j < k; j++) d[j] -= dot * row[j];
    }
    let maxAbs = 0;
    for (let j = 0; j < k; j++) maxAbs = Math.max(maxAbs, Math.abs(d[j]));
    if (maxAbs < 1e-6) continue;
    // Normalize so max |d_i| = 1 and sum(d) >= 0 (positive alpha increases preload)
    let sum = 0;
    for (let j = 0; j < k; j++) sum += d[j];
    const sign = sum >= -1e-6 ? 1 : -1;
    const full = new Float64Array(6);
    for (let j = 0; j < k; j++) full[activeIdx[j]] = (sign * d[j]) / maxAbs;

    let aMin = -Infinity;
    let aMax = Infinity;
    for (let i = 0; i < 6; i++) {
      if (!healthy[i]) continue;
      const di = full[i];
      if (di > 1e-8) {
        aMin = Math.max(aMin, -u0[i] / di);
        aMax = Math.min(aMax, (1 - u0[i]) / di);
      } else if (di < -1e-8) {
        aMin = Math.max(aMin, (1 - u0[i]) / di);
        aMax = Math.min(aMax, -u0[i] / di);
      }
    }
    const span = Math.max(0, aMax - aMin);
    if (span > bestSpan) {
      bestSpan = span;
      bestDir = full;
      if (bestSpan > 0.25) break;
    }
  }

  let aMin = -Infinity;
  let aMax = Infinity;
  for (let i = 0; i < 6; i++) {
    if (!healthy[i]) continue;
    const di = bestDir[i];
    if (di > 1e-8) {
      aMin = Math.max(aMin, -u0[i] / di);
      aMax = Math.min(aMax, (1 - u0[i]) / di);
    } else if (di < -1e-8) {
      aMin = Math.max(aMin, (1 - u0[i]) / di);
      aMax = Math.min(aMax, -u0[i] / di);
    }
  }
  if (!Number.isFinite(aMin) || !Number.isFinite(aMax) || aMax < aMin) {
    return { dir: new Float64Array(6), alphaMin: 0, alphaMax: 0, dim: nullDim };
  }
  return { dir: bestDir, alphaMin: aMin, alphaMax: aMax, dim: nullDim };
}

/**
 * Computes the EXACT 2D Attainable Force Set (AMS) polygon at fixed torque tauZ
 * using exact fractional-knapsack dual multiplier breakpoints.
 */
export function computeAttainableForcePolygon(healthy, tauZ, nAngles = 54) {
  const { B } = GEOM;

  // Check torque feasibility range first
  let tauMin = 0;
  let tauMax = 0;
  for (let i = 0; i < 6; i++) {
    if (!healthy[i]) continue;
    if (B[2][i] > 0) tauMax += B[2][i];
    else tauMin += B[2][i];
  }
  if (tauZ < tauMin - 1e-6 || tauZ > tauMax + 1e-6) {
    return { pts: [], tauMin, tauMax };
  }

  const pts = [];
  for (let k = 0; k < nAngles; k++) {
    const ang = (k / nAngles) * Math.PI * 2;
    const cx = Math.cos(ang);
    const cy = Math.sin(ang);

    const items = [];
    for (let i = 0; i < 6; i++) {
      if (!healthy[i]) continue;
      const a = B[2][i];
      const c = cx * B[0][i] + cy * B[1][i];
      items.push({ i, a, c, ratio: c / a });
    }
    // Sort by ascending ratio = c / a (as dual nu rises, items flip in order of ratio)
    items.sort((p, q) => p.ratio - q.ratio);

    // At nu = -Infinity: u_i = 1 if a_i > 0 else 0 -> sum(a_i u_i) = tauMax
    const u = new Float64Array(6);
    let curTau = 0;
    for (const it of items) {
      if (it.a > 0) {
        u[it.i] = 1;
        curTau += it.a;
      } else {
        u[it.i] = 0;
      }
    }

    // Sweep nu upward through breakpoints until curTau == tauZ
    for (const it of items) {
      if (curTau <= tauZ + 1e-9) break;
      const deltaTau = Math.abs(it.a); // flipping this thruster lowers curTau by |a_i|
      if (curTau - deltaTau >= tauZ - 1e-9) {
        u[it.i] = it.a > 0 ? 0 : 1;
        curTau -= deltaTau;
      } else {
        const frac = (curTau - tauZ) / deltaTau;
        u[it.i] = it.a > 0 ? 1 - frac : frac;
        curTau = tauZ;
        break;
      }
    }

    const w = computeWrench(u);
    pts.push({ fx: w[0], fy: w[1] });
  }

  return { pts, tauMin, tauMax };
}

export function createSec3Model() {
  const s = {
    objective: 'l2', // 'l2' | 'l1' | 'linf'
    cmdFx: 1.15,
    cmdFy: 0.65,
    cmdTz: 0.25,
    healthy: [true, true, true, true, true, true],
    nullFrac: 0.0, // 0..1 along feasible nullspace interval [0, alphaMax]
    alloc: null,
    nullInfo: null,
    uFinal: new Float64Array(6),
    wrenchFinal: [0, 0, 0],
    amsPoly: [],
    amsNominalPoly: [],
    tauRange: { min: -1.4, max: 1.4 },
    flickerPhase: 0,
  };
  recomputeSec3(s);
  return s;
}

export function recomputeSec3(s) {
  const vCmd = [s.cmdFx, s.cmdFy, s.cmdTz];
  s.alloc = solveControlAllocation(vCmd, s.healthy, s.objective);
  s.nullInfo = computeNullspaceFreedom(s.alloc.u, s.healthy);

  // Blend nullspace exploration from 0 up to alphaMax (so slider=0 is optimal u*)
  const alpha = s.nullFrac * Math.max(0, s.nullInfo.alphaMax);
  for (let i = 0; i < 6; i++) {
    s.uFinal[i] = clamp(s.alloc.u[i] + alpha * s.nullInfo.dir[i], 0, s.healthy[i] ? 1 : 0);
  }
  s.wrenchFinal = computeWrench(s.uFinal);

  const ams = computeAttainableForcePolygon(s.healthy, s.cmdTz, 54);
  s.amsPoly = ams.pts;
  s.tauRange = { min: ams.tauMin, max: ams.tauMax };

  const nom = computeAttainableForcePolygon([true, true, true, true, true, true], s.cmdTz, 54);
  s.amsNominalPoly = nom.pts;
}

export function computeAllocationNorms(u) {
  let l1 = 0;
  let l2Sq = 0;
  let linf = 0;
  for (let i = 0; i < u.length; i++) {
    l1 += u[i];
    l2Sq += u[i] * u[i];
    if (u[i] > linf) linf = u[i];
  }
  return { l1, l2: Math.sqrt(l2Sq), l2Sq, linf };
}

export function initSection3(rootEl) {
  const s = createSec3Model();

  rootEl.innerHTML = `
    <div class="sim-header">
      <h3 class="sim-title">Lab 3 · Over-Actuated Control Allocation (6 Thrusters &rarr; 3D Wrench)</h3>
      <div class="sim-header-actions">
        <div class="seg-group" role="group" aria-label="Allocation norm">
          <button type="button" class="seg-btn" data-obj="l2" data-value="l2" aria-pressed="true">Min Energy (L<sub>2</sub>)</button>
          <button type="button" class="seg-btn" data-obj="l1" data-value="l1" aria-pressed="false">Min Fuel (L<sub>1</sub>)</button>
          <button type="button" class="seg-btn" data-obj="linf" data-value="linf" aria-pressed="false">Min Peak Wear (L<sub>&infin;</sub>)</button>
        </div>
        <button type="button" class="sim-btn reset-btn" data-role="reset">Reset All</button>
      </div>
    </div>
    <div class="metrics-bar">
      <span class="metric-pill" data-pill="feas">Feasibility <strong data-m="feas">FEASIBLE</strong></span>
      <span class="metric-pill mo-badge-info">Fuel &Sigma;u<sub>i</sub> (L<sub>1</sub>) <strong data-m="l1">--</strong></span>
      <span class="metric-pill">Energy ||u||<sub>2</sub>&sup2; <strong data-m="l2">--</strong></span>
      <span class="metric-pill">Peak Load (L<sub>&infin;</sub>) <strong data-m="linf">--</strong></span>
      <span class="metric-pill">Nullspace Dim <strong data-m="null">3</strong></span>
    </div>
    <div class="sim-canvas-wrap tall">
      <canvas aria-label="Interactive 6-thruster control allocation and attainable force set simulation"></canvas>
    </div>
    <div class="sim-controls">
      <div class="ctrl-row">
        <span class="ctrl-row-label">Click to Fault / Restore Thrusters:</span>
        <div class="thruster-toggle-grid" data-role="thrusters">
          <button type="button" class="thruster-btn" data-t="0" data-fault="false">T1 OK</button>
          <button type="button" class="thruster-btn" data-t="1" data-fault="false">T2 OK</button>
          <button type="button" class="thruster-btn" data-t="2" data-fault="false">T3 OK</button>
          <button type="button" class="thruster-btn" data-t="3" data-fault="false">T4 OK</button>
          <button type="button" class="thruster-btn" data-t="4" data-fault="false">T5 OK</button>
          <button type="button" class="thruster-btn" data-t="5" data-fault="false">T6 OK</button>
        </div>
        <span class="ctrl-hint">Drag desired force vector inside polygon</span>
      </div>
      <label class="ctrl-group">
        <span class="ctrl-label"><span>Desired Torque &tau;<sub>z</sub>*</span><span class="ctrl-val" data-val="tz">+0.25 N&middot;m</span></span>
        <input type="range" data-slider="tz" min="-1.35" max="1.35" step="0.05" value="0.25">
      </label>
      <label class="ctrl-group" style="grid-column: span 2;">
        <span class="ctrl-label"><span>Nullspace Preload &alpha; (B&middot;&Delta;u = 0 &rarr; Same Output!)</span><span class="ctrl-val" data-val="null">0%</span></span>
        <input type="range" data-slider="null" min="0" max="1" step="0.01" value="0">
      </label>
    </div>
    <div class="try-box">
      <strong>Try this:</strong>
      <ul>
        <li>Switch between <strong>Min Fuel (L<sub>1</sub>)</strong>, <strong>Min Energy (L<sub>2</sub>)</strong>, and <strong>Min Peak Wear (L<sub>&infin;</sub>)</strong>: notice all three produce the <em>exact same</em> net wrench <code>(F<sub>x</sub>, F<sub>y</sub>, &tau;<sub>z</sub>)</code>, yet <code>L<sub>1</sub></code> fires the sparsest thruster subset while <code>L<sub>&infin;</sub></code> flattens the tallest bar to maximize headroom.</li>
        <li>Slide <strong>Nullspace Preload &alpha;</strong> from <code>0%</code> to <code>100%</code>: watch all 6 nozzle plumes brighten and bars rise while the net force arrow on the spacecraft and crosshair in the polygon stay <strong>100% frozen</strong>!</li>
        <li>Click <strong>T3</strong> or <strong>T4</strong> to inject an actuator failure: watch the <strong>Attainable Force Set (AMS)</strong> polygon shrink asymmetrically and the allocator instantly re-route thrust through the surviving nozzles.</li>
      </ul>
    </div>
  `;

  const canvas = rootEl.querySelector('canvas');
  const objBtns = [...rootEl.querySelectorAll('[data-obj]')];
  const thrusterBtns = [...rootEl.querySelectorAll('[data-t]')];
  const tzSlider = rootEl.querySelector('[data-slider="tz"]');
  const nullSlider = rootEl.querySelector('[data-slider="null"]');
  const tzVal = rootEl.querySelector('[data-val="tz"]');
  const nullVal = rootEl.querySelector('[data-val="null"]');

  const mEls = {
    feasPill: rootEl.querySelector('[data-pill="feas"]'),
    feas: rootEl.querySelector('[data-m="feas"]'),
    l1: rootEl.querySelector('[data-m="l1"]'),
    l2: rootEl.querySelector('[data-m="l2"]'),
    linf: rootEl.querySelector('[data-m="linf"]'),
    nullDim: rootEl.querySelector('[data-m="null"]'),
  };

  function syncUI() {
    tzSlider.value = s.cmdTz.toFixed(2);
    nullSlider.value = s.nullFrac.toFixed(2);
    tzVal.textContent = `${s.cmdTz >= 0 ? '+' : ''}${s.cmdTz.toFixed(2)} N·m`;
    nullVal.textContent = `${Math.round(s.nullFrac * 100)}% (dim ${s.nullInfo.dim})`;
    nullSlider.disabled = s.nullInfo.alphaMax <= 1e-4;

    const norms = computeAllocationNorms(s.uFinal);
    mEls.l1.textContent = norms.l1.toFixed(2);
    mEls.l2.textContent = norms.l2Sq.toFixed(2);
    mEls.linf.textContent = `${Math.round(norms.linf * 100)}%`;
    mEls.nullDim.textContent = String(s.nullInfo.dim);

    mEls.feasPill.classList.remove('mo-badge-feasible', 'mo-badge-infeasible');
    if (s.alloc.feasible) {
      mEls.feas.textContent = 'FEASIBLE';
      mEls.feasPill.classList.add('mo-badge-feasible');
    } else {
      mEls.feas.textContent = `CLAMPED (err ${s.alloc.errNorm.toFixed(2)})`;
      mEls.feasPill.classList.add('mo-badge-infeasible');
    }

    for (const btn of thrusterBtns) {
      const idx = parseInt(btn.dataset.t, 10);
      const ok = s.healthy[idx];
      btn.dataset.fault = ok ? 'false' : 'true';
      btn.textContent = ok ? `T${idx + 1} OK` : `T${idx + 1} FAULT`;
    }
  }

  bindSegGroup(objBtns, (val) => {
    s.objective = val;
    recomputeSec3(s);
    syncUI();
  });

  for (const btn of thrusterBtns) {
    btn.addEventListener('click', () => {
      const idx = parseInt(btn.dataset.t, 10);
      s.healthy[idx] = !s.healthy[idx];
      recomputeSec3(s);
      syncUI();
    });
  }

  tzSlider.addEventListener('input', () => {
    s.cmdTz = parseFloat(tzSlider.value);
    recomputeSec3(s);
    syncUI();
  });

  nullSlider.addEventListener('input', () => {
    s.nullFrac = parseFloat(nullSlider.value);
    recomputeSec3(s);
    syncUI();
  });

  rootEl.querySelector('[data-role="reset"]').addEventListener('click', () => {
    s.cmdFx = 1.15;
    s.cmdFy = 0.65;
    s.cmdTz = 0.25;
    s.healthy = [true, true, true, true, true, true];
    s.nullFrac = 0.0;
    s.objective = 'l2';
    for (const b of objBtns) b.setAttribute('aria-pressed', b.dataset.obj === 'l2' ? 'true' : 'false');
    recomputeSec3(s);
    syncUI();
  });

  let layout = { pod: null, ams: null, bars: null, amsScale: 1, amsCx: 0, amsCy: 0, podCx: 0, podCy: 0, podR: 60 };
  let dragTarget = null;

  attachCanvasDrag(canvas, {
    onStart(pos) {
      // Check AMS polygon drag
      const a = layout.ams;
      if (a && pos.x >= a.x && pos.x <= a.x + a.w && pos.y >= a.y && pos.y <= a.y + a.h) {
        dragTarget = 'ams';
        updateForceFromAms(pos);
        return true;
      }
      // Check clicking a thruster nozzle on the pod to toggle fault!
      const p = layout.pod;
      if (p && pos.x >= p.x && pos.x <= p.x + p.w && pos.y >= p.y && pos.y <= p.y + p.h) {
        for (const th of GEOM.thrusters) {
          const nx = layout.podCx + th.rx * layout.podR;
          const ny = layout.podCy - th.ry * layout.podR;
          if (Math.hypot(pos.x - nx, pos.y - ny) <= 18) {
            s.healthy[th.id] = !s.healthy[th.id];
            recomputeSec3(s);
            syncUI();
            return false;
          }
        }
        // Otherwise drag force vector directly on pod
        dragTarget = 'pod';
        updateForceFromPod(pos);
        return true;
      }
      return false;
    },
    onMove(pos) {
      if (dragTarget === 'ams') updateForceFromAms(pos);
      else if (dragTarget === 'pod') updateForceFromPod(pos);
    },
    onEnd() {
      dragTarget = null;
    },
  });

  function updateForceFromAms(pos) {
    s.cmdFx = clamp((pos.x - layout.amsCx) / layout.amsScale, -2.8, 2.8);
    s.cmdFy = clamp(-(pos.y - layout.amsCy) / layout.amsScale, -2.8, 2.8);
    recomputeSec3(s);
    syncUI();
  }

  function updateForceFromPod(pos) {
    const scale = layout.podR * 0.58;
    s.cmdFx = clamp((pos.x - layout.podCx) / scale, -2.8, 2.8);
    s.cmdFy = clamp(-(pos.y - layout.podCy) / scale, -2.8, 2.8);
    recomputeSec3(s);
    syncUI();
  }

  function render(ctx, W, H) {
    ctx.fillStyle = COLORS.bg;
    ctx.fillRect(0, 0, W, H);

    const pad = 10;
    const gap = 10;
    if (W < 560) {
      const pH = Math.round((H - pad * 2 - gap * 2) * 0.42);
      const aH = Math.round((H - pad * 2 - gap * 2) * 0.34);
      const bH = H - pad * 2 - gap * 2 - pH - aH;
      layout.pod = { x: pad, y: pad, w: W - pad * 2, h: pH };
      layout.ams = { x: pad, y: pad + pH + gap, w: W - pad * 2, h: aH };
      layout.bars = { x: pad, y: pad + pH + gap + aH + gap, w: W - pad * 2, h: bH };
    } else {
      const leftW = Math.round((W - pad * 2 - gap) * 0.52);
      const rightW = W - pad * 2 - gap - leftW;
      const rightTopH = Math.round((H - pad * 2 - gap) * 0.57);
      const rightBotH = H - pad * 2 - gap - rightTopH;

      layout.pod = { x: pad, y: pad, w: leftW, h: H - pad * 2 };
      layout.ams = { x: pad + leftW + gap, y: pad, w: rightW, h: rightTopH };
      layout.bars = { x: pad + leftW + gap, y: pad + rightTopH + gap, w: rightW, h: rightBotH };
    }

    // ---- LEFT: 6-THRUSTER HEXAGONAL DOCKING POD ----
    const p = layout.pod;
    drawPanel(ctx, p.x, p.y, p.w, p.h, '6-Thruster Docking Pod (Click Nozzle to Fault)');

    const cx = p.x + p.w * 0.5;
    const cy = p.y + p.h * 0.52;
    const podR = Math.min(p.w, p.h) * 0.27;
    layout.podCx = cx;
    layout.podCy = cy;
    layout.podR = podR;

    ctx.save();
    // Subtle coordinate crosshair
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(p.x + 14, cy);
    ctx.lineTo(p.x + p.w - 14, cy);
    ctx.moveTo(cx, p.y + 30);
    ctx.lineTo(cx, p.y + p.h - 24);
    ctx.stroke();

    // Hexagonal hull
    ctx.fillStyle = '#182030';
    ctx.strokeStyle = COLORS.axis;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const ang = (i * Math.PI) / 3;
      const hx = cx + Math.cos(ang) * podR;
      const hy = cy - Math.sin(ang) * podR;
      if (i === 0) ctx.moveTo(hx, hy);
      else ctx.lineTo(hx, hy);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Inner docking ring
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(cx, cy, podR * 0.45, 0, Math.PI * 2);
    ctx.stroke();

    // Draw all 6 thrusters + flames
    const flicker = 0.92 + 0.08 * Math.sin(s.flickerPhase * 14);
    for (const th of GEOM.thrusters) {
      const ok = s.healthy[th.id];
      const uVal = s.uFinal[th.id];
      const nx = cx + th.rx * podR;
      const ny = cy - th.ry * podR;
      const exScreenX = th.ex;
      const exScreenY = -th.ey;
      const perpX = -exScreenY;
      const perpY = exScreenX;

      // Exhaust plume
      if (ok && uVal > 0.01) {
        const len = (14 + uVal * podR * 0.95) * flicker;
        const spread = 4 + uVal * 5;
        const grad = ctx.createLinearGradient(nx, ny, nx + exScreenX * len, ny + exScreenY * len);
        grad.addColorStop(0, uVal > 0.92 ? 'rgba(248, 113, 113, 0.95)' : 'rgba(56, 189, 248, 0.95)');
        grad.addColorStop(0.5, 'rgba(96, 165, 250, 0.5)');
        grad.addColorStop(1, 'rgba(56, 189, 248, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(nx + perpX * spread, ny + perpY * spread);
        ctx.lineTo(nx - perpX * spread, ny - perpY * spread);
        ctx.lineTo(nx + exScreenX * len, ny + exScreenY * len);
        ctx.closePath();
        ctx.fill();
      }

      // Nozzle hub
      ctx.fillStyle = ok ? (uVal > 0.02 ? COLORS.primary : COLORS.good) : COLORS.danger;
      ctx.strokeStyle = COLORS.bg;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(nx, ny, 7.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      if (!ok) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(nx - 3.5, ny - 3.5);
        ctx.lineTo(nx + 3.5, ny + 3.5);
        ctx.moveTo(nx + 3.5, ny - 3.5);
        ctx.lineTo(nx - 3.5, ny + 3.5);
        ctx.stroke();
      }

      // Label slightly inward/outward
      const lx = cx + th.rx * (podR + 20);
      const ly = cy - th.ry * (podR + 20);
      ctx.fillStyle = ok ? COLORS.text : COLORS.danger;
      ctx.font = `600 10px ${FONT_MONO}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(ok ? `${th.label} ${Math.round(uVal * 100)}%` : `${th.label} X`, lx, ly);
    }

    // Net Desired vs Achieved Force Vector at center
    const fScale = podR * 0.58;
    drawArrow(ctx, cx, cy, cx + s.cmdFx * fScale, cy - s.cmdFy * fScale, 'rgba(245, 158, 11, 0.65)', 2, 7);
    drawArrow(ctx, cx, cy, cx + s.wrenchFinal[0] * fScale, cy - s.wrenchFinal[1] * fScale, COLORS.good, 2.8, 8);

    // Torque arc indicator
    const tz = s.wrenchFinal[2];
    if (Math.abs(tz) > 0.04) {
      const arcR = podR * 0.32;
      const sweep = clamp(tz * 1.4, -2.2, 2.2);
      ctx.strokeStyle = COLORS.purple;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      // Canvas Y is down, so positive CCW math torque sweeps negative canvas angles
      ctx.arc(cx, cy, arcR, -Math.PI * 0.5, -Math.PI * 0.5 - sweep, sweep > 0);
      ctx.stroke();
    }

    // Legend footer inside pod panel
    ctx.fillStyle = 'rgba(11, 14, 20, 0.78)';
    roundRect(ctx, p.x + 10, p.y + p.h - 28, p.w - 20, 20, 4);
    ctx.fill();
    ctx.fillStyle = COLORS.text;
    ctx.font = `10px ${FONT_MONO}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      `Achieved B·u = (${s.wrenchFinal[0].toFixed(2)}, ${s.wrenchFinal[1].toFixed(2)}, τ=${s.wrenchFinal[2].toFixed(2)})`,
      p.x + 16,
      p.y + p.h - 18
    );
    ctx.restore();

    // ---- RIGHT TOP: ATTAINABLE FORCE SET (AMS) POLYGON ----
    const ams = layout.ams;
    drawPanel(ctx, ams.x, ams.y, ams.w, ams.h, `Attainable Force Set (AMS) at τ = ${s.cmdTz.toFixed(2)}`);

    const acx = ams.x + ams.w * 0.5;
    const acy = ams.y + ams.h * 0.55;
    const aScale = Math.min(ams.w, ams.h - 28) * 0.175;
    layout.amsCx = acx;
    layout.amsCy = acy;
    layout.amsScale = aScale;

    ctx.save();
    ctx.beginPath();
    ctx.rect(ams.x + 2, ams.y + 24, ams.w - 4, ams.h - 26);
    ctx.clip();

    // Axes
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 1;
    for (const r of [1, 2]) {
      ctx.beginPath();
      ctx.arc(acx, acy, r * aScale, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.strokeStyle = COLORS.axis;
    ctx.beginPath();
    ctx.moveTo(ams.x + 10, acy);
    ctx.lineTo(ams.x + ams.w - 10, acy);
    ctx.moveTo(acx, ams.y + 28);
    ctx.lineTo(acx, ams.y + ams.h - 10);
    ctx.stroke();

    // Nominal (all-healthy) ghost polygon if any fault exists
    const hasFault = s.healthy.some((h) => !h);
    if (hasFault && s.amsNominalPoly.length > 2) {
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      for (let i = 0; i < s.amsNominalPoly.length; i++) {
        const sx = acx + s.amsNominalPoly[i].fx * aScale;
        const sy = acy - s.amsNominalPoly[i].fy * aScale;
        if (i === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      }
      ctx.closePath();
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Active Attainable Force Set polygon
    if (s.amsPoly.length > 2) {
      ctx.fillStyle = 'rgba(52, 211, 153, 0.14)';
      ctx.strokeStyle = COLORS.good;
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 0; i < s.amsPoly.length; i++) {
        const sx = acx + s.amsPoly[i].fx * aScale;
        const sy = acy - s.amsPoly[i].fy * aScale;
        if (i === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.fillStyle = COLORS.danger;
      ctx.font = `600 11px ${FONT_MONO}`;
      ctx.textAlign = 'center';
      ctx.fillText('TORQUE τ OUT OF BOUNDS', acx, acy - 12);
    }

    // Achieved point & Commanded point
    const cmdX = acx + s.cmdFx * aScale;
    const cmdY = acy - s.cmdFy * aScale;
    const achX = acx + s.wrenchFinal[0] * aScale;
    const achY = acy - s.wrenchFinal[1] * aScale;

    if (!s.alloc.feasible) {
      ctx.strokeStyle = COLORS.danger;
      ctx.lineWidth = 1.4;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(achX, achY);
      ctx.lineTo(cmdX, cmdY);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Achieved dot
    ctx.fillStyle = COLORS.good;
    ctx.beginPath();
    ctx.arc(achX, achY, 4.5, 0, Math.PI * 2);
    ctx.fill();

    // Command crosshair
    ctx.strokeStyle = s.alloc.feasible ? COLORS.target : COLORS.danger;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(cmdX, cmdY, 7.5, 0, Math.PI * 2);
    ctx.stroke();

    // Axis labels
    ctx.fillStyle = COLORS.muted;
    ctx.font = `9.5px ${FONT_MONO}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText('+Fx', ams.x + ams.w - 10, acy - 3);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('+Fy', acx + 5, ams.y + 28);
    ctx.restore();

    // ---- RIGHT BOTTOM: 6-ACTUATOR ALLOCATION BAR GAUGE ----
    const b = layout.bars;
    drawPanel(ctx, b.x, b.y, b.w, b.h, 'Thruster Inputs u_i ∈ [0, 1] (Bound Limits)');

    const padL = 20;
    const padR = 16;
    const padT = 30;
    const padB = 22;
    const bw = b.w - padL - padR;
    const bh = Math.max(24, b.h - padT - padB);
    const colW = bw / 6;

    ctx.save();
    // 100% bound dashed line
    ctx.strokeStyle = 'rgba(248, 113, 113, 0.5)';
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(b.x + padL, b.y + padT);
    ctx.lineTo(b.x + b.w - padR, b.y + padT);
    ctx.stroke();
    ctx.setLineDash([]);

    // L_inf peak line
    const norms = computeAllocationNorms(s.uFinal);
    const peakY = b.y + padT + bh * (1 - norms.linf);
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.65)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(b.x + padL, peakY);
    ctx.lineTo(b.x + b.w - padR, peakY);
    ctx.stroke();

    for (let i = 0; i < 6; i++) {
      const ok = s.healthy[i];
      const uBase = s.alloc.u[i];
      const uTot = s.uFinal[i];
      const bx = b.x + padL + i * colW + colW * 0.18;
      const barW = colW * 0.64;

      // Background slot
      ctx.fillStyle = ok ? 'rgba(148, 163, 184, 0.12)' : 'rgba(248, 113, 113, 0.12)';
      roundRect(ctx, bx, b.y + padT, barW, bh, 3);
      ctx.fill();

      if (ok) {
        // Base optimal allocation bar
        const hBase = uBase * bh;
        ctx.fillStyle = uTot > 0.94 ? COLORS.danger : COLORS.primary;
        roundRect(ctx, bx, b.y + padT + bh - hBase, barW, hBase, 3);
        ctx.fill();

        // Nullspace preload contribution highlighted in purple
        if (uTot > uBase + 0.005) {
          const hExtra = (uTot - uBase) * bh;
          ctx.fillStyle = 'rgba(167, 139, 250, 0.85)';
          ctx.fillRect(bx, b.y + padT + bh - uTot * bh, barW, hExtra);
        }
      }

      // Label
      ctx.fillStyle = ok ? COLORS.text : COLORS.danger;
      ctx.font = `600 10px ${FONT_MONO}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(`T${i + 1}`, bx + barW * 0.5, b.y + padT + bh + 5);

      ctx.fillStyle = ok ? COLORS.muted : COLORS.danger;
      ctx.font = `9px ${FONT_MONO}`;
      ctx.textBaseline = 'bottom';
      ctx.fillText(ok ? `${Math.round(uTot * 100)}%` : 'OFF', bx + barW * 0.5, b.y + padT + bh - (ok ? uTot * bh : 0) - 2);
    }
    ctx.restore();
  }

  syncUI();
  createSimLoop({
    canvas,
    step: (dt) => {
      s.flickerPhase += dt;
    },
    render,
  });
}
