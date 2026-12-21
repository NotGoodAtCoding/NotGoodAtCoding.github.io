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
  roundRect,
} from './sim-utils.js';

export const SEC2_CONSTANTS = {
  G: 9.81,
  U_MAX: 24.0,
  C_DRAG: 0.15,
  Y_MAX: 10.0,
};

const SAMPLE_WINDOW = 300; // 10 s at 30 Hz

export const PID_PRESETS = {
  p_only: { kp: 6.0, ki: 0.0, kd: 0.0 },
  underdamped: { kp: 9.0, ki: 0.0, kd: 1.35 },
  critical: { kp: 9.0, ki: 0.0, kd: 5.85 },
  overdamped: { kp: 9.0, ki: 0.0, kd: 11.85 },
  balanced: { kp: 6.0, ki: 2.2, kd: 4.2 },
  aggressive: { kp: 14.0, ki: 4.5, kd: 2.2 },
};

export function computeSec2DampingInfo(s) {
  const wn = Math.sqrt(Math.max(0, s.kp));
  const zeta = wn > 1e-4 ? (s.kd + SEC2_CONSTANTS.C_DRAG) / (2 * wn) : Infinity;
  let regime = 'Overdamped';
  let regimeClass = 'regime-over';
  if (zeta < 0.05) {
    regime = 'Undamped';
    regimeClass = 'regime-undamped';
  } else if (zeta < 0.95) {
    regime = 'Underdamped';
    regimeClass = 'regime-under';
  } else if (zeta <= 1.05) {
    regime = 'Critically Damped';
    regimeClass = 'regime-critical';
  }
  const routhLimit = s.kp * (s.kd + SEC2_CONSTANTS.C_DRAG);
  const routhStable = s.ki < routhLimit;
  return { wn, zeta, regime, regimeClass, routhLimit, routhStable };
}

export function createSec2Model() {
  return {
    mode: 'auto', // 'auto' | 'manual'
    kp: PID_PRESETS.balanced.kp,
    ki: PID_PRESETS.balanced.ki,
    kd: PID_PRESETS.balanced.kd,
    yTarget: 6.0,
    payload: 0.0,
    manualHold: false,
    y: 1.5,
    vy: 0.0,
    integral: 0.0,
    u: 0.0,
    pTerm: 0.0,
    iTerm: 0.0,
    dTerm: 0.0,
    err: 4.5,
    gustTimer: 0.0,
    gustAccel: 0.0,
    t: 0,
    sampleAcc: 0,
    histY: new RingBuffer(SAMPLE_WINDOW),
    histTarget: new RingBuffer(SAMPLE_WINDOW),
    histU: new RingBuffer(SAMPLE_WINDOW),
    histP: new RingBuffer(SAMPLE_WINDOW),
    histI: new RingBuffer(SAMPLE_WINDOW),
    histD: new RingBuffer(SAMPLE_WINDOW),
  };
}

export function resetSec2Model(s) {
  s.y = 1.5;
  s.vy = 0.0;
  s.integral = 0.0;
  s.u = 0.0;
  s.pTerm = 0.0;
  s.iTerm = 0.0;
  s.dTerm = 0.0;
  s.err = s.yTarget - s.y;
  s.gustTimer = 0.0;
  s.gustAccel = 0.0;
  s.t = 0;
  s.sampleAcc = 0;
  s.histY.clear();
  s.histTarget.clear();
  s.histU.clear();
  s.histP.clear();
  s.histI.clear();
  s.histD.clear();
  pushSec2Sample(s);
}

function pushSec2Sample(s) {
  s.histY.push(s.y);
  s.histTarget.push(s.yTarget);
  s.histU.push(s.u);
  s.histP.push(s.pTerm);
  s.histI.push(s.iTerm);
  s.histD.push(s.dTerm);
}

export function stepSec2Model(s, dt) {
  const { G, U_MAX, C_DRAG, Y_MAX } = SEC2_CONSTANTS;
  s.err = s.yTarget - s.y;

  if (s.mode === 'auto') {
    s.pTerm = s.kp * s.err;
    s.dTerm = -s.kd * s.vy; // Derivative on measurement: avoids derivative kick
    const rawPreI = s.pTerm + s.ki * s.integral + s.dTerm;
    const saturatedHigh = rawPreI >= U_MAX && s.err > 0;
    const saturatedLow = rawPreI <= 0 && s.err < 0;
    if (s.ki > 0 && !saturatedHigh && !saturatedLow) {
      s.integral = clamp(s.integral + s.err * dt, -10.0, 10.0);
    }
    s.iTerm = s.ki * s.integral;
    s.u = clamp(s.pTerm + s.iTerm + s.dTerm, 0, U_MAX);
  } else {
    s.pTerm = 0;
    s.iTerm = 0;
    s.dTerm = 0;
    s.u = s.manualHold ? 18.0 : 0.0;
  }

  let gust = 0;
  if (s.gustTimer > 0) {
    gust = s.gustAccel;
    s.gustTimer = Math.max(0, s.gustTimer - dt);
    if (s.gustTimer === 0) s.gustAccel = 0;
  }

  const ay = s.u - G - s.payload - C_DRAG * s.vy + gust;
  s.vy += ay * dt;
  s.y += s.vy * dt;

  if (s.y <= 0) {
    s.y = 0;
    if (s.vy < 0) s.vy = 0;
  } else if (s.y >= Y_MAX) {
    s.y = Y_MAX;
    if (s.vy > 0) s.vy = 0;
  }

  s.t += dt;
  s.sampleAcc += dt;
  if (s.sampleAcc >= 1 / 30) {
    s.sampleAcc -= 1 / 30;
    pushSec2Sample(s);
  }
}

export function initSection2(rootEl) {
  const s = createSec2Model();
  resetSec2Model(s);

  rootEl.innerHTML = `
    <div class="sim-header">
      <h3 class="sim-title">Lab 2 · 2D Hover Thruster PID Controller</h3>
      <div class="sim-header-actions">
        <div class="seg-group" role="group" aria-label="Hover mode">
          <button type="button" class="seg-btn" data-mode="auto" data-value="auto" aria-pressed="true">Auto PID</button>
          <button type="button" class="seg-btn" data-mode="manual" data-value="manual" aria-pressed="false">Manual</button>
        </div>
        <button type="button" class="sim-btn" data-role="thrust" hidden>Hold Thrust (Space)</button>
        <button type="button" class="sim-btn warn-btn" data-role="gust">Wind Gust</button>
        <button type="button" class="sim-btn reset-btn" data-role="reset">Reset</button>
      </div>
    </div>
    <div class="sim-canvas-wrap">
      <canvas aria-label="Interactive 2D hover thruster PID simulation"></canvas>
    </div>
    <div class="metrics-bar" data-role="metrics"></div>
    <div class="sim-controls">
      <div class="ctrl-row">
        <span class="ctrl-row-label">Presets:</span>
        <button type="button" class="sim-btn" data-preset="p_only">P Only</button>
        <button type="button" class="sim-btn" data-preset="underdamped">Underdamped (&zeta;=0.25)</button>
        <button type="button" class="sim-btn" data-preset="critical">Critical (&zeta;=1.0)</button>
        <button type="button" class="sim-btn" data-preset="overdamped">Overdamped (&zeta;=2.0)</button>
        <button type="button" class="sim-btn" data-preset="balanced">Balanced PID</button>
        <button type="button" class="sim-btn" data-preset="aggressive">Aggressive</button>
        <span class="ctrl-hint" data-role="mode-hint">Drag target line on canvas</span>
      </div>
      <label class="ctrl-group">
        <span class="ctrl-label"><span>Proportional Kp</span><span class="ctrl-val" data-val="kp">6.0</span></span>
        <input type="range" data-slider="kp" min="0" max="20" step="0.2" value="6.0">
      </label>
      <label class="ctrl-group">
        <span class="ctrl-label"><span>Integral Ki</span><span class="ctrl-val" data-val="ki">2.2</span></span>
        <input type="range" data-slider="ki" min="0" max="8" step="0.1" value="2.2">
      </label>
      <label class="ctrl-group">
        <span class="ctrl-label"><span>Derivative Kd</span><span class="ctrl-val" data-val="kd">4.20</span></span>
        <input type="range" data-slider="kd" min="0" max="14" step="0.05" value="4.2">
      </label>
      <label class="ctrl-group">
        <span class="ctrl-label"><span>Target Altitude</span><span class="ctrl-val" data-val="target">6.0 m</span></span>
        <input type="range" data-slider="target" min="1.0" max="9.0" step="0.1" value="6.0">
      </label>
      <label class="ctrl-group">
        <span class="ctrl-label"><span>Extra Payload</span><span class="ctrl-val" data-val="payload">0.0 m/s²</span></span>
        <input type="range" data-slider="payload" min="0" max="6" step="0.2" value="0.0">
      </label>
    </div>
    <div class="try-box">
      <strong>Try this:</strong>
      <ul>
        <li>Compare <strong>Underdamped (&zeta;=0.25)</strong>, <strong>Critical (&zeta;=1.0)</strong>, and <strong>Overdamped (&zeta;=2.0)</strong>: all three have <code>Ki = 0</code> so they stop slightly below <code>6.0 m</code> due to gravity, letting you cleanly see the oscillation vs. fastest non-overshooting vs. sluggish decay.</li>
        <li>Click <strong>Balanced PID</strong>, then add <strong>Extra Payload</strong> (<code>3.0</code>) or hit <strong>Wind Gust</strong>: the <code>I</code> term winds up until steady-state droop disappears.</li>
        <li>Lower <code>Kd</code> while keeping <code>Kp = 6.0</code> and <code>Ki = 8.0</code> to cross the Routh stability boundary <code>Ki &ge; Kp(Kd + c_drag)</code> and watch self-excited oscillation appear.</li>
      </ul>
    </div>
  `;

  const canvas = rootEl.querySelector('canvas');
  const modeBtns = [...rootEl.querySelectorAll('[data-mode]')];
  const presetBtns = [...rootEl.querySelectorAll('[data-preset]')];
  const thrustBtn = rootEl.querySelector('[data-role="thrust"]');
  const gustBtn = rootEl.querySelector('[data-role="gust"]');
  const resetBtn = rootEl.querySelector('[data-role="reset"]');
  const modeHint = rootEl.querySelector('[data-role="mode-hint"]');
  const metricsEl = rootEl.querySelector('[data-role="metrics"]');

  const sliders = {
    kp: rootEl.querySelector('[data-slider="kp"]'),
    ki: rootEl.querySelector('[data-slider="ki"]'),
    kd: rootEl.querySelector('[data-slider="kd"]'),
    target: rootEl.querySelector('[data-slider="target"]'),
    payload: rootEl.querySelector('[data-slider="payload"]'),
  };
  const vals = {
    kp: rootEl.querySelector('[data-val="kp"]'),
    ki: rootEl.querySelector('[data-val="ki"]'),
    kd: rootEl.querySelector('[data-val="kd"]'),
    target: rootEl.querySelector('[data-val="target"]'),
    payload: rootEl.querySelector('[data-val="payload"]'),
  };

  const bayBounds = { bayX: 0, bayY: 0, bayW: 1, bayH: 1 };
  let draggingTarget = false;

  function syncUI() {
    sliders.kp.value = s.kp.toFixed(1);
    vals.kp.textContent = s.kp.toFixed(1);
    sliders.ki.value = s.ki.toFixed(1);
    vals.ki.textContent = s.ki.toFixed(1);
    sliders.kd.value = s.kd.toFixed(2);
    vals.kd.textContent = s.kd.toFixed(2);
    sliders.target.value = s.yTarget.toFixed(1);
    vals.target.textContent = `${s.yTarget.toFixed(1)} m`;
    sliders.payload.value = s.payload.toFixed(1);
    vals.payload.textContent = `${s.payload.toFixed(1)} m/s²`;

    const isManual = s.mode === 'manual';
    thrustBtn.hidden = !isManual;
    sliders.kp.disabled = isManual;
    sliders.ki.disabled = isManual;
    sliders.kd.disabled = isManual;
    modeHint.textContent = isManual
      ? 'Hold Space / Up Arrow or button to fire thruster'
      : 'Drag target line on canvas';

    if (isManual) {
      metricsEl.innerHTML = `<span class="metric-pill">Mode: <strong>Manual Thruster</strong></span>`;
    } else {
      const info = computeSec2DampingInfo(s);
      const zetaStr = Number.isFinite(info.zeta) ? info.zeta.toFixed(2) : '∞';
      const routhPill = info.routhStable
        ? `<span class="metric-pill">Routh Limit K<sub>i</sub> &lt; <strong>${info.routhLimit.toFixed(1)}</strong></span>`
        : `<span class="metric-pill regime-undamped"><strong>Routh Unstable!</strong> K<sub>i</sub> &ge; ${info.routhLimit.toFixed(1)}</span>`;
      metricsEl.innerHTML = `
        <span class="metric-pill ${info.regimeClass}">PD Regime: <strong>${info.regime}</strong></span>
        <span class="metric-pill">&zeta; = <strong>${zetaStr}</strong></span>
        <span class="metric-pill">&omega;<sub>n</sub> = <strong>${info.wn.toFixed(2)}</strong> rad/s</span>
        ${routhPill}
      `;
    }
  }

  const loop = createSimLoop({
    canvas,
    fixedDt: 1 / 120,
    step: (dt) => stepSec2Model(s, dt),
    render: (ctx, w, h) => renderSection2(ctx, w, h, s, bayBounds),
  });

  bindSegGroup(modeBtns, (mode) => {
    s.mode = mode;
    s.manualHold = false;
    thrustBtn.setAttribute('aria-pressed', 'false');
    syncUI();
    loop.drawNow();
  });

  for (const btn of presetBtns) {
    btn.addEventListener('click', () => {
      const p = PID_PRESETS[btn.dataset.preset];
      if (!p) return;
      s.mode = 'auto';
      for (const mb of modeBtns) {
        mb.setAttribute('aria-pressed', mb.dataset.value === 'auto' ? 'true' : 'false');
      }
      s.kp = p.kp;
      s.ki = p.ki;
      s.kd = p.kd;
      s.integral = 0;
      syncUI();
      resetSec2Model(s);
      loop.resetAccumulator();
    });
  }

  sliders.kp.addEventListener('input', () => {
    s.kp = parseFloat(sliders.kp.value);
    syncUI();
  });
  sliders.ki.addEventListener('input', () => {
    s.ki = parseFloat(sliders.ki.value);
    if (s.ki === 0) s.integral = 0;
    syncUI();
  });
  sliders.kd.addEventListener('input', () => {
    s.kd = parseFloat(sliders.kd.value);
    syncUI();
  });
  sliders.target.addEventListener('input', () => {
    s.yTarget = parseFloat(sliders.target.value);
    syncUI();
  });
  sliders.payload.addEventListener('input', () => {
    s.payload = parseFloat(sliders.payload.value);
    syncUI();
  });

  function setManualHold(active) {
    s.manualHold = active;
    thrustBtn.setAttribute('aria-pressed', String(active));
  }

  thrustBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    setManualHold(true);
  });
  window.addEventListener('pointerup', () => {
    if (s.manualHold) setManualHold(false);
  });

  window.addEventListener('keydown', (e) => {
    if (s.mode !== 'manual') return;
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    if (e.code === 'Space' || e.code === 'ArrowUp') {
      e.preventDefault();
      setManualHold(true);
    }
  });
  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space' || e.code === 'ArrowUp') {
      setManualHold(false);
    }
  });

  gustBtn.addEventListener('click', () => {
    s.gustTimer = 0.45;
    s.gustAccel = -13.5;
  });

  resetBtn.addEventListener('click', () => {
    s.manualHold = false;
    thrustBtn.setAttribute('aria-pressed', 'false');
    resetSec2Model(s);
    loop.resetAccumulator();
  });

  attachCanvasDrag(canvas, {
    onStart: (pos) => {
      if (pos.x <= bayBounds.bayX + bayBounds.bayW + 20) {
        draggingTarget = true;
        updateTarget(pos.y);
        return true;
      }
      return false;
    },
    onMove: (pos) => {
      if (draggingTarget) updateTarget(pos.y);
    },
    onEnd: () => {
      draggingTarget = false;
    },
  });

  function updateTarget(py) {
    const frac = 1 - (py - bayBounds.bayY) / Math.max(1, bayBounds.bayH);
    s.yTarget = clamp(frac * SEC2_CONSTANTS.Y_MAX, 1.0, 9.0);
    syncUI();
  }

  syncUI();
}

function renderSection2(ctx, w, h, s, bayBounds) {
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, w, h);

  const pad = 12;
  const gap = 12;
  const leftW = Math.round((w - pad * 2 - gap) * 0.40);
  const rightW = w - pad * 2 - gap - leftW;
  const rightX = pad + leftW + gap;

  drawHoverBay(ctx, { x: pad, y: pad, w: leftW, h: h - pad * 2 }, s, bayBounds);

  const topChartH = Math.round((h - pad * 2 - gap) * 0.50);
  const botChartY = pad + topChartH + gap;
  const botChartH = h - pad - botChartY;

  drawStripChart(
    ctx,
    { x: rightX, y: pad, w: rightW, h: topChartH },
    {
      title: 'ALTITUDE y(t) VS TARGET r(t)',
      min: 0,
      max: SEC2_CONSTANTS.Y_MAX,
      yTicks: 5,
      unit: 'm',
      windowSamples: SAMPLE_WINDOW,
      refLines: [{ value: s.yTarget, color: COLORS.target, dash: [5, 4], width: 1.5 }],
      traces: [{ buffer: s.histY, color: COLORS.primary, width: 2.2, label: 'y (alt)' }],
    }
  );

  // Damping / Routh overlay badge on altitude chart
  if (s.mode === 'auto') {
    const info = computeSec2DampingInfo(s);
    const zetaStr = Number.isFinite(info.zeta) ? info.zeta.toFixed(2) : '∞';
    ctx.save();
    ctx.font = `600 10px ${FONT_MONO}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const badgeX = rightX + 48;
    const badgeY = pad + 31;
    if (!info.routhStable) {
      ctx.fillStyle = COLORS.danger;
      ctx.fillText(`Routh Warning: Ki ≥ ${info.routhLimit.toFixed(1)} (unstable)`, badgeX, badgeY);
    } else {
      ctx.fillStyle = COLORS.muted;
      ctx.fillText(`ζ=${zetaStr}  ωn=${info.wn.toFixed(2)}  [${info.regime}]`, badgeX, badgeY);
    }
    ctx.restore();
  }

  const hoverThrust = SEC2_CONSTANTS.G + s.payload;
  drawStripChart(
    ctx,
    { x: rightX, y: botChartY, w: rightW, h: botChartH },
    {
      title: 'THRUST u(t) & P / I / D COMPONENTS',
      min: -8,
      max: SEC2_CONSTANTS.U_MAX,
      yTicks: 4,
      windowSamples: SAMPLE_WINDOW,
      refLines: [
        { value: hoverThrust, color: 'rgba(248, 113, 113, 0.55)', dash: [4, 4], width: 1.2 },
        { value: 0, color: COLORS.axis, width: 1 },
      ],
      traces: [
        { buffer: s.histP, color: COLORS.accent, width: 1.3, label: 'P' },
        { buffer: s.histI, color: COLORS.good, width: 1.3, label: 'I' },
        { buffer: s.histD, color: COLORS.purple, width: 1.3, label: 'D' },
        { buffer: s.histU, color: COLORS.warn, width: 2.2, label: 'u (total)' },
      ],
    }
  );
}

function drawHoverBay(ctx, rect, s, bayBounds) {
  drawPanel(ctx, rect.x, rect.y, rect.w, rect.h, '2D HOVER BAY (DRAG TARGET)');

  const padL = 40;
  const padR = 16;
  const padT = 34;
  const padB = 34;
  const bx = rect.x + padL;
  const by = rect.y + padT;
  const bw = rect.w - padL - padR;
  const bh = rect.h - padT - padB;

  bayBounds.bayX = bx;
  bayBounds.bayY = by;
  bayBounds.bayW = bw;
  bayBounds.bayH = bh;

  const mapY = (alt) => by + bh - (alt / SEC2_CONSTANTS.Y_MAX) * bh;

  ctx.save();
  // Altitude grid & ruler
  ctx.font = `10px ${FONT_MONO}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let m = 0; m <= 10; m += 2) {
    const gy = mapY(m);
    ctx.strokeStyle = m === 0 ? COLORS.axis : COLORS.grid;
    ctx.lineWidth = m === 0 ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(bx, gy);
    ctx.lineTo(bx + bw, gy);
    ctx.stroke();

    ctx.fillStyle = COLORS.muted;
    ctx.fillText(`${m}m`, bx - 6, gy);
  }

  // Target line
  const ty = mapY(s.yTarget);
  ctx.strokeStyle = COLORS.target;
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  ctx.moveTo(bx, ty);
  ctx.lineTo(bx + bw, ty);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = COLORS.target;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  ctx.fillText(`r=${s.yTarget.toFixed(1)}m`, bx + bw - 2, ty - 3);

  // Pod position
  const cx = bx + bw * 0.48;
  const py = mapY(s.y);
  const podW = 34;
  const podH = 20;

  // Error bracket on left of pod
  if (Math.abs(ty - py) > 4) {
    const brX = cx - podW * 0.85;
    ctx.strokeStyle = Math.abs(s.err) < 0.15 ? COLORS.good : COLORS.danger;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(brX, py);
    ctx.lineTo(brX, ty);
    ctx.stroke();
  }

  // Wind gust streak
  if (s.gustTimer > 0) {
    ctx.fillStyle = 'rgba(248, 113, 113, 0.85)';
    ctx.font = `700 11px ${FONT_MONO}`;
    ctx.textAlign = 'center';
    ctx.fillText('↓ WIND GUST ↓', cx, Math.max(by + 14, py - 42));
  }

  // Exhaust flame scaled by thrust u
  if (s.u > 0.3) {
    const flameLen = clamp((s.u / SEC2_CONSTANTS.U_MAX) * 44, 4, 46);
    const grad = ctx.createLinearGradient(cx, py + podH / 2, cx, py + podH / 2 + flameLen);
    grad.addColorStop(0, '#fef08a');
    grad.addColorStop(0.5, '#f97316');
    grad.addColorStop(1, 'rgba(239, 68, 68, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(cx - 7, py + podH / 2);
    ctx.lineTo(cx + 7, py + podH / 2);
    ctx.lineTo(cx, py + podH / 2 + flameLen);
    ctx.closePath();
    ctx.fill();
  }

  // Thruster pod body
  ctx.fillStyle = '#1e293b';
  ctx.strokeStyle = COLORS.primary;
  ctx.lineWidth = 2;
  roundRect(ctx, cx - podW / 2, py - podH / 2, podW, podH, 5);
  ctx.fill();
  ctx.stroke();

  // Payload block if nonzero
  if (s.payload > 0.05) {
    ctx.fillStyle = COLORS.warn;
    ctx.fillRect(cx - 8, py - podH / 2 - 6, 16, 6);
  }

  // Thrust & Gravity arrows
  const totalWeight = SEC2_CONSTANTS.G + s.payload;
  drawArrow(ctx, cx + 26, py, cx + 26, py - clamp(s.u * 2.1, 0, 50), COLORS.warn, 2.2, 6);
  drawArrow(ctx, cx + 38, py, cx + 38, py + clamp(totalWeight * 2.1, 0, 42), COLORS.danger, 2.2, 6);

  // Telemetry footer
  ctx.fillStyle = COLORS.text;
  ctx.font = `10px ${FONT_MONO}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  ctx.fillText(
    `y=${s.y.toFixed(2)}m  vy=${s.vy.toFixed(2)}m/s  u=${s.u.toFixed(1)}`,
    rect.x + 12,
    rect.y + rect.h - 10
  );

  ctx.restore();
}
